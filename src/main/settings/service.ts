import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  AppDensity,
  AppearancePatch,
  AppSettings,
  FanoutDefaults,
  FanoutDefaultsPatch,
} from "../../shared/settings-types";

export interface SettingsServiceOptions {
  readonly filePath: string;
  readonly now?: () => number;
}

interface SettingsPatch {
  readonly defaultCodebasePath?: string | null;
  readonly dailyTokenLimit?: number | null;
  readonly mutedProjectPaths?: readonly string[];
  readonly density?: AppDensity;
  readonly codeFontSize?: number;
  readonly reduceTexture?: boolean;
  readonly fanout?: FanoutDefaults;
}

const DEFAULT_FANOUT: FanoutDefaults = {
  maxParallel: 3,
  autonomy: "medium",
  budgetTokens: null,
  worktreePath: ".lathe/wt",
  integrationRetentionDays: 7,
  leadModel: null,
  subagentModel: null,
};

function defaultSettings(): AppSettings {
  return {
    version: 1,
    defaultCodebasePath: null,
    dailyTokenLimit: null,
    mutedProjectPaths: [],
    density: "comfortable",
    codeFontSize: 13,
    reduceTexture: false,
    fanout: DEFAULT_FANOUT,
  };
}

function parseFanoutDefaults(value: unknown): FanoutDefaults | undefined {
  if (value === undefined || value === null) {
    return DEFAULT_FANOUT;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const maxParallel = record["maxParallel"] ?? DEFAULT_FANOUT.maxParallel;
  const autonomy = record["autonomy"] ?? DEFAULT_FANOUT.autonomy;
  const budget = record["budgetTokens"];
  const worktreePath = record["worktreePath"] ?? DEFAULT_FANOUT.worktreePath;
  const retention = record["integrationRetentionDays"] ?? DEFAULT_FANOUT.integrationRetentionDays;
  const leadModel = record["leadModel"];
  const subagentModel = record["subagentModel"];
  if (
    typeof maxParallel !== "number" ||
    !Number.isInteger(maxParallel) ||
    maxParallel < 1 ||
    maxParallel > 8 ||
    (autonomy !== "low" && autonomy !== "medium" && autonomy !== "high") ||
    (budget !== null && (typeof budget !== "number" || !Number.isInteger(budget) || budget < 1)) ||
    typeof worktreePath !== "string" ||
    worktreePath.trim().length === 0 ||
    typeof retention !== "number" ||
    !Number.isInteger(retention) ||
    retention < 0 ||
    retention > 365 ||
    (leadModel !== null && leadModel !== undefined && typeof leadModel !== "string") ||
    (subagentModel !== null && subagentModel !== undefined && typeof subagentModel !== "string")
  ) {
    return undefined;
  }
  return {
    maxParallel,
    autonomy,
    budgetTokens: typeof budget === "number" ? budget : null,
    worktreePath: worktreePath.trim(),
    integrationRetentionDays: retention,
    leadModel: typeof leadModel === "string" && leadModel.length > 0 ? leadModel : null,
    subagentModel:
      typeof subagentModel === "string" && subagentModel.length > 0 ? subagentModel : null,
  };
}

/** Undefined marks a corrupt value so the caller can fall back to defaults. */
function parseDailyTokenLimit(value: unknown): number | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return undefined;
}

/** Files written before notifications existed have no field; read them as none muted. */
function parseMutedProjectPaths(value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const paths = value.filter(
    (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
  );
  return [...new Set(paths)];
}

function parseDensity(value: unknown): AppDensity | undefined {
  if (value === undefined || value === null) {
    return "comfortable";
  }
  return value === "comfortable" || value === "compact" ? value : undefined;
}

function parseCodeFontSize(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return 13;
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 11 && value <= 16) {
    return value;
  }
  return undefined;
}

function parseReduceTexture(value: unknown): boolean | undefined {
  if (value === undefined || value === null) {
    return false;
  }
  return typeof value === "boolean" ? value : undefined;
}

function parseSettings(value: unknown): AppSettings {
  if (typeof value !== "object" || value === null) {
    return defaultSettings();
  }
  const record = value as Record<string, unknown>;
  const path = record["defaultCodebasePath"];
  if (record["version"] !== 1 || (path !== null && typeof path !== "string")) {
    return defaultSettings();
  }
  // Fields added later are missing from older files; they read as their defaults.
  const limit = parseDailyTokenLimit(record["dailyTokenLimit"]);
  const muted = parseMutedProjectPaths(record["mutedProjectPaths"]);
  const density = parseDensity(record["density"]);
  const codeFontSize = parseCodeFontSize(record["codeFontSize"]);
  const reduceTexture = parseReduceTexture(record["reduceTexture"]);
  const fanout = parseFanoutDefaults(record["fanout"]);
  if (
    fanout === undefined ||
    limit === undefined ||
    muted === undefined ||
    density === undefined ||
    codeFontSize === undefined ||
    reduceTexture === undefined
  ) {
    return defaultSettings();
  }
  return {
    version: 1,
    defaultCodebasePath: path,
    dailyTokenLimit: limit,
    mutedProjectPaths: muted,
    density,
    codeFontSize,
    reduceTexture,
    fanout,
  };
}

export class SettingsService {
  private readonly filePath: string;
  private readonly now: () => number;

  constructor(options: SettingsServiceOptions) {
    this.filePath = options.filePath;
    this.now = options.now ?? Date.now;
  }

  async read(): Promise<AppSettings> {
    try {
      return parseSettings(JSON.parse(await readFile(this.filePath, "utf8")));
    } catch {
      return defaultSettings();
    }
  }

  async setDefaultCodebase(path: string | null): Promise<AppSettings> {
    if (path !== null && typeof path !== "string") {
      throw new TypeError("The default codebase path must be a string or null.");
    }
    return this.write({ defaultCodebasePath: path });
  }

  async setDailyTokenLimit(limit: number | null): Promise<AppSettings> {
    if (limit !== null && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)) {
      throw new TypeError("The daily token limit must be a positive whole number or null.");
    }
    return this.write({ dailyTokenLimit: limit });
  }

  async setProjectNotifications(path: string, muted: boolean): Promise<AppSettings> {
    if (typeof path !== "string" || path.trim().length === 0) {
      throw new TypeError("A project path is required.");
    }
    const current = await this.read();
    const others = current.mutedProjectPaths.filter((entry) => entry !== path);
    const mutedProjectPaths = muted ? [...others, path] : others;
    return this.write({ mutedProjectPaths });
  }

  async setAppearance(patch: AppearancePatch): Promise<AppSettings> {
    if (patch.density !== undefined && patch.density !== "comfortable" && patch.density !== "compact") {
      throw new TypeError("Density must be comfortable or compact.");
    }
    if (
      patch.codeFontSize !== undefined &&
      (!Number.isInteger(patch.codeFontSize) || patch.codeFontSize < 11 || patch.codeFontSize > 16)
    ) {
      throw new TypeError("The code font size must be a whole number from 11 to 16.");
    }
    if (patch.reduceTexture !== undefined && typeof patch.reduceTexture !== "boolean") {
      throw new TypeError("Reduce texture must be true or false.");
    }
    return this.write({
      ...(patch.density === undefined ? {} : { density: patch.density }),
      ...(patch.codeFontSize === undefined ? {} : { codeFontSize: patch.codeFontSize }),
      ...(patch.reduceTexture === undefined ? {} : { reduceTexture: patch.reduceTexture }),
    });
  }

  async setFanoutDefaults(patch: FanoutDefaultsPatch): Promise<AppSettings> {
    if (
      patch.maxParallel !== undefined &&
      (!Number.isInteger(patch.maxParallel) || patch.maxParallel < 1 || patch.maxParallel > 8)
    ) {
      throw new TypeError("Maximum parallel must be a whole number from 1 to 8.");
    }
    if (
      patch.autonomy !== undefined &&
      patch.autonomy !== "low" &&
      patch.autonomy !== "medium" &&
      patch.autonomy !== "high"
    ) {
      throw new TypeError("Autonomy must be low, medium or high.");
    }
    if (
      patch.budgetTokens !== undefined &&
      patch.budgetTokens !== null &&
      (!Number.isInteger(patch.budgetTokens) || patch.budgetTokens < 1)
    ) {
      throw new TypeError("The token budget must be a positive whole number or null.");
    }
    if (
      patch.worktreePath !== undefined &&
      (typeof patch.worktreePath !== "string" || patch.worktreePath.trim().length === 0)
    ) {
      throw new TypeError("A worktree path is required.");
    }
    if (
      patch.integrationRetentionDays !== undefined &&
      (!Number.isInteger(patch.integrationRetentionDays) ||
        patch.integrationRetentionDays < 0 ||
        patch.integrationRetentionDays > 365)
    ) {
      throw new TypeError("Integration retention must be a whole number from 0 to 365.");
    }
    const current = await this.read();
    return this.write({
      fanout: {
        maxParallel: patch.maxParallel ?? current.fanout.maxParallel,
        autonomy: patch.autonomy ?? current.fanout.autonomy,
        budgetTokens:
          patch.budgetTokens === undefined
            ? current.fanout.budgetTokens
            : patch.budgetTokens,
        worktreePath:
          patch.worktreePath === undefined
            ? current.fanout.worktreePath
            : patch.worktreePath.trim(),
        integrationRetentionDays:
          patch.integrationRetentionDays ?? current.fanout.integrationRetentionDays,
        leadModel:
          patch.leadModel === undefined ? current.fanout.leadModel : patch.leadModel,
        subagentModel:
          patch.subagentModel === undefined
            ? current.fanout.subagentModel
            : patch.subagentModel,
      },
    });
  }

  /** Merge one field over the stored settings so a save never drops the others. */
  private async write(patch: SettingsPatch): Promise<AppSettings> {
    const current = await this.read();
    const settings: AppSettings = {
      version: 1,
      defaultCodebasePath:
        patch.defaultCodebasePath === undefined
          ? current.defaultCodebasePath
          : patch.defaultCodebasePath,
      dailyTokenLimit:
        patch.dailyTokenLimit === undefined ? current.dailyTokenLimit : patch.dailyTokenLimit,
      mutedProjectPaths:
        patch.mutedProjectPaths === undefined
          ? current.mutedProjectPaths
          : [...new Set(patch.mutedProjectPaths)],
      density: patch.density === undefined ? current.density : patch.density,
      codeFontSize:
        patch.codeFontSize === undefined ? current.codeFontSize : patch.codeFontSize,
      reduceTexture:
        patch.reduceTexture === undefined ? current.reduceTexture : patch.reduceTexture,
      fanout: patch.fanout === undefined ? current.fanout : patch.fanout,
    };
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${String(process.pid)}.${String(this.now())}.tmp`;
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, this.filePath);
    return settings;
  }
}
