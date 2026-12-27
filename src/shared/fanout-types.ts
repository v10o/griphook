/**
 * Fanout planning contracts. The engine has no fanout concept, so the plan is
 * owned by the app and the lead is an ordinary engine session.
 */
import type { EngineFileDiff, EngineMessage } from "./engine-types";

export type FanoutPlanningPhase =
  | "starting"
  | "reading"
  | "drafting"
  | "repairing"
  | "ready"
  | "failed";

export interface FanoutPlanning {
  readonly phase: FanoutPlanningPhase;
  readonly message: string;
  readonly readCount: number;
  readonly currentTool: string | null;
  readonly startedAt: number;
  readonly updatedAt: number;
}

export type FanoutStatus =
  | "planning"
  | "running"
  | "paused"
  | "integrating"
  | "merged"
  | "done"
  | "stopped"
  | "failed";
export type FanoutTaskAutonomy = "low" | "medium" | "high";

export interface FanoutTask {
  readonly id: string;
  /** W1…Wn, or LEAD for the integration task. */
  readonly role: string;
  readonly title: string;
  readonly description: string;
  readonly brief: string;
  /** One glob per entry; writes outside these are blocked once agents run. */
  readonly scope: readonly string[];
  /** `providerID/modelID`, or null for the engine default. */
  readonly model: string | null;
  readonly autonomy: FanoutTaskAutonomy;
  /** Ids of tasks this one waits for. */
  readonly dependsOn: readonly string[];
  readonly estimate: string;
  readonly doneWhen: string;
  /** Set by a manual edit; the lead must not overwrite it. */
  readonly edited: boolean;
  /** Set when a lead revision changed this task. */
  readonly changed: boolean;
  readonly lead: boolean;
}

export interface FanoutQuestionOption {
  readonly label: string;
  readonly recommended: boolean;
}

export interface FanoutQuestion {
  readonly id: string;
  readonly question: string;
  readonly options: readonly FanoutQuestionOption[];
  /** The lead's default when the developer approves without answering. */
  readonly defaultAnswer: string | null;
  readonly answer: string | null;
}

export interface FanoutPlan {
  readonly draft: number;
  readonly summary: string;
  readonly targetBranch: string;
  readonly maxParallel: number;
  /** Total token budget for the run; null means unlimited. */
  readonly budgetTokens: number | null;
  readonly tasks: readonly FanoutTask[];
  readonly questions: readonly FanoutQuestion[];
}

/** Structured handoff the lead checks before accepting a task. */
export interface FanoutHandoff {
  readonly summary: string;
  readonly files: readonly string[];
  readonly interfaces: readonly string[];
  readonly tests: readonly string[];
  readonly issues: readonly string[];
  readonly followUps: readonly string[];
}

export interface FanoutWorktree {
  readonly taskId: string;
  readonly role: string;
  readonly directory: string;
  readonly branch: string;
}

export type FanoutLaneState =
  | "queued"
  | "running"
  | "needs-you"
  | "asking-lead"
  | "paused"
  | "done"
  | "failed"
  | "stopped"
  | "blocked"
  | "skipped";

export type FanoutStepStatus = "pending" | "current" | "done";

export interface FanoutLaneStep {
  readonly content: string;
  readonly status: FanoutStepStatus;
  /** True once when a later todowrite revision changed this step. */
  readonly changed: boolean;
}

export interface FanoutToolNow {
  readonly tool: string;
  readonly target: string;
}

export interface FanoutLane {
  readonly taskId: string;
  readonly role: string;
  readonly title: string;
  readonly branch: string;
  readonly directory: string;
  readonly state: FanoutLaneState;
  /** Why the lane is queued or blocked, e.g. "Waiting on W2". */
  readonly reason: string | null;
  readonly steps: readonly FanoutLaneStep[];
  /** The sub-agent's current tool call, shown as TAG + target. */
  readonly now: FanoutToolNow | null;
  /** The open question while the lane is waiting for the developer. */
  readonly question: string | null;
  readonly handoff: string | null;
  readonly model: string | null;
  readonly tokens: number;
  readonly additions: number;
  readonly deletions: number;
  readonly error: string | null;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly sessionId: string | null;
  /** Started by "Start early" before every dependency finished. */
  readonly startEarly: boolean;
  /** 1-based attempt number; retry increments it. */
  readonly attempts: number;
  /** Per-lane autonomy override, used for permissions. */
  readonly autonomy: FanoutTaskAutonomy;
  /** Parsed structured handoff, when the sub-agent supplied one. */
  readonly handoffData: FanoutHandoff | null;
  /** Set when the lead returned the task to the sub-agent. */
  readonly returnedReason: string | null;
  /** Last readable proof of work, e.g. a tool call, writing or reasoning. */
  readonly activity: string | null;
  readonly lastEventAt: number | null;
}

export type FanoutInboxKind = "question" | "approval" | "recovery";

export interface FanoutInboxItem {
  readonly id: string;
  readonly kind: FanoutInboxKind;
  readonly taskId: string;
  readonly role: string;
  readonly title: string;
  /** The question or command the sub-agent is waiting on. */
  readonly text: string;
  /** Why the lead forwarded it, or why approval is required. */
  readonly reason: string;
  readonly options: readonly string[];
  readonly createdAt: number;
  readonly status: "open" | "answered";
  readonly answer: string | null;
  readonly answeredBy: "you" | "lead" | null;
  readonly formId: string | null;
  readonly requestId: string | null;
  /** Human-readable permission detail for the Review dialog. */
  readonly details: string | null;
  /** Out-of-scope files a recovery item can add to the task through "Allow files & retry". */
  readonly files?: readonly string[];
}

export interface FanoutFeedEntry {
  readonly id: string;
  readonly at: number;
  readonly text: string;
  readonly taskId: string | null;
  readonly role: string | null;
  readonly paths: readonly string[];
}

export interface FanoutDecision {
  readonly question: string;
  readonly answer: string;
  readonly at: number;
}

export type FanoutVerificationStatus = "pending" | "ok" | "warning" | "failed" | "skipped";

export interface FanoutCheckResult {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly status: FanoutVerificationStatus;
  readonly summary: string;
  readonly output: string;
  readonly durationMs: number;
}

export type FanoutMergeResult = "clean" | "resolved" | "needs-you" | "failed" | "skipped";

export interface FanoutMergeRow {
  readonly taskId: string;
  readonly role: string;
  readonly title: string;
  readonly branch: string;
  readonly additions: number;
  readonly deletions: number;
  readonly result: FanoutMergeResult;
  readonly error: string | null;
}

export interface FanoutOverlap {
  readonly id: string;
  readonly file: string;
  readonly roles: readonly string[];
  readonly summary: string;
  readonly kept: string;
  readonly status: "needs-you" | "accepted" | "rejected";
}

export type FanoutIntegrationState =
  | "pending"
  | "merging"
  | "checks"
  | "overlaps"
  | "ready"
  | "failed"
  | "merged"
  | "unavailable";

export interface FanoutIntegration {
  readonly state: FanoutIntegrationState;
  readonly report: string;
  readonly merges: readonly FanoutMergeRow[];
  readonly checks: readonly FanoutCheckResult[];
  readonly overlaps: readonly FanoutOverlap[];
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  /** Latest combined diff stat/patch for the review tab. */
  readonly diffStat: string;
  readonly diffPatch: string;
}

export function emptyFanoutIntegration(): FanoutIntegration {
  return {
    state: "pending",
    report: "",
    merges: [],
    checks: [],
    overlaps: [],
    startedAt: null,
    finishedAt: null,
    diffStat: "",
    diffPatch: "",
  };
}

export interface FanoutRun {
  readonly lanes: readonly FanoutLane[];
  readonly inbox: readonly FanoutInboxItem[];
  readonly feed: readonly FanoutFeedEntry[];
  readonly decisions: readonly FanoutDecision[];
  readonly maxParallel: number;
  /** True while the main-process runtime that owns the sessions is alive. */
  readonly active: boolean;
  readonly startedAt: number | null;
  readonly updatedAt: number;
  readonly integration: FanoutIntegration;
}

export function emptyFanoutRun(): FanoutRun {
  return {
    lanes: [],
    inbox: [],
    feed: [],
    decisions: [],
    maxParallel: 3,
    active: false,
    startedAt: null,
    updatedAt: 0,
    integration: emptyFanoutIntegration(),
  };
}

export interface Fanout {
  readonly id: string;
  readonly goal: string;
  readonly directory: string;
  readonly projectID: string | null;
  readonly leadSessionID: string | null;
  readonly leadModel: string | null;
  readonly leadReadCount: number;
  readonly leadSummary: string;
  readonly status: FanoutStatus;
  readonly plan: FanoutPlan;
  /** Live progress while the lead is planning; null once a legacy plan is loaded. */
  readonly planning: FanoutPlanning | null;
  /** Non-fatal planning fallback, shown in the plan pane. */
  readonly warning: string | null;
  readonly worktrees: readonly FanoutWorktree[];
  readonly run: FanoutRun;
  readonly approvedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface FanoutLaneSummary {
  readonly taskId: string;
  readonly role: string;
  readonly state: FanoutLaneState;
}

export interface FanoutSummary {
  readonly id: string;
  readonly goal: string;
  readonly status: FanoutStatus;
  readonly taskCount: number;
  readonly agentCount: number;
  readonly targetBranch: string;
  readonly lanes: readonly FanoutLaneSummary[];
  readonly tokens: number;
  readonly updatedAt: number;
}

export type FanoutCheckStatus = "ok" | "warning" | "blocked";

export interface FanoutCheck {
  readonly id: string;
  readonly label: string;
  readonly status: FanoutCheckStatus;
  readonly detail: string;
}

export interface FanoutPreflight {
  readonly checks: readonly FanoutCheck[];
  readonly canStart: boolean;
}

export interface FanoutCreateInput {
  readonly goal: string;
  readonly directory: string;
  /** Model for the lead session; null lets the engine choose. */
  readonly model?: string | null;
  /** The conversation a "Continue as fanout" lead should receive as context. */
  readonly context?: string | null;
}

export const FANOUT_CHANNELS = {
  list: "fanout:list",
  create: "fanout:create",
  get: "fanout:get",
  savePlan: "fanout:save-plan",
  preflight: "fanout:preflight",
  approve: "fanout:approve",
  answer: "fanout:answer",
  startEarly: "fanout:start-early",
  retry: "fanout:retry",
  recoverTask: "fanout:recover-task",
  pause: "fanout:pause",
  resume: "fanout:resume",
  recoverRun: "fanout:recover-run",
  stop: "fanout:stop",
  message: "fanout:message",
  stopTask: "fanout:stop-task",
  setModel: "fanout:set-model",
  skipTask: "fanout:skip-task",
  setAutonomy: "fanout:set-autonomy",
  laneHistory: "fanout:lane-history",
  laneDiff: "fanout:lane-diff",
  rerunChecks: "fanout:rerun-checks",
  acceptOverlap: "fanout:accept-overlap",
  rejectOverlap: "fanout:reject-overlap",
  finalize: "fanout:finalize",
  reuse: "fanout:reuse",
  /** Pushed to every window whenever a fanout's run state changes. */
  event: "fanout:event",
} as const;

export interface FanoutApi {
  list(): Promise<readonly FanoutSummary[]>;
  create(input: FanoutCreateInput): Promise<Fanout>;
  get(id: string): Promise<Fanout | null>;
  savePlan(id: string, plan: FanoutPlan): Promise<Fanout>;
  preflight(
    id: string,
    plan: FanoutPlan,
    targetBranch: string,
    maxParallel: number,
  ): Promise<FanoutPreflight>;
  approve(
    id: string,
    plan: FanoutPlan,
    targetBranch: string,
    maxParallel: number,
  ): Promise<Fanout>;
  /** Answer an open inbox item (an option, custom text, or once/always/reject). */
  answer(id: string, itemId: string, answer: string): Promise<Fanout>;
  /** Start a queued task before its dependencies finish. */
  startEarly(id: string, taskId: string): Promise<Fanout>;
  /** Retry a failed lane in the same worktree, optionally with notes. */
  retry(id: string, taskId: string, notes?: string | null): Promise<Fanout>;
  /** Interrupt a lane that stopped responding and re-run it in its worktree. */
  recoverTask(id: string, taskId: string, notes?: string | null): Promise<Fanout>;
  pause(id: string): Promise<Fanout>;
  resume(id: string): Promise<Fanout>;
  /** Revive a persisted run after a restart: keep verified handoffs, requeue the rest. */
  recoverRun(id: string): Promise<Fanout>;
  stop(id: string): Promise<Fanout>;
  /** Steer a message to one running sub-agent; the lead feed records it. */
  message(id: string, taskId: string, text: string): Promise<Fanout>;
  stopTask(id: string, taskId: string): Promise<Fanout>;
  setModel(id: string, taskId: string, model: string): Promise<Fanout>;
  skipTask(id: string, taskId: string): Promise<Fanout>;
  setAutonomy(id: string, taskId: string, autonomy: FanoutTaskAutonomy): Promise<Fanout>;
  laneHistory(id: string, taskId: string): Promise<readonly EngineMessage[]>;
  laneDiff(id: string, taskId: string): Promise<readonly EngineFileDiff[]>;
  rerunChecks(id: string): Promise<Fanout>;
  acceptOverlap(id: string, overlapId: string): Promise<Fanout>;
  rejectOverlap(id: string, overlapId: string, note: string): Promise<Fanout>;
  finalize(id: string): Promise<Fanout>;
  /** Clone a finished plan into a new Planning fanout. */
  reuse(id: string): Promise<Fanout>;
  onEvent(listener: (fanout: Fanout) => void): () => void;
}
