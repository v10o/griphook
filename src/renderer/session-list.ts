import type { EngineSession } from "../shared/engine-types";

/** Turn state shown in words on a rail row. */
export type SessionState =
  | "approval"
  | "stopping"
  | "running"
  | "done"
  | "failed"
  | "stopped"
  | "idle";

/** Order used by the filter menu; "stopping" is transient and not offered. */
export const SESSION_STATES: readonly SessionState[] = [
  "approval",
  "running",
  "done",
  "stopped",
  "failed",
  "idle",
];

export const SESSION_STATE_LABELS: Readonly<Record<SessionState, string>> = {
  approval: "Needs approval",
  stopping: "Stopping",
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  idle: "Idle",
};

export interface SessionRow {
  readonly session: EngineSession;
  readonly state: SessionState;
}

export type SessionStatusFilter = "all" | SessionState;

export interface SessionListFilter {
  readonly status: SessionStatusFilter;
  /** Exact directory, or null for every project. */
  readonly directory: string | null;
}

export const ALL_SESSIONS: SessionListFilter = { status: "all", directory: null };

/**
 * Split the engine's list into the rail's chats and the archived ones.
 * Archived chats keep their last update time newest-first so a restore is
 * one click away in a short list.
 */
export function splitArchived(sessions: readonly EngineSession[]): {
  readonly active: EngineSession[];
  readonly archived: EngineSession[];
} {
  const active: EngineSession[] = [];
  const archived: EngineSession[] = [];
  for (const session of sessions) {
    (session.archived ? archived : active).push(session);
  }
  archived.sort((left, right) => right.updatedAt - left.updatedAt);
  return { active, archived };
}

export function filterSessionRows(
  rows: readonly SessionRow[],
  filter: SessionListFilter,
): SessionRow[] {
  return rows.filter(
    (row) =>
      (filter.status === "all" || row.state === filter.status) &&
      (filter.directory === null || row.session.directory === filter.directory),
  );
}

export function groupSessionRows(
  rows: readonly SessionRow[],
  now: number,
): { readonly label: string; readonly rows: readonly SessionRow[] }[] {
  const day = 86_400_000;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayStart = startOfToday.getTime();

  const today: SessionRow[] = [];
  const lastThree: SessionRow[] = [];
  const lastThirty: SessionRow[] = [];
  const older: SessionRow[] = [];

  for (const row of rows) {
    if (row.session.createdAt >= todayStart) {
      today.push(row);
    } else if (row.session.createdAt >= now - 3 * day) {
      lastThree.push(row);
    } else if (row.session.createdAt >= now - 30 * day) {
      lastThirty.push(row);
    } else {
      older.push(row);
    }
  }

  return [
    { label: "Today", rows: sortRows(today) },
    { label: "Last 3 days", rows: sortRows(lastThree) },
    { label: "Last 30 days", rows: sortRows(lastThirty) },
    { label: "Older", rows: sortRows(older) },
  ].filter((group) => group.rows.length > 0);
}

/** Newest first, with rows that need the user hoisted to the top of their group. */
function sortRows(rows: readonly SessionRow[]): SessionRow[] {
  return [...rows].sort((left, right) => {
    const leftNeeds = left.state === "approval" ? 1 : 0;
    const rightNeeds = right.state === "approval" ? 1 : 0;
    if (leftNeeds !== rightNeeds) {
      return rightNeeds - leftNeeds;
    }
    if (left.session.createdAt !== right.session.createdAt) {
      return right.session.createdAt - left.session.createdAt;
    }
    return left.session.id.localeCompare(right.session.id);
  });
}
