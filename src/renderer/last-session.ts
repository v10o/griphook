/**
 * Remember the chat the user was last in so a relaunch can reopen it.
 *
 * Pure: storage is injected, nothing here touches `window`. Callers pass
 * `window.localStorage` from the renderer.
 */
import type { EngineSession } from "../shared/engine-types";

export const LAST_SESSION_KEY = "griphook.lastSessionId";

/** The small slice of Storage this module needs, so tests can inject a fake. */
export interface SessionIdStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Read the stored id, treating missing, empty, or unreadable values as absent. */
export function readLastSession(storage: SessionIdStorage): string | null {
  let value: string | null;
  try {
    value = storage.getItem(LAST_SESSION_KEY);
  } catch {
    return null;
  }
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Persist the id. Storage failures are ignored; the next launch falls back home. */
export function writeLastSession(storage: SessionIdStorage, id: string): void {
  try {
    storage.setItem(LAST_SESSION_KEY, id);
  } catch {
    // Ignore storage failures; restoring is best-effort.
  }
}

/** Remove the stored id. Storage failures are ignored. */
export function clearLastSession(storage: SessionIdStorage): void {
  try {
    storage.removeItem(LAST_SESSION_KEY);
  } catch {
    // Ignore storage failures; the stale id is harmless without a match.
  }
}

/** Return the stored id's session if it is still in the list, else null. */
export function pickRestorableSession(
  storedId: string | null,
  sessions: readonly EngineSession[],
): EngineSession | null {
  if (storedId === null) {
    return null;
  }
  const trimmed = storedId.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return sessions.find((session) => session.id === trimmed) ?? null;
}
