import { describe, expect, it } from "vitest";
import type { EngineSession } from "../../src/shared/engine-types";
import {
  clearLastSession,
  LAST_SESSION_KEY,
  pickRestorableSession,
  readLastSession,
  writeLastSession,
} from "../../src/renderer/last-session";
import type { SessionIdStorage } from "../../src/renderer/last-session";

class FakeStorage implements SessionIdStorage {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function session(id: string, directory = "/tmp/codebase"): EngineSession {
  return {
    id,
    projectID: "project-1",
    directory,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    title: null,
    archived: false,
    busySince: null,
    outcome: null,
    model: null,
    agent: null,
  };
}

const SESSIONS: readonly EngineSession[] = [session("session-a"), session("session-b")];

describe("last-session", () => {
  it("writes and reads a session id", () => {
    const storage = new FakeStorage();

    writeLastSession(storage, "session-a");

    expect(storage.values.get(LAST_SESSION_KEY)).toBe("session-a");
    expect(readLastSession(storage)).toBe("session-a");
  });

  it("returns null when nothing is stored", () => {
    expect(readLastSession(new FakeStorage())).toBeNull();
  });

  it("treats an empty or whitespace value as absent", () => {
    const storage = new FakeStorage();

    storage.setItem(LAST_SESSION_KEY, "");
    expect(readLastSession(storage)).toBeNull();

    storage.setItem(LAST_SESSION_KEY, "   ");
    expect(readLastSession(storage)).toBeNull();
  });

  it("tolerates a corrupt value by returning null from the picker", () => {
    const storage = new FakeStorage();
    storage.setItem(LAST_SESSION_KEY, "%%not-a-session%%");

    expect(readLastSession(storage)).toBe("%%not-a-session%%");
    expect(pickRestorableSession(readLastSession(storage), SESSIONS)).toBeNull();
  });

  it("returns the matching session for a stored id", () => {
    expect(pickRestorableSession("session-b", SESSIONS)?.id).toBe("session-b");
  });

  it("returns null for a stale id or no id", () => {
    expect(pickRestorableSession("session-gone", SESSIONS)).toBeNull();
    expect(pickRestorableSession(null, SESSIONS)).toBeNull();
    expect(pickRestorableSession("   ", SESSIONS)).toBeNull();
  });

  it("clears a stored id", () => {
    const storage = new FakeStorage();
    writeLastSession(storage, "session-a");

    clearLastSession(storage);

    expect(readLastSession(storage)).toBeNull();
    expect(storage.values.has(LAST_SESSION_KEY)).toBe(false);
  });

  it("does not throw when storage operations fail", () => {
    const storage: SessionIdStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };

    expect(readLastSession(storage)).toBeNull();
    expect(() => writeLastSession(storage, "session-a")).not.toThrow();
    expect(() => clearLastSession(storage)).not.toThrow();
  });
});
