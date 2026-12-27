import { describe, expect, it } from "vitest";
import { AttentionTracker } from "../../src/main/system/attention";
import type { EngineEvent } from "../../src/shared/engine-types";

const AT = 1_700_000_000_000;

function permissionRequest(sessionId: string, requestId: string): EngineEvent {
  return {
    type: "permission-request",
    sessionId,
    at: AT,
    requestId,
    permission: "shell",
    description: "Run the test suite",
  };
}

function permissionResolved(sessionId: string, requestId: string): EngineEvent {
  return { type: "permission-resolved", sessionId, at: AT, requestId, reply: "once" };
}

function stepEnd(sessionId: string): EngineEvent {
  return { type: "step-end", sessionId, at: AT, stepId: "step-1", reason: "complete" };
}

describe("AttentionTracker", () => {
  it("counts a session once however many requests it holds", () => {
    const tracker = new AttentionTracker();
    tracker.handle(permissionRequest("session-1", "request-1"));
    tracker.handle(permissionRequest("session-1", "request-2"));
    tracker.handle(permissionRequest("session-2", "request-3"));

    expect(tracker.count()).toBe(2);
    expect(tracker.sessions()).toEqual(["session-1", "session-2"]);
  });

  it("drops a session when its last request resolves", () => {
    const tracker = new AttentionTracker();
    tracker.handle(permissionRequest("session-1", "request-1"));
    tracker.handle(permissionRequest("session-1", "request-2"));

    tracker.handle(permissionResolved("session-1", "request-1"));
    expect(tracker.count()).toBe(1);

    tracker.handle(permissionResolved("session-1", "request-2"));
    expect(tracker.count()).toBe(0);
  });

  it("clears a session when the turn ends and ignores unrelated events", () => {
    const tracker = new AttentionTracker();
    tracker.handle(permissionRequest("session-1", "request-1"));
    tracker.handle({
      type: "text-delta",
      sessionId: "session-2",
      at: AT,
      delta: "working",
      messageId: "message-1",
    });
    expect(tracker.count()).toBe(1);

    tracker.handle(stepEnd("session-1"));
    expect(tracker.count()).toBe(0);
  });
});
