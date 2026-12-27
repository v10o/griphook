import type { EnginePermissionEntry } from "../shared/engine-types";

/**
 * The engine has no autonomy concept, so a level is a permission preset.
 * The same labels and descriptions are rendered in the composer control and
 * in the environment panel.
 */
export type AutonomyLevel = "low" | "medium" | "high";

export interface AutonomyPreset {
  readonly level: AutonomyLevel;
  readonly label: string;
  readonly description: string;
  readonly permissions: readonly EnginePermissionEntry[];
}

const rule = (
  action: string,
  effect: EnginePermissionEntry["effect"],
): EnginePermissionEntry => ({ action, resource: "*", effect });

/**
 * The engine asks whenever no permission rule matches, including for file
 * edits and searches. Every level therefore states the rules it relies on
 * instead of leaving those actions to the engine default.
 */
const LOW_PERMISSIONS: readonly EnginePermissionEntry[] = [
  rule("shell", "ask"),
  rule("read", "ask"),
  rule("glob", "ask"),
  rule("grep", "ask"),
  rule("edit", "ask"),
];
const MEDIUM_PERMISSIONS: readonly EnginePermissionEntry[] = [
  rule("shell", "ask"),
  rule("read", "allow"),
  rule("glob", "allow"),
  rule("grep", "allow"),
  rule("edit", "allow"),
];
const HIGH_PERMISSIONS: readonly EnginePermissionEntry[] = [
  rule("shell", "allow"),
  rule("read", "allow"),
  rule("glob", "allow"),
  rule("grep", "allow"),
  rule("edit", "allow"),
];

export const AUTONOMY_LEVELS: readonly AutonomyLevel[] = ["low", "medium", "high"];

export const AUTONOMY_PRESETS: Readonly<Record<AutonomyLevel, AutonomyPreset>> = {
  low: {
    level: "low",
    label: "Low",
    description: "Allows nothing yet: asks before commands, edits and reads.",
    permissions: LOW_PERMISSIONS,
  },
  medium: {
    level: "medium",
    label: "Medium",
    description: "Allows reading and editing files; asks before commands.",
    permissions: MEDIUM_PERMISSIONS,
  },
  high: {
    level: "high",
    label: "High",
    description: "Allows commands, reading and edits without asking.",
    permissions: HIGH_PERMISSIONS,
  },
};

export function autonomyPreset(level: AutonomyLevel): AutonomyPreset {
  return AUTONOMY_PRESETS[level];
}

export function isAutonomyLevel(value: unknown): value is AutonomyLevel {
  return value === "low" || value === "medium" || value === "high";
}

/** The two storage methods the autonomy level is remembered with. */
export interface AutonomyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const AUTONOMY_STORAGE_KEY = "griphook.autonomy";

/** The levels the user chose, for new chats and per chat. */
export interface AutonomyState {
  readonly defaultLevel: AutonomyLevel;
  readonly bySession: Readonly<Record<string, AutonomyLevel>>;
}

const DEFAULT_STATE: AutonomyState = { defaultLevel: "medium", bySession: {} };

/**
 * Read the remembered levels. Anything that is not a stored level is left
 * out, so a damaged or old record falls back to the defaults.
 */
export function parseAutonomyState(raw: string | null): AutonomyState {
  if (raw === null) {
    return DEFAULT_STATE;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_STATE;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return DEFAULT_STATE;
  }
  const record = parsed as Record<string, unknown>;
  const defaultLevel = record["defaultLevel"];
  const bySession: Record<string, AutonomyLevel> = {};
  const sessions = record["bySession"];
  if (typeof sessions === "object" && sessions !== null) {
    for (const [sessionId, level] of Object.entries(sessions as Record<string, unknown>)) {
      if (isAutonomyLevel(level)) {
        bySession[sessionId] = level;
      }
    }
  }
  return {
    defaultLevel: isAutonomyLevel(defaultLevel) ? defaultLevel : DEFAULT_STATE.defaultLevel,
    bySession,
  };
}

export function readAutonomyState(storage: AutonomyStorage): AutonomyState {
  try {
    return parseAutonomyState(storage.getItem(AUTONOMY_STORAGE_KEY));
  } catch {
    return DEFAULT_STATE;
  }
}

export function writeAutonomyState(storage: AutonomyStorage, state: AutonomyState): void {
  try {
    storage.setItem(AUTONOMY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Remembering the level is best-effort. Without it a chat opens at the
    // default level after a relaunch, as it did before.
  }
}
