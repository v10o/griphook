import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import type { Engine } from "../engine";
import { FANOUT_PLAN_MARKER, fakeLeadPlanText } from "../../fanout/plan";
import type {
  CreateSessionOptions,
  EngineCommand,
  EngineContextUsage,
  EngineEvent,
  EngineEventStream,
  EngineFileDiff,
  EngineForm,
  EngineHandle,
  EngineInboxItem,
  EngineMessage,
  EngineModel,
  EnginePendingPermission,
  EnginePermissionRule,
  EngineRevert,
  EngineSession,
  EngineSessionExport,
  EngineSkill,
  EngineTokenUsage,
  EngineToolRun,
  EngineUsageLimits,
  EngineVcsFile,
  FormAnswers,
  PermissionReply,
  PromptInput,
  SavedPermissionPatch,
  SessionListOptions,
  UpdateSessionInput,
  WorktreeCreateOptions,
} from "../../../shared/engine-types";
import type {
  TerminalEnsureInput,
  TerminalEvent,
  TerminalSessionInfo,
} from "../../../shared/terminal-types";

function normalizeModelRef(value: string): string {
  const trimmed = value.trim();
  const separator = trimmed.indexOf("/");
  if (separator <= 0 || separator === trimmed.length - 1) {
    throw new TypeError(`invalid model reference "${value}" (expected providerID/modelID)`);
  }
  return `${trimmed.slice(0, separator)}/${trimmed.slice(separator + 1)}`;
}

class InMemoryEventStream implements EngineEventStream {
  private readonly listeners = new Set<(event: EngineEvent) => void>();

  subscribe(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: EngineEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  close(): void {
    this.listeners.clear();
  }
}

interface ActiveTurn {
  readonly requestId: string;
  readonly toolCallId: string;
  readonly stepId: string;
  /** Shell command this turn asks permission for. */
  readonly command: string;
  toolStarted: boolean;
}

interface SessionState {
  session: EngineSession;
  readonly stream: InMemoryEventStream;
  active: ActiveTurn | null;
  running: boolean;
  /** Plan carried by the current turn's `todowrite` run, recorded in history. */
  planTool: EngineToolRun | null;
  /** Cumulative tokens for the session, as the real engine reports them. */
  tokens: EngineTokenUsage;
  /** History length at the last compaction, and how many ran. */
  compactedUpTo: number;
  compactions: number;
  /** Tokens the conversation occupies, reset by a compaction. */
  contextTokens: number;
}

interface PendingForm {
  readonly form: EngineForm;
  readonly state: SessionState;
  readonly stepId: string;
  readonly toolCallId: string;
}

/**
 * Deterministic engine double for adapter-level tests and, later, UI
 * storybook/dev harnesses. It is main-process code; the renderer still reaches
 * the engine only through the adapter boundary.
 *
 * The scripted turn is:
 *   tool-start/tool-end (todowrite plan) -> reasoning-delta -> text-delta
 *   -> tool-start -> permission-request -> tool-end -> text-delta -> step-end
 *
 * A rejected permission ends the turn as cancelled. With
 * GRIPHOOK_FAKE_QUESTION=1 an approved permission instead asks a question form,
 * and the turn ends when the form is answered or cancelled.
 *
 * GRIPHOOK_FAKE_CONTEXT_LIMIT sets the context window the fake engine reports
 * (default 200000), so a few turns can drive the context meter to its warning
 * threshold without a real provider.
 * GRIPHOOK_FAKE_NO_MODELS=1 reports no discovered models, which exercises the
 * "no connected provider" composer state.
 */
export class InMemoryEngine implements Engine {
  private readonly sessions = new Map<string, SessionState>();
  private readonly histories = new Map<string, EngineMessage[]>();
  private readonly diffs = new Map<string, EngineFileDiff[]>();
  private readonly reverted = new Map<string, EngineFileDiff[]>();
  private readonly savedPermissions: EnginePermissionRule[] = [];
  private readonly forms = new Map<string, PendingForm>();
  private readonly inbox = new Map<string, EngineInboxItem[]>();
  private readonly worktrees = new Map<string, string[]>();
  private readonly terminals = new Map<
    string,
    {
      id: string;
      directory: string;
      title: string;
      buffer: string;
      line: string;
      cols: number;
      rows: number;
      closed: boolean;
    }
  >();
  private readonly terminalListeners = new Set<(event: TerminalEvent) => void>();
  private handle: EngineHandle | null = null;
  private nextEngine = 0;
  private nextSession = 0;
  private nextRequest = 0;
  private nextTool = 0;
  private nextStep = 0;
  private nextMessage = 0;
  private nextRule = 0;
  private nextForm = 0;
  private nextWorktree = 0;
  private nextTerminal = 0;

  async startEngine(directory: string): Promise<EngineHandle> {
    if (this.handle !== null) {
      throw new Error("engine is already running");
    }
    if (directory.trim().length === 0) {
      throw new Error("directory is required");
    }

    this.handle = {
      id: `engine-${String(++this.nextEngine)}`,
      directory,
      startedAt: Date.now(),
      version: "fake-0.0.0",
    };
    return this.handle;
  }

  async stopEngine(handle: EngineHandle): Promise<void> {
    if (this.handle === null) {
      throw new Error("engine is not running");
    }
    if (this.handle.id !== handle.id) {
      throw new Error(`engine handle mismatch: ${handle.id}`);
    }

    for (const state of this.sessions.values()) {
      state.stream.close();
    }
    this.sessions.clear();
    this.handle = null;
  }

  async createSession(directory: string, opts?: CreateSessionOptions): Promise<EngineSession> {
    this.requireHandle();
    if (directory.trim().length === 0) {
      throw new Error("directory is required");
    }

    const session: EngineSession = {
      id: `session-${String(++this.nextSession)}`,
      projectID: "fake-project",
      directory,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      title: opts?.title ?? null,
      archived: false,
      busySince: null,
      outcome: null,
      model: normalizeModelRef(opts?.model ?? "fake-provider/fake-model"),
      agent: opts?.agent ?? "build",
    };

    this.sessions.set(session.id, {
      session,
      stream: new InMemoryEventStream(),
      active: null,
      running: false,
      planTool: null,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      compactedUpTo: 0,
      compactions: 0,
      contextTokens: 0,
    });
    this.histories.set(session.id, []);
    this.diffs.set(session.id, []);
    this.inbox.set(session.id, []);

    return session;
  }

  async moveSession(sessionId: string, directory: string): Promise<void> {
    this.requireHandle();
    const target = directory.trim();
    if (target.length === 0) {
      throw new Error("directory is required");
    }
    const state = this.requireSession(sessionId);
    state.session = { ...state.session, directory: target, updatedAt: Date.now() };
  }

  async sendPrompt(sessionId: string, input: PromptInput): Promise<void> {
    if (process.env["GRIPHOOK_FAKE_FAIL_PROMPT"] === "1") {
      throw new Error("The engine is unreachable (simulated failure).");
    }
    const state = this.requireSession(sessionId);

    if (state.running) {
      if (input.delivery === "steer" || input.delivery === "queue") {
        const id = input.id ?? `message-${String(++this.nextMessage)}`;
        const createdAt = Date.now();
        this.inbox.set(sessionId, [
          ...(this.inbox.get(sessionId) ?? []),
          {
            id,
            type: "user",
            delivery: input.delivery,
            text: input.text,
            createdAt,
          },
        ]);
        this.emit(state, {
          type: "inbox-changed",
          sessionId,
          at: createdAt,
          inboxId: id,
          delivery: input.delivery,
          kind: "enqueued",
        });
        return;
      }
      throw new Error(`session ${sessionId} already has a prompt in flight`);
    }
    if (input.text.trim().length === 0) {
      throw new Error("prompt text is required");
    }

    if (input.text.includes(FANOUT_PLAN_MARKER)) {
      this.startPlanningTurn(state, sessionId, input);
      return;
    }

    const active: ActiveTurn = {
      requestId: `request-${String(++this.nextRequest)}`,
      toolCallId: `tool-${String(++this.nextTool)}`,
      stepId: `step-${String(++this.nextStep)}`,
      command: process.env["GRIPHOOK_FAKE_PERMISSION"] ?? "pnpm test",
      toolStarted: false,
    };

    state.active = active;
    state.running = true;
    state.session = { ...state.session, busySince: Date.now(), updatedAt: Date.now() };
    this.histories.get(sessionId)?.push({
      id: input.id ?? `message-${String(++this.nextMessage)}`,
      role: "user",
      text: input.text,
      reasoning: "",
      tools: [],
      createdAt: Date.now(),
    });

    queueMicrotask(() => {
      if (state.active !== active || !state.running) {
        return;
      }

      const planSteps = [
        { content: "Inspect the repository", status: "in_progress" },
        { content: "Make the change", status: "pending" },
        { content: "Run the test suite", status: "pending" },
        { content: "Review the diff", status: "pending" },
        { content: "Summarize for the user", status: "pending" },
      ];
      const planId = `${active.requestId}-plan`;
      // The reasoning-only working row above the composer is easier to check
      // without a plan; GRIPHOOK_FAKE_NO_PLAN skips the todowrite scenario.
      if (process.env["GRIPHOOK_FAKE_NO_PLAN"] !== "1") {
        state.planTool = {
          toolCallId: planId,
          tool: "todowrite",
          input: { todos: planSteps },
          status: "ok",
          output: JSON.stringify(planSteps),
          error: null,
          startedAt: Date.now(),
          endedAt: Date.now(),
        };
        this.emit(state, {
          type: "tool-start",
          sessionId,
          at: Date.now(),
          toolCallId: planId,
          tool: "todowrite",
          input: { todos: planSteps },
        });
        this.emit(state, {
          type: "tool-end",
          sessionId,
          at: Date.now(),
          toolCallId: planId,
          tool: "todowrite",
          status: "ok",
          output: JSON.stringify(planSteps),
        });
      }
      this.emit(state, {
        type: "reasoning-delta",
        sessionId,
        at: Date.now(),
        delta: "Inspecting the repository before making changes.",
      });
      this.emit(state, {
        type: "text-delta",
        sessionId,
        at: Date.now(),
        delta: "I will inspect the repository, then run the test suite.",
      });
      this.emit(state, {
        type: "tool-start",
        sessionId,
        at: Date.now(),
        toolCallId: active.toolCallId,
        tool: "shell",
        input: { command: active.command },
      });
      active.toolStarted = true;
      this.emit(state, {
        type: "permission-request",
        sessionId,
        at: Date.now(),
        requestId: active.requestId,
        permission: "shell",
        description: "Run the test suite",
        details: {
          resources: [active.command],
          save: [active.command],
          metadata:
            process.env["GRIPHOOK_FAKE_PERMISSION"] === undefined
              ? { command: active.command, network: false }
              : { command: active.command },
        },
      });
    });
  }

  async listCommands(_directory: string): Promise<readonly EngineCommand[]> {
    this.requireHandle();
    return [
      { name: "review", description: "Review the current changes" },
      { name: "summarize", description: "Summarize this conversation" },
    ];
  }

  async runCommand(
    sessionId: string,
    name: string,
    text: string,
    files?: readonly string[],
  ): Promise<void> {
    const state = this.requireSession(sessionId);
    if (state.running) {
      throw new Error(`session ${sessionId} already has a prompt in flight`);
    }

    const commandName = name.trim().replace(/^\//u, "");
    if (commandName.length === 0) {
      throw new Error("command name is required");
    }
    const argument = text.trim();
    const display = `/${commandName}${argument.length === 0 ? "" : ` ${argument}`}`;
    const stepId = `command-${String(++this.nextStep)}`;
    const fileNote =
      files === undefined || files.length === 0
        ? ""
        : ` (${String(files.length)} file${files.length === 1 ? "" : "s"})`;
    const response = `Ran ${display}${fileNote}.`;

    state.running = true;
    state.session = {
      ...state.session,
      busySince: Date.now(),
      updatedAt: Date.now(),
    };
    this.histories.get(sessionId)?.push({
      id: `message-${String(++this.nextMessage)}`,
      role: "user",
      text: display,
      reasoning: "",
      tools: [],
      createdAt: Date.now(),
    });

    queueMicrotask(() => {
      if (!state.running) {
        return;
      }
      this.recordAssistant(state, response, "", []);
      this.emit(state, {
        type: "text-delta",
        sessionId,
        at: Date.now(),
        delta: response,
      });
      this.emit(state, {
        type: "step-end",
        sessionId,
        at: Date.now(),
        stepId,
        reason: "complete",
      });
      state.running = false;
      state.active = null;
      state.session = {
        ...state.session,
        busySince: null,
        outcome: "succeeded",
        updatedAt: Date.now(),
      };
    });
  }

  /** The lead planning turn: one JSON reply, no tools or permissions. */
  private startPlanningTurn(
    state: SessionState,
    sessionId: string,
    input: PromptInput,
  ): void {
    const active: ActiveTurn = {
      requestId: `plan-${String(++this.nextRequest)}`,
      toolCallId: "",
      stepId: `plan-step-${String(++this.nextStep)}`,
      command: "",
      toolStarted: false,
    };
    state.active = active;
    state.running = true;
    state.session = {
      ...state.session,
      busySince: Date.now(),
      updatedAt: Date.now(),
    };
    this.histories.get(sessionId)?.push({
      id: input.id ?? `message-${String(++this.nextMessage)}`,
      role: "user",
      text: input.text,
      reasoning: "",
      tools: [],
      createdAt: Date.now(),
    });

    const text = fakeLeadPlanText();
    const finish = (): void => {
      if (state.active !== active || !state.running) {
        return;
      }
      this.emit(state, {
        type: "tool-start",
        sessionId,
        at: Date.now(),
        toolCallId: "plan-read",
        tool: "read",
        input: { filePath: "README.md" },
      });
      this.emit(state, {
        type: "tool-end",
        sessionId,
        at: Date.now(),
        toolCallId: "plan-read",
        tool: "read",
        status: "ok",
        output: "Repository overview",
      });
      this.recordAssistant(state, text, "", []);
      this.emit(state, {
        type: "text-delta",
        sessionId,
        at: Date.now(),
        delta: text,
      });
      this.emit(state, {
        type: "step-end",
        sessionId,
        at: Date.now(),
        stepId: active.stepId,
        reason: "complete",
      });
      state.active = null;
      state.running = false;
      state.session = {
        ...state.session,
        busySince: null,
        outcome: "succeeded",
        updatedAt: Date.now(),
      };
    };
    const delay = Number(process.env["GRIPHOOK_FAKE_PLAN_MS"] ?? "0");
    if (Number.isFinite(delay) && delay > 0) {
      setTimeout(finish, delay).unref?.();
    } else {
      queueMicrotask(finish);
    }
  }

  async listSkills(directory: string): Promise<readonly EngineSkill[]> {
    this.requireHandle();
    return [
      {
        id: "skill-global-demo",
        name: "global-demo",
        description: "A global skill available from every project",
        autoinvoke: false,
        path: "/home/fake/.config/opencode/skills/global-demo/SKILL.md",
      },
      {
        id: "skill-project-demo",
        name: "project-demo",
        description: "A project skill for this repository",
        autoinvoke: true,
        path: `${directory}/.opencode/skills/project-demo/SKILL.md`,
      },
    ];
  }

  async activateSkill(sessionId: string, skillId: string): Promise<void> {
    const state = this.requireSession(sessionId);
    const skills = await this.listSkills(state.session.directory);
    const skill = skills.find((candidate) => candidate.id === skillId);
    if (skill === undefined) {
      throw new Error(`unknown skill: ${skillId}`);
    }
    this.recordAssistant(state, `Skill activated: ${skill.name}.`, "", []);
  }

  events$(sessionId: string): EngineEventStream {
    return this.requireSession(sessionId).stream;
  }

  async listSessions(options?: SessionListOptions): Promise<readonly EngineSession[]> {
    const search = options?.search?.trim().toLowerCase();
    return [...this.sessions.values()]
      .map((state) => state.session)
      .filter((session) => options?.directory === undefined || session.directory === options.directory)
      .filter((session) => options?.archived === undefined || session.archived === options.archived)
      .filter(
        (session) =>
          search === undefined ||
          search.length === 0 ||
          (session.title ?? "").toLowerCase().includes(search),
      )
      .slice(0, options?.limit ?? Number.POSITIVE_INFINITY);
  }

  async renameSession(sessionId: string, title: string): Promise<EngineSession> {
    const state = this.requireSession(sessionId);
    const next = title.trim();
    if (next.length === 0) {
      throw new Error("session title cannot be empty");
    }
    state.session = { ...state.session, title: next, updatedAt: Date.now() };
    return state.session;
  }

  async runningSessions(): Promise<readonly string[]> {
    return [...this.sessions.values()]
      .filter((state) => state.running)
      .map((state) => state.session.id);
  }

  async pendingPermissions(directory?: string): Promise<readonly EnginePendingPermission[]> {
    return [...this.sessions.values()]
      .filter((state) => state.active !== null && state.active.toolStarted)
      .filter(
        (state) => directory === undefined || state.session.directory === directory,
      )
      .map((state) => ({
        requestId: state.active?.requestId ?? "",
        sessionId: state.session.id,
        action: "shell",
      }));
  }

  async history(sessionId: string): Promise<readonly EngineMessage[]> {
    this.requireSession(sessionId);
    return (this.histories.get(sessionId) ?? []).map((message) => ({
      ...message,
      tools: message.tools.map((tool) => ({ ...tool })),
    }));
  }

  async replyPermission(
    requestId: string,
    reply: PermissionReply,
    message?: string,
  ): Promise<void> {
    const found = this.findActiveTurn(requestId);
    if (found === null) {
      throw new Error(`unknown permission request: ${requestId}`);
    }

    const { state, active } = found;
    state.active = null;
    const rejection =
      message === undefined ? "Permission rejected" : `Permission rejected: ${message}`;

    if (reply === "reject") {
      if (active.toolStarted) {
        this.emit(state, {
          type: "tool-end",
          sessionId: state.session.id,
          at: Date.now(),
          toolCallId: active.toolCallId,
          tool: "shell",
          status: "cancelled",
          error: rejection,
        });
      }
      this.recordAssistant(
        state,
        "",
        "Inspecting the repository before making changes.",
        active.toolStarted
          ? [
              {
                toolCallId: active.toolCallId,
                tool: "shell",
                input: { command: active.command },
                status: "cancelled",
                output: null,
                error: rejection,
              },
            ]
          : [],
      );
      this.finishTurn(state, active.stepId, "cancelled");
      return;
    }

    if (active.toolStarted) {
      this.emit(state, {
        type: "tool-end",
        sessionId: state.session.id,
        at: Date.now(),
        toolCallId: active.toolCallId,
        tool: "shell",
        status: "ok",
        output: { stdout: "Tests passed", exitCode: 0 },
      });
    }
    if (reply === "always") {
      this.saveRule(state.session, "shell", active.command);
    }
    this.diffs.get(state.session.id)?.push({
      file: "src/example.ts",
      patch:
        "--- a/src/example.ts\n+++ b/src/example.ts\n@@ -1,2 +1,3 @@\n export const ok = true;\n+export const changed = true;\n",
      additions: 1,
      deletions: 0,
      status: "modified",
      more: false,
    });
    const revisedSteps = [
      { content: "Inspect the repository", status: "completed" },
      { content: "Make the change", status: "in_progress" },
      { content: "Run the test suite", status: "pending" },
      { content: "Review the diff", status: "pending" },
      { content: "Summarize for the user", status: "pending" },
    ];
    const revisedPlanId = `${active.requestId}-plan-2`;
    state.planTool = {
      toolCallId: revisedPlanId,
      tool: "todowrite",
      input: { todos: revisedSteps },
      status: "ok",
      output: JSON.stringify(revisedSteps),
      error: null,
      startedAt: Date.now(),
      endedAt: Date.now(),
    };
    this.emit(state, {
      type: "tool-start",
      sessionId: state.session.id,
      at: Date.now(),
      toolCallId: revisedPlanId,
      tool: "todowrite",
      input: { todos: revisedSteps },
    });
    this.emit(state, {
      type: "tool-end",
      sessionId: state.session.id,
      at: Date.now(),
      toolCallId: revisedPlanId,
      tool: "todowrite",
      status: "ok",
      output: JSON.stringify(revisedSteps),
    });
    if (process.env["GRIPHOOK_FAKE_QUESTION"] === "1") {
      this.askQuestion(state, active);
      return;
    }
    const turnDelay = Number(process.env["GRIPHOOK_FAKE_TURN_MS"] ?? "0");
    if (Number.isFinite(turnDelay) && turnDelay > 0) {
      await new Promise((resolve) => setTimeout(resolve, turnDelay));
    }
    if (!state.running) {
      return;
    }
    const summary =
      " \n\n## Summary\n\nThe tests pass. The change is ready for review.\n\n```ts\nconst ok = true;\n```";
    const streamMs = Number(process.env["GRIPHOOK_FAKE_STREAM_MS"] ?? "0");
    if (Number.isFinite(streamMs) && streamMs > 0) {
      const pieces = summary.match(/[\s\S]{1,12}/gu) ?? [summary];
      const pause = Math.max(20, Math.floor(streamMs / pieces.length));
      for (const piece of pieces) {
        if (!state.running) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, pause));
        this.emit(state, {
          type: "text-delta",
          sessionId: state.session.id,
          at: Date.now(),
          delta: piece,
        });
      }
    } else {
      this.emit(state, {
        type: "text-delta",
        sessionId: state.session.id,
        at: Date.now(),
        delta: summary,
      });
    }
    if (!state.running) {
      return;
    }
    this.recordAssistant(
      state,
      "I will inspect the repository, then run the test suite.\n\n## Summary\n\nThe tests pass. The change is ready for review.\n\n```ts\nconst ok = true;\n```",
      "Inspecting the repository before making changes.",
      [
        {
          toolCallId: active.toolCallId,
          tool: "shell",
          input: { command: active.command },
          status: "ok",
          output: "Tests passed",
          error: null,
        },
      ],
    );
    this.finishTurn(state, active.stepId, "complete");
  }

  async pendingForms(sessionId: string): Promise<readonly EngineForm[]> {
    this.requireSession(sessionId);
    return [...this.forms.values()]
      .filter((entry) => entry.form.sessionId === sessionId)
      .map((entry) => entry.form);
  }

  async replyForm(formId: string, answer: FormAnswers): Promise<void> {
    const entry = this.forms.get(formId);
    if (entry === undefined) {
      throw new Error(`unknown form: ${formId}`);
    }
    this.forms.delete(formId);

    const { state, stepId, toolCallId } = entry;
    const summary = Object.entries(answer)
      .map(([key, value]) => `${key}=${[value].flat().join(", ")}`)
      .join("; ");
    this.emit(state, {
      type: "form-resolved",
      sessionId: state.session.id,
      at: Date.now(),
      formId,
    });
    this.emit(state, {
      type: "tool-end",
      sessionId: state.session.id,
      at: Date.now(),
      toolCallId,
      tool: "question",
      status: "ok",
      output: answer,
    });
    this.emit(state, {
      type: "text-delta",
      sessionId: state.session.id,
      at: Date.now(),
      delta: `\n\nChosen: ${summary}`,
    });
    this.recordAssistant(state, `Chosen: ${summary}`, "", [
      {
        toolCallId,
        tool: "question",
        input: {},
        status: "ok",
        output: summary,
        error: null,
      },
    ]);
    this.finishTurn(state, stepId, "complete");
  }

  async cancelForm(formId: string, message?: string): Promise<void> {
    const entry = this.forms.get(formId);
    if (entry === undefined) {
      throw new Error(`unknown form: ${formId}`);
    }
    this.forms.delete(formId);

    const { state, stepId, toolCallId } = entry;
    const skipped =
      message === undefined ? "Question skipped" : `Question skipped: ${message}`;
    this.emit(state, {
      type: "form-resolved",
      sessionId: state.session.id,
      at: Date.now(),
      formId,
    });
    this.emit(state, {
      type: "tool-end",
      sessionId: state.session.id,
      at: Date.now(),
      toolCallId,
      tool: "question",
      status: "cancelled",
      error: skipped,
    });
    this.recordAssistant(state, "", "", [
      {
        toolCallId,
        tool: "question",
        input: {},
        status: "cancelled",
        output: null,
        error: skipped,
      },
    ]);
    this.finishTurn(state, stepId, "cancelled");
  }

  private askQuestion(state: SessionState, active: ActiveTurn): void {
    const form: EngineForm = {
      id: `form-${String(++this.nextForm)}`,
      sessionId: state.session.id,
      title: "Questions",
      fields: [
        {
          key: "q0",
          title: "Which command should run?",
          description: "The agent needs a specific docker command.",
          type: "string",
          required: true,
          defaultValue: null,
          options: [
            {
              value: "List running containers",
              label: "List running containers",
              description: "docker ps — read-only status overview",
            },
            {
              value: "Show docker system usage",
              label: "Show docker system usage",
              description: "docker system df — disk usage by images and containers",
            },
          ],
        },
        {
          key: "q1",
          title: "Extra context",
          description: "Optional notes for the agent.",
          type: "multiselect",
          required: false,
          defaultValue: [],
          options: [
            {
              value: "Include stopped containers",
              label: "Include stopped containers",
              description: null,
            },
            { value: "Include sizes", label: "Include sizes", description: null },
          ],
        },
      ],
    };
    this.forms.set(form.id, { form, state, stepId: active.stepId, toolCallId: active.toolCallId });
    this.emit(state, {
      type: "form-request",
      sessionId: state.session.id,
      at: Date.now(),
      form,
    });
  }

  async diff(sessionId: string): Promise<readonly EngineFileDiff[]> {
    this.requireSession(sessionId);
    return (this.diffs.get(sessionId) ?? []).map((diff) => ({ ...diff }));
  }

  async revertChanges(
    sessionId: string,
    _directory: string,
    files?: readonly string[],
  ): Promise<EngineRevert> {
    this.requireSession(sessionId);
    const current = this.diffs.get(sessionId) ?? [];
    const selected =
      files === undefined ? current : current.filter((diff) => files.includes(diff.file));
    if (selected.length === 0) {
      throw new Error("There are no changes to revert.");
    }
    const discarded = new Set(selected);
    this.reverted.set(
      sessionId,
      selected.map((diff) => ({ ...diff })),
    );
    this.diffs.set(
      sessionId,
      current.filter((diff) => !discarded.has(diff)),
    );
    return {
      files: selected.map((diff) => diff.file),
      lines: selected.reduce((total, diff) => total + diff.additions + diff.deletions, 0),
    };
  }

  async undoRevert(sessionId: string): Promise<void> {
    this.requireSession(sessionId);
    const last = this.reverted.get(sessionId);
    if (last === undefined || last.length === 0) {
      throw new Error("There is no revert to undo.");
    }
    const current = this.diffs.get(sessionId) ?? [];
    const present = new Set(current.map((diff) => diff.file));
    this.diffs.set(sessionId, [
      ...current,
      ...last.filter((diff) => !present.has(diff.file)).map((diff) => ({ ...diff })),
    ]);
    this.reverted.delete(sessionId);
  }

  async listSavedPermissions(): Promise<readonly EnginePermissionRule[]> {
    return this.savedPermissions.map((rule) => ({ ...rule }));
  }

  async revokeSavedPermission(id: string): Promise<void> {
    const index = this.savedPermissions.findIndex((rule) => rule.id === id);
    if (index < 0) {
      throw new Error(`unknown saved permission: ${id}`);
    }
    this.savedPermissions.splice(index, 1);
  }

  async updateSavedPermission(id: string, patch: SavedPermissionPatch): Promise<void> {
    const index = this.savedPermissions.findIndex((rule) => rule.id === id);
    if (index < 0) {
      throw new Error(`unknown saved permission: ${id}`);
    }
    const current = this.savedPermissions[index];
    if (current === undefined) {
      return;
    }
    this.savedPermissions[index] = {
      ...current,
      ...(patch.action === undefined ? {} : { action: patch.action }),
      ...(patch.resource === undefined ? {} : { resource: patch.resource }),
      updatedAt: Date.now(),
    };
  }

  async listModels(): Promise<readonly EngineModel[]> {
    this.requireHandle();
    if (process.env["GRIPHOOK_FAKE_NO_MODELS"] === "1") {
      return [];
    }
    return [
      {
        providerID: "fake-provider",
        id: "fake-model",
        name: "Fake Model",
        status: "active",
        enabled: true,
        contextLimit: 200_000,
        outputLimit: 32_000,
        variants: ["low", "high"],
      },
      {
        providerID: "fake-provider",
        id: "fake-fast",
        name: "Fake Fast",
        status: "active",
        enabled: true,
        contextLimit: 64_000,
        outputLimit: 8_000,
        variants: [],
      },
      {
        providerID: "fake-cloud",
        id: "fake-unkeyed",
        name: "Fake Unkeyed",
        status: "active",
        enabled: false,
        contextLimit: 100_000,
        outputLimit: 16_000,
        variants: [],
      },
    ];
  }

  async setSessionModel(sessionId: string, model: string): Promise<void> {
    const state = this.requireSession(sessionId);
    const next = normalizeModelRef(model);
    const previous = state.session.model;
    state.session = { ...state.session, model: next, updatedAt: Date.now() };
    this.emit(state, {
      type: "model-selected",
      sessionId,
      at: Date.now(),
      model: next,
      previous,
    });
  }

  async updateSession(input: UpdateSessionInput): Promise<EngineSession> {
    const state = this.requireSession(input.sessionId);
    const title = input.title?.trim();
    if (input.title !== undefined && (title === undefined || title.length === 0)) {
      throw new Error("session title cannot be empty");
    }

    state.session = {
      ...state.session,
      ...(title === undefined ? {} : { title }),
      ...(input.archived === undefined ? {} : { archived: input.archived }),
      updatedAt: Date.now(),
    };
    if (title !== undefined) {
      this.emit(state, {
        type: "session-updated",
        sessionId: input.sessionId,
        at: Date.now(),
        title,
      });
    }
    if (input.archived !== undefined) {
      this.emit(state, {
        type: "session-updated",
        sessionId: input.sessionId,
        at: Date.now(),
        archived: input.archived,
      });
    }
    return state.session;
  }

  async forkSession(sessionId: string, before?: string): Promise<EngineSession> {
    const source = this.requireSession(sessionId);
    const history = this.histories.get(sessionId) ?? [];
    const boundary = before === undefined ? -1 : history.findIndex((item) => item.id === before);
    const messages = boundary < 0 ? history : history.slice(0, boundary);
    if (messages.length === 0) {
      throw new Error("cannot fork an empty session");
    }

    const forked: EngineSession = {
      ...source.session,
      id: `session-${String(++this.nextSession)}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      busySince: null,
      outcome: null,
    };
    this.sessions.set(forked.id, {
      session: forked,
      stream: new InMemoryEventStream(),
      active: null,
      running: false,
      planTool: null,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      compactedUpTo: 0,
      compactions: 0,
      contextTokens: 0,
    });
    this.histories.set(
      forked.id,
      messages.map((message) => ({
        ...message,
        tools: message.tools.map((tool) => ({ ...tool })),
      })),
    );
    this.diffs.set(forked.id, []);
    this.reverted.delete(forked.id);
    this.inbox.set(forked.id, []);
    return forked;
  }

  async exportSession(sessionId: string): Promise<EngineSessionExport> {
    const state = this.requireSession(sessionId);
    return {
      session: state.session,
      messages: await this.history(sessionId),
    };
  }

  async compactSession(sessionId: string): Promise<void> {
    const state = this.requireSession(sessionId);
    const history = await this.history(sessionId);
    this.emit(state, {
      type: "compaction",
      sessionId,
      at: Date.now(),
      state: "started",
      reason: "manual",
    });
    state.compactedUpTo = history.length;
    state.compactions += 1;
    state.contextTokens = 0;
    this.emit(state, {
      type: "compaction",
      sessionId,
      at: Date.now(),
      state: "ended",
      reason: "manual",
    });
  }

  async contextUsage(sessionId: string): Promise<EngineContextUsage> {
    const state = this.requireSession(sessionId);
    const summary = state.compactions * 1_800;
    const configured = Number(process.env["GRIPHOOK_FAKE_CONTEXT_LIMIT"] ?? "200000");
    const limit = Number.isFinite(configured) && configured > 0 ? configured : 200_000;
    return {
      estimatedTotal: 1_200 + summary + state.contextTokens,
      limit,
      measured: 0,
      lastOutput: 0,
      lastReasoning: 0,
      compacted: state.compactions > 0,
      compactionCount: state.compactions,
      buckets: [
        { id: "baseline", tokens: 1_200, count: 1 },
        { id: "summary", tokens: summary, count: state.compactions },
        { id: "chat", tokens: state.contextTokens, count: state.compactedUpTo },
      ],
    };
  }

  async usageLimits(): Promise<EngineUsageLimits | null> {
    this.requireHandle();
    return null;
  }

  async listInbox(sessionId: string): Promise<readonly EngineInboxItem[]> {
    this.requireSession(sessionId);
    return [...(this.inbox.get(sessionId) ?? [])];
  }

  async cancelInbox(sessionId: string, itemId: string): Promise<void> {
    const state = this.requireSession(sessionId);
    const items = this.inbox.get(sessionId) ?? [];
    this.inbox.set(
      sessionId,
      items.filter((item) => item.id !== itemId),
    );
    this.emit(state, {
      type: "inbox-changed",
      sessionId,
      at: Date.now(),
      inboxId: itemId,
      kind: "cancelled",
    });
  }

  async updateInbox(
    sessionId: string,
    itemId: string,
    delivery: "steer" | "queue",
  ): Promise<void> {
    const state = this.requireSession(sessionId);
    const items = this.inbox.get(sessionId) ?? [];
    this.inbox.set(
      sessionId,
      items.map((item) => (item.id === itemId ? { ...item, delivery } : item)),
    );
    this.emit(state, {
      type: "inbox-changed",
      sessionId,
      at: Date.now(),
      inboxId: itemId,
      delivery,
      kind: "updated",
    });
  }

  async listWorktrees(projectId: string): Promise<readonly string[]> {
    this.requireHandle();
    return [...(this.worktrees.get(projectId) ?? [])];
  }

  async createWorktree(projectId: string, options?: WorktreeCreateOptions): Promise<string> {
    this.requireHandle();
    const name = options?.name ?? `worktree-${String(++this.nextWorktree)}`;
    const directory =
      options?.directory ?? `/tmp/griphook-fake-worktrees/${name}`;
    if (process.env["GRIPHOOK_FAKE_REAL_WORKTREES"] === "1") {
      const session = [...this.sessions.values()].find(
        (entry) => entry.session.projectID === projectId,
      );
      const repo = session?.session.directory;
      if (repo !== undefined && existsSync(repo)) {
        const target = options?.branch ?? name;
        const rawFrom = options?.from;
        let from = rawFrom;
        if (rawFrom !== undefined && rawFrom.startsWith("/")) {
          try {
            from = execFileSync("git", ["-C", rawFrom, "rev-parse", "HEAD"], {
              encoding: "utf8",
            }).trim();
          } catch {
            from = undefined;
          }
        }
        const args = ["-C", repo, "worktree", "add"];
        const branchExists = (() => {
          try {
            execFileSync("git", ["-C", repo, "show-ref", "--verify", `refs/heads/${target}`], {
              stdio: "ignore",
            });
            return true;
          } catch {
            return false;
          }
        })();
        const realDirectory = `/tmp/griphook-real-worktrees/${projectId}/${name}`;
        rmSync(realDirectory, { recursive: true, force: true });
        if (branchExists) {
          args.push(realDirectory, target);
        } else if (from !== undefined) {
          args.push("-b", target, realDirectory, from);
        } else {
          args.push("-b", target, realDirectory);
        }
        try {
          execFileSync("git", args, { stdio: "pipe" });
          this.worktrees.set(projectId, [
            ...(this.worktrees.get(projectId) ?? []),
            realDirectory,
          ]);
          return realDirectory;
        } catch {
          // Fall through to the in-memory path when git cannot create it.
        }
      }
    }
    this.worktrees.set(projectId, [...(this.worktrees.get(projectId) ?? []), directory]);
    return directory;
  }

  async removeWorktree(projectId: string, directory: string): Promise<void> {
    this.requireHandle();
    const session = [...this.sessions.values()].find(
      (entry) => entry.session.projectID === projectId,
    );
    if (process.env["GRIPHOOK_FAKE_REAL_WORKTREES"] === "1" && session !== undefined) {
      try {
        execFileSync("git", ["-C", session.session.directory, "worktree", "remove", "--force", directory], {
          stdio: "ignore",
        });
      } catch {
        // ignore cleanup failures in the fake engine
      }
    }
    this.worktrees.set(
      projectId,
      (this.worktrees.get(projectId) ?? []).filter((entry) => entry !== directory),
    );
  }

  async vcsStatus(): Promise<readonly EngineVcsFile[]> {
    this.requireHandle();
    return [
      { file: "src/example.ts", additions: 1, deletions: 0, status: "modified" },
      { file: "src/new-file.ts", additions: 4, deletions: 0, status: "added" },
    ];
  }

  async workingDiff(): Promise<readonly EngineFileDiff[]> {
    this.requireHandle();
    return [...this.diffs.values()].flat();
  }

  async listBranches(): Promise<readonly string[]> {
    this.requireHandle();
    return ["main"];
  }

  async searchFiles(
    _directory: string,
    query: string,
    limit?: number,
  ): Promise<readonly string[]> {
    this.requireHandle();
    const needle = query.trim().toLowerCase();
    const files = ["src/example.ts", "src/session.ts", "README.md"];
    return files
      .filter((file) => file.toLowerCase().includes(needle))
      .slice(0, limit ?? Number.POSITIVE_INFINITY);
  }

  async cancelPrompt(sessionId: string): Promise<void> {
    const state = this.requireSession(sessionId);

    if (!state.running) {
      return;
    }

    const active = state.active;
    state.running = false;
    state.active = null;
    for (const [formId, entry] of this.forms) {
      if (entry.state === state) {
        this.forms.delete(formId);
        this.emit(state, {
          type: "form-resolved",
          sessionId,
          at: Date.now(),
          formId,
        });
      }
    }
    state.session = {
      ...state.session,
      updatedAt: Date.now(),
      busySince: null,
      outcome: "interrupted",
    };

    if (active !== null && active.toolStarted) {
      this.emit(state, {
        type: "tool-end",
        sessionId,
        at: Date.now(),
        toolCallId: active.toolCallId,
        tool: "shell",
        status: "cancelled",
      });
    }
    if (active !== null) {
      this.recordAssistant(
        state,
        "",
        "Inspecting the repository before making changes.",
        active.toolStarted
          ? [
              {
                toolCallId: active.toolCallId,
                tool: "shell",
                input: { command: active.command },
                status: "cancelled",
                output: null,
                error: null,
              },
            ]
          : [],
      );
    }
    this.emit(state, {
      type: "step-end",
      sessionId,
      at: Date.now(),
      stepId: active?.stepId ?? "step-cancelled",
      reason: "cancelled",
    });
  }

  onTerminalEvent(listener: (event: TerminalEvent) => void): () => void {
    this.terminalListeners.add(listener);
    return () => {
      this.terminalListeners.delete(listener);
    };
  }

  async ensureTerminal(input: TerminalEnsureInput): Promise<TerminalSessionInfo> {
    for (const record of this.terminals.values()) {
      if (record.directory === input.directory && !record.closed) {
        record.cols = input.cols;
        record.rows = input.rows;
        return {
          id: record.id,
          title: record.title,
          cwd: record.directory,
          replay: record.buffer,
        };
      }
    }
    const id = `term-${String(++this.nextTerminal)}`;
    const name = input.directory.split(/[\\/]/u).pop() ?? input.directory;
    const title = input.title ?? `Terminal · ${name}`;
    const banner = `\u001b[38;5;80mGriphook fake terminal\u001b[0m\r\n${input.directory}\r\n$ `;
    this.terminals.set(id, {
      id,
      directory: input.directory,
      title,
      buffer: banner,
      line: "",
      cols: input.cols,
      rows: input.rows,
      closed: false,
    });
    return { id, title, cwd: input.directory, replay: banner };
  }

  async writeTerminal(id: string, data: string): Promise<void> {
    const record = this.terminals.get(id);
    if (record === undefined || record.closed) {
      return;
    }
    let output = "";
    for (const char of data) {
      if (char === "\r") {
        const line = record.line;
        record.line = "";
        output += "\r\n";
        const command = line.trim();
        if (command === "exit") {
          record.closed = true;
          this.terminals.delete(id);
          this.emitTerminal({ type: "exit", id, code: 0 });
          return;
        }
        if (command === "clear") {
          record.buffer = "";
          output += "\u001b[2J\u001b[H$ ";
        } else {
          output += this.fakeShellResult(record, command);
        }
      } else if (char === "\u007f") {
        if (record.line.length > 0) {
          record.line = record.line.slice(0, -1);
          output += "\b \b";
        }
      } else if (char === "\u0003") {
        record.line = "";
        output += "^C\r\n$ ";
      } else if (char >= " ") {
        record.line += char;
        output += char;
      }
    }
    if (output.length === 0) {
      return;
    }
    record.buffer = `${record.buffer}${output}`.slice(-200_000);
    this.emitTerminal({ type: "output", id, data: output });
  }

  async resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
    const record = this.terminals.get(id);
    if (record !== undefined) {
      record.cols = cols;
      record.rows = rows;
    }
  }

  async closeTerminal(id: string): Promise<void> {
    const record = this.terminals.get(id);
    if (record === undefined) {
      return;
    }
    record.closed = true;
    this.terminals.delete(id);
    this.emitTerminal({ type: "exit", id, code: null });
  }

  private fakeShellResult(
    record: { readonly directory: string },
    command: string,
  ): string {
    if (command.length === 0) {
      return "$ ";
    }
    const [name, ...rest] = command.split(/\s+/u);
    switch (name) {
      case "pwd":
        return `${record.directory}\r\n$ `;
      case "ls":
        return "README.md  src  package.json\r\n$ ";
      case "help":
        return "Fake terminal. Try: pwd, ls, echo <text>, clear, exit.\r\n$ ";
      case "echo":
        return `${rest.join(" ")}\r\n$ `;
      default:
        return `sh: ${name ?? command}: command not found\r\n$ `;
    }
  }

  private emitTerminal(event: TerminalEvent): void {
    for (const listener of this.terminalListeners) {
      listener(event);
    }
  }

  private requireHandle(): EngineHandle {
    if (this.handle === null) {
      throw new Error("engine is not running");
    }
    return this.handle;
  }

  private requireSession(sessionId: string): SessionState {
    const state = this.sessions.get(sessionId);
    if (state === undefined) {
      throw new Error(`unknown session: ${sessionId}`);
    }
    return state;
  }

  private findActiveTurn(requestId: string): { state: SessionState; active: ActiveTurn } | null {
    for (const state of this.sessions.values()) {
      if (state.active?.requestId === requestId) {
        return { state, active: state.active };
      }
    }
    return null;
  }

  private finishTurn(state: SessionState, stepId: string, reason: "complete" | "cancelled"): void {
    state.running = false;
    state.active = null;
    state.session = {
      ...state.session,
      updatedAt: Date.now(),
      busySince: null,
      outcome: reason === "complete" ? "succeeded" : "interrupted",
    };
    this.recordUsage(state);
    this.emit(state, {
      type: "step-end",
      sessionId: state.session.id,
      at: Date.now(),
      stepId,
      reason,
    });
    if (reason === "complete") {
      this.deliverNextInbox(state);
    }
  }

  /**
   * Each turn spends the same tokens so the sidebar meter is deterministic.
   * The totals accumulate per session, matching the real engine's events.
   */
  private recordUsage(state: SessionState): void {
    const previous = state.tokens;
    state.contextTokens += 2_400;
    state.tokens = {
      input: previous.input + 2_400,
      output: previous.output + 260,
      reasoning: previous.reasoning + 120,
      cacheRead: previous.cacheRead + 1_600,
      cacheWrite: previous.cacheWrite,
    };
    this.emit(state, {
      type: "usage-updated",
      sessionId: state.session.id,
      at: Date.now(),
      cost: Number((state.tokens.input * 0.000003 + state.tokens.output * 0.000015).toFixed(6)),
      tokens: state.tokens,
    });
  }

  /** Promote the oldest queued prompt into a fresh turn. */
  private deliverNextInbox(state: SessionState): void {
    const sessionId = state.session.id;
    const queue = this.inbox.get(sessionId) ?? [];
    const next = queue[0];
    if (next === undefined || !this.sessions.has(sessionId)) {
      return;
    }
    this.inbox.set(sessionId, queue.slice(1));
    this.emit(state, {
      type: "inbox-changed",
      sessionId,
      at: Date.now(),
      inboxId: next.id,
      kind: "delivered",
    });
    void this.sendPrompt(sessionId, {
      id: next.id,
      text: next.text,
      delivery: next.delivery,
    }).catch(() => undefined);
  }

  private saveRule(session: EngineSession, action: string, resource: string): void {
    const existing = this.savedPermissions.find(
      (rule) =>
        rule.projectID === session.projectID &&
        rule.action === action &&
        rule.resource === resource,
    );
    if (existing !== undefined) {
      return;
    }
    const now = Date.now();
    this.savedPermissions.push({
      id: `rule-${String(++this.nextRule)}`,
      projectID: session.projectID,
      action,
      resource,
      createdAt: now,
      updatedAt: now,
    });
  }

  private recordAssistant(
    state: SessionState,
    text: string,
    reasoning: string,
    tools: EngineMessage["tools"],
  ): void {
    this.histories.get(state.session.id)?.push({
      id: `message-${String(++this.nextMessage)}`,
      role: "assistant",
      text,
      reasoning,
      tools: state.planTool === null ? tools : [state.planTool, ...tools],
      createdAt: Date.now(),
    });
  }

  private emit(state: SessionState, event: EngineEvent): void {
    state.stream.emit(event);
  }
}
