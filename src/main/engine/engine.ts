import type {
  CreateSessionOptions,
  EngineCommand,
  EngineContextUsage,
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
  EngineUsageLimits,
  EngineVcsFile,
  FormAnswers,
  PermissionReply,
  PromptInput,
  SavedPermissionPatch,
  SessionListOptions,
  UpdateSessionInput,
  WorktreeCreateOptions,
} from "../../shared/engine-types";
import type {
  TerminalEnsureInput,
  TerminalEvent,
  TerminalSessionInfo,
} from "../../shared/terminal-types";

/**
 * Engine contract.
 *
 * UI code may depend on this interface ONLY. Implementations live in
 * src/main/engine/*. This file must stay free of implementation details and
 * third-party engine imports.
 */
export interface Engine {
  /** Start the engine for a repository directory and return its handle. */
  startEngine(directory: string): Promise<EngineHandle>;

  /** Stop the engine associated with a handle and release its resources. */
  stopEngine(handle: EngineHandle): Promise<void>;

  /** Create an isolated conversation session for a repository directory. */
  createSession(directory: string, opts?: CreateSessionOptions): Promise<EngineSession>;

  /** Move a session, with its history, to another repository directory. */
  moveSession(sessionId: string, directory: string): Promise<void>;

  /** Send a user prompt to an existing session. */
  sendPrompt(sessionId: string, input: PromptInput): Promise<void>;

  /** Project commands available in a repository directory. */
  listCommands(directory: string): Promise<readonly EngineCommand[]>;

  /** Run one named project command, passing the argument text after its name. */
  runCommand(
    sessionId: string,
    name: string,
    text: string,
    files?: readonly string[],
  ): Promise<void>;

  /** Skills the engine can activate from a repository directory. */
  listSkills(directory: string): Promise<readonly EngineSkill[]>;

  /** Activate a skill for subsequent turns in a session. */
  activateSkill(sessionId: string, skillId: string): Promise<void>;

  /** Subscribe to the event stream for a session. */
  events$(sessionId: string): EngineEventStream;

  /** Load durable conversation history, including after a daemon restart. */
  history(sessionId: string): Promise<readonly EngineMessage[]>;

  /** List sessions, optionally filtered by directory, text, or archive state. */
  listSessions(options?: SessionListOptions): Promise<readonly EngineSession[]>;

  /** Rename a session and return its updated metadata. */
  renameSession(sessionId: string, title: string): Promise<EngineSession>;

  /** Ids of sessions with a running turn, across the whole engine. */
  runningSessions(): Promise<readonly string[]>;

  /** Permission requests waiting for a decision, optionally within one directory. */
  pendingPermissions(directory?: string): Promise<readonly EnginePendingPermission[]>;

  /** Load the session's changed files and unified patches. */
  diff(sessionId: string): Promise<readonly EngineFileDiff[]>;

  /**
   * Reverse-apply the session's own patches, leaving edits made outside the
   * session untouched. Fails rather than overwrite a file it cannot match.
   */
  revertChanges(
    sessionId: string,
    directory: string,
    files?: readonly string[],
  ): Promise<EngineRevert>;

  /** Re-apply the patches from the most recent revert in this process. */
  undoRevert(sessionId: string): Promise<void>;

  /** Answer a pending permission request. */
  replyPermission(requestId: string, reply: PermissionReply, message?: string): Promise<void>;

  /** Forms the engine is waiting on, such as question-tool choices. */
  pendingForms(sessionId: string): Promise<readonly EngineForm[]>;

  /** Answer a pending form. */
  replyForm(formId: string, answer: FormAnswers): Promise<void>;

  /** Cancel a pending form so the waiting tool stops. `message` tells the agent what to do instead. */
  cancelForm(formId: string, message?: string): Promise<void>;

  /** List saved “always” rules from the engine. */
  listSavedPermissions(): Promise<readonly EnginePermissionRule[]>;

  /** Revoke a saved rule; the next call sees the change. */
  revokeSavedPermission(id: string): Promise<void>;

  /** Change a saved rule's action or resource. */
  updateSavedPermission(id: string, patch: SavedPermissionPatch): Promise<void>;

  /** Models the engine can run in a directory. */
  listModels(directory: string): Promise<readonly EngineModel[]>;

  /** Switch the model a session uses; `model` is `providerID/modelID`. */
  setSessionModel(sessionId: string, model: string): Promise<void>;

  /** Apply a partial session update (title, archive state, permission preset). */
  updateSession(input: UpdateSessionInput): Promise<EngineSession>;

  /** Duplicate a session, optionally up to a message boundary. */
  forkSession(sessionId: string, before?: string): Promise<EngineSession>;

  /** Export a session's metadata and durable messages. */
  exportSession(sessionId: string): Promise<EngineSessionExport>;

  /** Ask the engine to compact a session's context. */
  compactSession(sessionId: string): Promise<void>;

  /** Context-window accounting for a session. */
  contextUsage(sessionId: string): Promise<EngineContextUsage>;

  /** Account usage budgets from the engine; null for local-only accounts. */
  usageLimits(directory: string): Promise<EngineUsageLimits | null>;

  /** Prompts queued behind the running turn. */
  listInbox(sessionId: string): Promise<readonly EngineInboxItem[]>;

  /** Drop a queued prompt. */
  cancelInbox(sessionId: string, itemId: string): Promise<void>;

  /** Change a queued prompt's delivery between steer and queue. */
  updateInbox(sessionId: string, itemId: string, delivery: "steer" | "queue"): Promise<void>;

  /** Worktree directories registered for a project. */
  listWorktrees(projectId: string): Promise<readonly string[]>;

  /** Create a worktree and return its directory. */
  createWorktree(projectId: string, options?: WorktreeCreateOptions): Promise<string>;

  /** Remove a worktree; force skips the dirty-tree check. */
  removeWorktree(projectId: string, directory: string, force?: boolean): Promise<void>;

  /** Working-tree status for a directory, per file. */
  vcsStatus(directory: string): Promise<readonly EngineVcsFile[]>;

  /** Every uncommitted working-tree change in a directory, including untracked files. */
  workingDiff(directory: string): Promise<readonly EngineFileDiff[]>;

  /** Branch names known to the repository. */
  listBranches(directory: string, limit?: number): Promise<readonly string[]>;

  /** Case-insensitive file search rooted at a directory. */
  searchFiles(directory: string, query: string, limit?: number): Promise<readonly string[]>;

  /** Cancel the in-flight prompt for a session. */
  cancelPrompt(sessionId: string): Promise<void>;

  /** Attach to the terminal rooted at a directory, creating it on first use. */
  ensureTerminal(input: TerminalEnsureInput): Promise<TerminalSessionInfo>;

  /** Send keystrokes (or pasted text) to a terminal. */
  writeTerminal(id: string, data: string): Promise<void>;

  /** Resize the terminal's PTY. */
  resizeTerminal(id: string, cols: number, rows: number): Promise<void>;

  /** Kill a terminal and release its PTY. */
  closeTerminal(id: string): Promise<void>;

  /** Output, exit and title events for every terminal. */
  onTerminalEvent(listener: (event: TerminalEvent) => void): () => void;
}
