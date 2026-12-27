import { homedir } from "node:os";
import type { Engine } from "../engine/engine";
import type {
  CreateSessionOptions,
  EngineCommand,
  EngineContextUsage,
  EngineEvent,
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

export type SessionEventListener = (event: EngineEvent) => void;

/**
 * Main-process coordinator between the session IPC bridge and the engine.
 * It starts the engine once, subscribes each session's event stream, and
 * forwards events to the renderer. No upstream client type crosses this file.
 */
export class SessionController {
  private readonly engine: Engine;
  private readonly listeners = new Set<SessionEventListener>();
  private readonly unsubscribers = new Map<string, () => void>();
  private handle: EngineHandle | null = null;

  constructor(engine: Engine) {
    this.engine = engine;
  }

  onEvent(listener: SessionEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Subscribe one internal consumer (such as the fanout planner) to a session's
   * stream. This also ensures the renderer-forwarding subscription exists.
   */
  subscribeEvents(sessionId: string, listener: SessionEventListener): () => void {
    this.subscribe(sessionId);
    return this.engine.events$(sessionId).subscribe(listener);
  }

  async create(directory: string, opts?: CreateSessionOptions): Promise<EngineSession> {
    if (this.handle === null) {
      this.handle = await this.engine.startEngine(directory);
    }

    const session = await this.engine.createSession(directory, opts);
    this.subscribe(session.id);
    return session;
  }

  /** Subscribe once per session, including sessions restored after a relaunch. */
  private subscribe(sessionId: string): void {
    if (this.unsubscribers.has(sessionId)) {
      return;
    }
    const unsubscribe = this.engine.events$(sessionId).subscribe((event) => {
      for (const listener of this.listeners) {
        listener(event);
      }
    });
    this.unsubscribers.set(sessionId, unsubscribe);
  }

  moveSession(sessionId: string, directory: string): Promise<void> {
    return this.engine.moveSession(sessionId, directory);
  }

  async history(sessionId: string): Promise<readonly EngineMessage[]> {
    const messages = await this.engine.history(sessionId);
    this.subscribe(sessionId);
    return messages;
  }

  async ensureTerminal(input: TerminalEnsureInput): Promise<TerminalSessionInfo> {
    await this.ensureStarted(input.directory);
    return this.engine.ensureTerminal(input);
  }

  writeTerminal(id: string, data: string): Promise<void> {
    return this.engine.writeTerminal(id, data);
  }

  resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
    return this.engine.resizeTerminal(id, cols, rows);
  }

  closeTerminal(id: string): Promise<void> {
    return this.engine.closeTerminal(id);
  }

  onTerminalEvent(listener: (event: TerminalEvent) => void): () => void {
    return this.engine.onTerminalEvent(listener);
  }

  async listSessions(options?: SessionListOptions): Promise<readonly EngineSession[]> {
    await this.ensureStarted(options?.directory);
    return this.engine.listSessions(options);
  }

  renameSession(sessionId: string, title: string): Promise<EngineSession> {
    return this.engine.renameSession(sessionId, title);
  }

  runningSessions(): Promise<readonly string[]> {
    return this.engine.runningSessions();
  }

  pendingPermissions(directory?: string): Promise<readonly EnginePendingPermission[]> {
    return this.engine.pendingPermissions(directory);
  }

  diff(sessionId: string): Promise<readonly EngineFileDiff[]> {
    return this.engine.diff(sessionId);
  }

  revertChanges(
    sessionId: string,
    directory: string,
    files?: readonly string[],
  ): Promise<EngineRevert> {
    return this.engine.revertChanges(sessionId, directory, files);
  }

  undoRevert(sessionId: string): Promise<void> {
    return this.engine.undoRevert(sessionId);
  }

  sendPrompt(sessionId: string, input: PromptInput): Promise<void> {
    return this.engine.sendPrompt(sessionId, input);
  }

  async listCommands(directory: string): Promise<readonly EngineCommand[]> {
    await this.ensureStarted(directory);
    return this.engine.listCommands(directory);
  }

  runCommand(
    sessionId: string,
    name: string,
    text: string,
    files?: readonly string[],
  ): Promise<void> {
    return this.engine.runCommand(sessionId, name, text, files);
  }

  async listSkills(directory: string): Promise<readonly EngineSkill[]> {
    await this.ensureStarted(directory);
    return this.engine.listSkills(directory);
  }

  activateSkill(sessionId: string, skillId: string): Promise<void> {
    return this.engine.activateSkill(sessionId, skillId);
  }

  cancelPrompt(sessionId: string): Promise<void> {
    return this.engine.cancelPrompt(sessionId);
  }

  replyPermission(requestId: string, reply: PermissionReply, message?: string): Promise<void> {
    return this.engine.replyPermission(requestId, reply, message);
  }

  pendingForms(sessionId: string): Promise<readonly EngineForm[]> {
    return this.engine.pendingForms(sessionId);
  }

  replyForm(formId: string, answer: FormAnswers): Promise<void> {
    return this.engine.replyForm(formId, answer);
  }

  cancelForm(formId: string, message?: string): Promise<void> {
    return this.engine.cancelForm(formId, message);
  }

  listSavedPermissions(): Promise<readonly EnginePermissionRule[]> {
    return this.engine.listSavedPermissions();
  }

  revokeSavedPermission(id: string): Promise<void> {
    return this.engine.revokeSavedPermission(id);
  }

  updateSavedPermission(id: string, patch: SavedPermissionPatch): Promise<void> {
    return this.engine.updateSavedPermission(id, patch);
  }

  async listModels(directory: string): Promise<readonly EngineModel[]> {
    await this.ensureStarted(directory);
    return this.engine.listModels(directory);
  }

  async setSessionModel(sessionId: string, model: string): Promise<void> {
    await this.ensureStarted();
    return this.engine.setSessionModel(sessionId, model);
  }

  async updateSession(input: UpdateSessionInput): Promise<EngineSession> {
    await this.ensureStarted();
    return this.engine.updateSession(input);
  }

  async forkSession(sessionId: string, before?: string): Promise<EngineSession> {
    await this.ensureStarted();
    const session = await this.engine.forkSession(sessionId, before);
    this.subscribe(session.id);
    return session;
  }

  async exportSession(sessionId: string): Promise<EngineSessionExport> {
    await this.ensureStarted();
    return this.engine.exportSession(sessionId);
  }

  async compactSession(sessionId: string): Promise<void> {
    await this.ensureStarted();
    return this.engine.compactSession(sessionId);
  }

  async contextUsage(sessionId: string): Promise<EngineContextUsage> {
    await this.ensureStarted();
    return this.engine.contextUsage(sessionId);
  }

  async usageLimits(directory: string): Promise<EngineUsageLimits | null> {
    await this.ensureStarted(directory);
    return this.engine.usageLimits(directory);
  }

  async listInbox(sessionId: string): Promise<readonly EngineInboxItem[]> {
    await this.ensureStarted();
    return this.engine.listInbox(sessionId);
  }

  async cancelInbox(sessionId: string, itemId: string): Promise<void> {
    await this.ensureStarted();
    return this.engine.cancelInbox(sessionId, itemId);
  }

  async updateInbox(
    sessionId: string,
    itemId: string,
    delivery: "steer" | "queue",
  ): Promise<void> {
    await this.ensureStarted();
    return this.engine.updateInbox(sessionId, itemId, delivery);
  }

  async listWorktrees(projectId: string): Promise<readonly string[]> {
    await this.ensureStarted();
    return this.engine.listWorktrees(projectId);
  }

  async createWorktree(projectId: string, options?: WorktreeCreateOptions): Promise<string> {
    await this.ensureStarted();
    return this.engine.createWorktree(projectId, options);
  }

  async removeWorktree(projectId: string, directory: string, force?: boolean): Promise<void> {
    await this.ensureStarted();
    return this.engine.removeWorktree(projectId, directory, force);
  }

  async vcsStatus(directory: string): Promise<readonly EngineVcsFile[]> {
    await this.ensureStarted(directory);
    return this.engine.vcsStatus(directory);
  }

  async workingDiff(directory: string): Promise<readonly EngineFileDiff[]> {
    await this.ensureStarted(directory);
    return this.engine.workingDiff(directory);
  }

  async listBranches(directory: string, limit?: number): Promise<readonly string[]> {
    await this.ensureStarted(directory);
    return this.engine.listBranches(directory, limit);
  }

  async searchFiles(
    directory: string,
    query: string,
    limit?: number,
  ): Promise<readonly string[]> {
    await this.ensureStarted(directory);
    return this.engine.searchFiles(directory, query, limit);
  }

  private async ensureStarted(directory?: string): Promise<void> {
    if (this.handle === null) {
      this.handle = await this.engine.startEngine(directory ?? homedir());
    }
  }

  async dispose(): Promise<void> {
    for (const unsubscribe of this.unsubscribers.values()) {
      unsubscribe();
    }
    this.unsubscribers.clear();
    this.listeners.clear();

    if (this.handle !== null) {
      const handle = this.handle;
      this.handle = null;
      await this.engine.stopEngine(handle);
    }
  }
}
