/**
 * Pure streaming state for a single chat session.
 *
 * This module intentionally has no Solid, DOM, Electron, or window dependency:
 * the renderer keeps one `SessionStreamState` per session id and folds engine
 * events into it. Nothing here is session-global, so background sessions keep
 * their own buffers and messages.
 */
import type {
  EngineEvent,
  EngineMessage,
  EngineToolRun,
  PermissionRequestEvent,
} from "../shared/engine-types";

export interface DisplayMessage extends EngineMessage {
  readonly delivery?: "steer" | "queue";
}

export type StreamMessage = DisplayMessage;

export interface SessionStreamState {
  readonly messages: readonly StreamMessage[];
  readonly running: boolean;
  readonly stopping: boolean;
  readonly pendingPermission: PermissionRequestEvent | null;
  /**
   * Requests waiting behind the one shown. The engine can ask several
   * permissions in one step; the head is the dialog and these follow it.
   */
  readonly queuedPermissions: readonly PermissionRequestEvent[];
  readonly bufferedText: string;
  readonly bufferedReasoning: string;
  readonly assistantId: string | null;
  readonly assistantSource: string | null;
  readonly error: string | null;
}

export function createSessionStream(): SessionStreamState {
  return {
    messages: [],
    running: false,
    stopping: false,
    pendingPermission: null,
    queuedPermissions: [],
    bufferedText: "",
    bufferedReasoning: "",
    assistantId: null,
    assistantSource: null,
    error: null,
  };
}

function copyMessage(message: StreamMessage): StreamMessage {
  return {
    ...message,
    tools: message.tools.map((tool) => ({ ...tool })),
  };
}

function copyHistory(messages: readonly EngineMessage[]): StreamMessage[] {
  return messages.map((message) => ({
    ...message,
    tools: message.tools.map((tool) => ({ ...tool })),
  }));
}

/** Replace the message list with a fresh history snapshot and drop live state. */
export function setHistory(
  state: SessionStreamState,
  messages: readonly EngineMessage[],
): SessionStreamState {
  return {
    ...state,
    messages: copyHistory(messages),
    bufferedText: "",
    bufferedReasoning: "",
    assistantId: null,
    assistantSource: null,
  };
}

/** Prefix of the renderer-made id a sent prompt gets before the engine answers. */
export const LOCAL_MESSAGE_PREFIX = "local-";

/**
 * The fuller of two append-only strings, such as streamed text. When neither
 * extends the other they disagree; the live copy then wins.
 */
function latestText(live: string, snapshot: string): string {
  if (snapshot.startsWith(live)) {
    return snapshot;
  }
  return live;
}

/**
 * The further along of two copies of one tool call. A finished call beats a
 * running one; a copy with output beats one without.
 */
function latestTool(live: EngineToolRun, snapshot: EngineToolRun): EngineToolRun {
  const liveDone = live.status !== "running";
  const snapshotDone = snapshot.status !== "running";
  const chosen = liveDone || !snapshotDone ? live : snapshot;
  if (chosen.output !== null) {
    return chosen;
  }
  const other = chosen === live ? snapshot : live;
  return other.output === null ? chosen : { ...chosen, output: other.output };
}

/**
 * Merge the live copy of a message with its snapshot. The live copy holds
 * everything folded since the app subscribed; the snapshot was taken while the
 * history request was in flight, so either can hold the later state.
 */
function mergeMessage(live: StreamMessage, snapshot: EngineMessage): StreamMessage {
  const tools = snapshot.tools.map((tool) => {
    const liveTool = live.tools.find((candidate) => candidate.toolCallId === tool.toolCallId);
    return liveTool === undefined ? { ...tool } : { ...latestTool(liveTool, tool) };
  });
  for (const tool of live.tools) {
    if (!snapshot.tools.some((candidate) => candidate.toolCallId === tool.toolCallId)) {
      tools.push({ ...tool });
    }
  }
  return {
    ...snapshot,
    text: latestText(live.text, snapshot.text),
    reasoning: latestText(live.reasoning, snapshot.reasoning),
    tools,
  };
}

/**
 * Merge a history snapshot without losing events that arrived while the
 * snapshot was in flight. Live messages the snapshot does not know about are
 * kept, a message the snapshot also holds takes the fuller state of the two,
 * and a running assistant stays attached so later deltas keep folding into
 * the same bubble.
 *
 * A prompt the renderer added itself is dropped when the snapshot holds a
 * user message with the same text: that is the engine's own copy of it.
 */
export function mergeHistory(
  state: SessionStreamState,
  messages: readonly EngineMessage[],
): SessionStreamState {
  const flushed = flushBuffers(state);
  const liveById = new Map(flushed.messages.map((message) => [message.id, message]));
  const known = new Set(messages.map((message) => message.id));
  const snapshotPrompts = new Set(
    messages.filter((message) => message.role === "user").map((message) => message.text),
  );
  const merged: StreamMessage[] = messages.map((message) => {
    const live = liveById.get(message.id);
    return live === undefined ? copyMessage(message) : mergeMessage(live, message);
  });
  for (const message of flushed.messages) {
    if (known.has(message.id)) {
      continue;
    }
    const storedPrompt =
      message.role === "user" &&
      message.id.startsWith(LOCAL_MESSAGE_PREFIX) &&
      snapshotPrompts.has(message.text);
    if (!storedPrompt) {
      merged.push(copyMessage(message));
    }
  }
  const keepAssistant =
    flushed.running &&
    flushed.assistantId !== null &&
    merged.some((message) => message.id === flushed.assistantId);
  return {
    ...flushed,
    messages: merged,
    bufferedText: "",
    bufferedReasoning: "",
    assistantId: keepAssistant ? flushed.assistantId : null,
    assistantSource: keepAssistant ? flushed.assistantSource : null,
  };
}

export function appendUserMessage(
  state: SessionStreamState,
  message: StreamMessage,
): SessionStreamState {
  return { ...state, messages: [...state.messages, message] };
}

function assistantMessage(id: string, at: number): StreamMessage {
  return {
    id,
    role: "assistant",
    text: "",
    reasoning: "",
    tools: [],
    createdAt: at,
  };
}

/**
 * Pick the assistant message the next delta belongs to, creating a bubble when
 * no compatible one is active. A history message with the same id is reused
 * instead of duplicated.
 */
function ensureAssistant(
  state: SessionStreamState,
  sourceId: string | undefined,
  at: number,
): SessionStreamState {
  if (
    state.assistantId !== null &&
    (sourceId === undefined || state.assistantSource === null || state.assistantSource === sourceId)
  ) {
    return state;
  }

  const flushed = flushBuffers(state);
  const id = sourceId ?? `assistant-${String(at)}-${String(flushed.messages.length)}`;
  const source = sourceId ?? null;
  const exists = flushed.messages.some((message) => message.id === id);
  return {
    ...flushed,
    assistantId: id,
    assistantSource: source,
    messages: exists ? flushed.messages : [...flushed.messages, assistantMessage(id, at)],
  };
}

/** Fold pending text/reasoning buffers into the active assistant message. */
export function flushBuffers(state: SessionStreamState): SessionStreamState {
  if (state.bufferedText.length === 0 && state.bufferedReasoning.length === 0) {
    return state;
  }
  const text = state.bufferedText;
  const reasoning = state.bufferedReasoning;
  if (state.assistantId === null) {
    return { ...state, bufferedText: "", bufferedReasoning: "" };
  }
  const id = state.assistantId;
  return {
    ...state,
    bufferedText: "",
    bufferedReasoning: "",
    messages: state.messages.map((message) =>
      message.id === id
        ? {
            ...message,
            text: message.text + text,
            reasoning: message.reasoning + reasoning,
          }
        : message,
    ),
  };
}

function prettyValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Apply one engine event to this session's state. The caller keys states by
 * `event.sessionId`, so the reducer itself does not look at the id.
 */
export function applyEvent(state: SessionStreamState, event: EngineEvent): SessionStreamState {
  if (
    state.stopping &&
    event.type !== "step-end" &&
    event.type !== "error" &&
    event.type !== "tool-end"
  ) {
    return state;
  }

  switch (event.type) {
    case "text-delta": {
      const started = !state.running;
      const next = ensureAssistant(state, event.messageId, event.at);
      return {
        ...next,
        running: true,
        error: started ? null : next.error,
        bufferedText: next.bufferedText + event.delta,
      };
    }
    case "reasoning-delta": {
      const started = !state.running;
      const next = ensureAssistant(state, event.messageId, event.at);
      return {
        ...next,
        running: true,
        error: started ? null : next.error,
        bufferedReasoning: next.bufferedReasoning + event.delta,
      };
    }
    case "tool-start": {
      const started = !state.running;
      const ensured = ensureAssistant(state, undefined, event.at);
      const next = flushBuffers(ensured);
      const withRun: SessionStreamState = {
        ...next,
        running: true,
        error: started ? null : next.error,
      };
      const id = withRun.assistantId;
      if (id === null) {
        return withRun;
      }
      const tool: EngineToolRun = {
        toolCallId: event.toolCallId,
        tool: event.tool,
        input: event.input,
        status: "running",
        output: null,
        error: null,
        startedAt: event.at,
      };
      return {
        ...withRun,
        messages: withRun.messages.map((message) =>
          message.id === id ? { ...message, tools: [...message.tools, tool] } : message,
        ),
      };
    }
    case "tool-end":
      return {
        ...state,
        messages: state.messages.map((message) => ({
          ...message,
          tools: message.tools.map((tool) =>
            tool.toolCallId === event.toolCallId
              ? {
                  ...tool,
                  status: event.status,
                  output: event.output === undefined ? null : prettyValue(event.output),
                  error: event.error ?? null,
                  endedAt: event.at,
                }
              : tool,
          ),
        })),
      };
    case "tool-progress":
      return {
        ...state,
        messages: state.messages.map((message) => ({
          ...message,
          tools: message.tools.map((tool) =>
            tool.toolCallId === event.toolCallId
              ? { ...tool, progress: prettyValue(event.progress) }
              : tool,
          ),
        })),
      };
    case "permission-request":
      return queuePermission(state, event);
    case "step-end": {
      const next = flushBuffers(state);
      return {
        ...next,
        running: false,
        stopping: false,
        pendingPermission: null,
        queuedPermissions: [],
        assistantId: null,
        assistantSource: null,
      };
    }
    case "permission-resolved":
      // The engine answered this request from elsewhere, or dropped it; the
      // dialog must not keep offering it.
      return releasePermission(state, event.requestId);
    // Forms are session UI state, not conversation messages. The other
    // events here are engine bookkeeping; none changes the transcript.
    case "form-request":
    case "form-resolved":
    case "usage-updated":
    case "model-selected":
    case "session-updated":
    case "inbox-changed":
    case "retry-scheduled":
    case "compaction":
      // Forms are session UI state, not conversation messages.
      return state;
    case "error": {
      const next = flushBuffers(state);
      if (event.endsTurn === false) {
        // The turn is still live: keep running, and keep any permission wait.
        return next.error === event.message ? next : { ...next, error: event.message };
      }
      return {
        ...next,
        running: false,
        stopping: false,
        pendingPermission: null,
        queuedPermissions: [],
        error: event.message,
        assistantId: null,
        assistantSource: null,
      };
    }
  }
}

/** Start a new turn for the session. */
export function beginPrompt(state: SessionStreamState): SessionStreamState {
  return { ...state, running: true, error: null };
}

/** Fold buffers, end the run, and wait for the engine to acknowledge the stop. */
export function beginStop(state: SessionStreamState): SessionStreamState {
  const next = flushBuffers(state);
  return {
    ...next,
    running: false,
    stopping: true,
    pendingPermission: null,
    queuedPermissions: [],
    error: null,
    assistantId: null,
    assistantSource: null,
  };
}

export function endStop(state: SessionStreamState): SessionStreamState {
  return state.stopping ? { ...state, stopping: false } : state;
}

/**
 * Hold a new request. The first one takes the dialog slot; later ones wait
 * behind it. A request already held, shown or queued, is kept as it is.
 */
export function queuePermission(
  state: SessionStreamState,
  event: PermissionRequestEvent,
): SessionStreamState {
  const held = [state.pendingPermission, ...state.queuedPermissions].some(
    (request) => request?.requestId === event.requestId,
  );
  if (held) {
    return state;
  }
  if (state.pendingPermission === null) {
    return { ...state, pendingPermission: event };
  }
  return { ...state, queuedPermissions: [...state.queuedPermissions, event] };
}

/**
 * Drop one request by id. When the shown request goes, the first queued one
 * takes its place.
 */
export function releasePermission(
  state: SessionStreamState,
  requestId: string,
): SessionStreamState {
  if (state.pendingPermission?.requestId === requestId) {
    const [next, ...rest] = state.queuedPermissions;
    return {
      ...state,
      pendingPermission: next ?? null,
      queuedPermissions: rest,
    };
  }
  if (state.queuedPermissions.some((request) => request.requestId === requestId)) {
    return {
      ...state,
      queuedPermissions: state.queuedPermissions.filter(
        (request) => request.requestId !== requestId,
      ),
    };
  }
  return state;
}

/** Hide the shown request; the first queued one, if any, takes its place. */
export function clearPermission(state: SessionStreamState): SessionStreamState {
  return state.pendingPermission === null
    ? state
    : releasePermission(state, state.pendingPermission.requestId);
}

/**
 * Put a request back after its reply failed. If another request was shown in
 * the meantime, it returns to the front of the queue.
 */
export function restorePermission(
  state: SessionStreamState,
  event: PermissionRequestEvent,
): SessionStreamState {
  const shown = state.pendingPermission;
  if (shown === null) {
    return { ...state, pendingPermission: event };
  }
  if (shown.requestId === event.requestId) {
    return state;
  }
  return {
    ...state,
    pendingPermission: event,
    queuedPermissions: [shown, ...state.queuedPermissions],
  };
}
