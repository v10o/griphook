import { createSignal } from "solid-js";
import { createSessionStream, flushBuffers } from "./session-stream";
import type { SessionStreamState } from "./session-stream";

/**
 * Owns the per-session transcript state and the delta batching timers. The
 * reducer stays pure in `session-stream.ts`; this store holds the mutable map.
 */
export interface StreamStore {
  streamFor(sessionId: string | undefined): SessionStreamState;
  update(sessionId: string, reduce: (state: SessionStreamState) => SessionStreamState): void;
  scheduleFlush(sessionId: string): void;
  flush(sessionId: string): void;
  clearTimers(): void;
}

export function createStreamStore(): StreamStore {
  const [streams, setStreams] = createSignal<Record<string, SessionStreamState>>({});
  const timers = new Map<string, number>();
  const empty = createSessionStream();

  const streamFor = (sessionId: string | undefined): SessionStreamState => {
    if (sessionId === undefined) {
      return empty;
    }
    return streams()[sessionId] ?? empty;
  };

  const update = (
    sessionId: string,
    reduce: (state: SessionStreamState) => SessionStreamState,
  ): void => {
    setStreams((all) => {
      const current = all[sessionId] ?? createSessionStream();
      const next = reduce(current);
      return next === current ? all : { ...all, [sessionId]: next };
    });
  };

  const scheduleFlush = (sessionId: string): void => {
    if (timers.has(sessionId)) {
      return;
    }
    const timer = window.setTimeout(() => {
      timers.delete(sessionId);
      update(sessionId, flushBuffers);
    }, 10);
    timers.set(sessionId, timer);
  };

  const flush = (sessionId: string): void => {
    const timer = timers.get(sessionId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(sessionId);
    }
    update(sessionId, flushBuffers);
  };

  const clearTimers = (): void => {
    for (const timer of timers.values()) {
      window.clearTimeout(timer);
    }
    timers.clear();
  };

  return { streamFor, update, scheduleFlush, flush, clearTimers };
}
