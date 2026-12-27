import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from "solid-js";
import type { AppActions } from "../actions";
import {
  AUTOMATIC_MODEL,
  classifyWorkload,
  pickAutoModel,
  readAutoModelState,
  writeAutoModelState,
} from "../auto-model";
import type { AutoModelState, ModelRole } from "../auto-model";
import { autonomyPreset, readAutonomyState, writeAutonomyState } from "../autonomy";
import type { AutonomyLevel } from "../autonomy";
import {
  readBrowserTabOpen,
  readPanelTab,
  readTerminalTabOpen,
  writeBrowserTabOpen,
  writePanelTab,
  writeTerminalTabOpen,
} from "../browser";
import type { PanelTab } from "../browser";
import { APP_SLASH_COMMANDS, mergeSlashCommands, parseSlashInput } from "../slash";
import type { SlashCommandItem } from "../slash";
import { clampPanelWidth, readPanelWidth, writePanelWidth } from "../panel-width";
import { defaultDiffFile, moveDiffSelection, normalizeDiffView } from "../changes";
import type { DiffView } from "../changes";
import { draftCommitMessage } from "../commit";
import { credentialImpact, sessionsUsingProvider } from "../credentials";
import { displayError, directoryName, formatDuration, shortSessionId } from "../format";
import {
  dismissAutomationHint as persistAutomationHintDismissed,
  isAutomationHintDismissed,
} from "../home-hint";
import { createNavigationHistory } from "../navigation-history";
import type { HistoryEntry } from "../navigation-history";
import { permissionFacts } from "../permission-context";
import { changedPlanSteps, latestPlan, planProgress, planSignature } from "../plan";
import type { Plan } from "../plan";
import { queueEntries } from "../queue";
import type { QueueEntry } from "../queue";
import {
  readRunChoices,
  runChoiceFor,
  withRunChoice,
  worktreeName,
  writeRunChoices,
} from "../run-context";
import type { RunChoice, RunChoices } from "../run-context";
import {
  ALL_SESSIONS,
  filterSessionRows,
  groupSessionRows,
  SESSION_STATE_LABELS,
  splitArchived,
} from "../session-list";
import type {
  SessionListFilter,
  SessionRow,
  SessionState,
  SessionStatusFilter,
} from "../session-list";
import type { SettingsSection } from "../settings-meta";
import {
  appendUserMessage,
  applyEvent,
  beginPrompt,
  beginStop,
  clearPermission,
  endStop,
  flushBuffers,
  LOCAL_MESSAGE_PREFIX,
  mergeHistory,
  queuePermission,
  restorePermission,
  setHistory,
} from "../session-stream";
import type { DisplayMessage, SessionStreamState as StreamState } from "../session-stream";
import { conversationMarkdown, exportFileName } from "../session-export";
import { forkBoundary } from "../session-actions";
import { createStreamStore } from "../stream-store";
import {
  emptyLedger,
  parseTokenLimit,
  readUsageLedger,
  recordUsage,
  usageMeter,
  usageToday,
  writeUsageLedger,
} from "../usage";
import type { UsageLedger } from "../usage";
import {
  clearLastSession,
  pickRestorableSession,
  readLastSession,
  writeLastSession,
} from "../last-session";
import type { BrowserBounds, BrowserState } from "../../shared/browser-types";
import type {
  Fanout,
  FanoutPlan,
  FanoutPreflight,
  FanoutSummary,
} from "../../shared/fanout-types";
import { fanoutReportMarkdown } from "../../shared/fanout-report";
import type {
  SecurityConfig,
  SecurityEvent,
  SecurityExportFormat,
  SecurityFinding,
  SecurityHistoryEntry,
  SecurityRulesFile,
  SecurityStats,
  SecurityStatus,
  SecurityTokenStats,
} from "../../shared/security-types";
import {
  defaultSecurityConfig,
  isCloudModel,
  readSecurityConfig,
  writeSecurityConfig,
} from "../security-config";
import { securityConsentRequired } from "../../shared/security-policy";
import type {
  CredentialProvider,
  CredentialTestResult,
  ProviderCredential,
} from "../../shared/credentials-types";
import type {
  EngineCommand,
  EngineContextUsage,
  EngineEvent,
  EngineFileDiff,
  EngineForm,
  EngineFormField,
  EngineInboxItem,
  EngineModel,
  EnginePermissionRule,
  EngineRevert,
  EngineSession,
  EngineSkill,
  FormAnswers,
  PermissionReply,
  PermissionRequestEvent,
  SessionOutcome,
} from "../../shared/engine-types";
import { READ_ONLY_PERMISSIONS } from "../../shared/engine-types";
import type { OnboardingProvider } from "../../shared/onboarding-types";
import type { ProjectOpenResult, ProjectSummary } from "../../shared/project-types";
import type {
  AppearancePatch,
  AppSettings,
  FanoutDefaultsPatch,
} from "../../shared/settings-types";
import type { AppCommand, EditAction, SystemInfo } from "../../shared/system-types";

export type SessionTab = "conversation" | "changes";

export interface SessionGroup {
  readonly label: string;
  readonly items: readonly EngineSession[];
}

export interface FanoutProject {
  readonly project: ProjectSummary;
  readonly running: number;
  readonly approval: number;
}

export interface CommitFailure {
  readonly message: string;
  readonly output: string;
}

export interface CommitNotice {
  readonly hash: string;
  readonly files: number;
}

export interface StatusChipModel {
  readonly label: string;
  readonly dot: string;
  readonly tone: string;
}

export interface AppStoreDeps {
  readonly actions: AppActions;
  readonly storage: Storage;
}

/** The app-side equivalent of opencode's initialize command. */
const INIT_PROMPT =
  "Initialize AGENTS.md for this repository. Inspect the project structure, conventions and test commands, then create or update AGENTS.md with concise instructions for future coding agents. Do not make unrelated changes.";

const PANEL_OPEN_KEY = "griphook.panelOpen";
const RAIL_OPEN_KEY = "griphook.railOpen";
const PLAN_COLLAPSED_KEY = "griphook.planCollapsed";
const GRANTED_RULES_KEY = "griphook.grantedRules";
const DECISIONS_KEY = "griphook.permissionDecisions";
const DIFF_VIEW_KEY = "griphook.diffView";

export interface PermissionDecisionRecord {
  readonly at: number;
  readonly reply: PermissionReply;
  /** Saved pattern for Always, the reason for Reject, empty for Once. */
  readonly detail: string;
}

function readPanelPreference(storage: Storage): boolean {
  try {
    const stored = storage.getItem(PANEL_OPEN_KEY);
    return stored === null ? true : stored === "true";
  } catch {
    return true;
  }
}

function readRailPreference(storage: Storage): boolean {
  try {
    const stored = storage.getItem(RAIL_OPEN_KEY);
    return stored === null ? true : stored === "true";
  } catch {
    return true;
  }
}

function isAutomaticFor(state: AutoModelState, sessionId: string | undefined): boolean {
  return sessionId === undefined
    ? state.defaultOn
    : (state.bySession[sessionId] ?? state.defaultOn) === true;
}

/** The model a new chat is created with: never the automatic placeholder. */
function creationModel(reference: string | null): string | null {
  return reference === AUTOMATIC_MODEL ? null : reference;
}

function readPlanCollapsed(storage: Storage): Record<string, boolean> {
  try {
    const stored = storage.getItem(PLAN_COLLAPSED_KEY);
    if (stored === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "boolean") {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function readGrantedRules(storage: Storage): Record<string, number> {
  try {
    const stored = storage.getItem(GRANTED_RULES_KEY);
    if (stored === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function readDecisionLog(storage: Storage): Record<string, readonly PermissionDecisionRecord[]> {
  try {
    const stored = storage.getItem(DECISIONS_KEY);
    if (stored === null) {
      return {};
    }
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, readonly PermissionDecisionRecord[]> = {};
    for (const [sessionId, entries] of Object.entries(parsed)) {
      if (!Array.isArray(entries)) {
        continue;
      }
      const records: PermissionDecisionRecord[] = [];
      for (const entry of entries) {
        if (
          typeof entry === "object" &&
          entry !== null &&
          typeof (entry as Record<string, unknown>)["at"] === "number" &&
          typeof (entry as Record<string, unknown>)["detail"] === "string"
        ) {
          const reply = (entry as Record<string, unknown>)["reply"];
          if (reply === "once" || reply === "always" || reply === "reject") {
            records.push({
              at: (entry as Record<string, unknown>)["at"] as number,
              reply,
              detail: (entry as Record<string, unknown>)["detail"] as string,
            });
          }
        }
      }
      result[sessionId] = records.slice(-20);
    }
    return result;
  } catch {
    return {};
  }
}

function readDiffView(storage: Storage): DiffView {
  try {
    return normalizeDiffView(storage.getItem(DIFF_VIEW_KEY));
  } catch {
    return "unified";
  }
}

/**
 * Owns renderer state and the handlers over the action seam. Created once in
 * `App`, so Solid's reactive owner covers its effects and cleanup.
 */
export function createAppStore(deps: AppStoreDeps) {
  const { actions, storage } = deps;

  const [currentProject, setCurrentProject] = createSignal<ProjectSummary | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const [session, setSession] = createSignal<EngineSession | null>(null);
  const [sessionList, setSessionList] = createSignal<readonly EngineSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = createSignal(true);
  const [sessionTitles, setSessionTitles] = createSignal<Record<string, string>>({});
  const [runningSessionIds, setRunningSessionIds] = createSignal<readonly string[]>([]);
  const [pendingSessionIds, setPendingSessionIds] = createSignal<readonly string[]>([]);
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [drafts, setDrafts] = createSignal<Record<string, string>>({});
  const [attachmentsBySession, setAttachmentsBySession] = createSignal<
    Record<string, readonly string[]>
  >({});
  const [attachedFiles, setAttachedFiles] = createSignal<readonly string[]>([]);
  const [sessionBusy, setSessionBusy] = createSignal(false);
  const [uiError, setUiError] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal("");
  const [showSettings, setShowSettings] = createSignal(false);
  const [showSecurity, setShowSecurity] = createSignal(false);
  const [securityStatus, setSecurityStatus] = createSignal<SecurityStatus | null>(null);
  const [securityConfig, setSecurityConfigSignal] = createSignal<SecurityConfig>(
    readSecurityConfig(storage) ?? defaultSecurityConfig(null),
  );
  const [securityScanning, setSecurityScanning] = createSignal(false);
  const [securityChecking, setSecurityChecking] = createSignal(false);
  const [securityCancelling, setSecurityCancelling] = createSignal(false);
  const [securityProgress, setSecurityProgress] = createSignal<{
    readonly stage: "triage" | "review";
    readonly done: number;
    readonly total: number;
  } | null>(null);
  const [securityTokens, setSecurityTokens] = createSignal<SecurityTokenStats | null>(null);
  const [securityLog, setSecurityLog] = createSignal<readonly string[]>([]);
  const [securityFindings, setSecurityFindings] = createSignal<readonly SecurityFinding[]>([]);
  const [securityStats, setSecurityStats] = createSignal<SecurityStats | null>(null);
  const [securityReportId, setSecurityReportId] = createSignal<string | null>(null);
  const [securityReportUrl, setSecurityReportUrl] = createSignal<string | null>(null);
  const [securitySelected, setSecuritySelected] = createSignal<string | null>(null);
  const [securityError, setSecurityError] = createSignal<string | null>(null);
  const [securityNotice, setSecurityNotice] = createSignal<string | null>(null);
  const [securityHistory, setSecurityHistory] = createSignal<readonly SecurityHistoryEntry[]>([]);
  const [securityModels, setSecurityModels] = createSignal<readonly string[]>([]);
  const [securityModelsLoading, setSecurityModelsLoading] = createSignal(false);
  const [securityModelsError, setSecurityModelsError] = createSignal<string | null>(null);
  const [securityRules, setSecurityRules] = createSignal<SecurityRulesFile | null>(null);
  const [securityRulesOpen, setSecurityRulesOpen] = createSignal(false);
  const [securityRulesBusy, setSecurityRulesBusy] = createSignal<
    "loading" | "saving" | "compiling" | "initializing" | null
  >(null);
  const [securityDiffBase, setSecurityDiffBaseSignal] = createSignal("");
  const [securityScope, setSecurityScopeSignal] = createSignal("");
  let securityScopeProject: string | null = null;
  const [securityFocus, setSecurityFocus] = createSignal("");
  const [securityTokenLimit, setSecurityTokenLimit] = createSignal<number | null>(null);
  let securityConfigLoaded = readSecurityConfig(storage) !== null;
  const [permissions, setPermissions] = createSignal<readonly EnginePermissionRule[]>([]);
  const [permissionsLoading, setPermissionsLoading] = createSignal(false);
  const [permissionsError, setPermissionsError] = createSignal<string | null>(null);
  const [revokingId, setRevokingId] = createSignal<string | null>(null);
  const [revokingAll, setRevokingAll] = createSignal(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = createSignal(false);
  const [permissionsProjectOnly, setPermissionsProjectOnly] = createSignal(false);
  const [grantedRules, setGrantedRules] = createSignal<Record<string, number>>(
    readGrantedRules(storage),
  );
  const [decisionLog, setDecisionLog] = createSignal<
    Record<string, readonly PermissionDecisionRecord[]>
  >(readDecisionLog(storage));
  const [sessionTab, setSessionTab] = createSignal<SessionTab>("conversation");
  const [diffs, setDiffs] = createSignal<readonly EngineFileDiff[]>([]);
  const [contextUsage, setContextUsage] = createSignal<EngineContextUsage | null>(null);
  const [commitOpen, setCommitOpen] = createSignal(false);
  const [commitChecked, setCommitChecked] = createSignal<readonly string[]>([]);
  const [commitMessage, setCommitMessage] = createSignal("");
  const [commitBusy, setCommitBusy] = createSignal(false);
  const [commitFailure, setCommitFailure] = createSignal<CommitFailure | null>(null);
  const [commitNotice, setCommitNotice] = createSignal<CommitNotice | null>(null);
  let commitTimer: ReturnType<typeof setTimeout> | null = null;
  const [diffsLoading, setDiffsLoading] = createSignal(false);
  const [diffsError, setDiffsError] = createSignal<string | null>(null);
  const [selectedDiffFile, setSelectedDiffFile] = createSignal<string | null>(null);
  const [diffView, setDiffView] = createSignal<DiffView>(readDiffView(storage));
  let diffRequest = 0;
  let contextRequest = 0;
  const [workingTreeFiles, setWorkingTreeFiles] = createSignal<readonly string[]>([]);
  let workingTreeRequest = 0;
  const [generatedFiles, setGeneratedFiles] = createSignal<ReadonlySet<string>>(new Set<string>());
  let generatedRequest = 0;
  const [reverting, setReverting] = createSignal(false);
  const [undoNotice, setUndoNotice] = createSignal<
    (EngineRevert & { readonly sessionId: string }) | null
  >(null);
  let undoTimer: ReturnType<typeof setTimeout> | null = null;
  const [exportNotice, setExportNotice] = createSignal<string | null>(null);
  let exportTimer: ReturnType<typeof setTimeout> | null = null;

  const [pendingForm, setPendingForm] = createSignal<EngineForm | null>(null);
  const [formAnswers, setFormAnswers] = createSignal<Record<string, string | readonly string[]>>(
    {},
  );
  const [formSubmitting, setFormSubmitting] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);

  const [onboardingLoading, setOnboardingLoading] = createSignal(true);
  const [showOnboarding, setShowOnboarding] = createSignal(false);
  const [providers, setProviders] = createSignal<readonly OnboardingProvider[]>([]);
  const [providerID, setProviderID] = createSignal("");
  const [apiKey, setApiKey] = createSignal("");
  const [onboardingBusy, setOnboardingBusy] = createSignal(false);
  const [onboardingError, setOnboardingError] = createSignal<string | null>(null);
  const [connectionState, setConnectionState] = createSignal<"idle" | "testing" | "ok" | "error">(
    "idle",
  );
  const [connectionDetail, setConnectionDetail] = createSignal("");
  const [adoptedConfig, setAdoptedConfig] = createSignal(false);
  const [configPath, setConfigPath] = createSignal<string | null>(null);

  const [settingsSection, setSettingsSection] = createSignal<SettingsSection>("general");
  const [appSettings, setAppSettings] = createSignal<AppSettings | null>(null);

  // Density, code size and the dot field live on the document root, so one
  // change reaches the timeline, diffs, rail and every open window at once.
  createEffect(() => {
    const settings = appSettings();
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    root.dataset["density"] = settings?.density ?? "comfortable";
    root.dataset["texture"] = settings?.reduceTexture === true ? "flat" : "dots";
    root.style.setProperty("--code-size", `${String(settings?.codeFontSize ?? 13)}px`);
  });
  const [settingsBusy, setSettingsBusy] = createSignal(false);
  const [settingsError, setSettingsError] = createSignal<string | null>(null);
  const [providerKeys, setProviderKeys] = createSignal<readonly ProviderCredential[]>([]);
  const [keyProviders, setKeyProviders] = createSignal<readonly CredentialProvider[]>([]);
  const [keysLoading, setKeysLoading] = createSignal(false);
  const [keysError, setKeysError] = createSignal<string | null>(null);
  const [keyProviderID, setKeyProviderID] = createSignal("");
  const [newKey, setNewKey] = createSignal("");
  const [keyBusy, setKeyBusy] = createSignal(false);
  const [keyResult, setKeyResult] = createSignal<CredentialTestResult | null>(null);
  const [removingKeyID, setRemovingKeyID] = createSignal<string | null>(null);
  const [confirmRemoveKey, setConfirmRemoveKey] = createSignal<string | null>(null);
  const [systemInfo, setSystemInfo] = createSignal<SystemInfo | null>(null);
  const [homeDraft, setHomeDraft] = createSignal("");
  const [automationHintDismissed, setAutomationHintDismissed] = createSignal(
    isAutomationHintDismissed(storage),
  );
  const [homeTestCommand, setHomeTestCommand] = createSignal<string | null>(null);
  let testCommandRequest = 0;
  const [panelOpen, setPanelOpen] = createSignal(readPanelPreference(storage));
  const [browserTabOpen, setBrowserTabOpenSignal] = createSignal(
    readBrowserTabOpen(storage),
  );
  const [terminalTabOpen, setTerminalTabOpenSignal] = createSignal(
    readTerminalTabOpen(storage),
  );
  const initialPanelTab = ((): PanelTab => {
    const stored = readPanelTab(storage);
    if (stored === "browser" && browserTabOpen()) {
      return "browser";
    }
    if (stored === "terminal" && terminalTabOpen()) {
      return "terminal";
    }
    return "environment";
  })();
  const [panelTab, setPanelTabSignal] = createSignal<PanelTab>(initialPanelTab);
  const [panelAddOpen, setPanelAddOpen] = createSignal(false);
  const [panelWidth, setPanelWidthSignal] = createSignal(readPanelWidth(storage));
  const [panelResizing, setPanelResizing] = createSignal(false);
  let panelWidthTimer: number | undefined;
  const [browserState, setBrowserState] = createSignal<BrowserState>({
    url: null,
    title: "",
    canGoBack: false,
    canGoForward: false,
    loading: false,
    error: null,
  });
  const [engineCommands, setEngineCommands] = createSignal<readonly EngineCommand[]>([]);
  const [engineSkills, setEngineSkills] = createSignal<readonly EngineSkill[]>([]);
  const [skillsLoading, setSkillsLoading] = createSignal(false);
  const [skillsError, setSkillsError] = createSignal<string | null>(null);
  const [showSkills, setShowSkills] = createSignal(false);
  const [activeSkills, setActiveSkills] = createSignal<
    Record<string, readonly EngineSkill[]>
  >({});
  const [fanouts, setFanouts] = createSignal<readonly FanoutSummary[]>([]);
  const [fanout, setFanout] = createSignal<Fanout | null>(null);
  const [fanoutStarting, setFanoutStarting] = createSignal(false);
  const [homeFanoutMode, setHomeFanoutMode] = createSignal(false);
  const [fanoutFocusTaskId, setFanoutFocusTaskId] = createSignal<string | null>(null);
  const fanoutTokens = createMemo(
    () => fanout()?.run.lanes.reduce((total, lane) => total + lane.tokens, 0) ?? 0,
  );
  let skillsDirectory: string | null = null;
  let skillsRequest = 0;
  const [modelMenuNonce, setModelMenuNonce] = createSignal(0);
  let commandsDirectory: string | null = null;
  let commandsRequest = 0;
  const [railOpen, setRailOpen] = createSignal(readRailPreference(storage));
  const [usageLedger, setUsageLedger] = createSignal<UsageLedger>(
    readUsageLedger(storage, Date.now()),
  );
  const [usageDay, setUsageDay] = createSignal(Date.now());
  const usageUsed = createMemo(() => {
    // Re-read the clock when the day turns over so a quiet app drops to zero.
    usageDay();
    return usageToday(usageLedger(), Date.now());
  });
  const usage = createMemo(() =>
    usageMeter(usageUsed(), appSettings()?.dailyTokenLimit ?? null),
  );
  const [showShortcuts, setShowShortcuts] = createSignal(false);
  const [showSearch, setShowSearch] = createSignal(false);
  const [recentProjects, setRecentProjects] = createSignal<readonly ProjectSummary[]>([]);
  const [canGoBack, setCanGoBack] = createSignal(false);
  const [canGoForward, setCanGoForward] = createSignal(false);
  const [sessionFilter, setSessionFilter] = createSignal<SessionListFilter>(ALL_SESSIONS);
  const [branches, setBranches] = createSignal<Record<string, string | null>>({});
  const [runChoices, setRunChoices] = createSignal<RunChoices>(readRunChoices(storage));
  const [runBranches, setRunBranches] = createSignal<readonly string[]>([]);
  const [runBranchesLoading, setRunBranchesLoading] = createSignal(false);
  const [runBranchesError, setRunBranchesError] = createSignal<string | null>(null);
  let runBranchesRequest = 0;
  let runBranchesProject: string | null = null;

  // The start-screen cards adapt to the open project's test script. A chat
  // switch clears the card data first so a stale command never shows.
  createEffect(() => {
    const path = currentProject()?.path ?? null;
    testCommandRequest += 1;
    const token = testCommandRequest;
    setHomeTestCommand(null);
    if (path === null) {
      return;
    }
    void actions.projects
      .testCommand(path)
      .then((command) => {
        if (token === testCommandRequest) {
          setHomeTestCommand(command);
        }
      })
      .catch(() => undefined);
  });

  createEffect(() => {
    const path = currentProject()?.path ?? null;
    if (path === runBranchesProject) {
      return;
    }
    runBranchesProject = path;
    runBranchesRequest++;
    setRunBranches([]);
    setRunBranchesLoading(false);
    setRunBranchesError(null);
  });
  // Automatic model choice. A chat is automatic when it was set so, and
  // otherwise follows the choice for new chats. Both survive a relaunch.
  const rememberedAutoModel = readAutoModelState(storage);
  const [autoLight, setAutoLight] = createSignal<string | null>(rememberedAutoModel.light);
  const [autoStrong, setAutoStrong] = createSignal<string | null>(rememberedAutoModel.strong);
  const [autoDefaultOn, setAutoDefaultOn] = createSignal(rememberedAutoModel.defaultOn);
  const [autoOnBySession, setAutoOnBySession] = createSignal<Record<string, boolean>>(
    rememberedAutoModel.bySession,
  );
  // The model and workload the last automatic turn of a chat ran on.
  const [autoLast, setAutoLast] = createSignal<Record<string, string>>({});
  createEffect(() => {
    writeAutoModelState(storage, {
      light: autoLight(),
      strong: autoStrong(),
      defaultOn: autoDefaultOn(),
      bySession: autoOnBySession(),
    });
  });
  const [models, setModels] = createSignal<readonly EngineModel[]>([]);
  const [modelsDirectory, setModelsDirectory] = createSignal<string | null>(null);
  const [modelsLoading, setModelsLoading] = createSignal(false);
  const [modelsError, setModelsError] = createSignal<string | null>(null);
  const [modelsLoaded, setModelsLoaded] = createSignal(false);
  let modelRequest = 0;
  let modelRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let modelRetryCount = 0;
  /** True once discovery finished with zero models and no error. */
  const modelMissing = createMemo(
    () => modelsLoaded() && modelsError() === null && models().length === 0,
  );
  const [clock, setClock] = createSignal(Date.now());
  const [turnStartedAt, setTurnStartedAt] = createSignal<Record<string, number>>({});
  const [turnDurations, setTurnDurations] = createSignal<Record<string, number>>({});
  const [defaultModel, setDefaultModel] = createSignal<string | null>(null);
  // A level the user chose must survive a relaunch. Without that, every chat
  // opened afterwards read as Medium, and the Medium rules were written to the
  // engine for a chat the user had set to Low.
  const rememberedAutonomy = readAutonomyState(storage);
  const [defaultAutonomy, setDefaultAutonomy] = createSignal<AutonomyLevel>(
    rememberedAutonomy.defaultLevel,
  );
  const [autonomyBySession, setAutonomyBySession] = createSignal<Record<string, AutonomyLevel>>(
    { ...rememberedAutonomy.bySession },
  );
  createEffect(() => {
    writeAutonomyState(storage, {
      defaultLevel: defaultAutonomy(),
      bySession: autonomyBySession(),
    });
  });
  const [plan, setPlan] = createSignal<Plan | null>(null);
  const [planChanged, setPlanChanged] = createSignal<readonly number[]>([]);
  const [planUpdated, setPlanUpdated] = createSignal(false);
  const [planCollapsedBySession, setPlanCollapsedBySession] = createSignal<
    Record<string, boolean>
  >(readPlanCollapsed(storage));
  const [inbox, setInbox] = createSignal<readonly EngineInboxItem[]>([]);
  const [inboxError, setInboxError] = createSignal<string | null>(null);
  let inboxRequest = 0;
  const queue = createMemo<readonly QueueEntry[]>(() => queueEntries(inbox()));

  const streams = createStreamStore();
  const navigation = createNavigationHistory();

  const versionLabel = (): string => {
    const version = systemInfo()?.appVersion;
    return version === undefined ? "" : `v${version}`;
  };

  // One fallback per session. A stop the engine never acknowledges must end
  // on its own, whatever other sessions do in the meantime.
  const stopFallbackTimers = new Map<string, number>();
  let planTimer: number | undefined;
  let planSessionId: string | null = null;
  let planSignatureValue = "";
  let conversationElement: HTMLDivElement | undefined;
  let scrollFrame: number | undefined;
  const [stickToBottom, setStickToBottom] = createSignal(true);
  const [showJump, setShowJump] = createSignal(false);

  const streamFor = (sessionId: string | undefined): StreamState => streams.streamFor(sessionId);

  const activeStream = (): StreamState => streamFor(session()?.id);
  const messages = createMemo<readonly DisplayMessage[]>(() => activeStream().messages);
  const messageIds = createMemo(() => messages().map((message) => message.id));
  const running = (): boolean => activeStream().running;
  const stopping = (): boolean => activeStream().stopping;
  const pendingPermission = (): PermissionRequestEvent | null =>
    activeStream().pendingPermission;
  const sessionError = (): string | null => activeStream().error ?? uiError();

  // A native Chromium view always paints above the renderer, whatever its
  // z-index, so it must step aside for every full-window scrim.
  const browserObscured = createMemo(
    () =>
      panelResizing() ||
      panelAddOpen() ||
      showSearch() ||
      showShortcuts() ||
      showSkills() ||
      commitOpen() ||
      pendingPermission() !== null ||
      pendingForm() !== null,
  );

  const slashCommands = createMemo<readonly SlashCommandItem[]>(() =>
    mergeSlashCommands(engineCommands()),
  );

  // Project commands change with the open directory, not with the draft.
  createEffect(() => {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    if (directory === null) {
      setEngineCommands([]);
      commandsDirectory = null;
      return;
    }
    void loadCommands(directory);
  });

  function updateStream(sessionId: string, reduce: (state: StreamState) => StreamState): void {
    streams.update(sessionId, reduce);
  }

  function scheduleFlush(sessionId: string): void {
    streams.scheduleFlush(sessionId);
  }

  function flushSession(sessionId: string): void {
    streams.flush(sessionId);
  }

  function clearStopFallback(sessionId?: string): void {
    const clear = (id: string): void => {
      const timer = stopFallbackTimers.get(id);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        stopFallbackTimers.delete(id);
      }
    };
    if (sessionId === undefined) {
      for (const id of stopFallbackTimers.keys()) {
        window.clearTimeout(stopFallbackTimers.get(id));
        stopFallbackTimers.delete(id);
      }
      return;
    }
    clear(sessionId);
  }

  async function pickAttachments(): Promise<void> {
    try {
      const files = await actions.system.pickFiles();
      if (files.length > 0) {
        setAttachedFiles((current) => [...new Set([...current, ...files])]);
      }
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Persist an image pasted into the composer and attach its path. */
  async function attachPastedImage(file: File): Promise<void> {
    if (!file.type.startsWith("image/")) {
      return;
    }
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const path = await actions.system.savePastedImage(data, file.type);
      setAttachedFiles((current) =>
        current.includes(path) ? current : [...current, path],
      );
      setUiError(null);
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  function removeAttachment(file: string): void {
    setAttachedFiles((current) => current.filter((item) => item !== file));
  }

  /**
   * Load every chat for the rail. The list is deliberately not filtered by
   * directory: a new session may open in the configured default codebase, and
   * chats from other codebases must stay reachable.
   */
  async function loadSessions(): Promise<void> {
    setSessionsLoading(true);
    try {
      const sessions = await actions.sessions.listSessions({});
      setSessionList(sessions);
      const titles: Record<string, string> = {};
      for (const item of sessions) {
        if (item.title !== null && item.title.length > 0) {
          titles[item.id] = item.title;
        }
      }
      setSessionTitles((current) => ({ ...current, ...titles }));
      await refreshActivity();
      void refreshBranches();
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setSessionsLoading(false);
    }
  }

  async function refreshActivity(): Promise<void> {
    try {
      const [runningIds, pending] = await Promise.all([
        actions.sessions.runningSessions(),
        actions.sessions.pendingPermissions(),
      ]);
      setRunningSessionIds(runningIds);
      setPendingSessionIds([...new Set(pending.map((item) => item.sessionId))]);
      // The engine's list is complete; the event stream may not be. A request
      // that arrived before this session was subscribed, or while the renderer
      // reloaded, is still waiting and would otherwise never get a dialog.
      for (const item of pending) {
        const request: PermissionRequestEvent = {
          type: "permission-request",
          sessionId: item.sessionId,
          at: Date.now(),
          requestId: item.requestId,
          permission: item.action,
          ...(item.description === undefined ? {} : { description: item.description }),
          ...(item.details === undefined ? {} : { details: item.details }),
        };
        updateStream(item.sessionId, (state) =>
          state.stopping ? state : queuePermission(state, request),
        );
      }
    } catch {
      // Activity is best effort; an open session still reports from its own stream.
    }
  }

  let activityTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleActivityRefresh(): void {
    if (activityTimer !== null) {
      return;
    }
    activityTimer = setTimeout(() => {
      activityTimer = null;
      void refreshActivity();
    }, 250);
  }

  function handleSessionEvent(event: EngineEvent): void {
    const current = session();
    const isActive = current !== null && current.id === event.sessionId;

    updateStream(event.sessionId, (state) => applyEvent(state, event));

    if (event.type === "inbox-changed" && isActive) {
      const delivered =
        event.kind === "delivered"
          ? inbox().find((item) => item.id === event.inboxId)
          : undefined;
      if (delivered !== undefined && delivered.type === "user") {
        updateStream(event.sessionId, (state) =>
          state.messages.some((message) => message.id === delivered.id)
            ? state
            : appendUserMessage(state, {
                id: delivered.id,
                role: "user",
                text: delivered.text,
                reasoning: "",
                tools: [],
                createdAt: delivered.createdAt,
                delivery: delivered.delivery,
              }),
        );
        setInbox((items) => items.filter((item) => item.id !== delivered.id));
      }
      void loadInbox(event.sessionId);
    }

    if (
      event.type === "permission-request" ||
      event.type === "step-end" ||
      event.type === "error"
    ) {
      scheduleActivityRefresh();
    }

    if (event.type === "step-end") {
      const endedAt = Date.now();
      const startedAt = turnStartedAt()[event.sessionId];
      if (startedAt !== undefined) {
        setTurnDurations((all) => ({
          ...all,
          [event.sessionId]: Math.max(0, endedAt - startedAt),
        }));
        setTurnStartedAt((all) => {
          const next = { ...all };
          delete next[event.sessionId];
          return next;
        });
      }
      const outcome: SessionOutcome =
        event.reason === "complete"
          ? "succeeded"
          : event.reason === "cancelled"
            ? "interrupted"
            : "failed";
      setSessionList((entries) =>
        entries.map((entry) =>
          entry.id === event.sessionId
            ? { ...entry, outcome, busySince: null, updatedAt: endedAt }
            : entry,
        ),
      );
      setSession((active) =>
        active !== null && active.id === event.sessionId
          ? { ...active, outcome, busySince: null, updatedAt: endedAt }
          : active,
      );
    }

    if (event.type === "form-request" && isActive) {
      showForm(event.form);
    }

    if (event.type === "form-resolved" && pendingForm()?.id === event.formId) {
      setPendingForm(null);
    }

    if (event.type === "text-delta" || event.type === "reasoning-delta") {
      scheduleFlush(event.sessionId);
    }

    if (event.type === "usage-updated") {
      const now = Date.now();
      const known =
        sessionList().find((item) => item.id === event.sessionId) ??
        (current?.id === event.sessionId ? current : undefined);
      setUsageLedger((ledger) =>
        recordUsage(ledger, {
          sessionId: event.sessionId,
          tokens: event.tokens,
          createdAt: known?.createdAt ?? null,
          now,
        }),
      );
    }

    if (event.type === "session-updated") {
      const title = event.title;
      if (title !== undefined) {
        setSessionList((entries) =>
          entries.map((entry) =>
            entry.id === event.sessionId ? { ...entry, title } : entry,
          ),
        );
        setSessionTitles((titles) => ({ ...titles, [event.sessionId]: title }));
        if (isActive) {
          setSession((current) =>
            current !== null && current.id === event.sessionId
              ? { ...current, title }
              : current,
          );
        }
      }
      if (event.archived !== undefined) {
        setSessionList((entries) =>
          entries.map((entry) =>
            entry.id === event.sessionId
              ? { ...entry, archived: event.archived === true }
              : entry,
          ),
        );
        if (isActive && event.archived) {
          showHome();
        }
      }
    }

    if (event.type === "tool-end" && (panelOpen() || sessionTab() === "changes")) {
      scheduleDiffRefresh();
    }

    if (event.type === "step-end" || event.type === "error") {
      clearStopFallback(event.sessionId);
      if (isActive && event.type === "step-end") {
        void refreshContext();
        if (sessionTab() === "changes") {
          void loadDiff();
        }
      }
    }

    if (isActive && event.type === "compaction" && event.state === "ended") {
      void refreshContext();
    }
  }

  async function loadSavedPermissions(): Promise<void> {
    setPermissionsLoading(true);
    setPermissionsError(null);
    try {
      setPermissions(await actions.sessions.listSavedPermissions());
    } catch (cause) {
      setPermissionsError(displayError(cause));
    } finally {
      setPermissionsLoading(false);
    }
  }

  function openSearch(): void {
    if (showOnboarding()) {
      return;
    }
    void loadRecentProjects();
    setShowSearch(true);
  }

  function closeSearch(): void {
    setShowSearch(false);
  }

  async function loadRecentProjects(): Promise<void> {
    try {
      setRecentProjects(await actions.projects.listRecent());
    } catch {
      setRecentProjects([]);
    }
  }

  function fanoutProjectError(
    result: Exclude<ProjectOpenResult, { readonly status: "opened" }>,
  ): string {
    if (result.status === "missing") {
      return "That folder no longer exists.";
    }
    if (result.status === "invalid") {
      return result.message;
    }
    return "Could not open that codebase.";
  }

  /**
   * Add a folder to Fanout and show it on the start screen. This is the + in
   * the Fanout group, so it does not start a chat.
   */
  async function addFanoutProject(): Promise<void> {
    if (sessionBusy()) {
      return;
    }
    try {
      const result = await actions.projects.openFolder();
      if (result.status === "cancelled") {
        return;
      }
      if (result.status !== "opened") {
        setUiError(fanoutProjectError(result));
        return;
      }
      setCurrentProject(result.project);
      showHome();
      recordHistory({ sessionId: null });
      await loadRecentProjects();
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Bring a Fanout project to the start screen without creating a chat. */
  async function selectFanoutProject(project: ProjectSummary): Promise<void> {
    if (sessionBusy()) {
      return;
    }
    try {
      const result = await actions.projects.openRecent(project.path);
      if (result.status !== "opened") {
        setUiError(fanoutProjectError(result));
        return;
      }
      setCurrentProject(result.project);
      showHome();
      recordHistory({ sessionId: null });
      await loadRecentProjects();
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  const runChoice = createMemo<RunChoice>(() => {
    const project = currentProject();
    return project === null
      ? { branch: null, worktree: false }
      : runChoiceFor(runChoices(), project.path, project.branch);
  });

  function saveRunChoice(choice: RunChoice): void {
    const project = currentProject();
    if (project === null) {
      return;
    }
    setRunChoices((all) => {
      const next = withRunChoice(all, project.path, choice);
      writeRunChoices(storage, next);
      return next;
    });
  }

  async function loadRunBranches(): Promise<void> {
    const project = currentProject();
    if (project === null) {
      return;
    }
    const request = ++runBranchesRequest;
    setRunBranchesLoading(true);
    setRunBranchesError(null);
    try {
      const [list, checkedOut] = await Promise.all([
        actions.sessions.listBranches(project.path),
        actions.projects.branch(project.path),
      ]);
      if (request !== runBranchesRequest) {
        return;
      }
      const branches = list.length === 0 && checkedOut !== null ? [checkedOut] : list;
      setRunBranches((current) =>
        [...new Set([...branches, ...current])].sort((left, right) => left.localeCompare(right)),
      );
      if (checkedOut !== null && currentProject()?.path === project.path) {
        setCurrentProject((current) =>
          current === null || current.path !== project.path
            ? current
            : { ...current, branch: checkedOut },
        );
      }
    } catch (cause) {
      if (request === runBranchesRequest) {
        setRunBranches([]);
        setRunBranchesError(
          project.branch === null
            ? "This project is not a git repository."
            : displayError(cause),
        );
      }
    } finally {
      if (request === runBranchesRequest) {
        setRunBranchesLoading(false);
      }
    }
  }

  function selectRunBranch(branch: string): void {
    const current = runChoice();
    const project = currentProject();
    const needsWorktree = project !== null && project.branch !== null && branch !== project.branch;
    saveRunChoice({ branch, worktree: needsWorktree ? true : current.worktree });
  }

  function setRunWorktree(worktree: boolean): void {
    const project = currentProject();
    const current = runChoice();
    saveRunChoice({
      branch: worktree ? current.branch : (project?.branch ?? null),
      worktree,
    });
  }

  async function createRunBranch(name: string): Promise<boolean> {
    const project = currentProject();
    const trimmed = name.trim();
    if (project === null || trimmed.length === 0 || sessionBusy()) {
      return false;
    }
    setUiError(null);
    try {
      const from = runChoice().branch ?? project.branch ?? undefined;
      await actions.projects.createBranch(project.path, trimmed, from);
      setRunBranches((current) =>
        [...new Set([...current, trimmed])].sort((left, right) => left.localeCompare(right)),
      );
      selectRunBranch(trimmed);
      return true;
    } catch (cause) {
      setUiError(displayError(cause));
      return false;
    }
  }

  async function renameFanoutProject(path: string, name: string): Promise<void> {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    const previous = recentProjects();
    setRecentProjects((current) =>
      current.map((project) => (project.path === path ? { ...project, name: trimmed } : project)),
    );
    if (currentProject()?.path === path) {
      setCurrentProject((project) => (project === null ? null : { ...project, name: trimmed }));
    }
    try {
      const updated = await actions.projects.rename(path, trimmed);
      setRecentProjects((current) =>
        current.map((project) => (project.path === path ? updated : project)),
      );
    } catch (cause) {
      setRecentProjects(previous);
      setUiError(displayError(cause));
    }
  }

  async function removeFanoutProject(path: string): Promise<void> {
    const previous = recentProjects();
    setRecentProjects((current) => current.filter((project) => project.path !== path));
    try {
      await actions.projects.removeRecent(path);
      if (session() === null && currentProject()?.path === path) {
        setCurrentProject(null);
      }
    } catch (cause) {
      setRecentProjects(previous);
      setUiError(displayError(cause));
    }
  }

  async function reorderFanoutProjects(paths: readonly string[]): Promise<void> {
    const previous = recentProjects();
    const byPath = new Map(previous.map((project) => [project.path, project]));
    const ordered = paths
      .map((path) => byPath.get(path))
      .filter((project): project is ProjectSummary => project !== undefined);
    setRecentProjects(ordered);
    try {
      setRecentProjects(await actions.projects.reorder(paths));
    } catch (cause) {
      setRecentProjects(previous);
      setUiError(displayError(cause));
    }
  }

  async function revealFanoutProject(path: string): Promise<void> {
    try {
      await actions.projects.reveal(path);
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Files come from the engine's own index; failures are a quiet empty group. */
  async function searchProjectFiles(query: string): Promise<readonly string[]> {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    const trimmed = query.trim();
    if (directory === null || trimmed.length === 0) {
      return [];
    }
    try {
      return await actions.sessions.searchFiles(directory, trimmed, 5);
    } catch {
      return [];
    }
  }

  /** Open a project result on the start screen without starting a chat. */
  async function openSearchProject(path: string): Promise<void> {
    try {
      const result = await actions.projects.openRecent(path);
      if (result.status !== "opened") {
        setUiError(
          result.status === "missing"
            ? "The selected folder does not exist."
            : result.status === "invalid"
              ? result.message
              : "Could not open that codebase.",
        );
        return;
      }
      setCurrentProject(result.project);
      showHome();
      recordHistory({ sessionId: null });
      void loadRecentProjects();
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Open a project-relative file in the user's editor, surfacing failures. */
  async function openFileInEditor(file: string): Promise<void> {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    if (directory === null) {
      return;
    }
    try {
      await actions.system.openInEditor(directory, file);
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  function setPanelTab(tab: PanelTab): void {
    if (tab === "browser" && !browserTabOpen()) {
      setBrowserTabOpenSignal(true);
      writeBrowserTabOpen(storage, true);
    }
    if (tab === "terminal" && !terminalTabOpen()) {
      setTerminalTabOpenSignal(true);
      writeTerminalTabOpen(storage, true);
    }
    setPanelTabSignal(tab);
    writePanelTab(storage, tab);
  }

  /** Add the optional Browser tab, or focus it when it is already open. */
  function openBrowserTab(): void {
    setPanelTab("browser");
    setPanelOpen(true);
  }

  function closeBrowserTab(): void {
    setBrowserTabOpenSignal(false);
    writeBrowserTabOpen(storage, false);
    if (panelTab() === "browser") {
      const fallback = terminalTabOpen() ? "terminal" : "environment";
      setPanelTabSignal(fallback);
      writePanelTab(storage, fallback);
    }
  }

  /** Add the optional Terminal tab, or focus it when it is already open. */
  function openTerminalTab(): void {
    setPanelTab("terminal");
    setPanelOpen(true);
  }

  function closeTerminalTab(): void {
    setTerminalTabOpenSignal(false);
    writeTerminalTabOpen(storage, false);
    if (panelTab() === "terminal") {
      const fallback = browserTabOpen() ? "browser" : "environment";
      setPanelTabSignal(fallback);
      writePanelTab(storage, fallback);
    }
  }

  function setPanelWidth(width: number): void {
    setPanelWidthSignal(clampPanelWidth(width, window.innerWidth));
  }

  /** Persist immediately when a drag ends instead of waiting for the debounce. */
  function commitPanelWidth(): void {
    if (panelWidthTimer !== undefined) {
      window.clearTimeout(panelWidthTimer);
      panelWidthTimer = undefined;
    }
    writePanelWidth(storage, panelWidth());
  }

  /** Position or hide the native browser view; hiding is best effort. */
  function setBrowserBounds(bounds: BrowserBounds | null): void {
    if (!actions.available) {
      return;
    }
    void actions.browser.setBounds(bounds).catch(() => undefined);
  }

  async function navigateBrowser(input: string): Promise<void> {
    const root = session()?.directory ?? currentProject()?.path ?? null;
    if (root === null) {
      setBrowserState((state) => ({
        ...state,
        error: "Open a project before using the browser.",
      }));
      return;
    }
    try {
      await actions.browser.navigate(input, root);
    } catch (cause) {
      setBrowserState((state) => ({ ...state, error: displayError(cause) }));
    }
  }

  async function browserAction(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (cause) {
      setBrowserState((state) => ({ ...state, error: displayError(cause) }));
    }
  }

  function browserBack(): Promise<void> {
    return browserAction(() => actions.browser.back());
  }

  function browserForward(): Promise<void> {
    return browserAction(() => actions.browser.forward());
  }

  function browserReload(): Promise<void> {
    return browserAction(() => actions.browser.reload());
  }

  function browserStop(): Promise<void> {
    return browserAction(() => actions.browser.stop());
  }

  async function openBrowserFile(): Promise<void> {
    try {
      const file = await actions.system.pickPreviewFile();
      if (file !== null) {
        await navigateBrowser(file);
      }
    } catch (cause) {
      setBrowserState((state) => ({ ...state, error: displayError(cause) }));
    }
  }

  /** Show the selected diff in the browser, for generated HTML and assets. */
  async function previewSelectedInBrowser(): Promise<void> {
    const diff = selectedDiff();
    if (diff === null || diff.status === "deleted") {
      return;
    }
    setPanelTab("browser");
    setPanelOpen(true);
    await navigateBrowser(diff.file);
  }

  function openSettings(section: SettingsSection = "general"): void {
    setShowSecurity(false);
    setSettingsSection(section);
    setShowSettings(true);
    setConfirmRevokeAll(false);
    if (section === "permissions") {
      void loadSavedPermissions();
    }
    if (section === "general") {
      void loadSettings();
    }
    if (section === "keys") {
      void loadProviderKeys();
    }
  }

  function selectSettingsSection(section: SettingsSection): void {
    setSettingsSection(section);
    setConfirmRevokeAll(false);
    if (section === "permissions") {
      void loadSavedPermissions();
    }
    if (section === "general") {
      void loadSettings();
    }
    if (section === "keys") {
      void loadProviderKeys();
    }
  }

  function appendSecurityLog(message: string): void {
    const line = message.trimEnd();
    if (line.length === 0) {
      return;
    }
    setSecurityLog((current) => [...current, line].slice(-300));
  }

  function handleSecurityEvent(event: SecurityEvent): void {
    switch (event.type) {
      case "status":
        appendSecurityLog(event.message);
        return;
      case "progress":
        setSecurityProgress({ stage: event.stage, done: event.done, total: event.total });
        return;
      case "tokens":
        setSecurityTokens(event.tokens);
        return;
      case "finding":
        setSecurityFindings((current) =>
          current.some((finding) => finding.fingerprint === event.finding.fingerprint)
            ? current
            : [...current, event.finding],
        );
        setSecuritySelected((selected) => selected ?? event.finding.fingerprint);
        return;
      case "review-queue":
        appendSecurityLog(
          `Reviewing ${String(event.total)} high-risk file${event.total === 1 ? "" : "s"} with the model.`,
        );
        return;
      case "log":
        appendSecurityLog(event.message);
        return;
      case "sidecar":
        if (event.status === "error" && event.message !== undefined) {
          setSecurityError(event.message);
        }
        if (event.message !== undefined) {
          appendSecurityLog(event.message);
        }
        return;
      case "interrupted":
        setSecurityScanning(false);
        setSecurityCancelling(false);
        setSecurityNotice(event.message);
        appendSecurityLog(event.message);
        return;
      default:
        return;
    }
  }

  function securityRulesPath(): string | null {
    const project = currentProject();
    if (project === null) {
      return null;
    }
    const root = project.path.replace(/[\\/]+$/u, "");
    return `${root}/ai-sast-rules.md`;
  }

  async function loadSecurityModels(): Promise<void> {
    if (securityModelsLoading()) {
      return;
    }
    setSecurityModelsLoading(true);
    setSecurityModelsError(null);
    try {
      const config = securityConfig();
      setSecurityModels(
        await actions.security.models(
          config.provider,
          config.base_url,
          config.allow_remote === true,
        ),
      );
    } catch (cause) {
      setSecurityModels([]);
      setSecurityModelsError(displayError(cause));
    } finally {
      setSecurityModelsLoading(false);
    }
  }

  async function loadSecurityRules(): Promise<void> {
    const file = securityRulesPath();
    if (file === null) {
      setSecurityRules(null);
      return;
    }
    setSecurityRulesBusy("loading");
    try {
      setSecurityRules(await actions.security.rulesRead(file));
    } catch {
      // No rules file yet (or the scanner is unavailable): the card offers Create.
      setSecurityRules(null);
    } finally {
      setSecurityRulesBusy(null);
    }
  }

  function openSecurityRules(): void {
    setSecurityRulesOpen(true);
  }

  function closeSecurityRules(): void {
    setSecurityRulesOpen(false);
  }

  async function createSecurityRules(): Promise<void> {
    const file = securityRulesPath();
    if (file === null) {
      setSecurityError("Open a project before adding rules.");
      return;
    }
    if (securityRulesBusy() !== null) {
      return;
    }
    setSecurityRulesBusy("initializing");
    setSecurityError(null);
    setSecurityNotice(null);
    try {
      setSecurityRules(await actions.security.rulesInit(file));
      setSecurityRulesOpen(true);
      setSecurityNotice("Created ai-sast-rules.md. Edit it, save, then compile.");
    } catch (cause) {
      const message = displayError(cause);
      setSecurityError(message);
      if (/already exists/iu.test(message)) {
        await loadSecurityRules();
      }
    } finally {
      setSecurityRulesBusy(null);
    }
  }

  async function saveSecurityRules(text: string): Promise<void> {
    const file = securityRulesPath();
    if (file === null) {
      setSecurityError("Open a project before adding rules.");
      return;
    }
    if (securityRulesBusy() !== null) {
      return;
    }
    setSecurityRulesBusy("saving");
    setSecurityError(null);
    setSecurityNotice(null);
    try {
      const rules = await actions.security.rulesWrite(file, text);
      setSecurityRules(rules);
      const count = rules.status.length;
      setSecurityNotice(
        `Saved ${String(count)} rule${count === 1 ? "" : "s"}. Compile to translate the changed ones.`,
      );
    } catch (cause) {
      setSecurityError(displayError(cause));
    } finally {
      setSecurityRulesBusy(null);
    }
  }

  async function compileSecurityRules(): Promise<void> {
    const rules = securityRules();
    if (rules === null || securityRulesBusy() !== null) {
      return;
    }
    setSecurityRulesBusy("compiling");
    setSecurityError(null);
    setSecurityNotice(null);
    try {
      const result = await actions.security.rulesCompile(rules.file, securityConfig());
      if (result.error !== null) {
        setSecurityError(result.error);
        return;
      }
      if (result.rules === null) {
        return;
      }
      setSecurityRules(result.rules);
      const ready = result.rules.status.filter((rule) => rule.state === "ready").length;
      const failed = result.rules.status.filter((rule) => rule.state === "failed").length;
      setSecurityNotice(
        `Rules compiled: ${String(ready)} ready${failed > 0 ? `, ${String(failed)} failed` : ""}.`,
      );
    } catch (cause) {
      setSecurityError(displayError(cause));
    } finally {
      setSecurityRulesBusy(null);
    }
  }

  function setSecurityDiffBase(value: string): void {
    setSecurityDiffBaseSignal(value);
  }

  function setSecurityScope(value: string): void {
    setSecurityScopeSignal(value);
  }

  async function openSecurity(): Promise<void> {
    setShowSettings(false);
    setShowSecurity(true);
    setSecurityError(null);
    setSecurityNotice(null);
    setSecurityRulesOpen(false);
    setSecurityRules(null);
    setSecurityReportUrl(null);
    const scopeProject = currentProject()?.path ?? null;
    if (securityScopeProject !== scopeProject) {
      setSecurityScopeSignal("");
      securityScopeProject = scopeProject;
    }
    if (!securityConfigLoaded) {
      setSecurityConfigSignal(defaultSecurityConfig(currentModel()));
      securityConfigLoaded = true;
    }
    try {
      const [status, history] = await Promise.all([
        actions.security.status(),
        actions.security.history(),
      ]);
      setSecurityStatus(status);
      setSecurityHistory(history);
      if (status.available) {
        void loadSecurityModels();
        void loadSecurityRules();
      }
    } catch (cause) {
      setSecurityError(displayError(cause));
    }
  }

  function closeSecurity(): void {
    setShowSecurity(false);
    setSecurityNotice(null);
    setSecurityError(null);
    setSecurityRulesOpen(false);
    setSecurityRules(null);
    setSecurityReportUrl(null);
  }

  function updateSecurityConfig(patch: Partial<SecurityConfig>): void {
    const previous = securityConfig();
    const next = { ...previous, ...patch };
    setSecurityConfigSignal(next);
    writeSecurityConfig(storage, next);
    securityConfigLoaded = true;
    setSecurityError(null);
    if (next.provider !== previous.provider) {
      void loadSecurityModels();
    }
  }

  async function checkSecurityModel(): Promise<void> {
    if (securityChecking()) {
      return;
    }
    const config = securityConfig();
    if (securityConsentRequired(config)) {
      setSecurityError(
        isCloudModel(config.model)
          ? "This model runs in the cloud. Enable cloud scanning to send source code there."
          : "That model server is not local. Enable cloud scanning to send source code there.",
      );
      return;
    }
    setSecurityChecking(true);
    setSecurityError(null);
    setSecurityNotice(null);
    try {
      const result = await actions.security.check(config);
      setSecurityNotice(result.status.length > 0 ? result.status : "The model server is ready.");
    } catch (cause) {
      setSecurityError(displayError(cause));
    } finally {
      setSecurityChecking(false);
    }
  }

  async function runSecurityScan(overrides: {
    readonly scope?: string;
    readonly diffBase?: string;
    readonly target?: SecurityFinding;
  } = {}): Promise<void> {
    if (securityScanning()) {
      return;
    }
    const project = currentProject();
    if (project === null) {
      setSecurityError("Open a project before scanning.");
      return;
    }
    const config = securityConfig();
    if (securityConsentRequired(config)) {
      setSecurityError(
        isCloudModel(config.model)
          ? "This model runs in the cloud. Enable cloud scanning to send source code there."
          : "That model server is not local. Enable cloud scanning to send source code there.",
      );
      return;
    }
    const target = overrides.target;
    setSecurityScanning(true);
    setSecurityCancelling(false);
    setSecurityError(null);
    setSecurityNotice(null);
    setSecurityReportUrl(null);
    setSecurityFindings([]);
    setSecurityStats(null);
    setSecurityReportId(null);
    setSecuritySelected(null);
    setSecurityProgress(null);
    setSecurityTokens(null);
    setSecurityLog([]);
    try {
      const focus = securityFocus().trim();
      const limit = securityTokenLimit();
      const diffBase = (overrides.diffBase ?? securityDiffBase()).trim();
      const scope = (overrides.scope ?? securityScope()).trim();
      const result = await actions.security.scan({
        path: project.path,
        config,
        options: {
          ...(focus.length === 0 ? {} : { focus }),
          ...(limit === null ? {} : { token_limit: limit }),
          ...(diffBase.length === 0 ? {} : { diff_base: diffBase }),
          ...(scope.length === 0 ? {} : { scope }),
        },
      });
      setSecurityFindings(result.findings);
      setSecurityStats(result.stats);
      setSecurityReportId(result.reportId ?? null);
      setSecuritySelected(result.findings[0]?.fingerprint ?? null);
      setSecurityHistory(await actions.security.history());
      if (target === undefined) {
        setSecurityNotice(
          result.findings.length === 0
            ? "No security findings."
            : `Scan finished: ${String(result.findings.length)} finding${
                result.findings.length === 1 ? "" : "s"
              }.`,
        );
      } else {
        const remaining = result.findings.find(
          (finding) => finding.file === target.file && finding.rule_id === target.rule_id,
        );
        if (remaining === undefined) {
          setSecurityNotice(`Rescan: no longer reported — ${target.title}.`);
        } else {
          setSecuritySelected(remaining.fingerprint);
          setSecurityNotice(
            `Rescan: still reported at ${remaining.file}:${String(remaining.start_line)} — ${remaining.title}.`,
          );
        }
      }
    } catch (cause) {
      const message = displayError(cause);
      if (target !== undefined && /scan scope does not exist/iu.test(message)) {
        setSecurityNotice(`Rescan: ${target.file} no longer exists.`);
      } else if (message === "Scan cancelled.") {
        setSecurityFindings([]);
        setSecurityStats(null);
        setSecurityProgress(null);
        setSecurityTokens(null);
        setSecurityNotice("Scan cancelled. Nothing was saved.");
      } else {
        setSecurityError(message);
      }
    } finally {
      setSecurityScanning(false);
      setSecurityCancelling(false);
    }
  }

  function startSecurityScan(): Promise<void> {
    return runSecurityScan();
  }

  /** Re-scan just the file behind one finding to see whether the fix removed it. */
  function rescanSecurityFinding(finding: SecurityFinding): Promise<void> {
    setSecurityScopeSignal(finding.file);
    setSecurityDiffBaseSignal("");
    return runSecurityScan({ scope: finding.file, diffBase: "", target: finding });
  }

  async function cancelSecurityScan(): Promise<void> {
    if (!securityScanning() || securityCancelling()) {
      return;
    }
    setSecurityCancelling(true);
    try {
      await actions.security.cancel();
    } catch (cause) {
      setSecurityError(displayError(cause));
      setSecurityCancelling(false);
    }
  }

  function selectSecurityFinding(fingerprint: string): void {
    setSecuritySelected(fingerprint);
  }

  async function exportSecurity(format: SecurityExportFormat): Promise<void> {
    const stats = securityStats();
    const findings = securityFindings();
    if (stats === null) {
      setSecurityError("Run a scan before exporting a report.");
      return;
    }
    try {
      const text = await actions.security.export(format, findings, stats);
      const extension = format === "md" ? "md" : format === "json" ? "json" : "sarif";
      const path = await actions.system.saveText(`security-report.${extension}`, text);
      if (path !== null) {
        setSecurityNotice(`Exported to ${path}`);
      }
    } catch (cause) {
      setSecurityError(displayError(cause));
    }
  }

  async function openSecurityReport(): Promise<void> {
    const id = securityReportId();
    if (id === null) {
      return;
    }
    try {
      const url = await actions.security.serveReport(id);
      setSecurityReportUrl(url);
      setSecurityNotice(null);
    } catch (cause) {
      setSecurityError(displayError(cause));
    }
  }

  function closeSecurityReport(): void {
    setSecurityReportUrl(null);
  }

  async function loadSecurityReport(id: string): Promise<void> {
    try {
      const report = await actions.security.readReport(id);
      if (report === null) {
        setSecurityError("That report is no longer available.");
        return;
      }
      setSecurityFindings(report.findings);
      setSecurityStats(report.stats);
      setSecurityReportId(report.reportId ?? id);
      setSecurityReportUrl(null);
      setSecuritySelected(report.findings[0]?.fingerprint ?? null);
      setSecurityError(null);
      setSecurityNotice("Loaded a previous scan.");
    } catch (cause) {
      setSecurityError(displayError(cause));
    }
  }

  /** Hand one finding to a fresh chat so the agent can make and verify the fix. */
  async function fixSecurityFinding(finding: SecurityFinding): Promise<void> {
    const prompt = [
      `Fix this security finding in ${finding.file}:${String(finding.start_line)}.`,
      "",
      `Severity: ${finding.severity}${finding.cwe.length > 0 ? ` · ${finding.cwe}` : ""}`,
      `Finding: ${finding.title}`,
      "",
      finding.explanation,
      ...(finding.data_flow.length > 0 ? ["", `Data flow: ${finding.data_flow}`] : []),
      ...(finding.fix.length > 0 ? ["", `Suggested fix: ${finding.fix}`] : []),
      "",
      "Read the file first. Make the smallest safe change that removes the vulnerability, keep the surrounding behaviour intact, and run the relevant tests. Do not make unrelated changes.",
    ]
      .filter((line) => line !== "")
      .join("\n")
      .slice(0, 8_000);
    closeSecurity();
    await startChatWithPrompt(prompt);
  }

  async function loadProviderKeys(): Promise<void> {
    setKeysLoading(true);
    setKeysError(null);
    try {
      const [keys, providers] = await Promise.all([
        actions.credentials.list(),
        actions.credentials.providers(),
      ]);
      setProviderKeys(keys);
      setKeyProviders(providers);
      if (providers.length > 0 && !providers.some((item) => item.id === keyProviderID())) {
        setKeyProviderID(providers[0]?.id ?? "");
      }
    } catch (cause) {
      setKeysError(displayError(cause));
    } finally {
      setKeysLoading(false);
    }
  }

  function selectKeyProvider(providerID: string): void {
    setKeyProviderID(providerID);
    setKeyResult(null);
  }

  async function addProviderKey(): Promise<void> {
    const providerID = keyProviderID();
    const key = newKey().trim();
    if (providerID.length === 0 || key.length === 0 || keyBusy()) {
      return;
    }
    setKeyBusy(true);
    setKeysError(null);
    setKeyResult(null);
    try {
      const result = await actions.credentials.add(providerID, key);
      setKeyResult(result);
      if (result.ok) {
        setNewKey("");
        await loadProviderKeys();
      }
    } catch (cause) {
      setKeyResult({ ok: false, detail: displayError(cause) });
    } finally {
      setKeyBusy(false);
    }
  }

  function requestRemoveProviderKey(credentialID: string): void {
    setConfirmRemoveKey(credentialID);
  }

  function cancelRemoveProviderKey(): void {
    setConfirmRemoveKey(null);
  }

  async function removeProviderKey(credentialID: string): Promise<void> {
    if (removingKeyID() !== null) {
      return;
    }
    setRemovingKeyID(credentialID);
    setKeysError(null);
    try {
      await actions.credentials.remove(credentialID);
      setKeyResult(null);
      await loadProviderKeys();
    } catch (cause) {
      setKeysError(displayError(cause));
    } finally {
      setRemovingKeyID(null);
      setConfirmRemoveKey(null);
    }
  }

  function keySessions(providerID: string): readonly EngineSession[] {
    const current = session();
    const rows =
      current !== null && !sessionList().some((item) => item.id === current.id)
        ? [current, ...sessionList()]
        : sessionList();
    return sessionsUsingProvider(rows, providerID);
  }

  function keyImpact(providerID: string): string {
    const titles = sessionTitles();
    const rows = keySessions(providerID).map((item) => ({
      ...item,
      title: titles[item.id] ?? item.title,
    }));
    return credentialImpact(rows, providerID);
  }

  async function loadSettings(): Promise<void> {
    setSettingsError(null);
    try {
      setAppSettings(await actions.settings.get());
    } catch (cause) {
      setSettingsError(displayError(cause));
    }
  }

  async function loadSystemInfo(): Promise<void> {
    try {
      setSystemInfo(await actions.system.getInfo());
    } catch {
      // Version details are informational; leave the header blank if the bridge fails.
    }
  }

  async function applyFanoutDefaults(patch: FanoutDefaultsPatch): Promise<void> {
    if (settingsBusy()) {
      return;
    }
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      setAppSettings(await actions.settings.setFanoutDefaults(patch));
    } catch (cause) {
      setSettingsError(displayError(cause));
    } finally {
      setSettingsBusy(false);
    }
  }

  async function applyDefaultCodebase(path: string | null): Promise<void> {
    if (settingsBusy()) {
      return;
    }
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      setAppSettings(await actions.settings.setDefaultCodebase(path));
    } catch (cause) {
      setSettingsError(displayError(cause));
    } finally {
      setSettingsBusy(false);
    }
  }

  async function chooseDefaultCodebase(): Promise<void> {
    if (settingsBusy()) {
      return;
    }
    setSettingsError(null);
    let directory: string | null;
    try {
      directory = await actions.system.pickDirectory();
    } catch (cause) {
      setSettingsError(displayError(cause));
      return;
    }
    if (directory === null) {
      return;
    }
    await applyDefaultCodebase(directory);
  }

  /** Save the Settings > Limits field; an empty draft clears the limit. */
  async function applyDailyTokenLimit(raw: string): Promise<void> {
    if (settingsBusy()) {
      return;
    }
    const parsed = parseTokenLimit(raw);
    if ("error" in parsed) {
      setSettingsError(parsed.error);
      return;
    }
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      setAppSettings(await actions.settings.setDailyTokenLimit(parsed.limit));
    } catch (cause) {
      setSettingsError(displayError(cause));
    } finally {
      setSettingsBusy(false);
    }
  }

  /** Mute or unmute OS notifications for one project folder. */
  async function setProjectNotifications(path: string, muted: boolean): Promise<void> {
    if (settingsBusy()) {
      return;
    }
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      setAppSettings(await actions.settings.setProjectNotifications(path, muted));
    } catch (cause) {
      setSettingsError(displayError(cause));
    } finally {
      setSettingsBusy(false);
    }
  }

  /** Density, code font size and background texture. */
  async function applyAppearance(patch: AppearancePatch): Promise<void> {
    if (settingsBusy()) {
      return;
    }
    setSettingsBusy(true);
    setSettingsError(null);
    try {
      setAppSettings(await actions.settings.setAppearance(patch));
    } catch (cause) {
      setSettingsError(displayError(cause));
    } finally {
      setSettingsBusy(false);
    }
  }

  async function revokePermission(id: string): Promise<void> {
    if (revokingId() !== null) {
      return;
    }
    setRevokingId(id);
    setPermissionsError(null);
    try {
      await actions.sessions.revokeSavedPermission(id);
      await loadSavedPermissions();
    } catch (cause) {
      setPermissionsError(displayError(cause));
    } finally {
      setRevokingId(null);
    }
  }

  function currentProjectID(): string | null {
    const active = session();
    if (active !== null) {
      return active.projectID;
    }
    const path = currentProject()?.path;
    if (path === undefined) {
      return null;
    }
    return sessionList().find((item) => item.directory === path)?.projectID ?? null;
  }

  function projectNameFor(projectID: string): string | null {
    const active = session();
    if (active !== null && active.projectID === projectID) {
      return currentProject()?.name ?? (directoryName(active.directory) || null);
    }
    const match = sessionList().find((item) => item.projectID === projectID);
    if (match === undefined) {
      return null;
    }
    return directoryName(match.directory) || null;
  }

  const visiblePermissions = createMemo<readonly EnginePermissionRule[]>(() => {
    if (!permissionsProjectOnly()) {
      return permissions();
    }
    const projectID = currentProjectID();
    return projectID === null
      ? permissions()
      : permissions().filter((rule) => rule.projectID === projectID);
  });

  function permissionScope(rule: EnginePermissionRule): string {
    if (rule.projectID.length === 0) {
      return "All projects";
    }
    return projectNameFor(rule.projectID) ?? "Another project";
  }

  /**
   * The engine's saved rule payload has no provenance field, so a rule that
   * this app watched being created is marked "Granted in Griphook"; the rest
   * predate it (from the OpenCode config or another client).
   */
  function permissionSource(rule: EnginePermissionRule): string {
    return grantedRules()[rule.id] === undefined
      ? "From engine config"
      : "Granted in Griphook";
  }

  function sessionDecisions(): readonly PermissionDecisionRecord[] {
    const current = session();
    return current === null ? [] : (decisionLog()[current.id] ?? []);
  }

  function reviewProjectPermissions(): void {
    setPermissionsProjectOnly(true);
    openSettings("permissions");
  }

  function showAllPermissions(): void {
    setPermissionsProjectOnly(false);
    void loadSavedPermissions();
  }

  function togglePermissionsProjectFilter(): void {
    if (permissionsProjectOnly()) {
      setPermissionsProjectOnly(false);
    } else {
      setPermissionsProjectOnly(true);
      void loadSavedPermissions();
    }
  }

  async function revokeAllPermissions(): Promise<void> {
    if (revokingAll()) {
      return;
    }
    const rules = [...visiblePermissions()];
    if (rules.length === 0) {
      setConfirmRevokeAll(false);
      return;
    }
    setRevokingAll(true);
    setPermissionsError(null);
    try {
      await Promise.all(
        rules.map((rule) => actions.sessions.revokeSavedPermission(rule.id)),
      );
      await loadSavedPermissions();
    } catch (cause) {
      setPermissionsError(displayError(cause));
      await loadSavedPermissions();
    } finally {
      setRevokingAll(false);
      setConfirmRevokeAll(false);
    }
  }

  function saveComposer(): void {
    const current = session();
    if (current === null) {
      return;
    }
    setDrafts((all) => ({ ...all, [current.id]: draft() }));
    setAttachmentsBySession((all) => ({ ...all, [current.id]: attachedFiles() }));
  }

  async function startSessionForDirectory(
    directory: string,
    worktree?: { readonly name: string; readonly branch: string | null },
  ): Promise<boolean> {
    if (sessionBusy()) {
      return false;
    }

    saveComposer();
    setSessionBusy(true);
    setUiError(null);
    clearInbox();
    setFanout(null);
    setHomeFanoutMode(false);
    setSession(null);
    setSessionTab("conversation");
    setDiffs([]);
    setContextUsage(null);
    setCommitOpen(false);
    setCommitFailure(null);
    setDiffsError(null);
    setSelectedDiffFile(null);
    setDraft("");
    setAttachedFiles([]);
    try {
      const reference = creationModel(currentModel());
      const created = await actions.sessions.create(
        directory,
        reference === null ? undefined : { model: reference },
      );
      let active = created;
      let worktreeFailed = false;
      if (worktree !== undefined) {
        try {
          const target = await actions.sessions.createWorktree(created.projectID, {
            name: worktree.name,
            ...(worktree.branch === null ? {} : { branch: worktree.branch }),
          });
          await actions.sessions.moveSession(created.id, target);
          active = { ...created, directory: target };
        } catch (cause) {
          worktreeFailed = true;
          setUiError(`The worktree could not be created: ${displayError(cause)}`);
        }
      }
      setSession(active);
      const level = defaultAutonomy();
      setAutonomyBySession((all) => ({ ...all, [active.id]: level }));
      try {
        await actions.sessions.updateSession({
          sessionId: active.id,
          permissions: autonomyPreset(level).permissions,
        });
      } catch (cause) {
        setUiError(displayError(cause));
      }
      recordHistory({ sessionId: active.id });
      writeLastSession(storage, active.id);
      setSessionList((current) => [active, ...current.filter((item) => item.id !== active.id)]);
      setSessionTitles((current) => ({ ...current, [active.id]: "New chat" }));
      await loadSessions();
      return !worktreeFailed;
    } catch (cause) {
      setUiError(displayError(cause));
      return false;
    } finally {
      setSessionBusy(false);
    }
  }

  /**
   * Resolve the newest recent codebase that still opens. Missing or invalid
   * entries are skipped; a cancelled open stops the walk.
   */
  async function resolveRecentCodebase(): Promise<ProjectSummary | null> {
    let recents: readonly ProjectSummary[];
    try {
      recents = await actions.projects.listRecent();
    } catch (cause) {
      setUiError(displayError(cause));
      return null;
    }

    for (const recent of recents) {
      try {
        const result = await actions.projects.openRecent(recent.path);
        if (result.status === "opened") {
          return result.project;
        }
        if (result.status === "cancelled") {
          return null;
        }
      } catch (cause) {
        setUiError(displayError(cause));
      }
    }
    return null;
  }

  /**
   * Open the configured default codebase when it is set and still opens.
   * An unset or stale default falls through to recents without surfacing
   * an error, so New session is never blocked by it.
   */
  async function resolveDefaultCodebase(): Promise<ProjectSummary | null> {
    let configured = appSettings();
    if (configured === null) {
      try {
        configured = await actions.settings.get();
        setAppSettings(configured);
      } catch {
        return null;
      }
    }

    const path = configured.defaultCodebasePath;
    if (path === null) {
      return null;
    }

    try {
      const result = await actions.projects.openRecent(path);
      return result.status === "opened" ? result.project : null;
    } catch {
      return null;
    }
  }

  /**
   * Resolve the codebase for a new chat: the configured default first, then
   * the open project, then the newest valid recent, else a folder prompt.
   * The default wins so a chosen workspace is not overridden by whichever
   * project the current session happens to use.
   */
  async function resolveProjectForNewSession(options?: {
    readonly allowPrompt?: boolean;
  }): Promise<ProjectSummary | null> {
    const configured = await resolveDefaultCodebase();
    if (configured !== null) {
      return configured;
    }

    const project = currentProject();
    if (project !== null) {
      return project;
    }

    const resolved = await resolveRecentCodebase();
    if (resolved !== null) {
      return resolved;
    }

    return options?.allowPrompt === false ? null : chooseCodebase();
  }

  /**
   * Show the codebase the next chat will use on the home screen without
   * opening a folder picker. Models load from the same directory.
   */
  async function primeHomeProject(): Promise<void> {
    if (session() !== null || currentProject() !== null) {
      return;
    }
    const project = await resolveProjectForNewSession({ allowPrompt: false });
    if (project !== null && currentProject() === null) {
      setCurrentProject(project);
    }
  }

  /** Explicitly choose a codebase folder without starting a chat. */
  async function chooseCodebase(): Promise<ProjectSummary | null> {
    const directory = await actions.system.pickDirectory();
    if (directory === null) {
      return null;
    }
    try {
      const result = await actions.projects.openRecent(directory);
      if (result.status !== "opened") {
        setUiError(
          result.status === "missing"
            ? "The selected folder does not exist."
            : result.status === "invalid"
              ? result.message
              : "Could not open that codebase.",
        );
        return null;
      }
      return result.project;
    } catch (cause) {
      setUiError(displayError(cause));
      return null;
    }
  }

  /** Show the start screen with the default codebase for a new chat. */
  async function newSession(): Promise<void> {
    if (sessionBusy()) {
      return;
    }
    const project = await resolveProjectForNewSession({ allowPrompt: false });
    if (project !== null) {
      setCurrentProject(project);
    }
    goHome();
  }

  /** Explicitly choose a codebase folder and open the start screen for it. */
  async function openCodebase(): Promise<void> {
    const project = await chooseCodebase();
    if (project === null) {
      return;
    }
    setCurrentProject(project);
    showHome();
    recordHistory({ sessionId: null });
    await loadRecentProjects();
  }

  /** Start a chat from the home composer and send its first prompt. */
  /** Hide the "Automate repeat work" hint for good; Automations is not built. */
  function dismissAutomationHint(): void {
    persistAutomationHintDismissed(storage);
    setAutomationHintDismissed(true);
  }

  async function startChatWithPrompt(text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed.length === 0 || sessionBusy()) {
      return;
    }
    const files = attachedFiles();

    const slashResult = await runSlashCommandText(trimmed, files);
    if (slashResult !== "none") {
      return;
    }

    if (homeFanoutMode()) {
      setAttachedFiles([]);
      await startFanout(trimmed);
      return;
    }

    setFanout(null);

    if (modelMissing()) {
      setUiError("Connect a model provider in Settings → Your API keys before sending.");
      return;
    }

    let project = currentProject();
    if (project !== null) {
      try {
        const opened = await actions.projects.openRecent(project.path);
        if (opened.status !== "opened") {
          setUiError(fanoutProjectError(opened));
          return;
        }
        project = opened.project;
      } catch (cause) {
        setUiError(displayError(cause));
        return;
      }
    }
    if (project === null) {
      project = await resolveProjectForNewSession();
    }
    if (project === null) {
      return;
    }

    const choice = runChoiceFor(runChoices(), project.path, project.branch);
    setCurrentProject(project);
    const started = await startSessionForDirectory(
      project.path,
      choice.worktree
        ? { name: worktreeName(trimmed), branch: choice.branch ?? project.branch }
        : undefined,
    );
    if (!started) {
      return;
    }
    setHomeDraft("");
    const created = session();
    if (created === null) {
      return;
    }
    await dispatchPrompt(created, trimmed, files);
  }

  async function loadFanouts(): Promise<void> {
    if (!actions.available) {
      return;
    }
    try {
      setFanouts(await actions.fanout.list());
    } catch {
      // The rail simply has no fanout rows when the service is unavailable.
    }
  }

  /** Fold a live run snapshot into the open fanout and the rail summary. */
  function handleFanoutEvent(next: Fanout): void {
    if (fanout()?.id === next.id) {
      setFanout(next);
    }
    setFanouts((list) =>
      list
        .map((summary) =>
          summary.id === next.id
            ? {
                ...summary,
                goal: next.goal,
                status: next.status,
                taskCount: next.plan.tasks.length,
                agentCount: next.plan.tasks.filter((task) => !task.lead).length,
                targetBranch: next.plan.targetBranch,
                lanes: next.run.lanes.map((lane) => ({
                  taskId: lane.taskId,
                  role: lane.role,
                  state: lane.state,
                })),
                tokens: next.run.lanes.reduce((total, lane) => total + lane.tokens, 0),
                updatedAt: next.updatedAt,
              }
            : summary,
        )
        .sort((left, right) => right.updatedAt - left.updatedAt),
    );
  }

  /** Open the home composer in Fanout mode for a new multi-agent run. */
  function beginFanout(): void {
    goHome();
    setShowSettings(false);
    setFanout(null);
    setHomeFanoutMode(true);
  }

  async function startFanout(goal: string, context: string | null = null): Promise<void> {
    const trimmed = goal.trim();
    if (trimmed.length === 0 || sessionBusy() || fanoutStarting()) {
      return;
    }
    if (modelMissing()) {
      setUiError("Connect a model provider in Settings → Your API keys before planning.");
      return;
    }

    setFanoutStarting(true);
    setUiError(null);
    try {
      let project = currentProject();
      if (project !== null) {
        try {
          const opened = await actions.projects.openRecent(project.path);
          if (opened.status !== "opened") {
            setUiError(fanoutProjectError(opened));
            return;
          }
          project = opened.project;
        } catch (cause) {
          setUiError(displayError(cause));
          return;
        }
      }
      if (project === null) {
        project = await resolveProjectForNewSession();
      }
      if (project === null) {
        return;
      }
      if (project.branch === null) {
        setUiError("Fanout needs a git repository for worktrees.");
        return;
      }

      const model = currentModel();
      const created = await actions.fanout.create({
        goal: trimmed,
        directory: project.path,
        model: model === AUTOMATIC_MODEL ? null : model,
        ...(context === null || context.trim().length === 0
          ? {}
          : { context: context.trim().slice(0, 12_000) }),
      });
      setCurrentProject(project);
      setSession(null);
      setHomeDraft("");
      setHomeFanoutMode(false);
      setFanoutFocusTaskId(null);
      const latest = await actions.fanout.get(created.id).catch(() => null);
      setFanout(latest ?? created);
      await loadFanouts();
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setFanoutStarting(false);
    }
  }

  /** Turn the open chat into a fanout, carrying its conversation to the lead. */
  async function startFanoutFromSession(): Promise<void> {
    const active = session();
    if (active === null || sessionBusy()) {
      return;
    }
    const firstUser = messages().find((message) => message.role === "user");
    const title = sessionTitle(active).trim();
    const goal =
      title.length > 0 && title !== "New chat"
        ? title
        : (firstUser?.text.trim() ?? "Continue this work as a fanout");
    const context = messages()
      .slice(-12)
      .map((message) => `${message.role}: ${message.text}`)
      .join("\n\n");
    await startFanout(goal, context);
  }

  async function openFanout(id: string, taskId: string | null = null): Promise<void> {
    try {
      const loaded = await actions.fanout.get(id);
      if (loaded !== null) {
        const project = recentProjects().find((entry) => entry.path === loaded.directory);
        if (project !== undefined) {
          setCurrentProject(project);
        }
        setShowSettings(false);
        setShowSecurity(false);
        setHomeFanoutMode(false);
        setFanoutFocusTaskId(taskId);
        setFanout(loaded);
      }
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  function closeFanout(): void {
    setFanoutFocusTaskId(null);
    goHome();
  }

  async function saveFanoutPlan(
    plan: FanoutPlan,
    id: string | null = fanout()?.id ?? null,
  ): Promise<void> {
    if (id === null) {
      return;
    }
    try {
      const updated = await actions.fanout.savePlan(id, plan);
      if (fanout()?.id === id) {
        setFanout(updated);
      }
      void loadFanouts();
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function runFanoutPreflight(
    plan: FanoutPlan,
    targetBranch: string,
    maxParallel: number,
  ): Promise<FanoutPreflight | null> {
    const current = fanout();
    if (current === null) {
      return null;
    }
    return actions.fanout.preflight(current.id, plan, targetBranch, maxParallel);
  }

  async function approveFanout(
    plan: FanoutPlan,
    targetBranch: string,
    maxParallel: number,
  ): Promise<Fanout> {
    const current = fanout();
    if (current === null) {
      throw new Error("There is no fanout to start.");
    }
    const updated = await actions.fanout.approve(
      current.id,
      plan,
      targetBranch,
      maxParallel,
    );
    setFanout(updated);
    await loadFanouts();
    return updated;
  }

  async function openFanoutFile(directory: string, file: string): Promise<void> {
    try {
      await actions.system.openInEditor(directory, file);
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function answerFanoutItem(itemId: string, answer: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.answer(current.id, itemId, answer));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function startFanoutEarly(taskId: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.startEarly(current.id, taskId));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function retryFanoutTask(taskId: string, notes: string | null = null): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.retry(current.id, taskId, notes));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function recoverFanoutTask(taskId: string, notes: string | null = null): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.recoverTask(current.id, taskId, notes));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function pauseFanout(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.pause(current.id));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function resumeFanout(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.resume(current.id));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function recoverFanoutRun(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.recoverRun(current.id));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function stopFanout(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.stop(current.id));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function messageFanoutTask(taskId: string, text: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.message(current.id, taskId, text));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function stopFanoutTask(taskId: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.stopTask(current.id, taskId));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function setFanoutTaskModel(taskId: string, model: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.setModel(current.id, taskId, model));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function skipFanoutTask(taskId: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.skipTask(current.id, taskId));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function setFanoutTaskAutonomy(
    taskId: string,
    autonomy: "low" | "medium" | "high",
  ): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.setAutonomy(current.id, taskId, autonomy));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function loadFanoutLaneHistory(sessionId: string): Promise<void> {
    try {
      const history = await actions.sessions.history(sessionId);
      updateStream(sessionId, (state) => mergeHistory(state, history));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  function laneMessages(sessionId: string | null): readonly DisplayMessage[] {
    return sessionId === null ? [] : streams.streamFor(sessionId).messages;
  }

  function laneMessageIds(sessionId: string | null): readonly string[] {
    return laneMessages(sessionId).map((message) => message.id);
  }

  function laneStreaming(sessionId: string | null): boolean {
    return sessionId === null ? false : streams.streamFor(sessionId).running;
  }

  function laneStreamingId(sessionId: string | null): string | null {
    return sessionId === null ? null : streams.streamFor(sessionId).assistantId;
  }

  async function laneDiff(sessionId: string | null): Promise<readonly EngineFileDiff[]> {
    if (sessionId === null) {
      return [];
    }
    try {
      return await actions.sessions.diff(sessionId);
    } catch (cause) {
      setUiError(displayError(cause));
      return [];
    }
  }

  async function rerunFanoutChecks(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.rerunChecks(current.id));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function acceptFanoutOverlap(overlapId: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.acceptOverlap(current.id, overlapId));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function rejectFanoutOverlap(overlapId: string, note: string): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.rejectOverlap(current.id, overlapId, note));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function finalizeFanout(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      setFanout(await actions.fanout.finalize(current.id));
      await loadFanouts();
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function reuseFanout(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    try {
      const reused = await actions.fanout.reuse(current.id);
      setFanoutFocusTaskId(null);
      setFanout(reused);
      await loadFanouts();
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function exportFanoutReport(): Promise<void> {
    const current = fanout();
    if (current === null) {
      return;
    }
    setUiError(null);
    try {
      const path = await actions.system.saveText(
        "fanout-report.md",
        fanoutReportMarkdown(current),
      );
      if (path !== null) {
        showExportNotice(`Exported to ${path}`);
      }
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function openFanoutLead(): Promise<void> {
    const current = fanout();
    if (current === null || current.leadSessionID === null) {
      setUiError("This fanout has no lead session.");
      return;
    }
    try {
      replaceSession(
        await actions.sessions.updateSession({
          sessionId: current.leadSessionID,
          archived: false,
          // Keep the planner chat read-only. It produced the plan; worker work
          // belongs to the run's worktrees, not to this session.
          permissions: READ_ONLY_PERMISSIONS,
        }),
      );
      await loadSessions();
      await openSessionById(current.leadSessionID);
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  async function loadCommands(
    directory = session()?.directory ?? currentProject()?.path ?? null,
    force = false,
  ): Promise<void> {
    if (directory === null || !actions.available) {
      setEngineCommands([]);
      commandsDirectory = null;
      return;
    }
    if (!force && commandsDirectory === directory) {
      return;
    }

    const token = ++commandsRequest;
    try {
      const commands = await actions.sessions.listCommands(directory);
      if (token !== commandsRequest) {
        return;
      }
      commandsDirectory = directory;
      setEngineCommands(commands);
    } catch {
      if (token !== commandsRequest) {
        return;
      }
      commandsDirectory = directory;
      setEngineCommands([]);
    }
  }

  async function loadSkills(force = false): Promise<void> {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    if (directory === null || !actions.available) {
      setEngineSkills([]);
      setSkillsLoading(false);
      setSkillsError(directory === null ? "Open a project to see its skills." : null);
      return;
    }
    if (!force && skillsDirectory === directory) {
      return;
    }

    const token = ++skillsRequest;
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const skills = await actions.sessions.listSkills(directory);
      if (token !== skillsRequest) {
        return;
      }
      skillsDirectory = directory;
      setEngineSkills(skills);
    } catch (cause) {
      if (token !== skillsRequest) {
        return;
      }
      setSkillsError(displayError(cause));
      setEngineSkills([]);
    } finally {
      if (token === skillsRequest) {
        setSkillsLoading(false);
      }
    }
  }

  function openSkills(): void {
    setShowSkills(true);
    void loadSkills(true);
  }

  function closeSkills(): void {
    setShowSkills(false);
  }

  function retrySkills(): void {
    void loadSkills(true);
  }

  async function activateSkill(skill: EngineSkill): Promise<void> {
    let target = session();
    if (target !== null && streamFor(target.id).running) {
      setUiError("Finish or stop the current turn before activating a skill.");
      return;
    }
    if (target === null) {
      target = await startSessionForSlashCommand("skill");
      if (target === null) {
        return;
      }
    }
    try {
      await actions.sessions.activateSkill(target.id, skill.id);
      setShowSkills(false);
      clearComposerForSlashCommand();
      setActiveSkills((all) => {
        const current = all[target.id] ?? [];
        if (current.some((item) => item.id === skill.id)) {
          return all;
        }
        return { ...all, [target.id]: [...current, skill] };
      });
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Skills activated in the open chat, in activation order. */
  function activeSkillsForCurrent(): readonly EngineSkill[] {
    const id = session()?.id;
    return id === undefined ? [] : (activeSkills()[id] ?? []);
  }

  function clearComposerForSlashCommand(): void {
    const current = session();
    setHomeDraft("");
    setDraft("");
    setAttachedFiles([]);
    if (current !== null) {
      setAttachmentsBySession((all) => ({ ...all, [current.id]: [] }));
    }
  }

  async function startSessionForSlashCommand(name: string): Promise<EngineSession | null> {
    if (modelMissing()) {
      setUiError(
        "Connect a model provider in Settings → Your API keys before running a command.",
      );
      return null;
    }

    let project = currentProject();
    if (project !== null) {
      try {
        const opened = await actions.projects.openRecent(project.path);
        if (opened.status !== "opened") {
          setUiError(fanoutProjectError(opened));
          return null;
        }
        project = opened.project;
      } catch (cause) {
        setUiError(displayError(cause));
        return null;
      }
    }
    if (project === null) {
      project = await resolveProjectForNewSession();
    }
    if (project === null) {
      return null;
    }

    const choice = runChoiceFor(runChoices(), project.path, project.branch);
    setCurrentProject(project);
    const started = await startSessionForDirectory(
      project.path,
      choice.worktree
        ? { name: worktreeName(name), branch: choice.branch ?? project.branch }
        : undefined,
    );
    return started ? session() : null;
  }

  async function dispatchCommand(
    target: EngineSession,
    name: string,
    args: string,
    files: readonly string[],
  ): Promise<void> {
    if (streamFor(target.id).running) {
      setUiError("Finish or stop the current turn before running a slash command.");
      return;
    }

    if (isAutomaticFor(autoState(), target.id)) {
      const picked = autoModelFor(target, `/${name}`, files);
      if (picked !== null) {
        await actions.sessions.setSessionModel(target.id, picked);
      }
    }

    updateStream(target.id, (state) => clearPermission(beginPrompt(state)));
    setTurnStartedAt((all) => ({ ...all, [target.id]: Date.now() }));
    setUiError(null);
    setStickToBottom(true);
    setShowJump(false);

    const display = `/${name}${args.length === 0 ? "" : ` ${args}`}`;
    const localMessage: DisplayMessage = {
      id: `${LOCAL_MESSAGE_PREFIX}${String(Date.now())}`,
      role: "user",
      text: display,
      reasoning: "",
      tools: [],
      createdAt: Date.now(),
    };
    updateStream(target.id, (state) => appendUserMessage(state, localMessage));

    try {
      await actions.sessions.runCommand(
        target.id,
        name,
        args,
        files.length === 0 ? undefined : files,
      );
    } catch (cause) {
      updateStream(target.id, (state) => {
        const reverted = { ...flushBuffers(state), running: false };
        return {
          ...reverted,
          messages: reverted.messages.filter((message) => message.id !== localMessage.id),
        };
      });
      if (session()?.id === target.id) {
        setDraft((current) => (current.length === 0 ? display : current));
        setAttachedFiles((current) => (current.length === 0 ? [...files] : current));
        setAttachmentsBySession((all) =>
          (all[target.id]?.length ?? 0) === 0 ? { ...all, [target.id]: [...files] } : all,
        );
      }
      setUiError(displayError(cause));
    }
  }

  async function runAppSlashCommand(
    name: string,
    args: string,
    files: readonly string[],
  ): Promise<"handled" | "unknown"> {
    switch (name) {
      case "help":
        setShowShortcuts(true);
        clearComposerForSlashCommand();
        return "handled";
      case "skills":
      case "skill": {
        const wanted = args.trim();
        if (wanted.length === 0) {
          openSkills();
          clearComposerForSlashCommand();
          return "handled";
        }
        await loadSkills(true);
        const skill = engineSkills().find(
          (item) =>
            item.id === wanted || item.name.toLowerCase() === wanted.toLowerCase(),
        );
        if (skill === undefined) {
          setUiError(
            skillsError() ??
              `Unknown skill "${wanted}". Open /skills to see the available skills.`,
          );
          return "handled";
        }
        await activateSkill(skill);
        return "handled";
      }
      case "init":
      case "initialize": {
        let target = session();
        if (target !== null && (streamFor(target.id).running || modelMissing())) {
          setUiError(
            streamFor(target.id).running
              ? "Finish or stop the current turn before running /init."
              : "Connect a model provider in Settings → Your API keys before running /init.",
          );
          return "handled";
        }
        if (target === null) {
          target = await startSessionForSlashCommand(name);
          if (target === null) {
            return "handled";
          }
        }
        clearComposerForSlashCommand();
        const note = args.length === 0 ? "" : `\n\nAdditional instructions: ${args}`;
        await dispatchPrompt(target, `${INIT_PROMPT}${note}`, files);
        return "handled";
      }
      case "compact":
        if (session() === null) {
          setUiError("Open a chat before compacting.");
          return "handled";
        }
        clearComposerForSlashCommand();
        await compactConversation();
        return "handled";
      case "new":
        clearComposerForSlashCommand();
        void newSession();
        return "handled";
      case "sessions":
        clearComposerForSlashCommand();
        openSearch();
        return "handled";
      case "models":
      case "model":
        clearComposerForSlashCommand();
        openModelMenu();
        return "handled";
      case "auto":
        clearComposerForSlashCommand();
        setAutomatic(!isAutomaticFor(autoState(), session()?.id ?? undefined));
        return "handled";
      case "context":
        if (session() === null) {
          setUiError("Open a chat to see context usage.");
          return "handled";
        }
        clearComposerForSlashCommand();
        setPanelTab("environment");
        setPanelOpen(true);
        return "handled";
      case "export":
        if (session() === null) {
          setUiError("Open a chat to export it.");
          return "handled";
        }
        clearComposerForSlashCommand();
        await exportChat();
        return "handled";
      case "archive":
        if (session() === null) {
          setUiError("Open a chat to archive it.");
          return "handled";
        }
        clearComposerForSlashCommand();
        await archiveSession();
        return "handled";
      case "permissions":
        clearComposerForSlashCommand();
        openSettings("permissions");
        return "handled";
      case "settings":
        clearComposerForSlashCommand();
        openSettings("general");
        return "handled";
      case "connect":
        clearComposerForSlashCommand();
        openSettings("keys");
        return "handled";
      case "security":
        clearComposerForSlashCommand();
        void openSecurity();
        return "handled";
      default:
        return "unknown";
    }
  }

  async function runEngineSlashCommand(
    name: string,
    args: string,
    files: readonly string[],
  ): Promise<"handled"> {
    let target = session();
    if (target !== null && streamFor(target.id).running) {
      setUiError("Finish or stop the current turn before running a slash command.");
      return "handled";
    }
    if (target === null) {
      target = await startSessionForSlashCommand(name);
      if (target === null) {
        return "handled";
      }
    }
    if (target !== null && modelMissing()) {
      setUiError(
        "Connect a model provider in Settings → Your API keys before running a command.",
      );
      return "handled";
    }
    clearComposerForSlashCommand();
    await dispatchCommand(target, name, args, files);
    return "handled";
  }

  async function runSlashCommandText(
    text: string,
    files: readonly string[] = [],
  ): Promise<"handled" | "unknown" | "none"> {
    const parsed = parseSlashInput(text);
    if (parsed === null) {
      return "none";
    }
    const { name, args } = parsed;
    const app = APP_SLASH_COMMANDS.find((command) => command.name === name);
    if (app !== undefined) {
      return runAppSlashCommand(name, args, files);
    }

    let engine = engineCommands().find((command) => command.name === name);
    if (engine === undefined) {
      await loadCommands(undefined, true);
      engine = engineCommands().find((command) => command.name === name);
    }
    if (engine === undefined) {
      setUiError(
        `Unknown slash command /${name}. Type /help to see the available commands.`,
      );
      return "unknown";
    }
    return runEngineSlashCommand(name, args, files);
  }

  function runSlashCommand(name: string): void {
    void runSlashCommandText(`/${name}`, session() === null ? [] : attachedFiles());
  }

  function openModelMenu(): void {
    setModelMenuNonce((value) => value + 1);
  }

  async function reloadHistory(): Promise<void> {
    const current = session();
    if (current === null || sessionBusy() || running() || stopping()) {
      return;
    }

    setSessionBusy(true);
    setUiError(null);
    updateStream(current.id, (state) => ({ ...state, error: null }));
    try {
      const history = await actions.sessions.history(current.id);
      updateStream(current.id, (state) => setHistory(state, history));
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setSessionBusy(false);
    }
  }

  async function moveSession(): Promise<void> {
    const current = session();
    if (current === null || sessionBusy() || running() || stopping()) {
      return;
    }

    const directory = await actions.system.pickDirectory();
    if (directory === null || directory === current.directory) {
      return;
    }

    setSessionBusy(true);
    setUiError(null);
    try {
      const opened = await actions.projects.openRecent(directory);
      if (opened.status !== "opened") {
        setUiError(
          opened.status === "missing"
            ? "The selected folder does not exist."
            : opened.status === "invalid"
              ? opened.message
              : "Could not open that codebase.",
        );
        return;
      }
      await actions.sessions.moveSession(current.id, directory);
      setCurrentProject(opened.project);
      setSession((active) =>
        active !== null && active.id === current.id ? { ...active, directory } : active,
      );
      await loadSessions();
      if (sessionTab() === "changes") {
        void loadDiff();
      }
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setSessionBusy(false);
    }
  }

  async function selectSession(
    item: EngineSession,
    options: { readonly quiet?: boolean; readonly record?: boolean } = {},
  ): Promise<boolean> {
    const quiet = options.quiet === true;
    if (fanout() !== null) {
      setFanout(null);
      if (session()?.id === item.id) {
        return true;
      }
    }
    if (session()?.id === item.id || sessionBusy()) {
      return false;
    }

    saveComposer();
    setHomeFanoutMode(false);
    setShowSecurity(false);
    setSessionBusy(true);
    if (!quiet) {
      setUiError(null);
    }
    try {
      if (currentProject()?.path !== item.directory) {
        const result = await actions.projects.openRecent(item.directory);
        if (result.status !== "opened") {
          if (!quiet) {
            setUiError(
              result.status === "missing"
                ? "That session's codebase is missing."
                : result.status === "invalid"
                  ? result.message
                  : "Could not attach that codebase.",
            );
          }
          return false;
        }
        setCurrentProject(result.project);
      }

      flushSession(item.id);
      clearInbox();
      setSession(item);
      setContextUsage(null);
      void refreshContext();
      void loadInbox(item.id);
      const level = autonomyBySession()[item.id] ?? defaultAutonomy();
      if (autonomyBySession()[item.id] === undefined) {
        setAutonomyBySession((all) => ({ ...all, [item.id]: level }));
        // Existing sessions were created before the preset gained edit and
        // search rules; align the engine once when the chat opens.
        void actions.sessions
          .updateSession({
            sessionId: item.id,
            permissions: autonomyPreset(level).permissions,
          })
          .catch(() => undefined);
      }
      setPendingForm(null);
      writeLastSession(storage, item.id);
      setDraft(drafts()[item.id] ?? "");
      setAttachedFiles(attachmentsBySession()[item.id] ?? []);
      setSessionTab("conversation");
      setDiffs([]);
      setCommitOpen(false);
      setCommitFailure(null);
      setSelectedDiffFile(null);
      const history = await actions.sessions.history(item.id);
      updateStream(item.id, (state) => mergeHistory(state, history));
      void loadPendingForm(item.id);
      // A permission requested before this session opened has no event here.
      void refreshActivity();
      if (options.record !== false) {
        recordHistory({ sessionId: item.id });
      }
      return true;
    } catch (cause) {
      if (!quiet) {
        setUiError(displayError(cause));
      }
      return false;
    } finally {
      setSessionBusy(false);
    }
  }

  function selectedDiff(): EngineFileDiff | null {
    const selected = selectedDiffFile();
    return diffs().find((diff) => diff.file === selected) ?? diffs()[0] ?? null;
  }

  async function loadDiff(): Promise<void> {
    const current = session();
    if (current === null) {
      return;
    }

    const request = ++diffRequest;
    setDiffsLoading(true);
    setDiffsError(null);
    try {
      const files = await actions.sessions.workingDiff(current.directory);
      if (request !== diffRequest || session()?.id !== current.id) {
        return;
      }
      const generated = await loadGenerated(
        current.directory,
        files.map((file) => file.file),
      );
      if (request !== diffRequest || session()?.id !== current.id) {
        return;
      }
      setDiffs(files);
      const selected = selectedDiffFile();
      if (selected === null || !files.some((file) => file.file === selected)) {
        setSelectedDiffFile(defaultDiffFile(files, generated));
      }
      void loadWorkingTree();
    } catch (cause) {
      if (request !== diffRequest || session()?.id !== current.id) {
        return;
      }
      setDiffsError(displayError(cause));
    } finally {
      if (request === diffRequest) {
        setDiffsLoading(false);
      }
    }
  }

  /** Open a chat from outside the view, such as a notification click. */
  async function openSessionById(sessionId: string): Promise<void> {
    if (session()?.id === sessionId) {
      return;
    }
    let item = sessionList().find((entry) => entry.id === sessionId);
    if (item === undefined) {
      await loadSessions();
      item = sessionList().find((entry) => entry.id === sessionId);
    }
    if (item === undefined) {
      return;
    }
    await selectSession(item);
  }

  /**
   * Context usage is informational, so a failed read leaves the last figure in
   * place and the next turn tries again.
   */
  async function refreshContext(): Promise<void> {
    const current = session();
    if (current === null) {
      return;
    }
    const request = ++contextRequest;
    try {
      const usage = await actions.sessions.contextUsage(current.id);
      if (request !== contextRequest || session()?.id !== current.id) {
        return;
      }
      setContextUsage(usage);
    } catch {
      // Keep the last figure.
    }
  }

  /** Compact the conversation now; the engine reports the new figure later. */
  async function compactConversation(): Promise<void> {
    const current = session();
    if (current === null || sessionBusy()) {
      return;
    }
    setSessionBusy(true);
    setUiError(null);
    try {
      await actions.sessions.compactSession(current.id);
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setSessionBusy(false);
    }
    await refreshContext();
  }

  /**
   * `.gitattributes` can mark any path generated. The built-in rules in
   * `changes.ts` do not read the filesystem, so the main process asks git.
   */
  async function loadGenerated(
    directory: string,
    files: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const request = ++generatedRequest;
    if (files.length === 0) {
      setGeneratedFiles(new Set<string>());
      return new Set<string>();
    }
    try {
      const paths = await actions.projects.generatedPaths(directory, files);
      if (request !== generatedRequest) {
        return new Set(paths);
      }
      const result = new Set(paths);
      setGeneratedFiles(result);
      return result;
    } catch {
      if (request === generatedRequest) {
        setGeneratedFiles(new Set<string>());
      }
      return new Set<string>();
    }
  }

  /**
   * Uncommitted files are what tells the panel that someone edited the tree
   * outside this session; the engine diff only knows the agent's own edits.
   */
  async function loadWorkingTree(): Promise<void> {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    if (directory === null) {
      setWorkingTreeFiles([]);
      return;
    }
    const request = ++workingTreeRequest;
    try {
      const status = await actions.projects.workingTree(directory);
      if (request !== workingTreeRequest) {
        return;
      }
      setWorkingTreeFiles(status.files);
    } catch {
      if (request === workingTreeRequest) {
        setWorkingTreeFiles([]);
      }
    }
  }

  const outsideChanges = createMemo(() => {
    const changed = new Set(diffs().map((diff) => diff.file));
    return workingTreeFiles().filter((file) => !changed.has(file)).length;
  });

  let diffRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  // Files can change outside the chat (editor, terminal, other tools). Refresh
  // the working-tree view when the window regains focus so Changes stays true.
  onMount(() => {
    const refresh = (): void => {
      if (session() !== null) {
        void loadDiff();
      }
    };
    window.addEventListener("focus", refresh);
    onCleanup(() => window.removeEventListener("focus", refresh));
  });

  /** Diff and status refresh after a tool writes files, coalesced per turn. */
  function scheduleDiffRefresh(): void {
    if (diffRefreshTimer !== null) {
      return;
    }
    diffRefreshTimer = setTimeout(() => {
      diffRefreshTimer = null;
      void loadDiff();
    }, 400);
  }

  /**
   * Discard the agent's patches for `files` (or every changed file). The
   * engine reverse-applies only its own diff, so outside edits survive.
   */
  async function revertChanges(files?: readonly string[]): Promise<void> {
    const current = session();
    if (current === null || reverting()) {
      return;
    }
    setReverting(true);
    try {
      const result = await actions.sessions.revertChanges(current.id, current.directory, files);
      if (undoTimer !== null) {
        clearTimeout(undoTimer);
      }
      setUndoNotice({ ...result, sessionId: current.id });
      undoTimer = setTimeout(() => {
        setUndoNotice(null);
        undoTimer = null;
      }, 10_000);
      if (session()?.id === current.id) {
        await loadDiff();
      }
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setReverting(false);
    }
  }

  async function undoRevert(): Promise<void> {
    const notice = undoNotice();
    if (notice === null || reverting()) {
      return;
    }
    setReverting(true);
    try {
      await actions.sessions.undoRevert(notice.sessionId);
      if (undoTimer !== null) {
        clearTimeout(undoTimer);
        undoTimer = null;
      }
      setUndoNotice(null);
      if (session()?.id === notice.sessionId) {
        await loadDiff();
      }
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setReverting(false);
    }
  }

  /** Open the commit sheet with every changed file ticked and a draft message. */
  function openCommit(): void {
    const current = session();
    const files = diffs().map((diff) => diff.file);
    if (current === null || files.length === 0) {
      return;
    }
    setCommitMessage(draftCommitMessage(sessionTitle(current), diffs()));
    setCommitChecked(files);
    setCommitFailure(null);
    setCommitOpen(true);
  }

  function closeCommit(): void {
    if (commitBusy()) {
      return;
    }
    setCommitOpen(false);
    setCommitFailure(null);
  }

  function toggleCommitFile(file: string): void {
    setCommitChecked((current) =>
      current.includes(file) ? current.filter((entry) => entry !== file) : [...current, file],
    );
  }

  function updateCommitMessage(value: string): void {
    setCommitMessage(value);
  }

  async function submitCommit(): Promise<void> {
    const current = session();
    const files = commitChecked();
    const message = commitMessage();
    if (current === null || commitBusy() || files.length === 0 || message.trim().length === 0) {
      return;
    }
    setCommitBusy(true);
    setCommitFailure(null);
    try {
      const result = await actions.projects.commit(current.directory, files, message);
      if (result.status === "failed") {
        setCommitFailure({ message: result.message, output: result.output });
        return;
      }
      setCommitOpen(false);
      setCommitMessage("");
      setCommitChecked([]);
      setCommitNotice({ hash: result.hash, files: files.length });
      if (commitTimer !== null) {
        clearTimeout(commitTimer);
      }
      commitTimer = setTimeout(() => {
        setCommitNotice(null);
        commitTimer = null;
      }, 10_000);
      await loadDiff();
    } catch (cause) {
      setCommitFailure({ message: displayError(cause), output: "" });
    } finally {
      setCommitBusy(false);
    }
  }

  function switchSessionTab(tab: SessionTab): void {
    setSessionTab(tab);
    if (tab === "changes") {
      void loadDiff();
    }
  }

  /** Arrow-key movement through the grouped file list. */
  function moveDiff(delta: number): void {
    const next = moveDiffSelection(diffs(), selectedDiffFile(), delta, generatedFiles());
    if (next !== null) {
      setSelectedDiffFile(next);
    }
  }

  async function openSelectedInEditor(): Promise<void> {
    const current = session();
    const diff = selectedDiff();
    if (current === null || diff === null || diff.status === "deleted") {
      return;
    }
    setDiffsError(null);
    try {
      await actions.system.openInEditor(current.directory, diff.file);
    } catch (cause) {
      setDiffsError(displayError(cause));
    }
  }

  async function loadInbox(sessionId: string): Promise<void> {
    const request = ++inboxRequest;
    try {
      const items = await actions.sessions.listInbox(sessionId);
      if (request !== inboxRequest || session()?.id !== sessionId) {
        return;
      }
      setInbox(items);
      setInboxError(null);
    } catch (cause) {
      if (request !== inboxRequest || session()?.id !== sessionId) {
        return;
      }
      setInboxError(displayError(cause));
    }
  }

  function clearInbox(): void {
    inboxRequest += 1;
    setInbox([]);
    setInboxError(null);
  }

  async function removeInboxItem(itemId: string): Promise<void> {
    const current = session();
    if (current === null) {
      return;
    }
    const previous = inbox();
    setInbox((items) => items.filter((item) => item.id !== itemId));
    setInboxError(null);
    try {
      await actions.sessions.cancelInbox(current.id, itemId);
      await loadInbox(current.id);
    } catch (cause) {
      setInbox(previous);
      setInboxError(displayError(cause));
    }
  }

  async function editInboxItem(itemId: string, text: string): Promise<boolean> {
    const current = session();
    const item = inbox().find((candidate) => candidate.id === itemId);
    const next = text.trim();
    if (current === null || item === undefined || item.type !== "user" || next.length === 0) {
      return false;
    }
    setInboxError(null);
    try {
      await actions.sessions.cancelInbox(current.id, itemId);
    } catch (cause) {
      setInboxError(displayError(cause));
      return false;
    }
    try {
      await actions.sessions.sendPrompt(current.id, {
        text: next,
        delivery: item.delivery,
      });
    } catch (cause) {
      // Put the original prompt back so a failed rewrite does not lose it.
      await actions.sessions
        .sendPrompt(current.id, { text: item.text, delivery: item.delivery })
        .catch(() => undefined);
      setInboxError(displayError(cause));
      await loadInbox(current.id);
      return false;
    }
    await loadInbox(current.id);
    return true;
  }

  /**
   * Send a prompt to a specific chat and reflect it locally. Shared by the
   * session composer and the home composer, which starts a chat first.
   */
  async function dispatchPrompt(
    target: EngineSession,
    text: string,
    files: readonly string[],
    delivery?: "steer" | "queue",
  ): Promise<void> {
    const active = streamFor(target.id).running;
    // A turn about to start takes the model its work calls for. A message
    // queued behind a running turn leaves that turn's model alone.
    if (!active && isAutomaticFor(autoState(), target.id)) {
      const picked = autoModelFor(target, text, files);
      if (picked !== null) {
        await actions.sessions.setSessionModel(target.id, picked);
      }
    }

    updateStream(target.id, (state) => ({
      ...(active ? state : clearPermission(beginPrompt(state))),
      error: null,
    }));
    if (!active) {
      setTurnStartedAt((all) => ({ ...all, [target.id]: Date.now() }));
    }
    setUiError(null);
    setStickToBottom(true);
    setShowJump(false);
    const optimisticTitle = text.length > 64 ? `${text.slice(0, 61)}…` : text;
    setSessionTitles((titles) => {
      const existing = titles[target.id];
      if (existing !== undefined && existing !== "New chat") {
        return titles;
      }
      return { ...titles, [target.id]: optimisticTitle };
    });

    const localMessage: DisplayMessage | null =
      delivery === undefined
        ? {
            id: `${LOCAL_MESSAGE_PREFIX}${String(Date.now())}`,
            role: "user",
            text,
            reasoning: "",
            tools: [],
            createdAt: Date.now(),
          }
        : null;
    if (localMessage !== null) {
      updateStream(target.id, (state) => appendUserMessage(state, localMessage));
    }

    try {
      await actions.sessions.sendPrompt(target.id, {
        text,
        ...(files.length === 0 ? {} : { files }),
        ...(delivery === undefined ? {} : { delivery }),
      });
      if (delivery !== undefined) {
        void loadInbox(target.id);
      }
    } catch (cause) {
      // The prompt never reached the engine: drop the optimistic transcript
      // entry and hand the text and attachments back to the composer.
      if (localMessage !== null) {
        updateStream(target.id, (state) => {
          const reverted = active ? state : { ...flushBuffers(state), running: false };
          return {
            ...reverted,
            messages: reverted.messages.filter((message) => message.id !== localMessage.id),
          };
        });
      }
      setSessionTitles((titles) => {
        if (titles[target.id] !== optimisticTitle) {
          return titles;
        }
        const next = { ...titles };
        delete next[target.id];
        return next;
      });
      if (session()?.id === target.id) {
        setDraft((current) => (current.length === 0 ? text : current));
        setAttachedFiles((current) => (current.length === 0 ? [...files] : current));
        setAttachmentsBySession((all) =>
          (all[target.id]?.length ?? 0) === 0 ? { ...all, [target.id]: [...files] } : all,
        );
      }
      setUiError(displayError(cause));
    }
  }

  async function sendPrompt(delivery?: "steer" | "queue"): Promise<void> {
    const current = session();
    const text = draft().trim();
    if (current === null || text.length === 0 || sessionBusy() || stopping()) {
      return;
    }

    const files = attachedFiles();
    const slashResult = await runSlashCommandText(text, files);
    if (slashResult !== "none") {
      return;
    }

    if (modelMissing()) {
      setUiError("Connect a model provider in Settings → Your API keys before sending.");
      return;
    }

    const active = running();
    if (active && delivery === undefined) {
      return;
    }
    if (!active) {
      delivery = undefined;
    }

    setDraft("");
    setAttachedFiles([]);
    setAttachmentsBySession((all) => ({ ...all, [current.id]: [] }));
    await dispatchPrompt(current, text, files, delivery);
  }

  async function stopPrompt(): Promise<void> {
    const current = session();
    if (current === null || !running() || stopping()) {
      return;
    }

    updateStream(current.id, beginStop);
    setUiError(null);
    clearStopFallback(current.id);
    stopFallbackTimers.set(
      current.id,
      window.setTimeout(() => {
        stopFallbackTimers.delete(current.id);
        updateStream(current.id, endStop);
      }, 5_000),
    );

    try {
      await actions.sessions.cancelPrompt(current.id);
    } catch (cause) {
      clearStopFallback(current.id);
      updateStream(current.id, (state) => ({ ...endStop(state), running: true }));
      setUiError(displayError(cause));
    }
  }

  async function answerPermission(reply: PermissionReply, message?: string): Promise<void> {
    const permission = pendingPermission();
    if (permission === null) {
      return;
    }
    updateStream(permission.sessionId, clearPermission);
    try {
      await actions.sessions.replyPermission(permission.requestId, reply, message);
      const facts = permissionFacts(permission, session()?.directory);
      const detail =
        reply === "reject"
          ? (message ?? "").trim()
          : reply === "always"
            ? facts.save.join(", ") || permission.permission
            : "";
      const record: PermissionDecisionRecord = { at: Date.now(), reply, detail };
      setDecisionLog((all) => ({
        ...all,
        [permission.sessionId]: [...(all[permission.sessionId] ?? []), record].slice(-20),
      }));
      if (reply === "always") {
        const before = new Set(permissions().map((rule) => rule.id));
        await loadSavedPermissions();
        const grantedAt = Date.now();
        setGrantedRules((all) => {
          const next = { ...all };
          for (const rule of permissions()) {
            if (!before.has(rule.id)) {
              next[rule.id] = grantedAt;
            }
          }
          return next;
        });
      }
      // The engine's pending list changes just after the reply resolves; check
      // again so the rail does not keep showing "needs approval" during the
      // rest of the turn.
      void refreshActivity();
      scheduleActivityRefresh();
    } catch (cause) {
      updateStream(permission.sessionId, (state) => restorePermission(state, permission));
      setUiError(displayError(cause));
    }
  }

  function showForm(form: EngineForm): void {
    const initial: Record<string, string | readonly string[]> = {};
    for (const field of form.fields) {
      if (field.defaultValue !== null) {
        initial[field.key] = field.defaultValue;
      }
    }
    setFormAnswers(initial);
    setFormError(null);
    setFormSubmitting(false);
    setPendingForm(form);
  }

  async function loadPendingForm(sessionId: string): Promise<void> {
    try {
      const forms = await actions.sessions.pendingForms(sessionId);
      const first = forms[0];
      if (first !== undefined && session()?.id === sessionId) {
        showForm(first);
      }
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  function setFormAnswer(key: string, value: string | readonly string[]): void {
    setFormAnswers((current) => ({ ...current, [key]: value }));
  }

  function toggleFormOption(field: EngineFormField, value: string, checked: boolean): void {
    if (field.type === "multiselect") {
      const current = formAnswers()[field.key];
      const selected = Array.isArray(current) ? current : [];
      setFormAnswer(
        field.key,
        checked ? [...selected, value] : selected.filter((item) => item !== value),
      );
      return;
    }
    if (checked) {
      setFormAnswer(field.key, value);
    }
  }

  async function answerForm(): Promise<void> {
    const form = pendingForm();
    if (form === null || formSubmitting()) {
      return;
    }
    const missing = form.fields.find((field) => {
      if (!field.required) {
        return false;
      }
      const answer = formAnswers()[field.key];
      return answer === undefined || (Array.isArray(answer) && answer.length === 0);
    });
    if (missing !== undefined) {
      setFormError(`Pick an answer for "${missing.title}".`);
      return;
    }

    setFormSubmitting(true);
    setFormError(null);
    try {
      const answers: FormAnswers = formAnswers();
      await actions.sessions.replyForm(form.id, answers);
      setPendingForm(null);
    } catch (cause) {
      setFormError(displayError(cause));
    } finally {
      setFormSubmitting(false);
    }
  }

  async function skipForm(message?: string): Promise<void> {
    const form = pendingForm();
    if (form === null || formSubmitting()) {
      return;
    }
    setFormSubmitting(true);
    setFormError(null);
    try {
      await actions.sessions.cancelForm(form.id, message);
      setPendingForm(null);
    } catch (cause) {
      setFormError(displayError(cause));
    } finally {
      setFormSubmitting(false);
    }
  }

  function selectedProvider(): OnboardingProvider | null {
    return providers().find((provider) => provider.id === providerID()) ?? providers()[0] ?? null;
  }

  /**
   * Reopen the chat the user was in before the restart. Runs only once the
   * session list is loaded and onboarding is finished. A stale id or a
   * codebase that no longer opens clears the key and leaves the home list
   * without an error notice.
   */
  async function restoreLastSession(): Promise<void> {
    if (session() !== null) {
      return;
    }
    const storedId = readLastSession(storage);
    if (storedId === null) {
      return;
    }
    const target = pickRestorableSession(storedId, sessionList());
    if (target === null) {
      clearLastSession(storage);
      return;
    }
    const restored = await selectSession(target, { quiet: true });
    if (!restored) {
      clearLastSession(storage);
    }
  }

  async function loadOnboarding(): Promise<void> {
    try {
      const status = await actions.onboarding.status();
      setConfigPath(status.configPath);
      if (!status.completed) {
        setShowOnboarding(true);
        const available = await actions.onboarding.providers();
        setProviders(available);
        setProviderID(available[0]?.id ?? "");
      } else {
        await loadSessions();
        await restoreLastSession();
      }
    } catch (cause) {
      setError(displayError(cause));
      setSessionsLoading(false);
    } finally {
      setOnboardingLoading(false);
    }
  }

  async function testOnboardingConnection(): Promise<void> {
    const provider = selectedProvider();
    if (provider === null || onboardingBusy()) {
      return;
    }
    if (!adoptedConfig() && provider.integrationID !== null && apiKey().trim().length === 0) {
      setOnboardingError("Enter an API key, or adopt the existing engine config.");
      setConnectionState("error");
      return;
    }

    setOnboardingBusy(true);
    setOnboardingError(null);
    setConnectionState("testing");
    setConnectionDetail("");
    try {
      const result = await actions.onboarding.testConnection(
        provider.id,
        adoptedConfig() ? null : apiKey().trim() || null,
      );
      setConnectionState(result.ok ? "ok" : "error");
      setConnectionDetail(result.detail);
      if (!result.ok) {
        setOnboardingError(result.detail);
      }
    } catch (cause) {
      setConnectionState("error");
      setOnboardingError(displayError(cause));
    } finally {
      setOnboardingBusy(false);
    }
  }

  function adoptConfig(): void {
    setAdoptedConfig(true);
    setConnectionState("ok");
    setConnectionDetail("Using the existing engine config.");
    setOnboardingError(null);
  }

  async function completeOnboarding(): Promise<void> {
    if (onboardingBusy()) {
      return;
    }
    if (!adoptedConfig() && connectionState() !== "ok") {
      setOnboardingError("Test the connection before continuing.");
      return;
    }

    setOnboardingBusy(true);
    setOnboardingError(null);
    try {
      await actions.onboarding.complete({ adopted: adoptedConfig() });
      setShowOnboarding(false);
      await loadSessions();
      await restoreLastSession();
    } catch (cause) {
      setOnboardingError(displayError(cause));
    } finally {
      setOnboardingBusy(false);
    }
  }

  async function skipOnboarding(): Promise<void> {
    if (onboardingBusy()) {
      return;
    }
    setOnboardingBusy(true);
    try {
      await actions.onboarding.skip();
      setShowOnboarding(false);
      await loadSessions();
      await restoreLastSession();
    } catch (cause) {
      setOnboardingError(displayError(cause));
    } finally {
      setOnboardingBusy(false);
    }
  }

  // The environment panel mirrors the Changes tab, so load diffs whenever a
  // chat is open with the panel visible. Untracked, because loadDiff reads the
  // current selection and writing it back must not re-trigger this effect.
  createEffect(() => {
    const current = session();
    if (current !== null && panelOpen()) {
      untrack(() => {
        void loadDiff();
      });
    }
  });

  // Discover models for the open codebase so the composer chip can list them.
  createEffect(() => {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    if (directory !== null) {
      untrack(() => {
        void loadModels(directory);
      });
    }
  });

  async function reopenOnboarding(): Promise<void> {
    setShowSettings(false);
    setShowOnboarding(true);
    setOnboardingError(null);
    setOnboardingBusy(true);
    try {
      const available = await actions.onboarding.providers();
      setProviders(available);
      setProviderID(available[0]?.id ?? "");
    } catch (cause) {
      setOnboardingError(displayError(cause));
    } finally {
      setOnboardingBusy(false);
    }
  }

  onMount(() => {
    if (!actions.available) {
      return;
    }
    const unsubscribe = actions.security.onEvent(handleSecurityEvent);
    onCleanup(unsubscribe);
  });

  onMount(() => {
    void loadRecentProjects();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

  onMount(() => {
    void loadOnboarding();
    void loadSettings();
    void loadSystemInfo();
    void primeHomeProject();
    // Roll the usage ledger over at the user's midnight, even when idle.
    let dayTimer: number | undefined;
    const scheduleDayReset = (): void => {
      const now = Date.now();
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      dayTimer = window.setTimeout(() => {
        setUsageLedger(emptyLedger(Date.now()));
        setUsageDay(Date.now());
        scheduleDayReset();
      }, Math.max(1_000, midnight.getTime() - now));
    };
    scheduleDayReset();
    onCleanup(() => {
      if (dayTimer !== undefined) {
        window.clearTimeout(dayTimer);
      }
    });
    if (actions.available) {
      void loadFanouts();
      const offEvents = actions.subscribeToSessionEvents(handleSessionEvent);
      const offFanoutEvents = actions.fanout.onEvent(handleFanoutEvent);
      const offCommands = actions.system.onCommand(runCommand);
      const offOpenSession = actions.system.onOpenSession((sessionId) => {
        void openSessionById(sessionId);
      });
      const offBrowser = actions.browser.onState((state) => setBrowserState(state));
      void actions.browser
        .state()
        .then((state) => setBrowserState(state))
        .catch(() => undefined);
      onCleanup(() => {
        offEvents();
        offFanoutEvents();
        offCommands();
        offOpenSession();
        offBrowser();
      });
    } else {
      setUiError("The session bridge is unavailable. Restart the app.");
    }
  });

  function scrollToBottom(): void {
    if (scrollFrame !== undefined) {
      window.cancelAnimationFrame(scrollFrame);
    }
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = undefined;
      if (conversationElement !== undefined) {
        conversationElement.scrollTop = conversationElement.scrollHeight;
      }
    });
  }

  function handleConversationScroll(): void {
    const element = conversationElement;
    if (element === undefined) {
      return;
    }
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    setStickToBottom(nearBottom);
    setShowJump(!nearBottom);
  }

  function jumpToLatest(): void {
    setStickToBottom(true);
    setShowJump(false);
    scrollToBottom();
  }

  createEffect(() => {
    const all = messages();
    if (stickToBottom()) {
      scrollToBottom();
    } else if (all.length > 0) {
      setShowJump(true);
    }
  });

  // Tick the header timer only while a turn is in flight.
  createEffect(() => {
    if (!running()) {
      return;
    }
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    onCleanup(() => window.clearInterval(timer));
  });

  // Remember the environment panel toggle for the next launch.
  createEffect(() => {
    const open = panelOpen();
    untrack(() => {
      try {
        storage.setItem(PANEL_OPEN_KEY, String(open));
      } catch {
        // Storage can be unavailable; the window keeps its in-memory state.
      }
    });
  });

  // Keep the panel inside the window when the window itself shrinks.
  onMount(() => {
    const onResize = (): void => {
      setPanelWidthSignal((width) => clampPanelWidth(width, window.innerWidth));
    };
    window.addEventListener("resize", onResize);
    onCleanup(() => window.removeEventListener("resize", onResize));
  });

  // A drag emits many intermediate widths; write the final value once.
  createEffect(() => {
    const width = panelWidth();
    untrack(() => {
      if (panelWidthTimer !== undefined) {
        window.clearTimeout(panelWidthTimer);
      }
      panelWidthTimer = window.setTimeout(() => {
        panelWidthTimer = undefined;
        writePanelWidth(storage, width);
      }, 250);
    });
  });
  onCleanup(() => {
    if (panelWidthTimer !== undefined) {
      window.clearTimeout(panelWidthTimer);
    }
  });

  // The sidebar stays collapsed or open across launches (L-105).
  createEffect(() => {
    const open = railOpen();
    untrack(() => {
      try {
        storage.setItem(RAIL_OPEN_KEY, String(open));
      } catch {
        // Storage can be unavailable; the window keeps its in-memory state.
      }
    });
  });

  // Keep today's token ledger across restarts in the same profile.
  createEffect(() => {
    const ledger = usageLedger();
    untrack(() => writeUsageLedger(storage, ledger));
  });

  function clearPlanNotice(): void {
    if (planTimer !== undefined) {
      window.clearTimeout(planTimer);
      planTimer = undefined;
    }
    setPlanUpdated(false);
  }

  // Follow the plan the agent writes through `todowrite`. The signature keeps
  // an identical plan from re-triggering the revision highlight.
  createEffect(() => {
    const current = session();
    const all = messages();
    if (current === null) {
      planSessionId = null;
      planSignatureValue = "";
      clearPlanNotice();
      setPlan(null);
      setPlanChanged([]);
      return;
    }
    if (planSessionId !== current.id) {
      planSessionId = current.id;
      planSignatureValue = "";
      clearPlanNotice();
      setPlanChanged([]);
    }
    const next = latestPlan(all);
    const signature = planSignature(next);
    if (signature === planSignatureValue) {
      return;
    }
    const previous = planSignatureValue === "" ? null : untrack(plan);
    planSignatureValue = signature;
    setPlan(next);
    if (previous === null || next === null) {
      setPlanChanged([]);
      return;
    }
    const changed = changedPlanSteps(previous.steps, next.steps);
    setPlanChanged(changed);
    if (changed.length > 0) {
      setPlanUpdated(true);
      if (planTimer !== undefined) {
        window.clearTimeout(planTimer);
      }
      planTimer = window.setTimeout(() => {
        planTimer = undefined;
        setPlanUpdated(false);
      }, 4_000);
    }
  });

  // Remember which saved permission rules this app watched being granted.
  createEffect(() => {
    const granted = grantedRules();
    untrack(() => {
      try {
        storage.setItem(GRANTED_RULES_KEY, JSON.stringify(granted));
      } catch {
        // Storage can be unavailable; source labels fall back to config.
      }
    });
  });

  // Keep a local log of the decisions shown in the environment panel.
  createEffect(() => {
    const log = decisionLog();
    untrack(() => {
      try {
        storage.setItem(DECISIONS_KEY, JSON.stringify(log));
      } catch {
        // Storage can be unavailable; the panel keeps its in-memory log.
      }
    });
  });

  // Remember which plan cards the reader collapsed, per session.
  createEffect(() => {
    const collapsed = planCollapsedBySession();
    untrack(() => {
      try {
        storage.setItem(PLAN_COLLAPSED_KEY, JSON.stringify(collapsed));
      } catch {
        // Storage can be unavailable; the card still collapses in memory.
      }
    });
  });

  // Remember the unified/split diff choice.
  createEffect(() => {
    const view = diffView();
    untrack(() => {
      try {
        storage.setItem(DIFF_VIEW_KEY, view);
      } catch {
        // Storage can be unavailable; the view keeps its in-memory value.
      }
    });
  });

  onCleanup(() => {
    if (scrollFrame !== undefined) {
      window.cancelAnimationFrame(scrollFrame);
    }
    if (planTimer !== undefined) {
      window.clearTimeout(planTimer);
    }
    if (modelRetryTimer !== null) {
      clearTimeout(modelRetryTimer);
      modelRetryTimer = null;
    }
    clearStopFallback();
    if (activityTimer !== null) {
      window.clearTimeout(activityTimer);
      activityTimer = null;
    }
    for (const timer of [commitTimer, undoTimer, exportTimer, diffRefreshTimer]) {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    }
    commitTimer = null;
    undoTimer = null;
    exportTimer = null;
    diffRefreshTimer = null;
    streams.clearTimers();
  });

  function conversationRef(element: HTMLDivElement): void {
    conversationElement = element;
  }

  /** Leave the open chat for the start screen, keeping the codebase. */
  function showHome(): void {
    saveComposer();
    setShowSettings(false);
    setShowSecurity(false);
    setSession(null);
    setFanout(null);
    setHomeFanoutMode(false);
    clearInbox();
    setSessionTab("conversation");
    setDiffs([]);
    setContextUsage(null);
    setCommitOpen(false);
    setCommitFailure(null);
    setDiffsError(null);
    setSelectedDiffFile(null);
    setDraft("");
    setAttachedFiles([]);
    setUiError(null);
  }

  function recordHistory(entry: HistoryEntry): void {
    navigation.push(entry);
    syncHistory();
  }

  function syncHistory(): void {
    setCanGoBack(navigation.canGoBack());
    setCanGoForward(navigation.canGoForward());
  }

  function goHome(): void {
    showHome();
    recordHistory({ sessionId: null });
  }

  async function applyHistoryEntry(entry: HistoryEntry): Promise<void> {
    if (entry.sessionId === null) {
      showHome();
      return;
    }
    const item = sessionList().find((candidate) => candidate.id === entry.sessionId);
    if (item === undefined) {
      showHome();
      return;
    }
    await selectSession(item, { quiet: true, record: false });
  }

  async function goBack(): Promise<void> {
    const entry = navigation.back();
    syncHistory();
    if (entry !== null) {
      await applyHistoryEntry(entry);
    }
  }

  async function goForward(): Promise<void> {
    const entry = navigation.forward();
    syncHistory();
    if (entry !== null) {
      await applyHistoryEntry(entry);
    }
  }

  function toggleRail(): void {
    setRailOpen((open) => !open);
  }

  function runCommand(command: AppCommand): void {
    if (showOnboarding()) {
      if (command === "show-shortcuts") {
        setShowShortcuts(true);
      }
      return;
    }
    switch (command) {
      case "search":
        openSearch();
        return;
      case "new-session":
        void newSession();
        return;
      case "open-codebase":
        void openCodebase();
        return;
      case "open-settings":
        openSettings("general");
        return;
      case "toggle-panel":
        setPanelOpen((open) => !open);
        return;
      case "toggle-rail":
        toggleRail();
        return;
      case "back":
        void goBack();
        return;
      case "forward":
        void goForward();
        return;
      case "show-shortcuts":
        setShowShortcuts(true);
        return;
    }
  }

  function minimizeWindow(): void {
    if (!actions.available) {
      return;
    }
    void actions.system.minimizeWindow().catch(() => undefined);
  }

  function closeWindow(): void {
    if (!actions.available) {
      return;
    }
    void actions.system.closeWindow().catch(() => undefined);
  }

  function quitApp(): void {
    if (!actions.available) {
      return;
    }
    void actions.system.quitApp().catch(() => undefined);
  }

  function edit(action: EditAction): void {
    if (!actions.available) {
      return;
    }
    void actions.system.edit(action).catch(() => undefined);
  }

  function sessionTitle(item: EngineSession): string {
    return sessionTitles()[item.id] ?? item.title ?? `Chat ${shortSessionId(item.id)}`;
  }

  function beginRename(item: EngineSession): void {
    setRenameDraft(sessionTitle(item));
    setRenamingId(item.id);
  }

  async function commitRename(item: EngineSession): Promise<void> {
    if (renamingId() !== item.id) {
      return;
    }
    const title = renameDraft().trim();
    setRenamingId(null);
    if (title.length === 0 || title === sessionTitle(item)) {
      return;
    }

    setSessionTitles((current) => ({ ...current, [item.id]: title }));
    setSessionList((current) =>
      current.map((entry) => (entry.id === item.id ? { ...entry, title } : entry)),
    );

    try {
      const updated = await actions.sessions.renameSession(item.id, title);
      setSessionList((current) =>
        current.map((entry) => (entry.id === item.id ? updated : entry)),
      );
      setSessionTitles((current) => ({ ...current, [item.id]: updated.title ?? title }));
      if (session()?.id === item.id) {
        setSession(updated);
      }
    } catch (cause) {
      setUiError(displayError(cause));
      void loadSessions();
    }
  }

  function showExportNotice(message: string): void {
    if (exportTimer !== null) {
      clearTimeout(exportTimer);
    }
    setExportNotice(message);
    exportTimer = setTimeout(() => {
      exportTimer = null;
      setExportNotice(null);
    }, 6_000);
  }

  function replaceSession(updated: EngineSession): void {
    setSessionList((current) =>
      current.map((entry) => (entry.id === updated.id ? updated : entry)),
    );
    const title = updated.title;
    if (title !== null && title.trim().length > 0) {
      setSessionTitles((current) => ({ ...current, [updated.id]: title }));
    }
    if (session()?.id === updated.id) {
      setSession(updated);
    }
  }

  /** Export the open chat as Markdown into a file the user picks. */
  async function exportChat(): Promise<void> {
    const currentSession = session();
    if (currentSession === null) {
      return;
    }
    setUiError(null);
    try {
      const payload = await actions.sessions.exportSession(currentSession.id);
      const markdown = conversationMarkdown({
        session: payload.session,
        messages: payload.messages,
        exportedAt: Date.now(),
      });
      const path = await actions.system.saveText(exportFileName(payload.session), markdown);
      if (path !== null) {
        showExportNotice(`Exported to ${path}`);
      }
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Archive the open chat and return to the start screen. */
  async function archiveSession(): Promise<void> {
    const currentSession = session();
    if (currentSession === null || sessionBusy()) {
      return;
    }
    setSessionBusy(true);
    setUiError(null);
    try {
      replaceSession(
        await actions.sessions.updateSession({ sessionId: currentSession.id, archived: true }),
      );
      goHome();
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setSessionBusy(false);
    }
  }

  async function restoreSession(sessionId: string): Promise<void> {
    setUiError(null);
    try {
      replaceSession(await actions.sessions.updateSession({ sessionId, archived: false }));
    } catch (cause) {
      setUiError(displayError(cause));
    }
  }

  /** Fork a new chat with the conversation before `messageId`, then open it. */
  async function duplicateSession(messageId: string): Promise<void> {
    const currentSession = session();
    if (currentSession === null || sessionBusy()) {
      return;
    }
    setSessionBusy(true);
    setUiError(null);
    let forked: EngineSession | null = null;
    try {
      const payload = await actions.sessions.exportSession(currentSession.id);
      const boundary = forkBoundary(messages(), payload.messages, messageId);
      if (boundary === null) {
        setUiError("That message is not in the chat history yet. Reload the chat and try again.");
      } else {
        forked = await actions.sessions.forkSession(currentSession.id, boundary);
      }
    } catch (cause) {
      setUiError(displayError(cause));
    } finally {
      setSessionBusy(false);
    }
    if (forked === null) {
      return;
    }
    await loadSessions();
    await selectSession(forked, { quiet: true, record: false });
  }

  function sessionStateOf(item: EngineSession): SessionState {
    const state = streamFor(item.id);
    // The open session's stream is authoritative: a just-approved permission
    // can linger in the activity snapshot while the turn is already running.
    if (state.pendingPermission !== null) {
      return "approval";
    }
    if (session()?.id === item.id && state.stopping) {
      return "stopping";
    }
    if (state.running) {
      return "running";
    }
    if (pendingSessionIds().includes(item.id)) {
      return "approval";
    }
    if (runningSessionIds().includes(item.id)) {
      return "running";
    }
    switch (item.outcome) {
      case "succeeded":
        return "done";
      case "interrupted":
        return "stopped";
      case "failed":
        return "failed";
      default:
        return "idle";
    }
  }

  function sessionStatus(item: EngineSession): string {
    return SESSION_STATE_LABELS[sessionStateOf(item)];
  }

  function sessionDot(item: EngineSession): string {
    switch (sessionStateOf(item)) {
      case "approval":
      case "stopping":
        return "dot-warn";
      case "running":
        return "dot-running";
      case "done":
        return "dot-ok";
      case "stopped":
        return "dot-cancelled";
      case "failed":
        return "dot-error";
      default:
        return "dot-idle";
    }
  }

  function sessionStateTone(item: EngineSession): string {
    const state = sessionStateOf(item);
    if (state === "approval") {
      return "rail-state rail-state-ask";
    }
    return state === "running" || state === "stopping"
      ? "rail-state rail-state-run"
      : "rail-state";
  }

  function sessionRows(): SessionRow[] {
    const { active } = splitArchived(sessionList());
    return active.map((session) => ({ session, state: sessionStateOf(session) }));
  }

  function archivedSessions(): readonly EngineSession[] {
    return splitArchived(sessionList()).archived;
  }

  function sessionGroups(): SessionGroup[] {
    return groupSessionRows(filterSessionRows(sessionRows(), sessionFilter()), Date.now()).map(
      (group) => ({ label: group.label, items: group.rows.map((row) => row.session) }),
    );
  }

  /** Fanout rows with live activity counted from the loaded chats. */
  function fanoutProjects(): FanoutProject[] {
    const sessions = splitArchived(sessionList()).active;
    return recentProjects().map((project) => {
      let running = 0;
      let approval = 0;
      for (const item of sessions) {
        if (item.directory !== project.path) {
          continue;
        }
        const state = sessionStateOf(item);
        if (state === "approval") {
          approval += 1;
        } else if (state === "running" || state === "stopping") {
          running += 1;
        }
      }
      return { project, running, approval };
    });
  }

  function setSessionStatusFilter(status: SessionStatusFilter): void {
    setSessionFilter((current) => ({ ...current, status }));
  }

  function setSessionDirectoryFilter(directory: string | null): void {
    setSessionFilter((current) => ({ ...current, directory }));
  }

  function clearSessionFilter(): void {
    setSessionFilter(ALL_SESSIONS);
  }

  function sessionFilterActive(): boolean {
    const filter = sessionFilter();
    return filter.status !== "all" || filter.directory !== null;
  }

  function sessionFilterSummary(): string {
    const filter = sessionFilter();
    if (filter.status !== "all") {
      return SESSION_STATE_LABELS[filter.status];
    }
    return filter.directory === null ? "" : directoryName(filter.directory);
  }

  function sessionProjectOptions(): { directory: string; label: string }[] {
    const seen = new Map<string, string>();
    for (const item of splitArchived(sessionList()).active) {
      if (!seen.has(item.directory)) {
        seen.set(item.directory, directoryName(item.directory) || item.directory);
      }
    }
    return [...seen]
      .map(([directory, label]) => ({ directory, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }

  function sessionBranch(item: EngineSession): string | null {
    const cached = branches()[item.directory];
    if (cached !== undefined) {
      return cached;
    }
    return currentProject()?.path === item.directory ? (currentProject()?.branch ?? null) : null;
  }

  /** Branch shown in the environment panel for the open chat (or the project). */
  function activeSessionBranch(): string | null {
    const current = session();
    return current === null ? (currentProject()?.branch ?? null) : sessionBranch(current);
  }

  async function refreshBranches(): Promise<void> {
    const cached = branches();
    const missing = [...new Set(sessionList().map((item) => item.directory))].filter(
      (directory) => cached[directory] === undefined,
    );
    if (missing.length === 0) {
      return;
    }
    const entries = await Promise.all(
      missing.map(async (directory) => {
        try {
          return [directory, await actions.projects.branch(directory)] as const;
        } catch {
          return [directory, null] as const;
        }
      }),
    );
    setBranches((current) => ({ ...current, ...Object.fromEntries(entries) }));
  }

  function clearModelRetry(): void {
    if (modelRetryTimer !== null) {
      clearTimeout(modelRetryTimer);
      modelRetryTimer = null;
    }
    modelRetryCount = 0;
  }

  /**
   * The engine can answer model discovery before its provider catalog is
   * populated, and a failed call can happen while the service is still
   * starting. Retry briefly instead of treating either result as final.
   */
  function scheduleModelRetry(directory: string): void {
    if (modelRetryTimer !== null || modelRetryCount >= 4) {
      return;
    }
    const delay = 1_000 * (modelRetryCount + 1);
    modelRetryTimer = setTimeout(() => {
      modelRetryTimer = null;
      modelRetryCount += 1;
      const current = session()?.directory ?? currentProject()?.path ?? null;
      if (current === directory) {
        void loadModels(directory, { force: true });
      }
    }, delay);
  }

  async function loadModels(
    directory: string,
    options?: { readonly force?: boolean },
  ): Promise<void> {
    if (options?.force !== true && modelsDirectory() === directory) {
      return;
    }
    const request = ++modelRequest;
    setModelsLoading(true);
    setModelsError(null);
    try {
      const found = await actions.sessions.listModels(directory);
      if (request !== modelRequest) {
        return;
      }
      setModels(found);
      setModelsDirectory(directory);
      setModelsLoaded(true);
      if (found.length === 0) {
        scheduleModelRetry(directory);
      } else {
        clearModelRetry();
      }
    } catch (cause) {
      if (request !== modelRequest) {
        return;
      }
      setModels([]);
      setModelsDirectory(null);
      setModelsLoaded(false);
      setModelsError(displayError(cause));
      scheduleModelRetry(directory);
    } finally {
      if (request === modelRequest) {
        setModelsLoading(false);
      }
    }
  }

  async function refreshModels(): Promise<void> {
    const directory = session()?.directory ?? currentProject()?.path ?? null;
    if (directory === null) {
      return;
    }
    clearModelRetry();
    await loadModels(directory, { force: true });
  }

  function autoState(): AutoModelState {
    return {
      light: autoLight(),
      strong: autoStrong(),
      defaultOn: autoDefaultOn(),
      bySession: autoOnBySession(),
    };
  }

  /**
   * The model an automatic chat runs this prompt on, by the work the prompt
   * asks for. Null keeps the model the chat already runs on.
   */
  function autoModelFor(target: EngineSession, text: string, files: readonly string[]): string | null {
    const light = models().find((model) => `${model.providerID}/${model.id}` === autoLight());
    const usedTokens = session()?.id === target.id ? (contextUsage()?.estimatedTotal ?? null) : null;
    const workload = classifyWorkload({
      text,
      files,
      usedTokens,
      lightContextLimit: light === undefined ? null : light.contextLimit,
    });
    const picked = pickAutoModel({ light: autoLight(), strong: autoStrong() }, models(), workload);
    if (picked === null) {
      return null;
    }
    setAutoLast((all) => ({ ...all, [target.id]: `${workload} ${modelLabel(picked)}` }));
    return picked;
  }

  function modelLabel(reference: string): string {
    return models().find((entry) => `${entry.providerID}/${entry.id}` === reference)?.name ?? reference;
  }

  function currentModel(): string | null {
    if (isAutomaticFor(autoState(), session()?.id)) {
      return AUTOMATIC_MODEL;
    }
    const reference = session()?.model ?? defaultModel();
    if (modelsLoading() || models().length === 0) {
      return reference;
    }
    if (reference !== null && models().some((entry) => `${entry.providerID}/${entry.id}` === reference)) {
      return reference;
    }
    // The stored model belongs to a provider that is no longer connected.
    const first = models()[0];
    return first === undefined ? null : `${first.providerID}/${first.id}`;
  }

  function currentModelLabel(): string {
    if (currentModel() === AUTOMATIC_MODEL) {
      return "Automatic";
    }
    if (modelsLoaded() && models().length === 0) {
      return "Select model";
    }
    const reference = currentModel();
    return reference === null ? "Engine default" : modelLabel(reference);
  }

  /**
   * Set the open chat, or new chats when none is open, to automatic mode or
   * back to one model. A chat with no entry of its own follows the choice for
   * new chats.
   */
  function setAutomatic(on: boolean): void {
    const current = session();
    setAutoDefaultOn(on);
    setAutoOnBySession((all) => {
      const next = { ...all };
      if (current !== null) {
        next[current.id] = on;
      }
      return next;
    });
  }

  /** Choose which model automatic mode uses for one kind of work. */
  function setAutoModel(role: ModelRole, reference: string): void {
    if (role === "light") {
      setAutoLight(reference);
    } else {
      setAutoStrong(reference);
    }
  }

  async function selectModel(reference: string): Promise<void> {
    if (reference === AUTOMATIC_MODEL) {
      setAutomatic(true);
      return;
    }
    const current = session();
    setAutomatic(false);
    if (current === null) {
      setDefaultModel(reference);
      return;
    }
    if (current.model === reference) {
      return;
    }
    const previous = current.model;
    setSession({ ...current, model: reference });
    setSessionList((list) =>
      list.map((item) => (item.id === current.id ? { ...item, model: reference } : item)),
    );
    try {
      await actions.sessions.setSessionModel(current.id, reference);
    } catch (cause) {
      setSession((active) =>
        active !== null && active.id === current.id ? { ...active, model: previous } : active,
      );
      setSessionList((list) =>
        list.map((item) => (item.id === current.id ? { ...item, model: previous } : item)),
      );
      setUiError(displayError(cause));
    }
  }

  function autonomy(): AutonomyLevel {
    const current = session();
    return current === null
      ? defaultAutonomy()
      : (autonomyBySession()[current.id] ?? "medium");
  }

  async function setAutonomy(level: AutonomyLevel): Promise<void> {
    const current = session();
    if (current === null) {
      setDefaultAutonomy(level);
      return;
    }
    const previous = autonomy();
    if (previous === level) {
      return;
    }
    setAutonomyBySession((all) => ({ ...all, [current.id]: level }));
    try {
      await actions.sessions.updateSession({
        sessionId: current.id,
        permissions: autonomyPreset(level).permissions,
      });
    } catch (cause) {
      setAutonomyBySession((all) => ({ ...all, [current.id]: previous }));
      setUiError(displayError(cause));
    }
  }

  function statusChip(): StatusChipModel | null {
    if (pendingPermission() !== null) {
      return { label: "Needs approval", dot: "dot-warn", tone: "run-chip run-chip-warn" };
    }
    if (stopping()) {
      return { label: "Stopping", dot: "dot-warn", tone: "run-chip run-chip-warn" };
    }
    if (running()) {
      const current = session();
      const startedAt =
        current === null ? null : (turnStartedAt()[current.id] ?? current.busySince);
      return {
        label:
          startedAt === null ? "Working" : `Working · ${formatDuration(clock() - startedAt)}`,
        dot: "dot-running",
        tone: "run-chip",
      };
    }
    const current = session();
    if (current === null) {
      return null;
    }
    switch (current.outcome) {
      case "succeeded": {
        const duration = turnDurations()[current.id];
        return {
          label:
            duration === undefined || duration < 1_000
              ? "Done"
              : `Done in ${formatDuration(duration)}`,
          dot: "dot-ok",
          tone: "run-chip",
        };
      }
      case "interrupted":
        return { label: "Stopped", dot: "dot-cancelled", tone: "run-chip" };
      case "failed":
        return { label: "Failed", dot: "dot-error", tone: "run-chip run-chip-warn" };
      default:
        return null;
    }
  }

  /** True while this assistant message is the live tail of a running turn. */
  function streamingFor(id: string): boolean {
    const current = messages().find((entry) => entry.id === id);
    if (!running() || current === undefined || current.role !== "assistant") {
      return false;
    }
    const all = messages();
    return all.length > 0 && all[all.length - 1]?.id === id;
  }

  function planCollapsed(): boolean {
    const current = session();
    return current === null ? false : planCollapsedBySession()[current.id] === true;
  }

  /** "step 2 of 5" for the permission dialog, when the plan has a current step. */
  function permissionStepLabel(): string | null {
    const current = plan();
    if (current === null) {
      return null;
    }
    const progress = planProgress(current.steps);
    return progress.current === null
      ? null
      : `step ${String(progress.current + 1)} of ${String(progress.total)}`;
  }

  function togglePlan(): void {
    const current = session();
    if (current === null) {
      return;
    }
    const collapsed = !planCollapsed();
    setPlanCollapsedBySession((all) => ({ ...all, [current.id]: collapsed }));
  }

  function dismissError(): void {
    setError(null);
    setUiError(null);
    const current = session();
    if (current !== null) {
      updateStream(current.id, (state) => ({ ...state, error: null }));
    }
  }

  return {
    // state
    appSettings,
    adoptedConfig,
    apiKey,
    attachedFiles,
    autonomy,
    browserObscured,
    browserState,
    browserTabOpen,
    terminalTabOpen,
    terminal: actions.terminal,
    canGoBack,
    canGoForward,
    configPath,
    connectionDetail,
    connectionState,
    contextUsage,
    confirmRemoveKey,
    confirmRevokeAll,
    currentProject,
    engineSkills,
    modelMenuNonce,
    showSkills,
    skillsError,
    skillsLoading,
    slashCommands,
    diffs,
    diffsError,
    diffsLoading,
    diffView,
    draft,
    error,
    commitBusy,
    commitChecked,
    commitFailure,
    commitMessage,
    commitNotice,
    commitOpen,
    fanout,
    fanoutProjects,
    fanouts,
    fanoutStarting,
    fanoutFocusTaskId,
    fanoutTokens,
    formAnswers,
    homeFanoutMode,
    formError,
    formSubmitting,
    generatedFiles,
    homeDraft,
    homeTestCommand,
    automationHintDismissed,
    inboxError,
    keyBusy,
    keyImpact,
    keyProviderID,
    keyProviders,
    keyResult,
    keysError,
    keysLoading,
    keySessions,
    messageIds,
    messages,
    onboardingBusy,
    onboardingError,
    onboardingLoading,
    panelOpen,
    panelTab,
    panelWidth,
    outsideChanges,
    pendingForm,
    pendingPermission,
    permissions,
    permissionsError,
    permissionsLoading,
    permissionsProjectOnly,
    permissionScope,
    permissionSource,
    permissionStepLabel,
    plan,
    planChanged,
    planCollapsed,
    planUpdated,
    providerID,
    providerKeys,
    providers,
    newKey,
    queue,
    railOpen,
    recentProjects,
    removingKeyID,
    renameDraft,
    renamingId,
    reverting,
    revokingAll,
    revokingId,
    runBranches,
    runBranchesError,
    runBranchesLoading,
    runChoice,
    running,
    selectedDiffFile,
    session,
    sessionBusy,
    sessionDecisions,
    sessionError,
    sessionList,
    sessionsLoading,
    sessionTab,
    settingsBusy,
    settingsError,
    settingsSection,
    showJump,
    showOnboarding,
    showSearch,
    showSettings,
    showSecurity,
    securityStatus,
    securityConfig,
    securityScanning,
    securityChecking,
    securityCancelling,
    securityProgress,
    securityTokens,
    securityLog,
    securityFindings,
    securityStats,
    securityReportId,
    securityReportUrl,
    securitySelected,
    securityError,
    securityNotice,
    securityHistory,
    securityFocus,
    securityTokenLimit,
    securityDiffBase,
    securityScope,
    securityModels,
    securityModelsLoading,
    securityModelsError,
    securityRules,
    securityRulesOpen,
    securityRulesBusy,
    showShortcuts,
    stopping,
    systemInfo,
    undoNotice,
    exportNotice,
    usage,
    // setters used by views
    setApiKey,
    setConfirmRevokeAll,
    setDiffView,
    setDraft,
    setFanoutFocusTaskId,
    setHomeDraft,
    setHomeFanoutMode,
    setNewKey,
    setPanelOpen,
    setPanelTab,
    setPanelAddOpen,
    setPanelWidth,
    commitPanelWidth,
    setPanelResizing,
    setBrowserBounds,
    setProviderID,
    setRenameDraft,
    setRenamingId,
    setSelectedDiffFile,
    setSecurityFocus,
    setSecurityTokenLimit,
    setSecurityDiffBase,
    setSecurityScope,
    setShowSettings,
    setShowShortcuts,
    selectKeyProvider,
    // actions
    activeSkillsForCurrent,
    addFanoutProject,
    addProviderKey,
    adoptConfig,
    activeSessionBranch,
    acceptFanoutOverlap,
    answerFanoutItem,
    approveFanout,
    beginFanout,
    closeFanout,
    exportFanoutReport,
    finalizeFanout,
    laneDiff,
    laneMessageIds,
    laneMessages,
    laneStreaming,
    laneStreamingId,
    loadFanoutLaneHistory,
    messageFanoutTask,
    openFanout,
    openFanoutFile,
    openFanoutLead,
    pauseFanout,
    rejectFanoutOverlap,
    rerunFanoutChecks,
    resumeFanout,
    recoverFanoutRun,
    reuseFanout,
    setFanoutTaskAutonomy,
    setFanoutTaskModel,
    skipFanoutTask,
    stopFanout,
    stopFanoutTask,
    retryFanoutTask,
    recoverFanoutTask,
    runFanoutPreflight,
    saveFanoutPlan,
    startFanout,
    startFanoutEarly,
    startFanoutFromSession,
    archivedSessions,
    archiveSession,
    answerForm,
    answerPermission,
    setProjectNotifications,
    applyAppearance,
    applyDailyTokenLimit,
    applyDefaultCodebase,
    applyFanoutDefaults,
    beginRename,
    browserBack,
    browserForward,
    browserReload,
    browserStop,
    cancelRemoveProviderKey,
    chooseDefaultCodebase,
    clearSessionFilter,
    activateSkill,
    closeBrowserTab,
    closeTerminalTab,
    closeSearch,
    closeSkills,
    closeWindow,
    commitRename,
    completeOnboarding,
    edit,
    minimizeWindow,
    quitApp,
    runCommand,
    conversationRef,
    createRunBranch,
    currentModel,
    currentModelLabel,
    automaticOn: (): boolean => isAutomaticFor(autoState(), session()?.id ?? undefined),
    autoLastTurn: (): string | null => {
      const id = session()?.id;
      return id === undefined ? null : (autoLast()[id] ?? null);
    },
    autoLight,
    autoStrong,
    setAutoModel,

    dismissError,
    duplicateSession,
    editInboxItem,
    exportChat,
    goHome,
    goBack,
    goForward,
    handleConversationScroll,
    jumpToLatest,
    compactConversation,
    loadDiff,
    refreshContext,
    openCommit,
    closeCommit,
    toggleCommitFile,
    updateCommitMessage,
    submitCommit,
    loadRunBranches,
    loadSavedPermissions,
    models,
    modelsError,
    modelsLoading,
    modelMissing,
    refreshModels,
    moveSession,
    revertChanges,
    undoRevert,
    moveDiff,
    navigateBrowser,
    newSession,
    openBrowserFile,
    openBrowserTab,
    openTerminalTab,
    openCodebase,
    openSkills,
    openSearch,
    openFileInEditor,
    openSearchProject,
    openSelectedInEditor,
    openSettings,
    openSecurity,
    closeSecurity,
    updateSecurityConfig,
    loadSecurityModels,
    loadSecurityRules,
    openSecurityRules,
    closeSecurityRules,
    createSecurityRules,
    saveSecurityRules,
    compileSecurityRules,
    checkSecurityModel,
    startSecurityScan,
    rescanSecurityFinding,
    cancelSecurityScan,
    selectSecurityFinding,
    exportSecurity,
    openSecurityReport,
    closeSecurityReport,
    loadSecurityReport,
    fixSecurityFinding,
    pickAttachments,
    attachPastedImage,
    previewSelectedInBrowser,
    reloadHistory,
    removeAttachment,
    removeFanoutProject,
    removeInboxItem,
    removeProviderKey,
    renameFanoutProject,
    reorderFanoutProjects,
    reopenOnboarding,
    requestRemoveProviderKey,
    reviewProjectPermissions,
    restoreSession,
    retrySkills,
    revokeAllPermissions,
    runSlashCommand,
    revokePermission,
    revealFanoutProject,
    showAllPermissions,
    selectedDiff,
    selectedProvider,
    selectFanoutProject,
    selectRunBranch,
    selectSession,
    selectSettingsSection,
    selectModel,
    searchProjectFiles,
    sendPrompt,
    sessionBranch,
    sessionDot,
    sessionFilter,
    sessionFilterActive,
    sessionFilterSummary,
    sessionGroups,
    sessionProjectOptions,
    sessionStateTone,
    sessionStatus,
    sessionTitle,
    setFormAnswer,
    setSessionDirectoryFilter,
    setSessionStatusFilter,
    setAutonomy,
    setRunWorktree,
    skipForm,
    skipOnboarding,
    startChatWithPrompt,
    dismissAutomationHint,
    statusChip,
    stopPrompt,
    streamingFor,
    switchSessionTab,
    testOnboardingConnection,
    toggleFormOption,
    togglePermissionsProjectFilter,
    togglePlan,
    toggleRail,
    versionLabel,
    visiblePermissions,
  };
}

export type AppStore = ReturnType<typeof createAppStore>;
