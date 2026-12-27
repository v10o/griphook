import { handleIpc } from "../ipc-guard";
import { SETTINGS_CHANNELS } from "../../shared/settings-types";
import type {
  AppDensity,
  AppearancePatch,
  FanoutDefaultsPatch,
} from "../../shared/settings-types";
import type { SettingsService } from "./service";

function readDefaultCodebasePath(value: unknown): string | null {
  if (value === null || typeof value === "string") {
    return value;
  }
  throw new TypeError("The default codebase path must be a string or null.");
}

function readDailyTokenLimit(value: unknown): number | null {
  if (value === null || (typeof value === "number" && Number.isInteger(value) && value > 0)) {
    return value;
  }
  throw new TypeError("The daily token limit must be a positive whole number or null.");
}

function readProjectNotification(value: unknown): { path: string; muted: boolean } {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("A project path and muted flag are required.");
  }
  const record = value as Record<string, unknown>;
  const path = record["path"];
  const muted = record["muted"];
  if (typeof path !== "string" || path.trim().length === 0) {
    throw new TypeError("A project path is required.");
  }
  if (typeof muted !== "boolean") {
    throw new TypeError("The muted flag must be true or false.");
  }
  return { path, muted };
}

function readFanoutDefaultsPatch(value: unknown): FanoutDefaultsPatch {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("A fanout defaults change is required.");
  }
  const record = value as Record<string, unknown>;
  const patch: {
    maxParallel?: number;
    autonomy?: "low" | "medium" | "high";
    budgetTokens?: number | null;
    worktreePath?: string;
    integrationRetentionDays?: number;
    leadModel?: string | null;
    subagentModel?: string | null;
  } = {};
  const maxParallel = record["maxParallel"];
  if (maxParallel !== undefined) {
    if (typeof maxParallel !== "number" || !Number.isInteger(maxParallel)) {
      throw new TypeError("Maximum parallel must be a whole number.");
    }
    patch.maxParallel = maxParallel;
  }
  const autonomy = record["autonomy"];
  if (autonomy !== undefined) {
    if (autonomy !== "low" && autonomy !== "medium" && autonomy !== "high") {
      throw new TypeError("Autonomy must be low, medium or high.");
    }
    patch.autonomy = autonomy;
  }
  if ("budgetTokens" in record) {
    const budget = record["budgetTokens"];
    if (budget !== null && (typeof budget !== "number" || !Number.isInteger(budget))) {
      throw new TypeError("The token budget must be a whole number or null.");
    }
    patch.budgetTokens = budget;
  }
  const worktreePath = record["worktreePath"];
  if (worktreePath !== undefined) {
    if (typeof worktreePath !== "string") {
      throw new TypeError("The worktree path must be a string.");
    }
    patch.worktreePath = worktreePath;
  }
  const retention = record["integrationRetentionDays"];
  if (retention !== undefined) {
    if (typeof retention !== "number" || !Number.isInteger(retention)) {
      throw new TypeError("Integration retention must be a whole number.");
    }
    patch.integrationRetentionDays = retention;
  }
  for (const key of ["leadModel", "subagentModel"] as const) {
    if (key in record) {
      const model = record[key];
      if (model !== null && typeof model !== "string") {
        throw new TypeError(`${key} must be a string or null.`);
      }
      patch[key] = model;
    }
  }
  return patch;
}

function readAppearancePatch(value: unknown): AppearancePatch {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("An appearance change is required.");
  }
  const record = value as Record<string, unknown>;
  const patch: { density?: AppDensity; codeFontSize?: number; reduceTexture?: boolean } = {};
  const density = record["density"];
  if (density !== undefined) {
    if (density !== "comfortable" && density !== "compact") {
      throw new TypeError("Density must be comfortable or compact.");
    }
    patch.density = density;
  }
  const size = record["codeFontSize"];
  if (size !== undefined) {
    if (typeof size !== "number" || !Number.isInteger(size) || size < 11 || size > 16) {
      throw new TypeError("The code font size must be a whole number from 11 to 16.");
    }
    patch.codeFontSize = size;
  }
  const texture = record["reduceTexture"];
  if (texture !== undefined) {
    if (typeof texture !== "boolean") {
      throw new TypeError("Reduce texture must be true or false.");
    }
    patch.reduceTexture = texture;
  }
  return patch;
}

export function registerSettingsIpc(service: SettingsService): void {
  handleIpc(SETTINGS_CHANNELS.get, () => service.read());
  handleIpc(SETTINGS_CHANNELS.setDefaultCodebase, (_event, path: unknown) =>
    service.setDefaultCodebase(readDefaultCodebasePath(path)),
  );
  handleIpc(SETTINGS_CHANNELS.setDailyTokenLimit, (_event, limit: unknown) =>
    service.setDailyTokenLimit(readDailyTokenLimit(limit)),
  );
  handleIpc(SETTINGS_CHANNELS.setProjectNotifications, (_event, value: unknown) => {
    const { path, muted } = readProjectNotification(value);
    return service.setProjectNotifications(path, muted);
  });
  handleIpc(SETTINGS_CHANNELS.setAppearance, (_event, value: unknown) =>
    service.setAppearance(readAppearancePatch(value)),
  );
  handleIpc(SETTINGS_CHANNELS.setFanoutDefaults, (_event, value: unknown) =>
    service.setFanoutDefaults(readFanoutDefaultsPatch(value)),
  );
}
