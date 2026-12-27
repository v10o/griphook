import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  PROJECT_CHANNELS,
  type CommitResult,
  type ProjectOpenResult,
  type ProjectSummary,
  type ProjectWorkingTree,
  type ProjectsApi,
} from "../shared/project-types";
import {
  COMMAND_CHANNEL,
  EDIT_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  OPEN_IN_EDITOR_CHANNEL,
  OPEN_SESSION_CHANNEL,
  PICK_DIRECTORY_CHANNEL,
  PICK_FILES_CHANNEL,
  PICK_PREVIEW_FILE_CHANNEL,
  SAVE_PASTED_IMAGE_CHANNEL,
  SAVE_TEXT_CHANNEL,
  SYSTEM_INFO_CHANNEL,
  WINDOW_CLOSE_CHANNEL,
  WINDOW_MINIMIZE_CHANNEL,
  WINDOW_QUIT_CHANNEL,
  type AppCommand,
  type EditAction,
  type SystemApi,
  type SystemInfo,
} from "../shared/system-types";
import {
  BROWSER_CHANNELS,
  type BrowserApi,
  type BrowserBounds,
  type BrowserState,
} from "../shared/browser-types";
import {
  CREDENTIAL_CHANNELS,
  type CredentialProvider,
  type CredentialTestResult,
  type CredentialsApi,
  type ProviderCredential,
} from "../shared/credentials-types";
import {
  ONBOARDING_CHANNELS,
  type ConnectionTestResult,
  type OnboardingApi,
  type OnboardingCompletion,
  type OnboardingProvider,
  type OnboardingStatus,
} from "../shared/onboarding-types";
import {
  SETTINGS_CHANNELS,
  type AppearancePatch,
  type AppSettings,
  type FanoutDefaultsPatch,
  type SettingsApi,
} from "../shared/settings-types";
import {
  FANOUT_CHANNELS,
  type Fanout,
  type FanoutApi,
  type FanoutCreateInput,
  type FanoutPlan,
  type FanoutPreflight,
  type FanoutSummary,
  type FanoutTaskAutonomy,
} from "../shared/fanout-types";
import {
  TERMINAL_CHANNELS,
  type TerminalApi,
  type TerminalEnsureInput,
  type TerminalEvent,
  type TerminalSessionInfo,
} from "../shared/terminal-types";
import {
  SECURITY_CHANNELS,
  type SecurityApi,
  type SecurityConfig,
  type SecurityEvent,
  type SecurityExportFormat,
  type SecurityFinding,
  type SecurityHistoryEntry,
  type SecurityRulesCompileResult,
  type SecurityRulesFile,
  type SecurityScanRequest,
  type SecurityScanResult,
  type SecurityStats,
  type SecurityStatus,
} from "../shared/security-types";
import {
  SESSION_CHANNELS,
  type CreateSessionOptions,
  type EngineCommand,
  type EngineContextUsage,
  type EngineEvent,
  type EngineFileDiff,
  type EngineRevert,
  type EngineForm,
  type EngineInboxItem,
  type EngineMessage,
  type EngineModel,
  type EnginePendingPermission,
  type EnginePermissionRule,
  type EngineSession,
  type EngineSessionExport,
  type EngineSkill,
  type EngineUsageLimits,
  type EngineVcsFile,
  type FormAnswers,
  type PermissionReply,
  type PromptInput,
  type SavedPermissionPatch,
  type SessionListOptions,
  type SessionsApi,
  type UpdateSessionInput,
  type WorktreeCreateOptions,
} from "../shared/engine-types";

async function invoke<T>(channel: string, ...args: readonly unknown[]): Promise<T> {
  return (await ipcRenderer.invoke(channel, ...args)) as T;
}

const projects: ProjectsApi = {
  listRecent: () => invoke<ProjectSummary[]>(PROJECT_CHANNELS.listRecent),
  openFolder: () => invoke<ProjectOpenResult>(PROJECT_CHANNELS.openFolder),
  openRecent: (path) => invoke<ProjectOpenResult>(PROJECT_CHANNELS.openRecent, path),
  relink: (path) => invoke<ProjectOpenResult>(PROJECT_CHANNELS.relink, path),
  removeRecent: (path) => invoke<void>(PROJECT_CHANNELS.removeRecent, path),
  rename: (path, name) => invoke<ProjectSummary>(PROJECT_CHANNELS.rename, path, name),
  reorder: (paths) => invoke<readonly ProjectSummary[]>(PROJECT_CHANNELS.reorder, paths),
  reveal: (path) => invoke<void>(PROJECT_CHANNELS.reveal, path),
  branch: (path) => invoke<string | null>(PROJECT_CHANNELS.branch, path),
  createBranch: (path, name, from) =>
    invoke<void>(PROJECT_CHANNELS.createBranch, path, name, from),
  workingTree: (path) => invoke<ProjectWorkingTree>(PROJECT_CHANNELS.workingTree, path),
  generatedPaths: (path, files) =>
    invoke<readonly string[]>(PROJECT_CHANNELS.generatedPaths, path, files),
  commit: (directory, files, message) =>
    invoke<CommitResult>(PROJECT_CHANNELS.commit, directory, files, message),
  testCommand: (path) => invoke<string | null>(PROJECT_CHANNELS.testCommand, path),
};

const sessions: SessionsApi = {
  create: (directory: string, opts?: CreateSessionOptions) =>
    invoke<EngineSession>(SESSION_CHANNELS.create, directory, opts),
  moveSession: (sessionId: string, directory: string) =>
    invoke<void>(SESSION_CHANNELS.move, sessionId, directory),
  history: (sessionId: string) => invoke<readonly EngineMessage[]>(SESSION_CHANNELS.history, sessionId),
  listSessions: (options?: SessionListOptions) =>
    invoke<readonly EngineSession[]>(SESSION_CHANNELS.list, options),
  renameSession: (sessionId: string, title: string) =>
    invoke<EngineSession>(SESSION_CHANNELS.rename, sessionId, title),
  runningSessions: () => invoke<readonly string[]>(SESSION_CHANNELS.active),
  pendingPermissions: (directory?: string) =>
    invoke<readonly EnginePendingPermission[]>(SESSION_CHANNELS.pendingPermissions, directory),
  diff: (sessionId: string) => invoke<readonly EngineFileDiff[]>(SESSION_CHANNELS.diff, sessionId),
  revertChanges: (sessionId: string, directory: string, files?: readonly string[]) =>
    invoke<EngineRevert>(SESSION_CHANNELS.revertChanges, sessionId, directory, files),
  undoRevert: (sessionId: string) => invoke<void>(SESSION_CHANNELS.undoRevert, sessionId),
  sendPrompt: (sessionId: string, input: PromptInput) =>
    invoke<void>(SESSION_CHANNELS.sendPrompt, sessionId, input),
  listCommands: (directory: string) =>
    invoke<readonly EngineCommand[]>(SESSION_CHANNELS.listCommands, directory),
  runCommand: (sessionId: string, name: string, text: string, files?: readonly string[]) =>
    invoke<void>(SESSION_CHANNELS.runCommand, sessionId, name, text, files),
  listSkills: (directory: string) =>
    invoke<readonly EngineSkill[]>(SESSION_CHANNELS.listSkills, directory),
  activateSkill: (sessionId: string, skillId: string) =>
    invoke<void>(SESSION_CHANNELS.activateSkill, sessionId, skillId),
  cancelPrompt: (sessionId: string) =>
    invoke<void>(SESSION_CHANNELS.cancelPrompt, sessionId),
  replyPermission: (requestId: string, reply: PermissionReply, message?: string) =>
    invoke<void>(SESSION_CHANNELS.replyPermission, requestId, reply, message),
  pendingForms: (sessionId: string) =>
    invoke<readonly EngineForm[]>(SESSION_CHANNELS.pendingForms, sessionId),
  replyForm: (formId: string, answer: FormAnswers) =>
    invoke<void>(SESSION_CHANNELS.replyForm, formId, answer),
  cancelForm: (formId: string, message?: string) =>
    invoke<void>(SESSION_CHANNELS.cancelForm, formId, message),
  listSavedPermissions: () =>
    invoke<readonly EnginePermissionRule[]>(SESSION_CHANNELS.listSavedPermissions),
  revokeSavedPermission: (id: string) =>
    invoke<void>(SESSION_CHANNELS.revokeSavedPermission, id),
  updateSavedPermission: (id: string, patch: SavedPermissionPatch) =>
    invoke<void>(SESSION_CHANNELS.updateSavedPermission, id, patch),
  listModels: (directory: string) =>
    invoke<readonly EngineModel[]>(SESSION_CHANNELS.listModels, directory),
  setSessionModel: (sessionId: string, model: string) =>
    invoke<void>(SESSION_CHANNELS.setSessionModel, sessionId, model),
  updateSession: (input: UpdateSessionInput) =>
    invoke<EngineSession>(SESSION_CHANNELS.updateSession, input),
  forkSession: (sessionId: string, before?: string) =>
    invoke<EngineSession>(SESSION_CHANNELS.forkSession, sessionId, before),
  exportSession: (sessionId: string) =>
    invoke<EngineSessionExport>(SESSION_CHANNELS.exportSession, sessionId),
  compactSession: (sessionId: string) =>
    invoke<void>(SESSION_CHANNELS.compactSession, sessionId),
  contextUsage: (sessionId: string) =>
    invoke<EngineContextUsage>(SESSION_CHANNELS.contextUsage, sessionId),
  usageLimits: (directory: string) =>
    invoke<EngineUsageLimits | null>(SESSION_CHANNELS.usageLimits, directory),
  listInbox: (sessionId: string) =>
    invoke<readonly EngineInboxItem[]>(SESSION_CHANNELS.listInbox, sessionId),
  cancelInbox: (sessionId: string, itemId: string) =>
    invoke<void>(SESSION_CHANNELS.cancelInbox, sessionId, itemId),
  updateInbox: (sessionId: string, itemId: string, delivery: "steer" | "queue") =>
    invoke<void>(SESSION_CHANNELS.updateInbox, sessionId, itemId, delivery),
  listWorktrees: (projectId: string) =>
    invoke<readonly string[]>(SESSION_CHANNELS.listWorktrees, projectId),
  createWorktree: (projectId: string, options?: WorktreeCreateOptions) =>
    invoke<string>(SESSION_CHANNELS.createWorktree, projectId, options),
  removeWorktree: (projectId: string, directory: string, force?: boolean) =>
    invoke<void>(SESSION_CHANNELS.removeWorktree, projectId, directory, force),
  vcsStatus: (directory: string) =>
    invoke<readonly EngineVcsFile[]>(SESSION_CHANNELS.vcsStatus, directory),
  workingDiff: (directory: string) =>
    invoke<readonly EngineFileDiff[]>(SESSION_CHANNELS.workingDiff, directory),
  listBranches: (directory: string, limit?: number) =>
    invoke<readonly string[]>(SESSION_CHANNELS.listBranches, directory, limit),
  searchFiles: (directory: string, query: string, limit?: number) =>
    invoke<readonly string[]>(SESSION_CHANNELS.searchFiles, directory, query, limit),
  onEvent: (listener: (event: EngineEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, event: EngineEvent): void => {
      listener(event);
    };
    ipcRenderer.on(SESSION_CHANNELS.event, handler);
    return () => {
      ipcRenderer.removeListener(SESSION_CHANNELS.event, handler);
    };
  },
};

const system: SystemApi = {
  openExternal: (url: string) => invoke<void>(OPEN_EXTERNAL_CHANNEL, url),
  openInEditor: (directory: string, file: string) =>
    invoke<void>(OPEN_IN_EDITOR_CHANNEL, directory, file),
  pickDirectory: () => invoke<string | null>(PICK_DIRECTORY_CHANNEL),
  pickFiles: () => invoke<readonly string[]>(PICK_FILES_CHANNEL),
  pickPreviewFile: () => invoke<string | null>(PICK_PREVIEW_FILE_CHANNEL),
  saveText: (defaultName: string, text: string) =>
    invoke<string | null>(SAVE_TEXT_CHANNEL, defaultName, text),
  savePastedImage: (data: Uint8Array, mime: string) =>
    invoke<string>(SAVE_PASTED_IMAGE_CHANNEL, data, mime),
  getInfo: () => invoke<SystemInfo>(SYSTEM_INFO_CHANNEL),
  minimizeWindow: () => invoke<void>(WINDOW_MINIMIZE_CHANNEL),
  closeWindow: () => invoke<void>(WINDOW_CLOSE_CHANNEL),
  quitApp: () => invoke<void>(WINDOW_QUIT_CHANNEL),
  edit: (action: EditAction) => invoke<void>(EDIT_CHANNEL, action),
  onCommand: (listener: (command: AppCommand) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, command: AppCommand): void => {
      listener(command);
    };
    ipcRenderer.on(COMMAND_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(COMMAND_CHANNEL, handler);
    };
  },
  onOpenSession: (listener: (sessionId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, sessionId: string): void => {
      listener(sessionId);
    };
    ipcRenderer.on(OPEN_SESSION_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(OPEN_SESSION_CHANNEL, handler);
    };
  },
};

const credentials: CredentialsApi = {
  list: () => invoke<ProviderCredential[]>(CREDENTIAL_CHANNELS.list),
  providers: () => invoke<CredentialProvider[]>(CREDENTIAL_CHANNELS.providers),
  add: (providerID: string, key: string) =>
    invoke<CredentialTestResult>(CREDENTIAL_CHANNELS.add, providerID, key),
  remove: (credentialID: string) => invoke<void>(CREDENTIAL_CHANNELS.remove, credentialID),
};

const onboarding: OnboardingApi = {
  status: () => invoke<OnboardingStatus>(ONBOARDING_CHANNELS.status),
  providers: () => invoke<readonly OnboardingProvider[]>(ONBOARDING_CHANNELS.providers),
  testConnection: (providerID: string, key: string | null) =>
    invoke<ConnectionTestResult>(ONBOARDING_CHANNELS.testConnection, providerID, key),
  complete: (options: OnboardingCompletion) =>
    invoke<void>(ONBOARDING_CHANNELS.complete, options),
  skip: () => invoke<void>(ONBOARDING_CHANNELS.skip),
};

const settings: SettingsApi = {
  get: () => invoke<AppSettings>(SETTINGS_CHANNELS.get),
  setDefaultCodebase: (path: string | null) =>
    invoke<AppSettings>(SETTINGS_CHANNELS.setDefaultCodebase, path),
  setDailyTokenLimit: (limit: number | null) =>
    invoke<AppSettings>(SETTINGS_CHANNELS.setDailyTokenLimit, limit),
  setProjectNotifications: (path: string, muted: boolean) =>
    invoke<AppSettings>(SETTINGS_CHANNELS.setProjectNotifications, { path, muted }),
  setAppearance: (patch: AppearancePatch) =>
    invoke<AppSettings>(SETTINGS_CHANNELS.setAppearance, patch),
  setFanoutDefaults: (patch: FanoutDefaultsPatch) =>
    invoke<AppSettings>(SETTINGS_CHANNELS.setFanoutDefaults, patch),
};

const browser: BrowserApi = {
  navigate: (input: string, root: string) =>
    invoke<void>(BROWSER_CHANNELS.navigate, input, root),
  back: () => invoke<void>(BROWSER_CHANNELS.back),
  forward: () => invoke<void>(BROWSER_CHANNELS.forward),
  reload: () => invoke<void>(BROWSER_CHANNELS.reload),
  stop: () => invoke<void>(BROWSER_CHANNELS.stop),
  setBounds: (bounds: BrowserBounds | null) =>
    invoke<void>(BROWSER_CHANNELS.setBounds, bounds),
  state: () => invoke<BrowserState>(BROWSER_CHANNELS.state),
  onState: (listener: (state: BrowserState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: BrowserState): void => {
      listener(state);
    };
    ipcRenderer.on(BROWSER_CHANNELS.event, handler);
    return () => {
      ipcRenderer.removeListener(BROWSER_CHANNELS.event, handler);
    };
  },
};

const fanout: FanoutApi = {
  list: () => invoke<readonly FanoutSummary[]>(FANOUT_CHANNELS.list),
  create: (input: FanoutCreateInput) => invoke<Fanout>(FANOUT_CHANNELS.create, input),
  get: (id: string) => invoke<Fanout | null>(FANOUT_CHANNELS.get, id),
  savePlan: (id: string, plan: FanoutPlan) =>
    invoke<Fanout>(FANOUT_CHANNELS.savePlan, id, plan),
  preflight: (id: string, plan: FanoutPlan, targetBranch: string, maxParallel: number) =>
    invoke<FanoutPreflight>(
      FANOUT_CHANNELS.preflight,
      id,
      plan,
      targetBranch,
      maxParallel,
    ),
  approve: (id: string, plan: FanoutPlan, targetBranch: string, maxParallel: number) =>
    invoke<Fanout>(FANOUT_CHANNELS.approve, id, plan, targetBranch, maxParallel),
  answer: (id: string, itemId: string, answer: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.answer, id, itemId, answer),
  startEarly: (id: string, taskId: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.startEarly, id, taskId),
  retry: (id: string, taskId: string, notes?: string | null) =>
    invoke<Fanout>(FANOUT_CHANNELS.retry, id, taskId, notes ?? null),
  recoverTask: (id: string, taskId: string, notes?: string | null) =>
    invoke<Fanout>(FANOUT_CHANNELS.recoverTask, id, taskId, notes ?? null),
  pause: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.pause, id),
  resume: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.resume, id),
  recoverRun: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.recoverRun, id),
  stop: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.stop, id),
  message: (id: string, taskId: string, text: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.message, id, taskId, text),
  stopTask: (id: string, taskId: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.stopTask, id, taskId),
  setModel: (id: string, taskId: string, model: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.setModel, id, taskId, model),
  skipTask: (id: string, taskId: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.skipTask, id, taskId),
  setAutonomy: (id: string, taskId: string, autonomy: FanoutTaskAutonomy) =>
    invoke<Fanout>(FANOUT_CHANNELS.setAutonomy, id, taskId, autonomy),
  laneHistory: (id: string, taskId: string) =>
    invoke<readonly EngineMessage[]>(FANOUT_CHANNELS.laneHistory, id, taskId),
  laneDiff: (id: string, taskId: string) =>
    invoke<readonly EngineFileDiff[]>(FANOUT_CHANNELS.laneDiff, id, taskId),
  rerunChecks: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.rerunChecks, id),
  acceptOverlap: (id: string, overlapId: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.acceptOverlap, id, overlapId),
  rejectOverlap: (id: string, overlapId: string, note: string) =>
    invoke<Fanout>(FANOUT_CHANNELS.rejectOverlap, id, overlapId, note),
  finalize: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.finalize, id),
  reuse: (id: string) => invoke<Fanout>(FANOUT_CHANNELS.reuse, id),
  onEvent: (listener: (fanout: Fanout) => void) => {
    const handler = (_event: IpcRendererEvent, fanout: Fanout): void => {
      listener(fanout);
    };
    ipcRenderer.on(FANOUT_CHANNELS.event, handler);
    return () => {
      ipcRenderer.removeListener(FANOUT_CHANNELS.event, handler);
    };
  },
};

const security: SecurityApi = {
  status: () => invoke<SecurityStatus>(SECURITY_CHANNELS.status),
  check: (config: SecurityConfig) =>
    invoke<{ readonly status: string }>(SECURITY_CHANNELS.check, config),
  scan: (request: SecurityScanRequest) =>
    invoke<SecurityScanResult>(SECURITY_CHANNELS.scan, request),
  cancel: () => invoke<void>(SECURITY_CHANNELS.cancel),
  history: () => invoke<readonly SecurityHistoryEntry[]>(SECURITY_CHANNELS.history),
  readReport: (id: string) =>
    invoke<SecurityScanResult | null>(SECURITY_CHANNELS.readReport, id),
  export: (
    format: SecurityExportFormat,
    findings: readonly SecurityFinding[],
    stats: SecurityStats,
  ) => invoke<string>(SECURITY_CHANNELS.export, format, findings, stats),
  serveReport: (id: string) => invoke<string>(SECURITY_CHANNELS.serveReport, id),
  models: (provider, baseUrl, allowRemote) =>
    invoke<readonly string[]>(SECURITY_CHANNELS.models, provider, baseUrl, allowRemote),
  rulesRead: (file: string) =>
    invoke<SecurityRulesFile>(SECURITY_CHANNELS.rulesRead, file),
  rulesWrite: (file: string, text: string) =>
    invoke<SecurityRulesFile>(SECURITY_CHANNELS.rulesWrite, file, text),
  rulesInit: (file: string) =>
    invoke<SecurityRulesFile>(SECURITY_CHANNELS.rulesInit, file),
  rulesCompile: (file: string, config: SecurityConfig) =>
    invoke<SecurityRulesCompileResult>(SECURITY_CHANNELS.rulesCompile, file, config),
  onEvent: (listener: (event: SecurityEvent) => void) => {
    const handler = (_event: IpcRendererEvent, event: SecurityEvent): void => {
      listener(event);
    };
    ipcRenderer.on(SECURITY_CHANNELS.event, handler);
    return () => {
      ipcRenderer.removeListener(SECURITY_CHANNELS.event, handler);
    };
  },
};

const terminal: TerminalApi = {
  ensure: (input: TerminalEnsureInput) =>
    invoke<TerminalSessionInfo>(TERMINAL_CHANNELS.ensure, input),
  write: (id: string, data: string) =>
    invoke<void>(TERMINAL_CHANNELS.write, id, data),
  resize: (id: string, cols: number, rows: number) =>
    invoke<void>(TERMINAL_CHANNELS.resize, id, cols, rows),
  close: (id: string) => invoke<void>(TERMINAL_CHANNELS.close, id),
  onEvent: (listener: (event: TerminalEvent) => void) => {
    const handler = (_event: IpcRendererEvent, event: TerminalEvent): void => {
      listener(event);
    };
    ipcRenderer.on(TERMINAL_CHANNELS.event, handler);
    return () => {
      ipcRenderer.removeListener(TERMINAL_CHANNELS.event, handler);
    };
  },
};

contextBridge.exposeInMainWorld("griphook", {
  projects,
  sessions,
  system,
  credentials,
  onboarding,
  settings,
  browser,
  fanout,
  terminal,
  security,
});
