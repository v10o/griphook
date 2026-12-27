import type { FanoutTaskAutonomy } from "./fanout-types";

export type AppDensity = "comfortable" | "compact";

/** Defaults applied when a new fanout is created. */
export interface FanoutDefaults {
  readonly maxParallel: number;
  readonly autonomy: FanoutTaskAutonomy;
  readonly budgetTokens: number | null;
  readonly worktreePath: string;
  readonly integrationRetentionDays: number;
  readonly leadModel: string | null;
  readonly subagentModel: string | null;
}

export interface FanoutDefaultsPatch {
  readonly maxParallel?: number;
  readonly autonomy?: FanoutTaskAutonomy;
  readonly budgetTokens?: number | null;
  readonly worktreePath?: string;
  readonly integrationRetentionDays?: number;
  readonly leadModel?: string | null;
  readonly subagentModel?: string | null;
}

export interface AppSettings {
  readonly version: 1;
  readonly defaultCodebasePath: string | null;
  /** Daily token budget shown as the sidebar usage meter; null means no limit. */
  readonly dailyTokenLimit: number | null;
  /** Project folders whose approval requests stay inside the app. */
  readonly mutedProjectPaths: readonly string[];
  readonly density: AppDensity;
  /** Timeline, terminal and diff text size in pixels (11–16). */
  readonly codeFontSize: number;
  /** Turns off the dot field behind the start screen. */
  readonly reduceTexture: boolean;
  readonly fanout: FanoutDefaults;
}

export interface AppearancePatch {
  readonly density?: AppDensity;
  readonly codeFontSize?: number;
  readonly reduceTexture?: boolean;
}

export interface SettingsApi {
  get(): Promise<AppSettings>;
  setDefaultCodebase(path: string | null): Promise<AppSettings>;
  setDailyTokenLimit(limit: number | null): Promise<AppSettings>;
  /** Silence OS notifications for one project folder, or turn them back on. */
  setProjectNotifications(path: string, muted: boolean): Promise<AppSettings>;
  /** density, code font size and background texture. */
  setAppearance(patch: AppearancePatch): Promise<AppSettings>;
  setFanoutDefaults(patch: FanoutDefaultsPatch): Promise<AppSettings>;
}

export const SETTINGS_CHANNELS = {
  get: "settings:get",
  setDefaultCodebase: "settings:set-default-codebase",
  setDailyTokenLimit: "settings:set-daily-token-limit",
  setProjectNotifications: "settings:set-project-notifications",
  setAppearance: "settings:set-appearance",
  setFanoutDefaults: "settings:set-fanout-defaults",
} as const;
