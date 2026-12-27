import { randomUUID } from "node:crypto";
import { statfs } from "node:fs/promises";
import type {
  Fanout,
  FanoutCheck,
  FanoutCreateInput,
  FanoutPlan,
  FanoutPreflight,
  FanoutSummary,
  FanoutTask,
  FanoutWorktree,
} from "../../shared/fanout-types";
import { emptyFanoutRun } from "../../shared/fanout-types";
import type { FanoutDefaults } from "../../shared/settings-types";
import type { SessionController } from "../session/session-controller";
import {
  ensureBranch,
  isGitRepository,
  isSafeBranchName,
  resetBranch,
  runGit,
  worktreesForBranch,
} from "./git";
import type { FanoutPlanner } from "./planner";
import { EngineFanoutPlanner } from "./planner";
import { slugify, validateFanoutPlan } from "./plan";
import { FanoutRuntime } from "./runtime";
import { FanoutStore } from "./store";

export interface FanoutServiceOptions {
  readonly controller: SessionController;
  readonly filePath: string;
  readonly planner?: FanoutPlanner;
  readonly now?: () => number;
  readonly readFanoutDefaults?: () => Promise<FanoutDefaults>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function check(
  id: string,
  label: string,
  status: FanoutCheck["status"],
  detail: string,
): FanoutCheck {
  return { id, label, status, detail };
}

function modelReference(task: FanoutTask): string | null {
  return task.model;
}

export class FanoutService {
  private readonly controller: SessionController;
  private readonly planner: FanoutPlanner;
  private readonly store: FanoutStore;
  private readonly runtime: FanoutRuntime;
  private readonly listeners = new Set<(fanout: Fanout) => void>();
  private readonly now: () => number;
  private readonly readFanoutDefaults: (() => Promise<FanoutDefaults>) | undefined;
  private reconciled = false;

  constructor(options: FanoutServiceOptions) {
    this.controller = options.controller;
    this.planner = options.planner ?? new EngineFanoutPlanner(options.controller);
    this.store = new FanoutStore(options.filePath);
    this.now = options.now ?? Date.now;
    this.readFanoutDefaults = options.readFanoutDefaults;
    this.runtime = new FanoutRuntime({
      controller: options.controller,
      persist: (fanout) => this.store.put(fanout),
      emit: (fanout) => this.emit(fanout),
      now: this.now,
    });
  }

  /** Subscribe to live run snapshots for the renderer and tests. */
  onChange(listener: (fanout: Fanout) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(fanout: Fanout): void {
    for (const listener of this.listeners) {
      listener(fanout);
    }
  }

  async list(): Promise<readonly FanoutSummary[]> {
    await this.reconcile();
    return this.store.list().map((fanout) => {
      const live = this.runtime.snapshotById(fanout.id) ?? fanout;
      return {
        id: live.id,
        goal: live.goal,
        status: live.status,
        taskCount: live.plan.tasks.length,
        agentCount: live.plan.tasks.filter((task) => !task.lead).length,
        targetBranch: live.plan.targetBranch,
        lanes: live.run.lanes.map((lane) => ({
          taskId: lane.taskId,
          role: lane.role,
          state: lane.state,
        })),
        tokens: live.run.lanes.reduce((total, lane) => total + lane.tokens, 0),
        updatedAt: live.updatedAt,
      };
    });
  }

  async get(id: string): Promise<Fanout | null> {
    await this.reconcile();
    return this.runtime.snapshotById(id) ?? this.store.get(id);
  }

  /**
   * A run only lives in memory. After a relaunch, a persisted "running" state
   * has no engine sessions attached, so mark it stopped instead of leaving an
   * inbox that cannot be answered.
   */
  private async reconcile(): Promise<void> {
    await this.store.load();
    if (this.reconciled) {
      return;
    }
    this.reconciled = true;
    for (const fanout of this.store.list()) {
      if (
        fanout.status === "planning" &&
        fanout.plan.tasks.length === 0 &&
        fanout.planning !== null &&
        fanout.planning.phase !== "ready" &&
        fanout.planning.phase !== "failed"
      ) {
        const now = this.now();
        await this.store.put({
          ...fanout,
          planning: {
            ...fanout.planning,
            phase: "failed",
            message: "Planning was interrupted. Start a new fanout.",
            currentTool: null,
            updatedAt: now,
          },
          updatedAt: now,
        });
      }
    }
    for (const fanout of this.store.list()) {
      if (
        fanout.status !== "running" &&
        fanout.status !== "failed" &&
        fanout.status !== "integrating"
      ) {
        continue;
      }
      if (fanout.status === "integrating" && this.runtime.snapshotById(fanout.id) === null) {
        await this.store.put({
          ...fanout,
          run: {
            ...fanout.run,
            active: false,
            feed: [
              {
                id: `feed-${randomUUID()}`,
                at: this.now(),
                text: "The app restarted during integration. Review the checks and merge when ready.",
                taskId: null,
                role: null,
                paths: [],
              },
              ...fanout.run.feed,
            ].slice(0, 200),
            updatedAt: this.now(),
          },
          updatedAt: this.now(),
        });
        continue;
      }
      if (this.runtime.snapshotById(fanout.id) !== null) {
        continue;
      }
      const wasRunning = fanout.status === "running";
      const now = this.now();
      const next: Fanout = {
        ...fanout,
        status: wasRunning ? "paused" : "failed",
        run: {
          ...emptyFanoutRun(),
          ...fanout.run,
          active: false,
          lanes: fanout.run.lanes.map((lane) =>
            wasRunning &&
            (lane.state === "running" ||
              lane.state === "needs-you" ||
              lane.state === "asking-lead" ||
              lane.state === "queued")
              ? {
                  ...lane,
                  state: "paused" as const,
                  reason: "Griphook closed during this run",
                  now: null,
                  question: null,
                  error: null,
                  finishedAt: null,
                }
              : lane,
          ),
          inbox: fanout.run.inbox.map((item) =>
            item.status === "open"
              ? {
                  ...item,
                  status: "answered" as const,
                  answer: "Griphook closed during this run; resume to continue",
                  answeredBy: "lead" as const,
                }
              : item,
          ),
          feed: [
            {
              id: `feed-${randomUUID()}`,
              at: now,
              text: wasRunning
                ? "Griphook closed during this run. Resume to continue from the saved state."
                : "The app restarted. Recover the run to keep verified handoffs, or start a new fanout.",
              taskId: null,
              role: null,
              paths: [],
            },
            ...fanout.run.feed,
          ].slice(0, 200),
          updatedAt: now,
        },
        updatedAt: now,
      };
      await this.store.put(next);
    }
  }

  async create(input: FanoutCreateInput): Promise<Fanout> {
    await this.store.load();
    const goal = input.goal.trim();
    const directory = input.directory.trim();
    if (goal.length === 0) {
      throw new Error("Describe what the fanout should accomplish.");
    }
    if (directory.length === 0) {
      throw new Error("A project directory is required.");
    }

    const defaults = await this.readFanoutDefaults?.().catch(() => undefined);
    const createdAt = this.now();
    const fanout: Fanout = {
      id: `fanout-${randomUUID()}`,
      goal,
      directory,
      projectID: null,
      leadSessionID: null,
      leadModel: input.model ?? defaults?.leadModel ?? null,
      leadReadCount: 0,
      leadSummary: "",
      status: "planning",
      plan: {
        draft: 1,
        summary: "",
        targetBranch: `feat/${slugify(goal)}`,
        maxParallel: defaults?.maxParallel ?? 3,
        budgetTokens: defaults?.budgetTokens ?? null,
        tasks: [],
        questions: [],
      },
      planning: {
        phase: "starting",
        message: "Starting the lead…",
        readCount: 0,
        currentTool: null,
        startedAt: createdAt,
        updatedAt: createdAt,
      },
      warning: null,
      worktrees: [],
      run: emptyFanoutRun(),
      approvedAt: null,
      createdAt,
      updatedAt: createdAt,
    };
    await this.store.put(fanout);
    this.emit(fanout);
    void this.runPlanning(fanout, defaults, {
      ...input,
      goal,
      directory,
      model: input.model ?? defaults?.leadModel ?? null,
    });
    return fanout;
  }

  private applyDefaults(
    plan: FanoutPlan,
    defaults: FanoutDefaults | undefined,
  ): FanoutPlan {
    if (defaults === undefined) {
      return plan;
    }
    return {
      ...plan,
      maxParallel: defaults.maxParallel,
      budgetTokens: plan.budgetTokens ?? defaults.budgetTokens,
      tasks: plan.tasks.map((task) =>
        task.lead
          ? task
          : {
              ...task,
              autonomy: defaults.autonomy,
              model: task.model ?? defaults.subagentModel,
            },
      ),
    };
  }

  private async runPlanning(
    placeholder: Fanout,
    defaults: FanoutDefaults | undefined,
    input: FanoutCreateInput,
  ): Promise<void> {
    let latest = placeholder;
    let lastPersist = 0;
    const report = (progress: {
      phase: "starting" | "reading" | "drafting" | "repairing" | "ready" | "failed";
      message: string;
      readCount: number;
      currentTool: string | null;
    }): void => {
      const now = this.now();
      latest = {
        ...latest,
        planning: {
          phase: progress.phase,
          message: progress.message,
          readCount: progress.readCount,
          currentTool: progress.currentTool,
          startedAt: latest.planning?.startedAt ?? now,
          updatedAt: now,
        },
        updatedAt: now,
      };
      this.emit(latest);
      if (now - lastPersist >= 250 || progress.phase === "ready" || progress.phase === "failed") {
        lastPersist = now;
        const snapshot = latest;
        void this.store.put(snapshot).catch(() => undefined);
      }
    };

    try {
      const planned = await this.planner.plan(input, report);
      const plan = this.applyDefaults(planned.plan, defaults);
      const now = this.now();
      latest = {
        ...latest,
        projectID: planned.projectID,
        leadSessionID: planned.sessionId,
        leadModel: planned.model,
        leadReadCount: planned.readCount,
        leadSummary: plan.summary,
        plan,
        planning: {
          phase: "ready",
          message: "Plan ready.",
          readCount: planned.readCount,
          currentTool: null,
          startedAt: latest.planning?.startedAt ?? now,
          updatedAt: now,
        },
        warning: planned.warning,
        updatedAt: now,
      };
      await this.store.put(latest);
      this.emit(latest);
    } catch (error) {
      const now = this.now();
      latest = {
        ...latest,
        status: "failed",
        planning: {
          phase: "failed",
          message: errorMessage(error),
          readCount: latest.planning?.readCount ?? 0,
          currentTool: null,
          startedAt: latest.planning?.startedAt ?? now,
          updatedAt: now,
        },
        warning: `Planning failed: ${errorMessage(error)}`,
        updatedAt: now,
      };
      await this.store.put(latest);
      this.emit(latest);
    }
  }

  async savePlan(id: string, plan: FanoutPlan): Promise<Fanout> {
    await this.store.load();
    const fanout = this.require(id);
    if (!Array.isArray(plan.tasks) || !Array.isArray(plan.questions)) {
      throw new TypeError("invalid fanout plan");
    }
    const next: Fanout = {
      ...fanout,
      plan,
      updatedAt: this.now(),
    };
    await this.store.put(next);
    return next;
  }

  async preflight(
    id: string,
    plan: FanoutPlan,
    targetBranch: string,
    maxParallel: number,
  ): Promise<FanoutPreflight> {
    await this.store.load();
    const fanout = this.require(id);
    const checks: FanoutCheck[] = [];
    const validation = validateFanoutPlan({ ...plan, targetBranch, maxParallel });

    if (validation.errors.length > 0) {
      checks.push(check("plan", "Plan structure", "blocked", validation.errors[0] ?? "Invalid plan."));
    } else {
      checks.push(
        check(
          "plan",
          "Plan structure",
          "ok",
          `${String(plan.tasks.length)} tasks, ${String(plan.tasks.filter((task) => task.lead).length)} lead task.`,
        ),
      );
    }
    if (validation.warnings.length > 0) {
      checks.push(check("scope", "Plan warnings", "warning", validation.warnings[0] ?? ""));
    } else {
      checks.push(check("scope", "Plan warnings", "ok", "No overlapping scopes between concurrent tasks."));
    }
    checks.push(
      check(
        "lead",
        "Lead session",
        fanout.projectID === null ? "blocked" : "ok",
        fanout.projectID === null
          ? "The lead has no project session. Start a new fanout after connecting a provider."
          : "The lead session is attached to the project.",
      ),
    );

    const git = await isGitRepository(fanout.directory).catch(() => false);
    checks.push(
      check(
        "git",
        "Git worktrees",
        git ? "ok" : "blocked",
        git ? "The project is a git repository." : "Fanout needs a git repository for worktrees.",
      ),
    );
    if (git) {
      const status = await runGit(fanout.directory, ["status", "--porcelain"]).catch(() => null);
      const dirty =
        status === null
          ? 0
          : status.stdout.split("\n").filter((line) => line.trim().length > 0).length;
      checks.push(
        check(
          "tree",
          "Working tree",
          dirty === 0 ? "ok" : "warning",
          status === null
            ? "Uncommitted changes could not be checked."
            : dirty === 0
              ? "No uncommitted changes."
              : `${String(dirty)} uncommitted file${dirty === 1 ? "" : "s"} will not be included in sub-agent worktrees.`,
        ),
      );
    }

    if (!isSafeBranchName(targetBranch)) {
      checks.push(check("target", "Target branch", "blocked", "Choose a valid git branch name."));
    } else {
      const exists = await runGit(fanout.directory, ["branch", "--list", targetBranch])
        .then((result) => result.stdout.length > 0)
        .catch(() => false);
      checks.push(
        check(
          "target",
          "Target branch",
          "ok",
          exists
            ? `${targetBranch} already exists and will receive the merge.`
            : `${targetBranch} will be created from the current branch.`,
        ),
      );
    }

    if (!Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 8) {
      checks.push(
        check("parallel", "Parallelism", "blocked", "Maximum parallel must be a whole number from 1 to 8."),
      );
    } else {
      checks.push(
        check("parallel", "Parallelism", "ok", `${String(maxParallel)} sub-agents may run at once.`),
      );
    }

    const models = await this.controller
      .listModels(fanout.directory)
      .catch(() => []);
    const enabled = new Set(
      models.filter((model) => model.enabled).map((model) => `${model.providerID}/${model.id}`),
    );
    const missing = plan.tasks
      .filter((task) => !task.lead)
      .map(modelReference)
      .filter((reference): reference is string => reference !== null && !enabled.has(reference));
    if (models.length === 0) {
      checks.push(
        check("models", "Models", "blocked", "No model is available. Connect a provider first."),
      );
    } else if (missing.length > 0) {
      checks.push(
        check("models", "Models", "blocked", `Unavailable model: ${missing[0] ?? "unknown"}.`),
      );
    } else {
      checks.push(
        check(
          "models",
          "Models",
          "ok",
          `${String(models.filter((model) => model.enabled).length)} enabled models available.`,
        ),
      );
    }

    const unanswered = plan.questions.filter((question) => question.answer === null);
    checks.push(
      check(
        "questions",
        "Clarifying questions",
        unanswered.length === 0 ? "ok" : "warning",
        unanswered.length === 0
          ? "Every question has an answer."
          : `${String(unanswered.length)} unanswered; the lead's defaults will apply.`,
      ),
    );

    try {
      const stats = await statfs(fanout.directory);
      const free = stats.bavail * stats.bsize;
      const needed = (plan.tasks.length + 1) * 200 * 1024 * 1024;
      checks.push(
        check(
          "disk",
          "Disk space",
          free >= needed ? "ok" : "blocked",
          `${String(Math.round(free / (1024 * 1024)))} MB free; about ${String(Math.round(needed / (1024 * 1024)))} MB recommended.`,
        ),
      );
    } catch {
      checks.push(check("disk", "Disk space", "warning", "Free disk space could not be checked."));
    }

    return {
      checks,
      canStart: checks.every((item) => item.status !== "blocked"),
    };
  }

  async approve(
    id: string,
    plan: FanoutPlan,
    targetBranch: string,
    maxParallel: number,
  ): Promise<Fanout> {
    await this.store.load();
    const fanout = this.require(id);
    if (fanout.status !== "planning") {
      throw new Error("This fanout is no longer in planning.");
    }
    if (
      fanout.plan.tasks.length === 0 ||
      (fanout.planning !== null && fanout.planning.phase !== "ready")
    ) {
      throw new Error("The lead is still planning this fanout.");
    }
    const preflight = await this.preflight(id, plan, targetBranch, maxParallel);
    const blocked = preflight.checks.find((item) => item.status === "blocked");
    if (blocked !== undefined) {
      throw new Error(`Cannot start: ${blocked.detail}`);
    }
    if (fanout.projectID === null) {
      throw new Error("The lead session is not attached to a project.");
    }

    await ensureBranch(fanout.directory, targetBranch);
    const created: FanoutWorktree[] = [];
    let integration: FanoutWorktree | null = null;
    try {
      for (const stale of await worktreesForBranch(fanout.directory, "fo/integration")) {
        await this.controller
          .removeWorktree(fanout.projectID, stale, true)
          .catch(() => undefined);
        await runGit(fanout.directory, ["worktree", "remove", "--force", stale]).catch(
          () => undefined,
        );
      }
      await resetBranch(fanout.directory, "fo/integration", targetBranch);
      const integrationDir = await this.controller.createWorktree(fanout.projectID, {
        name: "integration",
        branch: "fo/integration",
        from: fanout.directory,
      });
      integration = {
        taskId: plan.tasks.find((task) => task.lead)?.id ?? "fanout-task-lead",
        role: "LEAD",
        directory: integrationDir,
        branch: "fo/integration",
      };

      for (const task of plan.tasks) {
        if (task.lead) {
          continue;
        }
        const branch = `fo/${task.role.toLowerCase()}-${slugify(task.title)}`;
        for (const stale of await worktreesForBranch(fanout.directory, branch)) {
          await this.controller
            .removeWorktree(fanout.projectID, stale, true)
            .catch(() => undefined);
          await runGit(fanout.directory, ["worktree", "remove", "--force", stale]).catch(
            () => undefined,
          );
        }
        await resetBranch(fanout.directory, branch, "fo/integration");
        let directory: string;
        try {
          directory = await this.controller.createWorktree(fanout.projectID, {
            name: task.role.toLowerCase(),
            branch,
            from: integrationDir,
          });
        } catch (error) {
          if (fanout.projectID === null) {
            throw error;
          }
          // Some engines only accept the canonical project checkout as the base.
          directory = await this.controller.createWorktree(fanout.projectID, {
            name: task.role.toLowerCase(),
            branch,
            from: fanout.directory,
          });
        }
        created.push({
          taskId: task.id,
          role: task.role,
          directory,
          branch,
        });
      }
    } catch (error) {
      if (fanout.projectID !== null) {
        for (const worktree of created) {
          await this.controller
            .removeWorktree(fanout.projectID, worktree.directory, true)
            .catch(() => undefined);
        }
        if (integration !== null) {
          await this.controller
            .removeWorktree(fanout.projectID, integration.directory, true)
            .catch(() => undefined);
        }
      }
      throw new Error(`Worktree creation failed: ${errorMessage(error)}`);
    }

    const next: Fanout = {
      ...fanout,
      plan: { ...plan, targetBranch, maxParallel },
      status: "running",
      worktrees: integration === null ? created : [integration, ...created],
      run: emptyFanoutRun(),
      approvedAt: this.now(),
      updatedAt: this.now(),
    };
    await this.store.put(next);
    return this.runtime.start(next);
  }

  async answer(id: string, itemId: string, answer: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.answer(id, itemId, answer);
  }

  async startEarly(id: string, taskId: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.startEarly(id, taskId);
  }

  async retry(id: string, taskId: string, notes?: string | null): Promise<Fanout> {
    await this.store.load();
    return this.runtime.retry(id, taskId, notes ?? null);
  }

  async recoverTask(id: string, taskId: string, notes?: string | null): Promise<Fanout> {
    await this.store.load();
    return this.runtime.recover(id, taskId, notes ?? null);
  }

  async pause(id: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.pause(id);
  }

  async resume(id: string): Promise<Fanout> {
    await this.store.load();
    const stored = this.store.get(id);
    if (stored !== null && this.runtime.snapshotById(id) === null) {
      this.runtime.adopt(stored);
    }
    return this.runtime.resume(id);
  }

  async recoverRun(id: string): Promise<Fanout> {
    await this.store.load();
    this.ensureRuntime(id);
    return this.runtime.recoverRun(id);
  }

  async stop(id: string): Promise<Fanout> {
    await this.store.load();
    this.ensureRuntime(id);
    return this.runtime.stop(id);
  }

  async message(id: string, taskId: string, text: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.message(id, taskId, text);
  }

  async stopTask(id: string, taskId: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.stopTask(id, taskId);
  }

  async setModel(id: string, taskId: string, model: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.setModel(id, taskId, model);
  }

  async skipTask(id: string, taskId: string): Promise<Fanout> {
    await this.store.load();
    return this.runtime.skipTask(id, taskId);
  }

  async setAutonomy(
    id: string,
    taskId: string,
    autonomy: "low" | "medium" | "high",
  ): Promise<Fanout> {
    await this.store.load();
    return this.runtime.setAutonomy(id, taskId, autonomy);
  }

  async laneHistory(id: string, taskId: string) {
    await this.store.load();
    return this.runtime.laneHistory(id, taskId);
  }

  async laneDiff(id: string, taskId: string) {
    await this.store.load();
    return this.runtime.laneDiff(id, taskId);
  }

  /** True when the session belongs to a fanout lane; used to mute per-tool OS notifications. */
  async isLaneSession(sessionId: string): Promise<boolean> {
    await this.store.load();
    return this.store.list().some((fanout) =>
      fanout.run.lanes.some((lane) => lane.sessionId === sessionId),
    );
  }

  async rerunChecks(id: string): Promise<Fanout> {
    await this.store.load();
    this.ensureRuntime(id);
    return this.runtime.rerunChecks(id);
  }

  async acceptOverlap(id: string, overlapId: string): Promise<Fanout> {
    await this.store.load();
    this.ensureRuntime(id);
    return this.runtime.acceptOverlap(id, overlapId);
  }

  async rejectOverlap(id: string, overlapId: string, note: string): Promise<Fanout> {
    await this.store.load();
    this.ensureRuntime(id);
    return this.runtime.rejectOverlap(id, overlapId, note);
  }

  async finalize(id: string): Promise<Fanout> {
    await this.store.load();
    this.ensureRuntime(id);
    return this.runtime.finalize(id);
  }

  private ensureRuntime(id: string): void {
    if (this.runtime.snapshotById(id) !== null) {
      return;
    }
    const stored = this.store.get(id);
    if (stored !== null) {
      this.runtime.adopt(stored);
    }
  }

  async reuse(id: string): Promise<Fanout> {
    await this.store.load();
    const source = this.require(id);
    const now = this.now();
    const next: Fanout = {
      ...source,
      id: `fanout-${randomUUID()}`,
      status: "planning",
      plan: { ...source.plan, draft: 1 },
      worktrees: [],
      run: emptyFanoutRun(),
      warning: `Plan reused from "${source.goal}".`,
      approvedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.put(next);
    return next;
  }

  dispose(): void {
    this.runtime.dispose();
  }

  private require(id: string): Fanout {
    const fanout = this.store.get(id);
    if (fanout === null) {
      throw new Error(`unknown fanout: ${id}`);
    }
    return fanout;
  }
}
