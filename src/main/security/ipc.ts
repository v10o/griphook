import { BrowserWindow } from "electron";
import { handleIpc } from "../ipc-guard";
import type { SecurityService } from "./service";
import {
  SECURITY_CHANNELS,
  type SecurityConfig,
  type SecurityEvent,
  type SecurityExportFormat,
  type SecurityFinding,
  type SecurityProvider,
  type SecurityScanOptions,
  type SecurityScanRequest,
  type SecurityStats,
} from "../../shared/security-types";

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function parseRequest(value: unknown): SecurityScanRequest {
  if (typeof value !== "object" || value === null) {
    throw new Error("scan request must be an object");
  }
  const record = value as Record<string, unknown>;
  const options = record["options"];
  return {
    path: requireString(record["path"], "scan path"),
    config: record["config"] as SecurityConfig,
    ...(options === undefined || options === null
      ? {}
      : { options: options as SecurityScanOptions }),
  };
}

export function registerSecurityIpc(service: SecurityService): void {
  service.onChange((event: SecurityEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(SECURITY_CHANNELS.event, event);
      }
    }
  });

  handleIpc(SECURITY_CHANNELS.status, () => service.status());

  handleIpc(SECURITY_CHANNELS.check, (_event, config: unknown) => {
    if (typeof config !== "object" || config === null) {
      throw new Error("security config must be an object");
    }
    return service.check(config as SecurityConfig);
  });

  handleIpc(SECURITY_CHANNELS.scan, (_event, request: unknown) =>
    service.scan(parseRequest(request)),
  );

  handleIpc(SECURITY_CHANNELS.cancel, () => service.cancel());

  handleIpc(SECURITY_CHANNELS.history, () => service.history());

  handleIpc(SECURITY_CHANNELS.readReport, (_event, id: unknown) =>
    service.readReport(requireString(id, "report id")),
  );

  handleIpc(
    SECURITY_CHANNELS.export,
    (_event, format: unknown, findings: unknown, stats: unknown) => {
      if (format !== "md" && format !== "json" && format !== "sarif") {
        throw new Error("unsupported export format");
      }
      if (!Array.isArray(findings)) {
        throw new Error("findings must be an array");
      }
      return service.export(
        format as SecurityExportFormat,
        findings as SecurityFinding[],
        (stats ?? {}) as SecurityStats,
      );
    },
  );

  handleIpc(SECURITY_CHANNELS.serveReport, (_event, id: unknown) =>
    service.serveReport(requireString(id, "report id")),
  );

  handleIpc(
    SECURITY_CHANNELS.models,
    (_event, provider: unknown, baseUrl: unknown, allowRemote: unknown) => {
      if (provider !== "ollama" && provider !== "openai") {
        throw new Error("provider must be ollama or openai");
      }
      return service.models(
        provider as SecurityProvider,
        requireString(baseUrl, "model server URL"),
        allowRemote === true,
      );
    },
  );

  handleIpc(SECURITY_CHANNELS.rulesRead, (_event, file: unknown) =>
    service.rulesRead(requireString(file, "rules file")),
  );

  handleIpc(SECURITY_CHANNELS.rulesWrite, (_event, file: unknown, text: unknown) => {
    if (typeof text !== "string") {
      throw new Error("rules text must be a string");
    }
    return service.rulesWrite(requireString(file, "rules file"), text);
  });

  handleIpc(SECURITY_CHANNELS.rulesInit, (_event, file: unknown) =>
    service.rulesInit(requireString(file, "rules file")),
  );

  handleIpc(SECURITY_CHANNELS.rulesCompile, async (_event, file: unknown, config: unknown) => {
    if (typeof config !== "object" || config === null) {
      throw new Error("security config must be an object");
    }
    try {
      return {
        rules: await service.rulesCompile(
          requireString(file, "rules file"),
          config as SecurityConfig,
        ),
        error: null,
      };
    } catch (cause) {
      // Expected failures (missing Semgrep, model offline) are shown in the UI, not logged as handler errors.
      return { rules: null, error: cause instanceof Error ? cause.message : String(cause) };
    }
  });
}
