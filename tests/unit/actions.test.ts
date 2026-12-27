import { describe, expect, it, vi } from "vitest";
import { createActions } from "../../src/renderer/actions";
import type { AppBridge } from "../../src/renderer/actions";
import type { EngineEvent } from "../../src/shared/engine-types";

function fakeBridge(): {
  bridge: AppBridge;
  listSessions: ReturnType<typeof vi.fn>;
  onEvent: ReturnType<typeof vi.fn>;
  unsubscribe: ReturnType<typeof vi.fn>;
  getSettings: ReturnType<typeof vi.fn>;
} {
  const listSessions = vi.fn(async () => []);
  const unsubscribe = vi.fn();
  const onEvent = vi.fn(() => unsubscribe);
  const getSettings = vi.fn(async () => ({ version: 1, defaultCodebasePath: null }));
  const bridge = {
    projects: {},
    sessions: { listSessions, onEvent },
    settings: { get: getSettings },
    system: {},
    onboarding: {},
  } as unknown as AppBridge;
  return { bridge, listSessions, onEvent, unsubscribe, getSettings };
}

describe("createActions", () => {
  it("routes every call through the injected bridge", async () => {
    const fake = fakeBridge();
    const actions = createActions(fake.bridge);

    expect(actions.available).toBe(true);
    await expect(actions.sessions.listSessions({ directory: "/repo" })).resolves.toEqual([]);
    expect(fake.listSessions).toHaveBeenCalledWith({ directory: "/repo" });

    await expect(actions.settings.get()).resolves.toEqual({
      version: 1,
      defaultCodebasePath: null,
    });
    expect(fake.getSettings).toHaveBeenCalledTimes(1);
  });

  it("subscribes to engine events and forwards the unsubscribe", () => {
    const fake = fakeBridge();
    const actions = createActions(fake.bridge);
    const listener = vi.fn<(event: EngineEvent) => void>();

    const off = actions.subscribeToSessionEvents(listener);
    expect(fake.onEvent).toHaveBeenCalledWith(listener);

    off();
    expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("fails clearly when preload did not expose the bridge", () => {
    const actions = createActions(undefined);

    expect(actions.available).toBe(false);
    expect(() => actions.sessions.listSessions({})).toThrow(
      "The session bridge is unavailable. Restart the app.",
    );
    expect(() => actions.projects.listRecent()).toThrow(
      "The project bridge is unavailable. Restart the app.",
    );
    expect(() => actions.subscribeToSessionEvents(() => undefined)()).not.toThrow();
  });
});
