export interface HistoryEntry {
  /** `null` is the start screen. */
  readonly sessionId: string | null;
}

export interface NavigationHistory {
  push(entry: HistoryEntry): void;
  back(): HistoryEntry | null;
  forward(): HistoryEntry | null;
  canGoBack(): boolean;
  canGoForward(): boolean;
}

/**
 * In-window back/forward over screens and sessions. Pushing after going back
 * drops the forward entries, and repeating the current entry is ignored.
 */
export function createNavigationHistory(limit = 50): NavigationHistory {
  let entries: HistoryEntry[] = [];
  let index = -1;

  return {
    push: (entry) => {
      const current = entries[index];
      if (current !== undefined && current.sessionId === entry.sessionId) {
        return;
      }
      entries = [...entries.slice(0, index + 1), entry];
      if (entries.length > limit) {
        entries = entries.slice(entries.length - limit);
      }
      index = entries.length - 1;
    },
    back: () => {
      if (index <= 0) {
        return null;
      }
      index -= 1;
      return entries[index] ?? null;
    },
    forward: () => {
      if (index >= entries.length - 1) {
        return null;
      }
      index += 1;
      return entries[index] ?? null;
    },
    canGoBack: () => index > 0,
    canGoForward: () => index < entries.length - 1,
  };
}
