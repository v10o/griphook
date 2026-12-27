import { describe, expect, it } from "vitest";
import type { EngineEvent, EngineMessage } from "../../src/shared/engine-types";
import {
  appendUserMessage,
  applyEvent,
  beginPrompt,
  beginStop,
  clearPermission,
  createSessionStream,
  endStop,
  flushBuffers,
  LOCAL_MESSAGE_PREFIX,
  mergeHistory,
  releasePermission,
  restorePermission,
  setHistory,
} from "../../src/renderer/session-stream";
import type { SessionStreamState, StreamMessage } from "../../src/renderer/session-stream";

const AT = 1_700_000_000_000;

function textDelta(sessionId: string, delta: string, messageId?: string, at = AT): EngineEvent {
  return {
    type: "text-delta",
    sessionId,
    at,
    delta,
    ...(messageId === undefined ? {} : { messageId }),
  };
}

function reasoningDelta(
  sessionId: string,
  delta: string,
  messageId?: string,
  at = AT,
): EngineEvent {
  return {
    type: "reasoning-delta",
    sessionId,
    at,
    delta,
    ...(messageId === undefined ? {} : { messageId }),
  };
}

function toolStart(sessionId: string, toolCallId: string, at = AT): EngineEvent {
  return {
    type: "tool-start",
    sessionId,
    at,
    toolCallId,
    tool: "bash",
    input: { command: "ls" },
  };
}

function toolEnd(
  sessionId: string,
  toolCallId: string,
  status: "ok" | "error" | "cancelled",
  at = AT,
): EngineEvent {
  return {
    type: "tool-end",
    sessionId,
    at,
    toolCallId,
    tool: "bash",
    status,
    ...(status === "ok" ? { output: "done" } : { error: "stopped" }),
  };
}

function stepEnd(sessionId: string, at = AT): EngineEvent {
  return { type: "step-end", sessionId, at, stepId: "step-1", reason: "complete" };
}

function permissionRequest(sessionId: string, requestId = "req-1", at = AT): EngineEvent {
  return {
    type: "permission-request",
    sessionId,
    at,
    requestId,
    permission: "bash",
    description: "Run a command",
  };
}

function errorEvent(sessionId: string, message: string, at = AT): EngineEvent {
  return { type: "error", sessionId, at, message };
}

function assistantText(state: SessionStreamState): string {
  return state.messages
    .filter((message) => message.role === "assistant")
    .map((message) => message.text)
    .join("");
}

function message(id: string, text: string, role: "user" | "assistant" = "user"): EngineMessage {
  return {
    id,
    role,
    text,
    reasoning: "",
    tools: [],
    createdAt: AT,
  };
}

function localMessage(id: string, text: string): StreamMessage {
  return {
    id,
    role: "user",
    text,
    reasoning: "",
    tools: [],
    createdAt: AT,
  };
}

describe("session-stream", () => {
  it("keeps interleaved deltas isolated per session", () => {
    let a = createSessionStream();
    let b = createSessionStream();

    a = applyEvent(a, textDelta("a", "hello ", "m-a"));
    b = applyEvent(b, textDelta("b", "world ", "m-b"));
    a = applyEvent(a, textDelta("a", "there", "m-a"));
    a = flushBuffers(a);
    b = flushBuffers(b);

    expect(assistantText(a)).toBe("hello there");
    expect(assistantText(b)).toBe("world ");
    expect(a.messages).toHaveLength(1);
    expect(b.messages).toHaveLength(1);
    expect(a.messages[0]?.id).toBe("m-a");
    expect(b.messages[0]?.id).toBe("m-b");

    expect(a.running).toBe(true);
    expect(b.running).toBe(true);
  });

  it("batches many text and reasoning deltas into one assistant message", () => {
    let state = createSessionStream();
    state = applyEvent(state, reasoningDelta("s", "thinking ", "m-1"));
    state = applyEvent(state, reasoningDelta("s", "hard", "m-1"));
    state = applyEvent(state, textDelta("s", "hel", "m-1"));
    state = applyEvent(state, textDelta("s", "lo", "m-1"));

    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]?.text).toBe("");
    expect(state.bufferedText).toBe("hello");
    expect(state.bufferedReasoning).toBe("thinking hard");

    state = flushBuffers(state);

    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]?.id).toBe("m-1");
    expect(state.messages[0]?.text).toBe("hello");
    expect(state.messages[0]?.reasoning).toBe("thinking hard");
    expect(state.bufferedText).toBe("");
    expect(state.bufferedReasoning).toBe("");
  });

  it("ends the turn on step-end and clears the permission and assistant", () => {
    let state = createSessionStream();
    state = applyEvent(state, textDelta("s", "partial", "m-1"));
    state = applyEvent(state, permissionRequest("s"));

    expect(state.running).toBe(true);
    expect(state.pendingPermission).not.toBeNull();

    state = applyEvent(state, stepEnd("s"));

    expect(state.running).toBe(false);
    expect(state.stopping).toBe(false);
    expect(state.pendingPermission).toBeNull();
    expect(state.assistantId).toBeNull();
    expect(state.assistantSource).toBeNull();
    expect(assistantText(state)).toBe("partial");
  });

  it("stores a permission request only on its own session", () => {
    let a = createSessionStream();
    let b = createSessionStream();

    a = applyEvent(a, permissionRequest("a", "req-a"));
    b = applyEvent(b, permissionRequest("b", "req-b"));

    expect(a.pendingPermission?.requestId).toBe("req-a");
    expect(b.pendingPermission?.requestId).toBe("req-b");
    expect(a.pendingPermission?.sessionId).toBe("a");

    a = clearPermission(a);
    expect(a.pendingPermission).toBeNull();
    expect(b.pendingPermission?.requestId).toBe("req-b");
  });

  it("finalizes a late tool-end after a stop without reopening the turn", () => {
    let state = createSessionStream();
    state = beginPrompt(state);
    state = applyEvent(state, textDelta("s", "running", "m-1"));
    state = applyEvent(state, toolStart("s", "call-1"));

    expect(state.messages[0]?.tools).toHaveLength(1);
    expect(state.messages[0]?.tools[0]?.status).toBe("running");

    state = beginStop(state);

    expect(state.running).toBe(false);
    expect(state.stopping).toBe(true);
    expect(state.assistantId).toBeNull();
    expect(assistantText(state)).toBe("running");

    state = applyEvent(state, toolEnd("s", "call-1", "cancelled"));

    expect(state.running).toBe(false);
    expect(state.stopping).toBe(true);
    expect(state.messages[0]?.tools[0]?.status).toBe("cancelled");
    expect(state.messages[0]?.tools[0]?.error).toBe("stopped");

    state = endStop(state);
    expect(state.stopping).toBe(false);
  });

  it("records when a tool run started and ended", () => {
    let state = createSessionStream();
    state = beginPrompt(state);
    state = applyEvent(state, toolStart("s", "call-1", 1_000));
    expect(state.messages[0]?.tools[0]?.startedAt).toBe(1_000);

    state = applyEvent(state, toolEnd("s", "call-1", "ok", 1_450));
    expect(state.messages[0]?.tools[0]?.endedAt).toBe(1_450);
  });

  it("keeps the latest tool progress as a preview", () => {
    let state = createSessionStream();
    state = beginPrompt(state);
    state = applyEvent(state, toolStart("s", "call-1", 1_000));
    state = applyEvent(state, {
      type: "tool-progress",
      sessionId: "s",
      at: 1_100,
      toolCallId: "call-1",
      tool: "bash",
      progress: { stdout: "running tests…" },
    });

    expect(state.messages[0]?.tools[0]?.progress).toBe('{\n  "stdout": "running tests…"\n}');
  });

  it("ignores deltas that arrive while stopping", () => {
    let state = createSessionStream();
    state = beginPrompt(state);
    state = applyEvent(state, textDelta("s", "kept", "m-1"));
    state = beginStop(state);

    state = applyEvent(state, textDelta("s", "late", "m-1"));

    expect(state.bufferedText).toBe("");
    expect(assistantText(state)).toBe("kept");
  });

  it("setHistory replaces messages and drops stale buffers and assistant state", () => {
    let state = createSessionStream();
    state = applyEvent(state, textDelta("s", "stale", "m-1"));
    state = applyEvent(state, toolStart("s", "call-1"));

    expect(state.messages[0]?.text).toBe("stale");
    expect(state.assistantId).toBe("m-1");

    state = setHistory(state, [message("h-1", "old question"), message("h-2", "old answer", "assistant")]);

    expect(state.messages.map((entry) => entry.id)).toEqual(["h-1", "h-2"]);
    expect(state.bufferedText).toBe("");
    expect(state.bufferedReasoning).toBe("");
    expect(state.assistantId).toBeNull();
    expect(state.assistantSource).toBeNull();
  });

  it("mergeHistory keeps deltas that arrived while history was in flight", () => {
    let state = createSessionStream();
    state = setHistory(state, [message("h-1", "old question")]);
    state = beginPrompt(state);
    state = applyEvent(state, textDelta("s", "live answer", "m-live"));

    state = mergeHistory(state, [message("h-1", "old question")]);

    expect(state.messages.map((entry) => entry.id)).toEqual(["h-1", "m-live"]);
    expect(assistantText(state)).toBe("live answer");
    expect(state.assistantId).toBe("m-live");

    state = applyEvent(state, textDelta("s", " continued", "m-live"));
    state = flushBuffers(state);

    expect(assistantText(state)).toBe("live answer continued");
    expect(state.messages).toHaveLength(2);
  });

  it("records an error, ends the run, and keeps prior messages", () => {
    let state = appendUserMessage(createSessionStream(), localMessage("u-1", "hi"));
    state = beginPrompt(state);
    state = applyEvent(state, textDelta("s", "partial answer", "m-1"));

    state = applyEvent(state, errorEvent("s", "engine exploded"));

    expect(state.running).toBe(false);
    expect(state.error).toBe("engine exploded");
    expect(state.assistantId).toBeNull();
    expect(state.pendingPermission).toBeNull();
    expect(state.messages).toHaveLength(2);
    expect(assistantText(state)).toBe("partial answer");

    state = beginPrompt(state);
    expect(state.running).toBe(true);
    expect(state.error).toBeNull();
  });

  it("appends user messages without disturbing the stream", () => {
    let state = createSessionStream();
    state = applyEvent(state, textDelta("s", "answer", "m-1"));
    state = appendUserMessage(state, localMessage("u-2", "next question"));

    expect(state.messages.map((entry) => entry.id)).toEqual(["m-1", "u-2"]);
    expect(state.assistantId).toBe("m-1");
  });

  it("leaves the transcript and turn state alone for engine bookkeeping events", () => {
    let state = createSessionStream();
    state = applyEvent(state, textDelta("s", "keep me", "m-1"));
    state = flushBuffers(state);

    const bookkeeping: EngineEvent[] = [
      {
        type: "usage-updated",
        sessionId: "s",
        at: AT,
        cost: 0.02,
        tokens: { input: 1, output: 2, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      },
      { type: "model-selected", sessionId: "s", at: AT, model: "p/m", previous: null },
      { type: "session-updated", sessionId: "s", at: AT, title: "Renamed" },
      { type: "inbox-changed", sessionId: "s", at: AT, inboxId: "i-1", delivery: "queue" },
      {
        type: "permission-resolved",
        sessionId: "s",
        at: AT,
        requestId: "req-1",
        reply: "always",
      },
      {
        type: "retry-scheduled",
        sessionId: "s",
        at: AT,
        attempt: 1,
        scheduledAt: AT + 1_000,
        message: "rate limited",
      },
      {
        type: "compaction",
        sessionId: "s",
        at: AT,
        state: "started",
        reason: "manual",
      },
    ];

    const messages = state.messages;
    const running = state.running;
    for (const event of bookkeeping) {
      state = applyEvent(state, event);
      expect(state.messages).toBe(messages);
      expect(state.assistantId).toBe("m-1");
      expect(state.running).toBe(running);
      expect(state.error).toBeNull();
    }
    expect(assistantText(state)).toBe("keep me");
  });

  it("queues a second request behind the one shown and shows it next", () => {
    let state = createSessionStream();
    state = applyEvent(state, permissionRequest("s", "req-a"));
    state = applyEvent(state, permissionRequest("s", "req-b", AT + 1));

    expect(state.pendingPermission?.requestId).toBe("req-a");
    expect(state.queuedPermissions.map((request) => request.requestId)).toEqual(["req-b"]);

    state = clearPermission(state);
    expect(state.pendingPermission?.requestId).toBe("req-b");
    expect(state.queuedPermissions).toEqual([]);

    state = clearPermission(state);
    expect(state.pendingPermission).toBeNull();
    expect(clearPermission(state)).toBe(state);
  });

  it("keeps one copy of a request delivered more than once", () => {
    let state = createSessionStream();
    state = applyEvent(state, permissionRequest("s", "req-a"));
    state = applyEvent(state, permissionRequest("s", "req-b"));
    const again = permissionRequest("s", "req-a");

    expect(applyEvent(state, again)).toBe(state);
    state = applyEvent(state, again);
    expect(state.pendingPermission?.requestId).toBe("req-a");
    expect(state.queuedPermissions.map((request) => request.requestId)).toEqual(["req-b"]);
  });

  it("drops a resolved request from the slot or from the queue", () => {
    const resolved: EngineEvent = {
      type: "permission-resolved",
      sessionId: "s",
      at: AT,
      requestId: "req-b",
      reply: "once",
    };
    let queued = createSessionStream();
    queued = applyEvent(queued, permissionRequest("s", "req-a"));
    queued = applyEvent(queued, permissionRequest("s", "req-b"));
    queued = applyEvent(queued, resolved);
    expect(queued.pendingPermission?.requestId).toBe("req-a");
    expect(queued.queuedPermissions).toEqual([]);

    let shown = createSessionStream();
    shown = applyEvent(shown, permissionRequest("s", "req-a"));
    shown = applyEvent(shown, permissionRequest("s", "req-b"));
    const shownResolved: EngineEvent = { ...resolved, requestId: "req-a" };
    shown = applyEvent(shown, shownResolved);
    expect(shown.pendingPermission?.requestId).toBe("req-b");
    expect(shown.queuedPermissions).toEqual([]);

    expect(releasePermission(shown, "not-held")).toBe(shown);
  });

  it("forgets every waiting request when the turn ends or is stopped", () => {
    for (const reason of ["complete", "cancelled", "error"] as const) {
      let state = createSessionStream();
      state = applyEvent(state, permissionRequest("s", "req-a"));
      state = applyEvent(state, permissionRequest("s", "req-b"));
      state = applyEvent(state, { type: "step-end", sessionId: "s", at: AT, stepId: "step-1", reason });
      expect(state.pendingPermission).toBeNull();
      expect(state.queuedPermissions).toEqual([]);
    }

    let stopped = createSessionStream();
    stopped = applyEvent(stopped, permissionRequest("s", "req-a"));
    stopped = applyEvent(stopped, permissionRequest("s", "req-b"));
    stopped = beginStop(stopped);
    expect(stopped.pendingPermission).toBeNull();
    expect(stopped.queuedPermissions).toEqual([]);

    let failed = createSessionStream();
    failed = applyEvent(failed, permissionRequest("s", "req-a"));
    failed = applyEvent(failed, permissionRequest("s", "req-b"));
    failed = applyEvent(failed, errorEvent("s", "engine stopped"));
    expect(failed.pendingPermission).toBeNull();
    expect(failed.queuedPermissions).toEqual([]);
  });

  it("puts a failed reply back without losing the request shown meanwhile", () => {
    let state = createSessionStream();
    state = applyEvent(state, permissionRequest("s", "req-a"));
    const first = state.pendingPermission;
    if (first === null) {
      throw new Error("expected a shown permission");
    }

    state = clearPermission(state);
    state = applyEvent(state, permissionRequest("s", "req-c"));
    state = restorePermission(state, first);

    expect(state.pendingPermission?.requestId).toBe("req-a");
    expect(state.queuedPermissions.map((request) => request.requestId)).toEqual(["req-c"]);
    expect(restorePermission(state, first)).toBe(state);

    const empty = restorePermission(createSessionStream(), first);
    expect(empty.pendingPermission?.requestId).toBe("req-a");
  });

  it("mergeHistory drops the renderer's own copy of a prompt the engine stored", () => {
    let state = appendUserMessage(
      createSessionStream(),
      localMessage(`${LOCAL_MESSAGE_PREFIX}1`, "review this"),
    );
    state = applyEvent(state, textDelta("s", "on it", "m-a"));

    state = mergeHistory(state, [message("m-u", "review this"), message("m-a", "on it", "assistant")]);

    expect(state.messages.map((entry) => entry.id)).toEqual(["m-u", "m-a"]);
  });

  it("mergeHistory keeps a prompt the engine has not stored yet", () => {
    let state = appendUserMessage(
      createSessionStream(),
      localMessage(`${LOCAL_MESSAGE_PREFIX}1`, "review this"),
    );
    state = beginPrompt(state);

    const merged = mergeHistory(state, [message("m-old", "earlier question")]);

    expect(merged.messages.map((entry) => entry.id)).toEqual(["m-old", `${LOCAL_MESSAGE_PREFIX}1`]);
  });

  it("mergeHistory keeps what arrived while the history request was in flight", () => {
    const snapshot = {
      ...message("m-a", "Hello wor", "assistant"),
      tools: [
        {
          toolCallId: "call-1",
          tool: "bash",
          input: { command: "ls" },
          status: "running" as const,
          output: null,
          error: null,
        },
      ],
    };
    let state = setHistory(createSessionStream(), [message("m-u", "hi")]);
    state = beginPrompt(state);
    state = applyEvent(state, textDelta("s", "Hello wor", "m-a"));
    state = applyEvent(state, textDelta("s", "ld", "m-a", AT + 1));
    state = applyEvent(state, toolStart("s", "call-1"));
    state = applyEvent(state, toolEnd("s", "call-1", "ok", 1_450));
    state = flushBuffers(state);

    const merged = flushBuffers(
      applyEvent(
        mergeHistory(state, [message("m-u", "hi"), snapshot]),
        textDelta("s", "!", "m-a", AT + 2),
      ),
    );

    expect(assistantText(merged)).toBe("Hello world!");
    const tool = merged.messages.find((entry) => entry.id === "m-a")?.tools[0];
    expect(tool?.status).toBe("ok");
    expect(merged.assistantId).toBe("m-a");
  });

  it("mergeHistory takes the snapshot's state when the live copy is behind", () => {
    const snapshot = {
      ...message("m-a", "Hello world", "assistant"),
      tools: [
        {
          toolCallId: "call-1",
          tool: "bash",
          input: { command: "ls" },
          status: "ok" as const,
          output: "listed",
          error: null,
        },
      ],
    };
    let state = setHistory(createSessionStream(), [message("m-u", "hi")]);
    state = beginPrompt(state);
    state = applyEvent(state, textDelta("s", "", "m-a"));
    state = applyEvent(state, toolStart("s", "call-2"));

    const merged = mergeHistory(state, [snapshot]);

    expect(merged.messages[0]?.text).toBe("Hello world");
    expect(merged.messages[0]?.tools.map((tool) => [tool.toolCallId, tool.status, tool.output])).toEqual([
      ["call-1", "ok", "listed"],
      ["call-2", "running", null],
    ]);
  });

  it("keeps the turn and its permission when an error does not end the turn", () => {
    let state = applyEvent(createSessionStream(), permissionRequest("s"));
    state = applyEvent(state, textDelta("s", "partial", "m-1"));
    state = flushBuffers(state);

    const disconnect: EngineEvent = {
      type: "error",
      sessionId: "s",
      at: AT,
      message: "event stream disconnected",
      endsTurn: false,
    };
    state = applyEvent(state, disconnect);

    expect(state.running).toBe(true);
    expect(state.error).toBe("event stream disconnected");
    expect(state.pendingPermission?.requestId).toBe("req-1");
    expect(state.assistantId).toBe("m-1");
    expect(state.messages).toHaveLength(1);
  });
});
