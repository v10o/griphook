import type { EngineEvent } from "../../shared/engine-types";

/**
 * Tracks which sessions are blocked on a permission request, for the OS badge.
 * Events are the only source; a turn ending clears whatever it still held.
 */
export class AttentionTracker {
  private readonly waiting = new Map<string, Set<string>>();

  handle(event: EngineEvent): void {
    switch (event.type) {
      case "permission-request": {
        const requests = this.waiting.get(event.sessionId) ?? new Set<string>();
        requests.add(event.requestId);
        this.waiting.set(event.sessionId, requests);
        return;
      }
      case "permission-resolved": {
        const requests = this.waiting.get(event.sessionId);
        if (requests === undefined) {
          return;
        }
        requests.delete(event.requestId);
        if (requests.size === 0) {
          this.waiting.delete(event.sessionId);
        }
        return;
      }
      case "step-end":
      case "error": {
        this.waiting.delete(event.sessionId);
        return;
      }
      default:
        return;
    }
  }

  /** Number of sessions waiting for the user. */
  count(): number {
    return this.waiting.size;
  }

  sessions(): string[] {
    return [...this.waiting.keys()];
  }

  clear(): void {
    this.waiting.clear();
  }
}
