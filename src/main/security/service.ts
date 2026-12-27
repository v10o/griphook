import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { app } from "electron";
import { isCloudModel, isLocalServer } from "../../shared/security-policy";
import type {
  SecurityConfig,
  SecurityEvent,
  SecurityExportFormat,
  SecurityFinding,
  SecurityHistoryEntry,
  SecurityProvider,
  SecurityRuleStatus,
  SecurityRulesFile,
  SecurityScanOptions,
  SecurityScanRequest,
  SecurityScanResult,
  SecurityStats,
  SecurityStatus,
} from "../../shared/security-types";

interface PendingRequest {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly onEvent?: (event: SecurityEvent) => void;
}

export class SecurityInterruptedError extends Error {
  constructor() {
    super("Scan cancelled.");
    // Keep the default name: Electron serialises a custom name into the IPC
    // message ("SecurityInterruptedError: ..."), which the renderer would show.
  }
}

const HISTORY_LIMIT = 50;
const FOCUS_LIMIT = 4_000;
const RULES_FILENAME = "ai-sast-rules.md";
const RULES_TEXT_LIMIT = 500_000;
const MODEL_TIMEOUT_MS = 6_000;

function isSafeReportId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/u.test(id);
}

function stringField(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value.trim();
}

function optionalInteger(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer between ${String(min)} and ${String(max)}`);
  }
  return value;
}

function optionalNumber(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be a number between ${String(min)} and ${String(max)}`);
  }
  return value;
}

function numberField(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function cleanConfig(input: unknown): SecurityConfig {
  if (typeof input !== "object" || input === null) {
    throw new Error("security config must be an object");
  }
  const raw = input as Record<string, unknown>;
  const provider = raw["provider"];
  if (provider !== "ollama" && provider !== "openai") {
    throw new Error("provider must be ollama or openai");
  }
  const baseUrl = stringField(raw["base_url"], "base URL");
  const model = stringField(raw["model"], "model");
  const allowRemote = raw["allow_remote"] === true;
  if (!isLocalServer(baseUrl) && !allowRemote) {
    throw new Error(
      "That model server is not local. Source code would leave this machine; enable cloud scanning to allow it.",
    );
  }
  if (isCloudModel(model) && !allowRemote) {
    throw new Error(
      `The model "${model}" runs in the cloud. Enable cloud scanning to send source code there.`,
    );
  }
  const numCtx = optionalInteger(raw["num_ctx"], "context window", 512, 1_000_000);
  const workers = optionalInteger(raw["workers"], "workers", 1, 16);
  const maxReviewFiles = optionalInteger(raw["max_review_files"], "review file count", 0, 500);
  const minConfidence = optionalNumber(raw["min_confidence"], "minimum confidence", 0, 1);
  const contextLines = optionalInteger(raw["context_lines"], "context lines", 0, 200);
  const semgrepConfig = raw["semgrep_config"];
  return {
    provider,
    base_url: baseUrl,
    model,
    ...(numCtx === undefined ? {} : { num_ctx: numCtx }),
    ...(workers === undefined ? {} : { workers }),
    allow_remote: allowRemote,
    think: raw["think"] === true,
    redact: raw["redact"] !== false,
    triage: raw["triage"] !== false,
    review: raw["review"] !== false,
    ...(maxReviewFiles === undefined ? {} : { max_review_files: maxReviewFiles }),
    ...(minConfidence === undefined ? {} : { min_confidence: minConfidence }),
    ...(contextLines === undefined ? {} : { context_lines: contextLines }),
    use_semgrep: raw["use_semgrep"] !== false,
    ...(typeof semgrepConfig === "string" && semgrepConfig.trim().length > 0
      ? { semgrep_config: semgrepConfig.trim() }
      : {}),
    include_false_positives: raw["include_false_positives"] === true,
    include_tests: raw["include_tests"] === true,
    include_untriaged: raw["include_untriaged"] === true,
  };
}

function cleanOptions(input: unknown): SecurityScanOptions {
  if (input === undefined || input === null) {
    return {};
  }
  if (typeof input !== "object") {
    throw new Error("security scan options must be an object");
  }
  const raw = input as Record<string, unknown>;
  const tokenLimit = optionalInteger(raw["token_limit"], "token limit", 0, 100_000_000);
  const focus = raw["focus"];
  if (focus !== undefined && typeof focus !== "string") {
    throw new Error("focus must be a string");
  }
  const diffBase = raw["diff_base"];
  if (diffBase !== undefined && diffBase !== null && typeof diffBase !== "string") {
    throw new Error("diff base must be a string");
  }
  const includeTests = raw["include_tests"];
  if (includeTests !== undefined && typeof includeTests !== "boolean") {
    throw new Error("include tests must be a boolean");
  }
  const includeUntriaged = raw["include_untriaged"];
  if (includeUntriaged !== undefined && typeof includeUntriaged !== "boolean") {
    throw new Error("include untriaged must be a boolean");
  }
  const scope = raw["scope"];
  if (scope !== undefined && scope !== null && typeof scope !== "string") {
    throw new Error("scan scope must be a string");
  }
  return {
    ...(tokenLimit === undefined ? {} : { token_limit: tokenLimit }),
    ...(typeof focus === "string" && focus.trim().length > 0
      ? { focus: focus.trim().slice(0, FOCUS_LIMIT) }
      : {}),
    ...(typeof diffBase === "string" && diffBase.trim().length > 0
      ? { diff_base: diffBase.trim() }
      : {}),
    ...(includeTests === true ? { include_tests: true } : {}),
    ...(includeUntriaged === true ? { include_untriaged: true } : {}),
    ...(typeof scope === "string" && scope.trim().length > 0
      ? { scope: scope.trim().slice(0, 1_000) }
      : {}),
  };
}

interface ScanTarget {
  /** Directory handed to ai-sast (a file's parent when one file is requested). */
  readonly directory: string;
  /** Project-relative target, or empty for the whole project. */
  readonly scope: string;
  /** Project-relative file to keep, or null for a directory scope. */
  readonly file: string | null;
}

function toPosixPath(value: string): string {
  return value.split(sep).join("/");
}

async function resolveScanTarget(root: string, scope: string | undefined): Promise<ScanTarget> {
  const trimmed = scope?.trim() ?? "";
  if (trimmed.length === 0) {
    return { directory: root, scope: "", file: null };
  }
  const target = resolve(root, trimmed);
  const relativePath = relative(root, target);
  if (relativePath.length === 0) {
    return { directory: root, scope: "", file: null };
  }
  if (relativePath.startsWith("..") || isAbsolute(relativePath)) {
    throw new Error("Scan scope must stay inside the project.");
  }
  const info = await stat(target).catch(() => null);
  if (info === null) {
    throw new Error("Scan scope does not exist.");
  }
  // Follow symlinks for the containment check so a link cannot reach outside the project.
  const [realRoot, realTarget] = await Promise.all([
    realpath(root).catch(() => root),
    realpath(target).catch(() => target),
  ]);
  const realRelative = relative(realRoot, realTarget);
  if (realRelative.startsWith("..") || isAbsolute(realRelative)) {
    throw new Error("Scan scope must stay inside the project.");
  }
  const scopePath = toPosixPath(relativePath);
  if (info.isDirectory()) {
    return { directory: target, scope: scopePath, file: null };
  }
  if (!info.isFile()) {
    throw new Error("Scan scope must be a file or a directory.");
  }
  // ai-sast only scans directories; scan the file's folder and keep just this file below.
  return { directory: dirname(target), scope: scopePath, file: scopePath };
}

/** Rewrite ai-sast's scan-root-relative paths to project-relative ones. */
function normalizeFindings(
  findings: readonly SecurityFinding[],
  scanDirectory: string,
  projectRoot: string,
  fileOnly: string | null,
): readonly SecurityFinding[] {
  const mapped = findings.map((finding) => ({
    ...finding,
    file: toPosixPath(relative(projectRoot, join(scanDirectory, finding.file))),
  }));
  return fileOnly === null ? mapped : mapped.filter((finding) => finding.file === fileOnly);
}

function rulesFilePath(value: unknown): string {
  const file = stringField(value, "rules file");
  if (!isAbsolute(file) || basename(file) !== RULES_FILENAME) {
    throw new Error(`rules file must be an absolute path to ${RULES_FILENAME}`);
  }
  return file;
}

function cleanRulesFile(value: unknown, file: string): SecurityRulesFile {
  const record =
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const status: SecurityRuleStatus[] = [];
  if (Array.isArray(record["status"])) {
    for (const entry of record["status"]) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const rule = entry as Record<string, unknown>;
      if (typeof rule["title"] !== "string") {
        continue;
      }
      const state =
        rule["state"] === "ready" || rule["state"] === "failed" ? rule["state"] : "pending";
      status.push({
        title: rule["title"],
        state,
        ...(typeof rule["error"] === "string" ? { error: rule["error"] } : {}),
      });
    }
  }
  return {
    file: typeof record["file"] === "string" ? record["file"] : file,
    text: typeof record["text"] === "string" ? record["text"] : "",
    generated: typeof record["generated"] === "string" ? record["generated"] : "",
    status,
  };
}

function modelNames(payload: unknown): readonly string[] {
  const record =
    typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};
  const out = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string" && value.trim().length > 0) {
      out.add(value.trim());
    }
  };
  if (Array.isArray(record["models"])) {
    for (const entry of record["models"]) {
      if (typeof entry === "object" && entry !== null) {
        add((entry as Record<string, unknown>)["name"]);
        add((entry as Record<string, unknown>)["model"]);
      } else {
        add(entry);
      }
    }
  }
  if (Array.isArray(record["data"])) {
    for (const entry of record["data"]) {
      if (typeof entry === "object" && entry !== null) {
        add((entry as Record<string, unknown>)["id"]);
        add((entry as Record<string, unknown>)["name"]);
      } else {
        add(entry);
      }
    }
  }
  return [...out].sort((left, right) => left.localeCompare(right));
}

/**
 * Supervises `ai-sast rpc` (NDJSON over stdio) and exposes it to the renderer.
 * The scanner never runs in this process; everything is a request to the child.
 */
export class SecurityService {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly listeners = new Set<(event: SecurityEvent) => void>();
  private readonly served = new Map<string, string>();
  private scanning = false;
  private cancelled = false;
  private binaryError: string | null = null;

  private get reportsDir(): string {
    return join(app.getPath("userData"), "security", "reports");
  }

  private get historyPath(): string {
    return join(app.getPath("userData"), "security", "history.json");
  }

  onChange(listener: (event: SecurityEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async status(): Promise<SecurityStatus> {
    if (process.platform === "win32") {
      return {
        available: false,
        binary: null,
        version: null,
        semgrep: null,
        error:
          "The security scanner is not supported on Windows yet. ai-sast runs on Linux and macOS.",
        platform: process.platform,
      };
    }
    const binary = this.resolveBinary();
    if (binary === null) {
      return {
        available: false,
        binary: null,
        version: null,
        semgrep: null,
        error: this.binaryError ?? "ai-sast is not installed.",
        platform: process.platform,
      };
    }
    const [version, semgrep] = await Promise.all([
      this.probeVersion(binary),
      this.probeVersion("semgrep"),
    ]);
    return {
      available: version !== null,
      binary,
      version,
      semgrep,
      error:
        version === null
          ? `Could not run ${binary}. Install ai-sast or set AI_SAST_BIN to its path.`
          : null,
      platform: process.platform,
    };
  }

  async check(config: SecurityConfig): Promise<{ status: string }> {
    const clean = cleanConfig(config);
    await this.ensureChild();
    // `check` reads Config fields straight from params (unlike `scan`, which nests them).
    const result = await this.request("check", { ...clean });
    const record = result as { status?: unknown } | null;
    return { status: typeof record?.status === "string" ? record.status : "" };
  }

  async scan(request: SecurityScanRequest): Promise<SecurityScanResult> {
    if (this.scanning) {
      throw new Error("A security scan is already running.");
    }
    this.scanning = true;
    this.cancelled = false;
    try {
      const path = stringField(request.path, "scan path");
      if (!isAbsolute(path)) {
        throw new Error("scan path must be absolute");
      }
      const info = await stat(path).catch(() => null);
      if (info === null || !info.isDirectory()) {
        throw new Error("scan path is not a directory");
      }
      const config = cleanConfig(request.config);
      const cleaned = cleanOptions(request.options);
      // ai-sast treats these as scan options, not model config, so carry them across.
      const options: SecurityScanOptions = {
        ...cleaned,
        ...(cleaned.include_tests !== true && config.include_tests === true
          ? { include_tests: true }
          : {}),
        ...(cleaned.include_untriaged !== true && config.include_untriaged === true
          ? { include_untriaged: true }
          : {}),
      };
      const target = await resolveScanTarget(path, options.scope);
      const rpcOptions: Record<string, unknown> = { ...options };
      delete rpcOptions["scope"];
      if (target.scope.length > 0) {
        // Rules live at the project root; a scoped scan no longer auto-detects them.
        const rules = join(path, RULES_FILENAME);
        if (existsSync(rules)) {
          rpcOptions["rules_md"] = rules;
        }
      }
      await this.ensureChild();
      // Cancel can land while the sidecar is starting. Honour it before the scan is sent.
      if (this.cancelled) {
        throw new SecurityInterruptedError();
      }
      const result = (await this.request("scan", {
        path: target.directory,
        config,
        options: rpcOptions,
      })) as { findings?: unknown; stats?: unknown } | null;
      const rawFindings = Array.isArray(result?.findings)
        ? (result?.findings as SecurityFinding[])
        : [];
      const findings = normalizeFindings(
        rawFindings,
        target.directory,
        path,
        target.file,
      );
      const rawStats = (result?.stats ?? {}) as SecurityStats;
      const scanned = rawStats.scanned?.map((entry) => ({
        ...entry,
        path: toPosixPath(relative(path, join(target.directory, entry.path))),
      }));
      const scopedScanned =
        scanned === undefined
          ? undefined
          : target.file === null
            ? scanned
            : scanned.filter((entry) => entry.path === target.file);
      const stats: SecurityStats = {
        ...rawStats,
        ...(target.scope.length === 0 ? {} : { scope: target.scope }),
        ...(target.file === null
          ? scopedScanned === undefined
            ? {}
            : { scanned: scopedScanned }
          : {
              files: 1,
              files_with_findings: findings.length > 0 ? 1 : 0,
              ...(scopedScanned === undefined ? {} : { scanned: scopedScanned }),
            }),
      };
      const reportId = await this.storeReport(findings, stats);
      await this.recordHistory(findings, stats, path, reportId);
      return { findings, stats, reportId };
    } finally {
      this.scanning = false;
      this.cancelled = false;
    }
  }

  async cancel(): Promise<void> {
    if (!this.scanning) {
      return;
    }
    this.cancelled = true;
    if (this.child === null || this.child.exitCode !== null) {
      return;
    }
    const id = this.nextId++;
    this.child.stdin.write(`${JSON.stringify({ id, cmd: "cancel", params: {} })}\n`);
  }

  async history(): Promise<readonly SecurityHistoryEntry[]> {
    try {
      const text = await readFile(this.historyPath, "utf8");
      const parsed: unknown = JSON.parse(text);
      return Array.isArray(parsed) ? (parsed as SecurityHistoryEntry[]) : [];
    } catch {
      return [];
    }
  }

  async readReport(id: string): Promise<SecurityScanResult | null> {
    if (!isSafeReportId(id)) {
      return null;
    }
    try {
      const text = await readFile(join(this.reportsDir, `${id}.json`), "utf8");
      const parsed = JSON.parse(text) as {
        findings?: SecurityFinding[];
        stats?: SecurityStats;
      };
      return {
        findings: Array.isArray(parsed.findings) ? parsed.findings : [],
        stats: (parsed.stats ?? {}) as SecurityStats,
        reportId: id,
      };
    } catch {
      return null;
    }
  }

  async export(
    format: SecurityExportFormat,
    findings: readonly SecurityFinding[],
    stats: SecurityStats,
  ): Promise<string> {
    if (format !== "md" && format !== "json" && format !== "sarif") {
      throw new Error("unsupported export format");
    }
    await this.ensureChild();
    const result = (await this.request("render", {
      format,
      findings,
      stats,
    })) as { text?: unknown } | null;
    return typeof result?.text === "string" ? result.text : "";
  }

  async serveReport(id: string): Promise<string> {
    if (!isSafeReportId(id)) {
      throw new Error("invalid report id");
    }
    const cached = this.served.get(id);
    if (cached !== undefined) {
      return cached;
    }
    const path = join(this.reportsDir, `${id}.json`);
    if (!existsSync(path)) {
      throw new Error("that report is no longer available");
    }
    await this.ensureChild();
    const result = (await this.request("serve-report", { path })) as { url?: unknown } | null;
    const url = typeof result?.url === "string" ? result.url : "";
    if (url.length === 0) {
      throw new Error("the scanner did not return a report URL");
    }
    this.served.set(id, url);
    return url;
  }

  async models(
    provider: SecurityProvider,
    baseUrl: string,
    allowRemote: boolean,
  ): Promise<readonly string[]> {
    if (provider !== "ollama" && provider !== "openai") {
      throw new Error("provider must be ollama or openai");
    }
    const root = stringField(baseUrl, "model server URL").replace(/\/+$/u, "");
    if (!isLocalServer(root) && !allowRemote) {
      throw new Error(
        "That model server is not local. Source code would leave this machine; enable cloud scanning to allow it.",
      );
    }
    const endpoint = provider === "ollama" ? `${root}/api/tags` : `${root}/models`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      });
    } catch (cause) {
      throw new Error(
        `Could not reach ${endpoint}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    if (!response.ok) {
      throw new Error(`${endpoint} returned ${String(response.status)}`);
    }
    return modelNames((await response.json()) as unknown);
  }

  async rulesRead(file: string): Promise<SecurityRulesFile> {
    const clean = rulesFilePath(file);
    await this.ensureChild();
    return cleanRulesFile(await this.request("rules-read", { file: clean }), clean);
  }

  async rulesWrite(file: string, text: string): Promise<SecurityRulesFile> {
    const clean = rulesFilePath(file);
    if (typeof text !== "string") {
      throw new Error("rules text must be a string");
    }
    if (text.length > RULES_TEXT_LIMIT) {
      throw new Error(`rules text is longer than ${String(RULES_TEXT_LIMIT)} characters`);
    }
    await this.ensureChild();
    return cleanRulesFile(await this.request("rules-write", { file: clean, text }), clean);
  }

  async rulesInit(file: string): Promise<SecurityRulesFile> {
    const clean = rulesFilePath(file);
    await this.ensureChild();
    return cleanRulesFile(await this.request("rules-init", { file: clean }), clean);
  }

  async rulesCompile(file: string, config: SecurityConfig): Promise<SecurityRulesFile> {
    const clean = rulesFilePath(file);
    const model = cleanConfig(config);
    await this.ensureChild();
    // `rules-compile` reads Config fields from the top level, like `check`.
    return cleanRulesFile(
      await this.request("rules-compile", { file: clean, ...model }),
      clean,
    );
  }

  stop(): void {
    if (this.child !== null && this.child.exitCode === null) {
      this.child.kill();
    }
    this.child = null;
    this.failPending(new Error("The security scanner stopped."));
  }

  private resolveBinary(): string | null {
    const env = process.env["AI_SAST_BIN"]?.trim();
    if (env !== undefined && env.length > 0) {
      if (existsSync(env)) {
        return env;
      }
      this.binaryError = `AI_SAST_BIN points at ${env}, which does not exist.`;
      return null;
    }
    const bundled = join(process.resourcesPath, "bin", "ai-sast");
    if (existsSync(bundled)) {
      return bundled;
    }
    // Rely on PATH. `probeVersion` reports whether this resolves.
    return "ai-sast";
  }

  private probeVersion(binary: string): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(
        binary,
        ["--version"],
        { timeout: 5_000, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1" } },
        (error, stdout) => {
          if (error !== null) {
            resolve(null);
            return;
          }
          const line = stdout.trim().split("\n")[0] ?? "";
          resolve(line.length > 0 ? line : null);
        },
      );
    });
  }

  private async ensureChild(): Promise<void> {
    if (this.child !== null && this.child.exitCode === null) {
      return;
    }
    const binary = this.resolveBinary();
    if (binary === null) {
      throw new Error(
        this.binaryError ??
          "ai-sast is not installed. Install it with `uv tool install --editable /path/to/ai-sast` or set AI_SAST_BIN.",
      );
    }
    const child = spawn(binary, ["rpc"], {
      cwd: app.getPath("userData"),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });
    this.child = child;
    this.buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.onStdout(chunk);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split("\n")) {
        const message = line.trimEnd();
        if (message.trim().length > 0) {
          this.emit({ type: "log", message });
        }
      }
    });
    child.once("error", (error) => {
      this.binaryError = `Cannot start ${binary}: ${error.message}`;
      this.emit({ type: "sidecar", status: "error", message: this.binaryError });
      this.failPending(new Error(this.binaryError));
      this.child = null;
    });
    child.once("exit", (code) => {
      if (this.child === child) {
        this.child = null;
      }
      this.emit({
        type: "sidecar",
        status: "exited",
        message: code === null ? "The security scanner exited." : `The security scanner exited (${String(code)}).`,
      });
      this.failPending(new Error("The security scanner exited before the scan finished."));
    });
    this.emit({ type: "sidecar", status: "started", message: binary });
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line.length > 0) {
        this.handleLine(line);
      }
      newline = this.buffer.indexOf("\n");
    }
  }

  private handleLine(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      this.emit({ type: "log", message: line });
      return;
    }
    const id = typeof message["id"] === "number" ? message["id"] : null;
    const event = this.toEvent(message);
    if (id === null) {
      if (event !== null) {
        this.emit(event);
      }
      return;
    }
    const pending = this.pending.get(id);
    if (event !== null) {
      pending?.onEvent?.(event);
      this.emit(event);
    }
    const kind = message["event"];
    if (kind === "result") {
      this.pending.delete(id);
      pending?.resolve(message["result"]);
    } else if (kind === "interrupted") {
      this.pending.delete(id);
      const text =
        typeof message["error"] === "string" && message["error"].length > 0
          ? message["error"]
          : "Scan cancelled.";
      this.emit({ type: "interrupted", message: text });
      pending?.reject(new SecurityInterruptedError());
    } else if (kind === "error") {
      this.pending.delete(id);
      pending?.reject(
        new Error(
          typeof message["error"] === "string" && message["error"].length > 0
            ? message["error"]
            : "The security scan failed.",
        ),
      );
    }
  }

  private toEvent(message: Record<string, unknown>): SecurityEvent | null {
    switch (message["event"]) {
      case "status": {
        const text = message["message"];
        return typeof text === "string" ? { type: "status", message: text } : null;
      }
      case "progress": {
        const stage = message["stage"] === "review" ? "review" : "triage";
        const done = typeof message["done"] === "number" ? message["done"] : 0;
        const total = typeof message["total"] === "number" ? message["total"] : 0;
        return { type: "progress", stage, done, total };
      }
      case "tokens": {
        const tokens = {
          total: numberField(message["total"]),
          calls: numberField(message["calls"]),
          limit: numberField(message["limit"]),
          ...(typeof message["prompt"] === "number" ? { prompt: message["prompt"] } : {}),
          ...(typeof message["completion"] === "number"
            ? { completion: message["completion"] }
            : {}),
          ...(typeof message["estimated"] === "number"
            ? { estimated: message["estimated"] }
            : {}),
          ...(typeof message["deferred"] === "number" ? { deferred: message["deferred"] } : {}),
          ...(message["limit_reached"] === true ? { limit_reached: true } : {}),
          ...(typeof message["fraction_of_limit"] === "number"
            ? { fraction_of_limit: message["fraction_of_limit"] }
            : {}),
          ...(typeof message["triage_share"] === "number"
            ? { triage_share: message["triage_share"] }
            : {}),
        };
        return { type: "tokens", tokens };
      }
      case "finding": {
        const finding = message["finding"];
        return finding !== null && typeof finding === "object"
          ? { type: "finding", finding: finding as SecurityFinding }
          : null;
      }
      case "review_queue": {
        const files = Array.isArray(message["files"])
          ? message["files"].filter((file): file is string => typeof file === "string")
          : [];
        const total = typeof message["total"] === "number" ? message["total"] : files.length;
        return { type: "review-queue", files, total };
      }
      case "log": {
        const text = message["message"];
        return typeof text === "string" ? { type: "log", message: text } : null;
      }
      default:
        return null;
    }
  }

  private request(
    cmd: string,
    params: Record<string, unknown>,
    onEvent?: (event: SecurityEvent) => void,
  ): Promise<unknown> {
    const child = this.child;
    if (child === null || child.exitCode !== null) {
      return Promise.reject(new Error("The security scanner is not running."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, ...(onEvent === undefined ? {} : { onEvent }) });
      child.stdin.write(`${JSON.stringify({ id, cmd, params })}\n`);
    });
  }

  private failPending(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }

  private emit(event: SecurityEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private async storeReport(
    findings: readonly SecurityFinding[],
    stats: SecurityStats,
  ): Promise<string> {
    const id = `scan-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`;
    await mkdir(this.reportsDir, { recursive: true });
    await writeFile(
      join(this.reportsDir, `${id}.json`),
      `${JSON.stringify({ version: "griphook-security", stats, findings }, null, 2)}\n`,
      { mode: 0o600 },
    );
    return id;
  }

  private async recordHistory(
    findings: readonly SecurityFinding[],
    stats: SecurityStats,
    root: string,
    reportId: string,
  ): Promise<void> {
    const entry: SecurityHistoryEntry = {
      id: reportId,
      at: Date.now(),
      root,
      model: stats.model ?? "",
      findings: findings.length,
      critical: findings.filter((finding) => finding.severity === "critical").length,
      high: findings.filter((finding) => finding.severity === "high").length,
      files: stats.files ?? 0,
      seconds: stats.seconds ?? 0,
      stats,
    };
    const history = [entry, ...(await this.history())].slice(0, HISTORY_LIMIT);
    await mkdir(join(app.getPath("userData"), "security"), { recursive: true });
    const temporary = `${this.historyPath}.tmp`;
    await writeFile(temporary, `${JSON.stringify(history, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.historyPath);
  }
}
