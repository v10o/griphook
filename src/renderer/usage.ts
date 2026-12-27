import type { EngineTokenUsage } from "../shared/engine-types";

/**
 * Today's token usage, counted from the engine's `usage-updated` events.
 *
 * The engine reports cumulative per-session totals, and its own account
 * budgets are empty for local-only accounts, so Griphook keeps a small local
 * ledger: the first cumulative total seen for a session today becomes its
 * baseline, and everything above that counts toward today.
 */

export interface UsageStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const USAGE_STORAGE_KEY = "griphook.usageToday";

/** The meter turns amber from this share of the daily limit. */
export const USAGE_WARN_RATIO = 0.8;

export interface SessionUsage {
  /** Cumulative session total when the session was first seen today. */
  readonly baseline: number;
  /** Latest cumulative session total. */
  readonly latest: number;
}

export interface UsageLedger {
  /** Local calendar day the ledger belongs to, as `YYYY-MM-DD`. */
  readonly day: string;
  readonly sessions: Readonly<Record<string, SessionUsage>>;
}

export interface UsageEventInput {
  readonly sessionId: string;
  readonly tokens: EngineTokenUsage;
  /** When the session was created, when known. A session created today starts at zero. */
  readonly createdAt: number | null;
  readonly now: number;
}

export type UsageTone = "quiet" | "ok" | "warn";

export interface UsageMeter {
  readonly used: number;
  readonly limit: number | null;
  /** Share of the limit, rounded; can exceed 100 once the limit is passed. */
  readonly percent: number;
  /** Bar width in percent, clamped to 0–100. */
  readonly width: number;
  readonly tone: UsageTone;
  readonly label: string;
  readonly detail: string;
}

/** Cache reads and writes are reported separately and would double count. */
export function countedTokens(tokens: EngineTokenUsage): number {
  return tokens.input + tokens.output + tokens.reasoning;
}

/** Local calendar day, not UTC, so the meter resets at the user's midnight. */
export function dayKey(at: number): string {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear())}-${month}-${day}`;
}

export function emptyLedger(now: number): UsageLedger {
  return { day: dayKey(now), sessions: {} };
}

export function recordUsage(ledger: UsageLedger, input: UsageEventInput): UsageLedger {
  const day = dayKey(input.now);
  const sessions = ledger.day === day ? ledger.sessions : {};
  const total = Math.max(0, countedTokens(input.tokens));
  const previous = sessions[input.sessionId];
  if (previous !== undefined) {
    return {
      day,
      sessions: {
        ...sessions,
        [input.sessionId]: {
          baseline: previous.baseline,
          latest: Math.max(previous.latest, total),
        },
      },
    };
  }
  const startsToday = input.createdAt !== null && dayKey(input.createdAt) === day;
  return {
    day,
    sessions: { ...sessions, [input.sessionId]: { baseline: startsToday ? 0 : total, latest: total } },
  };
}

export function usageToday(ledger: UsageLedger, now: number): number {
  if (ledger.day !== dayKey(now)) {
    return 0;
  }
  let total = 0;
  for (const session of Object.values(ledger.sessions)) {
    total += Math.max(0, session.latest - session.baseline);
  }
  return total;
}

function isSessionUsage(value: unknown): value is SessionUsage {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record["baseline"] === "number" && typeof record["latest"] === "number";
}

/** Read the persisted ledger, dropping it when the stored day is not today. */
export function readUsageLedger(storage: UsageStorage, now: number): UsageLedger {
  let raw: string | null;
  try {
    raw = storage.getItem(USAGE_STORAGE_KEY);
  } catch {
    return emptyLedger(now);
  }
  if (raw === null) {
    return emptyLedger(now);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return emptyLedger(now);
    }
    const record = parsed as Record<string, unknown>;
    const stored = record["sessions"];
    if (record["day"] !== dayKey(now) || typeof stored !== "object" || stored === null) {
      return emptyLedger(now);
    }
    const sessions: Record<string, SessionUsage> = {};
    for (const [id, value] of Object.entries(stored)) {
      if (isSessionUsage(value)) {
        sessions[id] = { baseline: value.baseline, latest: value.latest };
      }
    }
    return { day: dayKey(now), sessions };
  } catch {
    return emptyLedger(now);
  }
}

export function writeUsageLedger(storage: UsageStorage, ledger: UsageLedger): void {
  try {
    storage.setItem(USAGE_STORAGE_KEY, JSON.stringify(ledger));
  } catch {
    // Storage can be unavailable; the meter keeps its in-memory count.
  }
}

/** Compact token counts for the narrow footer: 940, 12k, 1.2M. */
export function formatTokens(tokens: number): string {
  const value = Math.max(0, Math.round(tokens));
  if (value < 1_000) {
    return String(value);
  }
  if (value < 1_000_000) {
    const thousands = value / 1_000;
    return `${compact(thousands)}k`;
  }
  return `${compact(value / 1_000_000)}M`;
}

function compact(value: number): string {
  const digits = value < 10 ? 1 : 0;
  return value.toFixed(digits).replace(/\.0$/u, "");
}

export function usageMeter(used: number, limit: number | null): UsageMeter {
  const safeUsed = Math.max(0, Math.round(used));
  if (limit === null) {
    return {
      used: safeUsed,
      limit: null,
      percent: 0,
      width: 0,
      tone: "quiet",
      label: "No daily limit",
      detail: `${formatTokens(safeUsed)} tokens today`,
    };
  }
  const ratio = safeUsed / limit;
  const percent = Math.round(ratio * 100);
  const warn = ratio >= USAGE_WARN_RATIO;
  return {
    used: safeUsed,
    limit,
    percent,
    width: Math.min(100, percent),
    tone: warn ? "warn" : "ok",
    label:
      ratio > 1
        ? `Over daily limit · ${String(percent)}%`
        : `${String(percent)}% of daily limit${usageSuffix(ratio)}`,
    detail: `${formatTokens(safeUsed)} of ${formatTokens(limit)} tokens`,
  };
}

function usageSuffix(ratio: number): string {
  if (ratio >= 1) {
    return " · limit reached";
  }
  if (ratio >= USAGE_WARN_RATIO) {
    return " · near limit";
  }
  return "";
}

export type TokenLimitInput =
  | { readonly limit: number | null }
  | { readonly error: string };

/** Parse the Settings > Limits field. An empty field means no limit. */
export function parseTokenLimit(raw: string): TokenLimitInput {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { limit: null };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
    return { error: "Enter a whole number of tokens, or clear the field for no limit." };
  }
  return { limit: value };
}
