/**
 * Shared engine event taxonomy.
 *
 * UI code may depend on this interface ONLY. Implementations live in
 * src/main/engine/*.
 *
 * The renderer must never import from src/main/** or from any package whose
 * name contains "opencode". This file is intentionally dependency-free.
 */

export type PermissionReply = "once" | "always" | "reject";

export interface PromptInput {
  readonly text: string;
  /** Client-assigned message id. The engine keeps it when delivering queued prompts. */
  readonly id?: string;
  /** Absolute file paths attached to this prompt. */
  readonly files?: readonly string[];
  /** Delivered at the next safe turn boundary; omit for a new turn. */
  readonly delivery?: "steer" | "queue";
}

export interface CreateSessionOptions {
  readonly title?: string;
  readonly model?: string;
  readonly agent?: string;
}

export interface EngineToolRun {
  readonly toolCallId: string;
  readonly tool: string;
  readonly input: unknown;
  readonly status: "running" | "ok" | "error" | "cancelled";
  readonly output: string | null;
  readonly error: string | null;
  /** Latest `tool-progress` preview while the run is in flight. */
  readonly progress?: string;
  /** Renderer-observed start and end of the run, when available. */
  readonly startedAt?: number;
  readonly endedAt?: number;
}

export interface EngineMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly reasoning: string;
  readonly tools: readonly EngineToolRun[];
  readonly createdAt: number;
}

/** A project command exposed by the engine's command registry. */
export interface EngineCommand {
  /** Name used after the slash, without the leading `/`. */
  readonly name: string;
  readonly description: string | null;
}

/** A global, built-in or project skill the engine can activate for a session. */
export interface EngineSkill {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly autoinvoke: boolean;
  /** Absolute path or a `skill://` URI. */
  readonly path: string;
}

export interface EngineSession {
  readonly id: string;
  readonly projectID: string;
  readonly directory: string;
  readonly createdAt: number;
  /** Last engine-side update, used for ordering. */
  readonly updatedAt: number;
  readonly title: string | null;
  readonly archived: boolean;
  /** Unix epoch milliseconds while a turn is running, otherwise null. */
  readonly busySince: number | null;
  readonly outcome: SessionOutcome | null;
  /** `"providerID/modelID"` of the session's model, else null. */
  readonly model: string | null;
  readonly agent: string | null;
}

export type SessionOutcome = "succeeded" | "failed" | "interrupted";

export interface SessionListOptions {
  readonly directory?: string;
  readonly search?: string;
  readonly archived?: boolean;
  readonly limit?: number;
}

export interface EnginePendingPermission {
  readonly requestId: string;
  readonly sessionId: string;
  readonly action: string;
  /** Why the engine asks, when it gave a reason. */
  readonly description?: string;
  /** Same loose payload the `permission-request` event carries. */
  readonly details?: unknown;
}

/** One choice inside a form field. */
export interface EngineFormOption {
  readonly value: string;
  readonly label: string;
  readonly description: string | null;
}

/**
 * A pending form field. The engine's question tool creates one field per
 * question: a single choice is `string` with options, several choices is
 * `multiselect`.
 */
export interface EngineFormField {
  readonly key: string;
  readonly title: string;
  readonly description: string | null;
  readonly type: "string" | "multiselect";
  readonly options: readonly EngineFormOption[];
  readonly required: boolean;
  readonly defaultValue: string | readonly string[] | null;
}

/** A form the engine is waiting on, such as the question tool's choices. */
export interface EngineForm {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly fields: readonly EngineFormField[];
}

export type FormAnswerValue = string | readonly string[];
export type FormAnswers = Readonly<Record<string, FormAnswerValue>>;

export interface EngineFileDiff {
  readonly file: string;
  readonly patch: string;
  readonly additions: number;
  readonly deletions: number;
  readonly status: "added" | "deleted" | "modified";
  readonly more: boolean;
}

export interface EngineRevert {
  /** Files whose session changes were discarded. */
  readonly files: readonly string[];
  /** Lines removed from the working tree, added + deleted. */
  readonly lines: number;
}

export interface EnginePermissionRule {
  readonly id: string;
  readonly projectID: string;
  readonly action: string;
  readonly resource: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface EngineModel {
  readonly providerID: string;
  /** Model id within the provider, as used in `providerID/id` references. */
  readonly id: string;
  readonly name: string;
  readonly status: "alpha" | "beta" | "deprecated" | "active";
  readonly enabled: boolean;
  readonly contextLimit: number;
  readonly outputLimit: number;
  readonly variants: readonly string[];
}

export type PermissionEffect = "allow" | "deny" | "ask";

export interface EnginePermissionEntry {
  readonly action: string;
  readonly resource: string;
  readonly effect: PermissionEffect;
}

/**
 * Inspect the repository without changing it. Used while the fanout lead
 * plans, and kept on the lead's chat afterwards so that chat cannot quietly
 * do worker work outside the run.
 */
export const READ_ONLY_PERMISSIONS: readonly EnginePermissionEntry[] = [
  { action: "edit", resource: "*", effect: "deny" },
  { action: "shell", resource: "*", effect: "deny" },
  { action: "read", resource: "*", effect: "allow" },
  { action: "list", resource: "*", effect: "allow" },
  { action: "glob", resource: "*", effect: "allow" },
  { action: "grep", resource: "*", effect: "allow" },
];

export interface UpdateSessionInput {
  readonly sessionId: string;
  readonly title?: string;
  readonly archived?: boolean;
  readonly permissions?: readonly EnginePermissionEntry[];
}

export interface EngineSessionExport {
  readonly session: EngineSession;
  readonly messages: readonly EngineMessage[];
}

export interface EngineContextBucket {
  readonly id: string;
  readonly tokens: number;
  readonly count: number;
}

export interface EngineContextUsage {
  readonly estimatedTotal: number;
  readonly limit: number;
  readonly measured: number;
  readonly lastOutput: number;
  readonly lastReasoning: number;
  readonly compacted: boolean;
  readonly compactionCount: number;
  readonly buckets: readonly EngineContextBucket[];
}

export interface EngineUsageBudget {
  readonly id: string;
  readonly limit: number;
  readonly spent: number;
  readonly scope: "each" | "combined";
  readonly per: "set" | "model";
  readonly resetsAt: number;
}

export interface EngineUsageLimits {
  readonly workspace: {
    readonly id: string;
    readonly name: string | null;
    readonly usageURL: string;
  };
  readonly budgets: readonly EngineUsageBudget[];
}

export interface EngineInboxItem {
  readonly id: string;
  readonly type: "user" | "synthetic" | "compaction" | "move";
  readonly delivery: "steer" | "queue";
  readonly text: string;
  readonly createdAt: number;
}

export interface WorktreeCreateOptions {
  readonly name?: string;
  readonly branch?: string;
  readonly from?: string;
  readonly directory?: string;
}

export interface EngineVcsFile {
  readonly file: string;
  readonly additions: number;
  readonly deletions: number;
  readonly status: "added" | "deleted" | "modified";
}

export interface EngineTokenUsage {
  readonly input: number;
  readonly output: number;
  readonly reasoning: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface SavedPermissionPatch {
  readonly action?: string;
  readonly resource?: string;
}

/**
 * Opaque handle returned when an engine instance starts. Callers pass it back
 * to stop the correct engine rather than reaching for process details.
 */
export interface EngineHandle {
  readonly id: string;
  readonly directory: string;
  readonly startedAt: number;
  readonly version: string;
}

interface EngineEventBase {
  /** Session that produced the event. */
  readonly sessionId: string;
  /** Unix epoch milliseconds. */
  readonly at: number;
}

export interface TextDeltaEvent extends EngineEventBase {
  readonly type: "text-delta";
  readonly messageId?: string;
  readonly delta: string;
}

export interface ReasoningDeltaEvent extends EngineEventBase {
  readonly type: "reasoning-delta";
  readonly messageId?: string;
  readonly delta: string;
}

export interface ToolStartEvent extends EngineEventBase {
  readonly type: "tool-start";
  readonly toolCallId: string;
  readonly tool: string;
  readonly input: unknown;
}

export interface ToolEndEvent extends EngineEventBase {
  readonly type: "tool-end";
  readonly toolCallId: string;
  readonly tool: string;
  readonly status: "ok" | "error" | "cancelled";
  readonly output?: unknown;
  readonly error?: string;
}

export interface PermissionRequestEvent extends EngineEventBase {
  readonly type: "permission-request";
  readonly requestId: string;
  readonly permission: string;
  readonly description?: string;
  readonly details?: unknown;
}

export interface StepEndEvent extends EngineEventBase {
  readonly type: "step-end";
  readonly stepId: string;
  readonly reason: "complete" | "cancelled" | "error";
}

export interface FormRequestEvent extends EngineEventBase {
  readonly type: "form-request";
  readonly form: EngineForm;
}

export interface FormResolvedEvent extends EngineEventBase {
  readonly type: "form-resolved";
  readonly formId: string;
}

export interface EngineErrorEvent extends EngineEventBase {
  readonly type: "error";
  readonly message: string;
  /**
   * False when the turn keeps running after this error, such as a prompt the
   * engine refused to queue or a dropped event stream. When omitted, the
   * error ended the turn.
   */
  readonly endsTurn?: boolean;
  readonly code?: string;
  readonly details?: unknown;
}

export interface UsageUpdatedEvent extends EngineEventBase {
  readonly type: "usage-updated";
  readonly cost: number;
  readonly tokens: EngineTokenUsage;
}

export interface ModelSelectedEvent extends EngineEventBase {
  readonly type: "model-selected";
  readonly model: string;
  readonly previous: string | null;
}

export interface SessionUpdatedEvent extends EngineEventBase {
  readonly type: "session-updated";
  readonly title?: string;
  readonly archived?: boolean;
}

export interface InboxChangedEvent extends EngineEventBase {
  readonly type: "inbox-changed";
  readonly inboxId: string;
  readonly delivery?: "steer" | "queue";
  /** What happened to the item. Older engines omit this. */
  readonly kind?: "enqueued" | "delivered" | "cancelled" | "updated";
}

export interface PermissionResolvedEvent extends EngineEventBase {
  readonly type: "permission-resolved";
  readonly requestId: string;
  readonly reply: PermissionReply;
}

export interface ToolProgressEvent extends EngineEventBase {
  readonly type: "tool-progress";
  readonly toolCallId: string;
  readonly tool: string;
  readonly progress: unknown;
}

export interface RetryScheduledEvent extends EngineEventBase {
  readonly type: "retry-scheduled";
  readonly attempt: number;
  /** Unix epoch milliseconds when the retry runs. */
  readonly scheduledAt: number;
  readonly message: string;
}

export interface CompactionEvent extends EngineEventBase {
  readonly type: "compaction";
  readonly state: "started" | "ended" | "failed";
  readonly reason: "auto" | "manual";
  readonly message?: string;
}

export type EngineEvent =
  | TextDeltaEvent
  | ReasoningDeltaEvent
  | ToolStartEvent
  | ToolEndEvent
  | PermissionRequestEvent
  | StepEndEvent
  | FormRequestEvent
  | FormResolvedEvent
  | EngineErrorEvent
  | UsageUpdatedEvent
  | ModelSelectedEvent
  | SessionUpdatedEvent
  | InboxChangedEvent
  | PermissionResolvedEvent
  | ToolProgressEvent
  | RetryScheduledEvent
  | CompactionEvent;

/**
 * Minimal Event-like stream. Consumers subscribe and receive an unsubscribe
 * function; implementations may back this with IPC, an EventEmitter, or a
 * protocol reader. No third-party observable library is required.
 */
export interface EngineEventStream {
  subscribe(listener: (event: EngineEvent) => void): () => void;
}

export interface SessionsApi {
  create(directory: string, opts?: CreateSessionOptions): Promise<EngineSession>;
  moveSession(sessionId: string, directory: string): Promise<void>;
  history(sessionId: string): Promise<readonly EngineMessage[]>;
  listSessions(options?: SessionListOptions): Promise<readonly EngineSession[]>;
  renameSession(sessionId: string, title: string): Promise<EngineSession>;
  /** Ids of sessions with a running turn, engine-wide. */
  runningSessions(): Promise<readonly string[]>;
  pendingPermissions(directory?: string): Promise<readonly EnginePendingPermission[]>;
  diff(sessionId: string): Promise<readonly EngineFileDiff[]>;
  /** Discard the session's changes to `files` (all files when omitted). */
  revertChanges(
    sessionId: string,
    directory: string,
    files?: readonly string[],
  ): Promise<EngineRevert>;
  /** Re-apply the most recent revert for a session, within its undo window. */
  undoRevert(sessionId: string): Promise<void>;
  sendPrompt(sessionId: string, input: PromptInput): Promise<void>;
  /** Project commands available in a directory. */
  listCommands(directory: string): Promise<readonly EngineCommand[]>;
  /** Run a named project command; `text` is the argument string after the name. */
  runCommand(
    sessionId: string,
    name: string,
    text: string,
    files?: readonly string[],
  ): Promise<void>;
  /** Global, built-in and project skills visible from a directory. */
  listSkills(directory: string): Promise<readonly EngineSkill[]>;
  /** Activate a skill for a session so it applies to subsequent turns. */
  activateSkill(sessionId: string, skillId: string): Promise<void>;
  cancelPrompt(sessionId: string): Promise<void>;
  replyPermission(
    requestId: string,
    reply: PermissionReply,
    message?: string,
  ): Promise<void>;
  /** Forms the engine is waiting on for a session. */
  pendingForms(sessionId: string): Promise<readonly EngineForm[]>;
  replyForm(formId: string, answer: FormAnswers): Promise<void>;
  /**
   * Cancel a pending form so the waiting tool stops. `message` is a note for
   * the agent, such as what to do instead of answering.
   */
  cancelForm(formId: string, message?: string): Promise<void>;
  listSavedPermissions(): Promise<readonly EnginePermissionRule[]>;
  revokeSavedPermission(id: string): Promise<void>;
  updateSavedPermission(id: string, patch: SavedPermissionPatch): Promise<void>;
  /** Models the engine can run in a directory. */
  listModels(directory: string): Promise<readonly EngineModel[]>;
  setSessionModel(sessionId: string, model: string): Promise<void>;
  updateSession(input: UpdateSessionInput): Promise<EngineSession>;
  forkSession(sessionId: string, before?: string): Promise<EngineSession>;
  exportSession(sessionId: string): Promise<EngineSessionExport>;
  compactSession(sessionId: string): Promise<void>;
  contextUsage(sessionId: string): Promise<EngineContextUsage>;
  usageLimits(directory: string): Promise<EngineUsageLimits | null>;
  listInbox(sessionId: string): Promise<readonly EngineInboxItem[]>;
  cancelInbox(sessionId: string, itemId: string): Promise<void>;
  updateInbox(sessionId: string, itemId: string, delivery: "steer" | "queue"): Promise<void>;
  /** Worktree directories registered for a project. */
  listWorktrees(projectId: string): Promise<readonly string[]>;
  createWorktree(projectId: string, options?: WorktreeCreateOptions): Promise<string>;
  removeWorktree(projectId: string, directory: string, force?: boolean): Promise<void>;
  vcsStatus(directory: string): Promise<readonly EngineVcsFile[]>;
  workingDiff(directory: string): Promise<readonly EngineFileDiff[]>;
  listBranches(directory: string, limit?: number): Promise<readonly string[]>;
  searchFiles(directory: string, query: string, limit?: number): Promise<readonly string[]>;
  onEvent(listener: (event: EngineEvent) => void): () => void;
}

export const SESSION_CHANNELS = {
  create: "sessions:create",
  move: "sessions:move",
  history: "sessions:history",
  list: "sessions:list",
  rename: "sessions:rename",
  active: "sessions:active",
  pendingPermissions: "permissions:pending",
  sendPrompt: "sessions:send-prompt",
  listCommands: "commands:list",
  runCommand: "sessions:run-command",
  listSkills: "skills:list",
  activateSkill: "sessions:activate-skill",
  cancelPrompt: "sessions:cancel-prompt",
  replyPermission: "sessions:reply-permission",
  pendingForms: "forms:pending",
  replyForm: "forms:reply",
  cancelForm: "forms:cancel",
  diff: "sessions:diff",
  revertChanges: "sessions:revert",
  undoRevert: "sessions:undo-revert",
  listSavedPermissions: "sessions:list-saved-permissions",
  revokeSavedPermission: "sessions:revoke-saved-permission",
  updateSavedPermission: "sessions:update-saved-permission",
  listModels: "sessions:list-models",
  setSessionModel: "sessions:set-model",
  updateSession: "sessions:update",
  forkSession: "sessions:fork",
  exportSession: "sessions:export",
  compactSession: "sessions:compact",
  contextUsage: "sessions:context-usage",
  usageLimits: "sessions:usage-limits",
  listInbox: "sessions:inbox-list",
  cancelInbox: "sessions:inbox-cancel",
  updateInbox: "sessions:inbox-update",
  listWorktrees: "worktrees:list",
  createWorktree: "worktrees:create",
  removeWorktree: "worktrees:remove",
  vcsStatus: "vcs:status",
  workingDiff: "vcs:diff",
  listBranches: "vcs:branches",
  searchFiles: "files:search",
  event: "sessions:event",
} as const;
