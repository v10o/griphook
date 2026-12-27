import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  EngineEvent,
  EngineFileDiff,
  EngineForm,
  EngineMessage,
  EnginePermissionEntry,
  FormAnswers,
  FormAnswerValue,
  PermissionReply,
} from "../../shared/engine-types";
import type {
  Fanout,
  FanoutCheckResult,
  FanoutDecision,
  FanoutFeedEntry,
  FanoutHandoff,
  FanoutInboxItem,
  FanoutIntegration,
  FanoutLane,
  FanoutLaneState,
  FanoutMergeRow,
  FanoutOverlap,
  FanoutRun,
  FanoutTask,
} from "../../shared/fanout-types";
import { emptyFanoutIntegration, emptyFanoutRun } from "../../shared/fanout-types";
import { scopeOverlaps } from "../../shared/fanout-plan";
import { shellRisk } from "../../shared/fanout-shell";
import {
  dependencyBlockers,
  dependencyReason,
  filesOutsideScope,
  extractPaths,
  isTodoTool,
  mergeSteps,
  parseTodoSteps,
  porcelainPaths,
  scopeConflict,
  toolTag,
  toolTarget,
} from "../../shared/fanout-run";
import type { SessionController } from "../session/session-controller";
import { runCommand } from "./command";
import { runGit } from "./git";

export interface FanoutRuntimeOptions {
  readonly controller: SessionController;
  readonly persist: (fanout: Fanout) => Promise<void>;
  readonly emit?: (fanout: Fanout) => void;
  readonly now?: () => number;
}

/** Writes are always asked; the approval goes to the developer's inbox. */
function subagentPermissions(
  autonomy: FanoutLane["autonomy"],
  scope: readonly string[],
): readonly EnginePermissionEntry[] {
  const base: EnginePermissionEntry[] = [
    { action: "read", resource: "*", effect: "allow" },
    { action: "list", resource: "*", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "shell", resource: "*", effect: "ask" },
  ];
  if (autonomy === "low") {
    return [...base, { action: "edit", resource: "*", effect: "ask" }];
  }
  const scoped = scope.map<EnginePermissionEntry>((glob) => ({
    action: "edit",
    resource: glob,
    effect: "allow",
  }));
  return [...base, ...scoped, { action: "edit", resource: "*", effect: "ask" }];
}

const PERSIST_DELAY_MS = 450;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clampParallel(value: number): number {
  if (!Number.isFinite(value)) {
    return 3;
  }
  return Math.max(1, Math.min(8, Math.round(value)));
}

function shortText(value: string, limit = 320): string {
  const text = value.trim().replace(/\s+/gu, " ");
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function defaultFormValue(field: EngineForm["fields"][number]): FormAnswerValue {
  if (Array.isArray(field.defaultValue)) {
    return field.defaultValue;
  }
  if (typeof field.defaultValue === "string" && field.defaultValue.length > 0) {
    return field.defaultValue;
  }
  return field.options[0]?.value ?? (field.type === "multiselect" ? [] : "");
}

function formAnswers(form: EngineForm, answer: string): FormAnswers {
  const result: Record<string, FormAnswerValue> = {};
  for (const [index, field] of form.fields.entries()) {
    if (index > 0) {
      result[field.key] = defaultFormValue(field);
      continue;
    }
    const option = field.options.find(
      (entry) => entry.label === answer || entry.value === answer,
    );
    const value = option?.value ?? answer;
    result[field.key] = field.type === "multiselect" ? [value] : value;
  }
  return result;
}

function formQuestion(form: EngineForm): string {
  return form.fields[0]?.title ?? form.title;
}

function formOptions(form: EngineForm): readonly string[] {
  return (form.fields[0]?.options ?? []).map((option) => option.label);
}

function permissionLabel(event: {
  readonly permission: string;
  readonly description?: string;
}): string {
  return event.description ?? event.permission;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function permissionResource(details: unknown): string | null {
  if (!isRecord(details)) {
    return null;
  }
  const resources = details["resources"];
  if (Array.isArray(resources)) {
    const first = resources.find((entry): entry is string => typeof entry === "string");
    if (first !== undefined) {
      return first;
    }
  }
  for (const key of ["filePath", "file_path", "path", "file", "command"]) {
    const value = details[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

/** Path inside the lane worktree, for comparing an absolute permission target
 * against repo-relative task scopes. Outside paths stay absolute. */
function relativeToDirectory(directory: string, resource: string): string {
  const root = directory.replace(/\/+$/u, "");
  if (root.length === 0) {
    return resource;
  }
  if (resource === root) {
    return ".";
  }
  return resource.startsWith(`${root}/`) ? resource.slice(root.length + 1) : resource;
}

/** Handoff file entries sometimes carry a parenthetical note; compare the path. */
function handoffFilePaths(files: readonly string[]): readonly string[] {
  return files
    .map((file) => {
      const trimmed = file.trim();
      const note = trimmed.indexOf(" (");
      return (note >= 0 ? trimmed.slice(0, note) : trimmed).trim();
    })
    .filter((path) => path.length > 0);
}

function permissionDetails(details: unknown): string | null {
  if (details === undefined || details === null) {
    return null;
  }
  try {
    return JSON.stringify(details, null, 2).slice(0, 1200);
  } catch {
    return String(details);
  }
}

function looksLikeWrite(tool: string): boolean {
  return /^(edit|write|multiedit|patch|delete|rename)$/iu.test(
    tool.toLowerCase().replace(/[^a-z]/gu, ""),
  );
}

function handoffJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(text);
  const candidate = fenced?.[1]?.trim() ?? null;
  if (candidate === null) {
    return null;
  }
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    return null;
  }
}

function stringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
}

function parseHandoff(text: string): FanoutHandoff | null {
  const parsed = handoffJson(text);
  if (!isRecord(parsed)) {
    return null;
  }
  const summary = typeof parsed["summary"] === "string" ? parsed["summary"].trim() : "";
  if (summary.length === 0) {
    return null;
  }
  return {
    summary,
    files: stringArray(parsed["files"] ?? parsed["filesChanged"]),
    interfaces: stringArray(parsed["interfaces"]),
    tests: stringArray(parsed["tests"]),
    issues: stringArray(parsed["issues"] ?? parsed["knownIssues"]),
    followUps: stringArray(parsed["followUps"] ?? parsed["followups"]),
  };
}

function fallbackHandoff(text: string): FanoutHandoff {
  return {
    summary: shortText(text, 600),
    files: extractPaths(text),
    interfaces: [],
    tests: [],
    issues: [],
    followUps: [],
  };
}

function numstat(value: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of value.split("\n")) {
    const [added, removed] = line.trim().split(/\s+/u);
    const a = Number(added);
    const d = Number(removed);
    if (Number.isFinite(a)) {
      additions += a;
    }
    if (Number.isFinite(d)) {
      deletions += d;
    }
  }
  return { additions, deletions };
}

function conflictedFiles(status: string): string[] {
  const files: string[] = [];
  for (const line of status.split("\n")) {
    const code = line.slice(0, 2);
    if (/^(UU|AA|DU|UD|AU|UA|DD)$/u.test(code)) {
      const file = line.slice(3).trim();
      if (file.length > 0) {
        files.push(file);
      }
    }
  }
  return [...new Set(files)];
}

interface LaneRuntime {
  task: FanoutTask;
  lane: FanoutLane;
  lastText: string;
  retryNotes: string | null;
  /** Automatic handoff returns used in the current attempt. Reset on retry. */
  verificationReturns: number;
  diffTimer: NodeJS.Timeout | null;
  lastActivityEmit: number;
}

interface RuntimeEntry {
  fanout: Fanout;
  readonly lanes: Map<string, LaneRuntime>;
  readonly forms: Map<string, EngineForm>;
  readonly unsubscribers: (() => void)[];
  persistTimer: NodeJS.Timeout | null;
  scheduling: boolean;
  reschedule: boolean;
  paused: boolean;
  budgetWarned: boolean;
  budgetPaused: boolean;
  readonly budgetFlagged: Set<string>;
  integrating: boolean;
  disposed: boolean;
}

/**
 * Runs an approved fanout. Each worker is an ordinary engine session in its
 * worktree; the app schedules by dependency, serialises overlapping scopes, and
 * routes questions and risky approvals through one inbox.
 */
export class FanoutRuntime {
  private readonly controller: SessionController;
  private readonly persistFanout: (fanout: Fanout) => Promise<void>;
  private readonly emit: ((fanout: Fanout) => void) | undefined;
  private readonly now: () => number;
  private readonly entries = new Map<string, RuntimeEntry>();

  constructor(options: FanoutRuntimeOptions) {
    this.controller = options.controller;
    this.persistFanout = options.persist;
    this.emit = options.emit;
    this.now = options.now ?? Date.now;
  }

  /** Initialize lanes and start the first wave. Safe to call once per fanout. */
  async start(fanout: Fanout): Promise<Fanout> {
    const existing = this.entries.get(fanout.id);
    if (existing !== undefined) {
      return this.snapshot(existing);
    }
    const run: FanoutRun = fanout.run.lanes.length > 0 ? fanout.run : emptyFanoutRun();
    const entry: RuntimeEntry = {
      fanout: {
        ...fanout,
        status: "running",
        run: {
          ...run,
          maxParallel: clampParallel(fanout.plan.maxParallel),
          active: true,
          startedAt: run.startedAt ?? this.now(),
          updatedAt: this.now(),
        },
      },
      lanes: new Map(),
      forms: new Map(),
      unsubscribers: [],
      persistTimer: null,
      scheduling: false,
      reschedule: false,
      paused: false,
      budgetWarned: false,
      budgetPaused: false,
      budgetFlagged: new Set(),
      integrating: false,
      disposed: false,
    };

    const workerRoles = fanout.plan.tasks
      .filter((task) => !task.lead)
      .map((task) => task.role);
    for (const task of fanout.plan.tasks) {
      const worktree = fanout.worktrees.find((entry) => entry.taskId === task.id);
      const missingWorktree = worktree === undefined;
      const lane: FanoutLane = {
        taskId: task.id,
        role: task.role,
        title: task.title,
        branch: worktree?.branch ?? "",
        directory: worktree?.directory ?? fanout.directory,
        state: missingWorktree && !task.lead ? "failed" : "queued",
        reason: missingWorktree && !task.lead
          ? "No worktree recorded for this task"
          : task.lead
            ? `Waits for ${workerRoles.join(", ") || "every task"}`
            : this.initialReason(fanout, task),
        steps: [],
        now: null,
        question: null,
        handoff: null,
        model: task.model ?? (task.lead ? fanout.leadModel : null),
        tokens: 0,
        additions: 0,
        deletions: 0,
        error: missingWorktree && !task.lead ? "No worktree recorded for this task." : null,
        startedAt: null,
        finishedAt: null,
        sessionId: null,
        startEarly: false,
        attempts: 1,
        autonomy: task.autonomy,
        handoffData: null,
        returnedReason: null,
        activity: null,
        lastEventAt: null,
      };
      entry.lanes.set(task.id, {
        task,
        lane,
        lastText: "",
        retryNotes: null,
        verificationReturns: 0,
        diffTimer: null,
        lastActivityEmit: 0,
      });
    }

    this.entries.set(fanout.id, entry);
    await this.commit(entry, true);
    void this.schedule(fanout.id);
    return this.snapshot(entry);
  }

  snapshotById(id: string): Fanout | null {
    const entry = this.entries.get(id);
    return entry === undefined ? null : this.snapshot(entry);
  }

  async answer(id: string, itemId: string, answer: string): Promise<Fanout> {
    const entry = this.entries.get(id);
    if (entry === undefined) {
      throw new Error("This fanout is not running.");
    }
    const item = entry.fanout.run.inbox.find((entryItem) => entryItem.id === itemId);
    if (item === undefined) {
      throw new Error("That inbox item is no longer available.");
    }
    if (item.status === "answered") {
      return this.snapshot(entry);
    }
    const runtime = entry.lanes.get(item.taskId);
    if (runtime === undefined) {
      throw new Error("That task is no longer part of this fanout.");
    }

    if (item.kind === "recovery") {
      if (answer === "Skip") {
        this.markInbox(entry, item.id, "Skipped", "you");
        await this.skipTask(id, item.taskId);
        return this.snapshot(entry);
      }
      if (answer === "Stop fanout") {
        this.markInbox(entry, item.id, "Stopped the fanout", "you");
        await this.stop(id);
        return this.snapshot(entry);
      }
      if (answer.startsWith("Allow ") && answer.endsWith("& retry")) {
        const files = item.files ?? [];
        if (files.length > 0) {
          const scope = [...new Set([...runtime.task.scope, ...files])];
          entry.fanout = {
            ...entry.fanout,
            plan: {
              ...entry.fanout.plan,
              tasks: entry.fanout.plan.tasks.map((planTask) =>
                planTask.id === item.taskId ? { ...planTask, scope } : planTask,
              ),
            },
          };
          runtime.task = { ...runtime.task, scope };
          this.log(
            entry,
            `You allowed ${files.join(", ")} for ${item.role}.`,
            item.taskId,
            item.role,
          );
        }
        this.markInbox(entry, item.id, "Allowed files and retried", "you");
        this.updateLane(entry, item.taskId, {
          state: "failed",
          error: "Handoff blocked twice.",
          question: null,
        });
        return this.retry(
          id,
          item.taskId,
          files.length > 0
            ? `The developer allowed these files for this task; they are now inside its scope: ${files.join(", ")}.`
            : "The developer asked you to retry.",
        );
      }
      this.markInbox(entry, item.id, answer === "Retry" ? "Retried" : answer, "you");
      this.updateLane(entry, item.taskId, {
        state: "failed",
        error: "Handoff blocked twice.",
        question: null,
      });
      // Every manual retry follows a recovery card that listed the flagged
      // files, so let this attempt through the scope check with a note that
      // says so. The agent still has to pass its tests.
      const result = await this.retry(
        id,
        item.taskId,
        answer === "Retry"
          ? "The developer reviewed the flagged files. If they are required for the task, keep them and submit the handoff; otherwise revert them."
          : answer,
      );
      return result;
    }

    if (item.kind === "approval") {
      if (item.requestId === null) {
        throw new Error("That approval is no longer available.");
      }
      const reply: PermissionReply =
        answer === "reject" ? "reject" : answer === "always" ? "always" : "once";
      await this.controller.replyPermission(item.requestId, reply);
      const text = reply === "reject" ? "Rejected" : reply === "always" ? "Always allowed" : "Allowed once";
      this.markInbox(entry, item.id, text, "you");
      this.log(entry, `You ${reply === "reject" ? "rejected" : "approved"} ${item.role}: ${item.text}.`, item.taskId, item.role);
      this.refreshWaitingState(entry, runtime);
    } else {
      if (item.formId === null) {
        throw new Error("That question is no longer available.");
      }
      const form = this.findForm(entry, item);
      if (form === null) {
        throw new Error("That question is no longer available.");
      }
      await this.controller.replyForm(item.formId, formAnswers(form, answer));
      this.markInbox(entry, item.id, answer, "you");
      const decision: FanoutDecision = {
        question: item.text,
        answer,
        at: this.now(),
      };
      entry.fanout = {
        ...entry.fanout,
        run: {
          ...entry.fanout.run,
          decisions: [
            ...entry.fanout.run.decisions.filter((entryDecision) => entryDecision.question !== decision.question),
            decision,
          ].slice(-40),
        },
      };
      this.log(entry, `You answered ${item.role}: ${answer}`, item.taskId, item.role);
      this.log(entry, "Lead stored that answer for later questions of the same kind.", item.taskId, item.role);
      this.refreshWaitingState(entry, runtime);
    }
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  async startEarly(id: string, taskId: string): Promise<Fanout> {
    const entry = this.entries.get(id);
    if (entry === undefined) {
      throw new Error("This fanout is not running.");
    }
    const runtime = entry.lanes.get(taskId);
    if (runtime === undefined) {
      throw new Error("Unknown fanout task.");
    }
    if (runtime.lane.state !== "queued") {
      return this.snapshot(entry);
    }
    runtime.lane = {
      ...runtime.lane,
      startEarly: true,
      reason: "Starting early — may need rework",
    };
    this.log(
      entry,
      `You started ${runtime.lane.role} early; it may need rework if a dependency changes.`,
      taskId,
      runtime.lane.role,
    );
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  async retry(id: string, taskId: string, notes: string | null = null): Promise<Fanout> {
    const entry = this.entries.get(id);
    if (entry === undefined) {
      throw new Error("This fanout is not running.");
    }
    const runtime = entry.lanes.get(taskId);
    if (runtime === undefined || runtime.task.lead) {
      throw new Error("Only a sub-agent task can be retried.");
    }
    if (runtime.lane.state !== "failed" && runtime.lane.state !== "stopped") {
      return this.snapshot(entry);
    }
    runtime.lane = {
      ...runtime.lane,
      state: "queued",
      reason: "Queued for retry",
      steps: [],
      now: null,
      question: null,
      handoff: null,
      handoffData: null,
      returnedReason: null,
      error: null,
      tokens: 0,
      additions: 0,
      deletions: 0,
      startedAt: null,
      finishedAt: null,
      sessionId: null,
      startEarly: false,
    };
    runtime.lastText = "";
    runtime.verificationReturns = 0;
    runtime.retryNotes = notes === null || notes.trim().length === 0 ? null : notes.trim();
    this.updateLane(entry, taskId, { attempts: runtime.lane.attempts + 1 });
    entry.fanout = {
      ...entry.fanout,
      status: "running",
      run: { ...entry.fanout.run, active: true },
    };
    this.closeTaskInbox(entry, taskId, `Resolved when ${runtime.lane.role} was retried`);
    this.log(entry, `You asked the lead to retry ${runtime.lane.role}.`, taskId, runtime.lane.role);
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  /**
   * Interrupt a lane that stopped emitting events and re-run it in its existing
   * worktree. This is the "Recover lane" action for an engine restart that left
   * a stale running tool behind.
   */
  async recover(id: string, taskId: string, notes: string | null = null): Promise<Fanout> {
    const entry = this.entries.get(id);
    if (entry === undefined) {
      throw new Error("This fanout is not running.");
    }
    const runtime = entry.lanes.get(taskId);
    if (runtime === undefined || runtime.task.lead) {
      throw new Error("Only a sub-agent task can be recovered.");
    }
    if (runtime.lane.sessionId !== null) {
      await this.controller.cancelPrompt(runtime.lane.sessionId).catch(() => undefined);
    }
    this.updateLane(entry, taskId, {
      state: "stopped",
      error: null,
      reason: "Restarted because the lane stopped responding",
      question: null,
      now: null,
    });
    this.log(
      entry,
      `Restarting ${runtime.lane.role}: the lane stopped responding.`,
      taskId,
      runtime.lane.role,
    );
    return this.retry(
      id,
      taskId,
      notes !== null && notes.trim().length > 0
        ? notes.trim()
        : "The lane stopped responding, so the runtime restarted it. Continue from the work already in the worktree.",
    );
  }

  /**
   * Revive a persisted run after an app restart. Saved handoffs are verified
   * and committed; every other unfinished lane is queued for a fresh session
   * in its existing worktree.
   */
  async recoverRun(id: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    if (entry.fanout.status === "done") {
      return this.snapshot(entry);
    }
    entry.paused = false;
    const now = this.now();
    for (const runtime of entry.lanes.values()) {
      if (runtime.task.lead) {
        if (runtime.lane.state !== "done") {
          this.updateLane(entry, runtime.task.id, {
            state: "queued",
            reason: "Queued after recovery",
            now: null,
            question: null,
            error: null,
          });
        }
        continue;
      }
      if (runtime.lane.state === "done" || runtime.lane.state === "skipped") {
        if (runtime.lane.state === "done") {
          const committed = await this.commitLane(entry, runtime).catch(() => null);
          if (committed !== null && !committed.ok) {
            this.log(
              entry,
              `${runtime.task.role}'s saved work could not be committed: ${
                committed.reason ?? "git commit failed"
              }.`,
              runtime.task.id,
              runtime.task.role,
            );
          }
        }
        continue;
      }
      const saved = runtime.lane.handoff;
      if (saved !== null && saved.trim().length > 0) {
        const structured = parseHandoff(saved) ?? fallbackHandoff(saved);
        const verification = await this.verifyHandoff(runtime, structured).catch(() => ({
          ok: false,
          reason: "Verification failed.",
        }));
        const committed = verification.ok
          ? await this.commitLane(entry, runtime).catch(() => null)
          : null;
        if (verification.ok && committed !== null && committed.ok) {
          this.updateLane(entry, runtime.task.id, {
            state: "done",
            reason: null,
            now: null,
            question: null,
            finishedAt: now,
            handoff: structured.summary,
            handoffData: structured,
            returnedReason: null,
            error: null,
          });
          this.log(
            entry,
            `Recovered ${runtime.task.role}'s saved handoff.`,
            runtime.task.id,
            runtime.task.role,
          );
          continue;
        }
      }
      if (runtime.lane.sessionId !== null) {
        await this.controller.cancelPrompt(runtime.lane.sessionId).catch(() => undefined);
      }
      runtime.lane = {
        ...runtime.lane,
        state: "queued",
        reason: "Queued after recovery",
        steps: [],
        now: null,
        question: null,
        handoff: null,
        handoffData: null,
        returnedReason: null,
        error: null,
        tokens: 0,
        additions: 0,
        deletions: 0,
        startedAt: null,
        finishedAt: null,
        sessionId: null,
        startEarly: false,
      };
      runtime.lastText = "";
      runtime.verificationReturns = 0;
      runtime.retryNotes =
        "The app restarted while you were working. Continue from the work already in this worktree; do not repeat completed steps.";
    }
    entry.fanout = {
      ...entry.fanout,
      status: "running",
      run: {
        ...entry.fanout.run,
        active: true,
        integration: emptyFanoutIntegration(),
        inbox: entry.fanout.run.inbox.map((item) =>
          item.status === "open"
            ? {
                ...item,
                status: "answered" as const,
                answer: "Resolved by run recovery",
                answeredBy: "you" as const,
              }
            : item,
        ),
      },
    };
    this.log(entry, "You recovered the run after the app restart.", null);
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  /**
   * Rebuild the in-memory runtime around a persisted fanout after a relaunch.
   * Engine sessions may disappear with a fake engine; resume then queues them.
   */
  adopt(fanout: Fanout): Fanout {
    const existing = this.entries.get(fanout.id);
    if (existing !== undefined) {
      return this.snapshot(existing);
    }
    const entry: RuntimeEntry = {
      fanout,
      lanes: new Map(),
      forms: new Map(),
      unsubscribers: [],
      persistTimer: null,
      scheduling: false,
      reschedule: false,
      paused: true,
      budgetWarned: false,
      budgetPaused: false,
      budgetFlagged: new Set(),
      integrating: false,
      disposed: false,
    };
    for (const task of fanout.plan.tasks) {
      const saved = fanout.run.lanes.find((lane) => lane.taskId === task.id);
      const worktree = fanout.worktrees.find((wt) => wt.taskId === task.id);
      const lane: FanoutLane =
        saved ?? {
          taskId: task.id,
          role: task.role,
          title: task.title,
          branch: worktree?.branch ?? "",
          directory: worktree?.directory ?? fanout.directory,
          state: "queued",
          reason: "Queued",
          steps: [],
          now: null,
          question: null,
          handoff: null,
          model: task.model ?? null,
          tokens: 0,
          additions: 0,
          deletions: 0,
          error: null,
          startedAt: null,
          finishedAt: null,
          sessionId: null,
          startEarly: false,
          attempts: 1,
          autonomy: task.autonomy,
          handoffData: null,
          returnedReason: null,
          activity: null,
          lastEventAt: null,
        };
      const runtime: LaneRuntime = {
        task,
        lane,
        lastText: "",
        retryNotes: null,
        verificationReturns: 0,
        diffTimer: null,
        lastActivityEmit: 0,
      };
      entry.lanes.set(task.id, runtime);
      if (lane.sessionId !== null) {
        try {
          entry.unsubscribers.push(
            this.controller.subscribeEvents(lane.sessionId, (event) => {
              void this.handleEvent(fanout.id, task.id, event);
            }),
          );
        } catch {
          // The engine no longer knows this session; Resume will queue it.
        }
      }
    }
    this.entries.set(fanout.id, entry);
    return this.snapshot(entry);
  }

  /**
   * After a relaunch the engine can still be holding permissions or forms for
   * an adopted session. Put them back in the inbox before sending any continue
   * prompt; otherwise the lane looks Running while the engine waits forever.
   */
  private async recoverWaiting(entry: RuntimeEntry): Promise<void> {
    let changed = false;
    const pending = await this.controller.pendingPermissions().catch(() => []);
    for (const request of pending) {
      const runtime = [...entry.lanes.values()].find(
        (lane) => lane.lane.sessionId === request.sessionId,
      );
      if (runtime === undefined) {
        continue;
      }
      if (
        entry.fanout.run.inbox.some(
          (item) => item.requestId === request.requestId && item.status === "open",
        )
      ) {
        continue;
      }
      const command = permissionResource(request.details) ?? "";
      const risk = /^(shell|bash|command)$/iu.test(request.action)
        ? shellRisk(command)
        : null;
      if (risk !== null && !risk.risky) {
        await this.controller.replyPermission(request.requestId, "once").catch(() => undefined);
        this.updateLane(entry, runtime.task.id, {
          state: "running",
          reason: null,
          question: null,
          startedAt: runtime.lane.startedAt ?? this.now(),
        });
        changed = true;
        continue;
      }
      const text = request.description ?? request.action;
      const item: FanoutInboxItem = {
        id: `inbox-${randomUUID()}`,
        kind: "approval",
        taskId: runtime.task.id,
        role: runtime.task.role,
        title: runtime.task.title,
        text,
        reason: risk?.reason ?? "Risky action — approvals always come to you.",
        options: ["Allow once", "Always allow", "Reject"],
        createdAt: this.now(),
        status: "open",
        answer: null,
        answeredBy: null,
        formId: null,
        requestId: request.requestId,
        details: permissionDetails(request.details),
      };
      this.addInbox(entry, item);
      this.updateLane(entry, runtime.task.id, {
        state: "needs-you",
        reason: "Waiting for you",
        now: null,
        question: text,
      });
      this.log(entry, `${runtime.task.role} still needs approval: ${text}.`, runtime.task.id, runtime.task.role);
      changed = true;
    }

    for (const runtime of entry.lanes.values()) {
      if (runtime.lane.sessionId === null) {
        continue;
      }
      const forms = await this.controller.pendingForms(runtime.lane.sessionId).catch(() => []);
      for (const form of forms) {
        if (
          entry.fanout.run.inbox.some(
            (item) => item.formId === form.id && item.status === "open",
          )
        ) {
          continue;
        }
        entry.forms.set(form.id, form);
        const question = formQuestion(form);
        const item: FanoutInboxItem = {
          id: `inbox-${randomUUID()}`,
          kind: "question",
          taskId: runtime.task.id,
          role: runtime.task.role,
          title: runtime.task.title,
          text: question,
          reason: "The lead forwarded this because it is not answered by the approved plan.",
          options: formOptions(form),
          createdAt: this.now(),
          status: "open",
          answer: null,
          answeredBy: null,
          formId: form.id,
          requestId: null,
          details: form.fields[0]?.description ?? null,
        };
        this.addInbox(entry, item);
        this.updateLane(entry, runtime.task.id, {
          state: "needs-you",
          reason: "Waiting for you",
          now: null,
          question,
        });
        this.log(entry, `${runtime.task.role} still asks: ${question}`, runtime.task.id, runtime.task.role);
        changed = true;
      }
    }
    if (changed) {
      await this.commit(entry, true);
    }
  }

  async pause(id: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    if (entry.fanout.status !== "running") {
      return this.snapshot(entry);
    }
    entry.paused = true;
    entry.fanout = { ...entry.fanout, status: "paused" };
    for (const runtime of entry.lanes.values()) {
      if (
        runtime.lane.state !== "running" &&
        runtime.lane.state !== "needs-you" &&
        runtime.lane.state !== "asking-lead"
      ) {
        continue;
      }
      if (runtime.lane.sessionId !== null) {
        await this.controller.cancelPrompt(runtime.lane.sessionId).catch(() => undefined);
      }
      this.closeTaskInbox(entry, runtime.task.id, "Paused with the fanout");
      this.updateLane(entry, runtime.task.id, {
        state: "paused",
        reason: "Paused",
        now: null,
        question: null,
      });
    }
    this.log(entry, "You paused the fanout.", null);
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async resume(id: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    if (entry.fanout.status !== "paused") {
      return this.snapshot(entry);
    }
    entry.paused = false;
    entry.fanout = {
      ...entry.fanout,
      status: "running",
      run: { ...entry.fanout.run, active: true },
    };
    await this.recoverWaiting(entry);
    for (const runtime of entry.lanes.values()) {
      if (runtime.lane.state !== "paused") {
        continue;
      }
      if (runtime.lane.sessionId === null) {
        this.updateLane(entry, runtime.task.id, { state: "queued", reason: "Queued" });
        continue;
      }
      this.updateLane(entry, runtime.task.id, {
        state: "running",
        reason: "Resuming…",
        startedAt: runtime.lane.startedAt ?? this.now(),
      });
      try {
        await this.controller.sendPrompt(runtime.lane.sessionId, {
          text: "Continue from where you stopped. Do not repeat completed work; report the handoff when done.",
        });
      } catch (error) {
        this.updateLane(entry, runtime.task.id, {
          state: "queued",
          reason: `Resume failed: ${errorMessage(error)}`,
        });
      }
    }
    this.log(entry, "You resumed the fanout.", null);
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  async stop(id: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    if (["done", "stopped", "failed"].includes(entry.fanout.status)) {
      return this.snapshot(entry);
    }
    entry.paused = false;
    entry.fanout = {
      ...entry.fanout,
      status: "stopped",
      run: { ...entry.fanout.run, active: false },
    };
    const now = this.now();
    for (const runtime of entry.lanes.values()) {
      if (runtime.task.lead || runtime.lane.state === "done" || runtime.lane.state === "failed") {
        continue;
      }
      if (runtime.lane.sessionId !== null) {
        await this.controller.cancelPrompt(runtime.lane.sessionId).catch(() => undefined);
      }
      this.closeTaskInbox(entry, runtime.task.id, "Stopped with the fanout");
      this.updateLane(entry, runtime.task.id, {
        state: "stopped",
        reason: "Stopped by you",
        now: null,
        question: null,
        error: "Stopped by you.",
        finishedAt: now,
      });
    }
    this.log(entry, "You stopped the fanout. Worktrees and changes were kept.", null);
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async message(id: string, taskId: string, text: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    if (runtime.lane.sessionId === null) {
      throw new Error("This sub-agent has not started yet.");
    }
    const message = text.trim();
    if (message.length === 0) {
      throw new Error("Write a message first.");
    }
    await this.controller.sendPrompt(runtime.lane.sessionId, {
      text: message,
      delivery: "steer",
    });
    this.log(entry, `You messaged ${runtime.lane.role}: ${message}`, taskId, runtime.lane.role);
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async stopTask(id: string, taskId: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    if (runtime.task.lead) {
      throw new Error("The lead lane cannot be stopped on its own.");
    }
    if (runtime.lane.state === "done" || runtime.lane.state === "failed") {
      return this.snapshot(entry);
    }
    if (runtime.lane.sessionId !== null) {
      await this.controller.cancelPrompt(runtime.lane.sessionId).catch(() => undefined);
    }
    this.closeTaskInbox(entry, taskId, `Stopped with ${runtime.lane.role}`);
    this.updateLane(entry, taskId, {
      state: "stopped",
      reason: "Stopped by you",
      now: null,
      question: null,
      error: "Stopped by you.",
      finishedAt: this.now(),
    });
    this.log(entry, `You stopped ${runtime.lane.role}.`, taskId, runtime.lane.role);
    for (const dependent of entry.fanout.plan.tasks) {
      if (dependent.lead || !dependent.dependsOn.includes(taskId)) {
        continue;
      }
      if (entry.lanes.get(dependent.id)?.lane.state === "queued") {
        this.updateLane(entry, dependent.id, {
          state: "blocked",
          reason: `Blocked: ${runtime.lane.role} stopped`,
        });
      }
    }
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  async setModel(id: string, taskId: string, model: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    const reference = model.trim();
    if (reference.length === 0) {
      throw new Error("Choose a model.");
    }
    if (runtime.lane.sessionId !== null) {
      await this.controller.setSessionModel(runtime.lane.sessionId, reference);
    }
    this.updateLane(entry, taskId, { model: reference });
    this.log(entry, `You set ${runtime.lane.role}'s model to ${reference}.`, taskId, runtime.lane.role);
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async skipTask(id: string, taskId: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    if (runtime.task.lead) {
      throw new Error("The lead lane cannot be skipped.");
    }
    if (runtime.lane.state === "done" || runtime.lane.state === "skipped") {
      return this.snapshot(entry);
    }
    if (runtime.lane.sessionId !== null) {
      await this.controller.cancelPrompt(runtime.lane.sessionId).catch(() => undefined);
    }
    this.closeTaskInbox(entry, taskId, `Skipped with ${runtime.lane.role}`);
    this.updateLane(entry, taskId, {
      state: "skipped",
      reason: "Skipped by you",
      now: null,
      question: null,
      handoff: "Skipped by the developer.",
      finishedAt: this.now(),
    });
    this.log(entry, `You skipped ${runtime.lane.role}. Its dependants are re-planned.`, taskId, runtime.lane.role);
    await this.commit(entry, true);
    void this.schedule(id);
    return this.snapshot(entry);
  }

  async setAutonomy(
    id: string,
    taskId: string,
    autonomy: FanoutLane["autonomy"],
  ): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    this.updateLane(entry, taskId, { autonomy });
    if (runtime.lane.sessionId !== null) {
      await this.controller
        .updateSession({
          sessionId: runtime.lane.sessionId,
          permissions: subagentPermissions(autonomy, runtime.task.scope),
        })
        .catch(() => undefined);
    }
    this.log(
      entry,
      `You set ${runtime.lane.role}'s autonomy to ${autonomy}.`,
      taskId,
      runtime.lane.role,
    );
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async laneHistory(id: string, taskId: string): Promise<readonly EngineMessage[]> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    if (runtime.lane.sessionId === null) {
      return [];
    }
    return this.controller.history(runtime.lane.sessionId);
  }

  async laneDiff(id: string, taskId: string): Promise<readonly EngineFileDiff[]> {
    const entry = this.requireEntry(id);
    const runtime = this.laneOrThrow(entry, taskId);
    if (runtime.lane.sessionId === null) {
      return [];
    }
    return this.controller.diff(runtime.lane.sessionId);
  }

  private setIntegration(
    entry: RuntimeEntry,
    patch: Partial<FanoutIntegration>,
  ): void {
    entry.fanout = {
      ...entry.fanout,
      run: {
        ...entry.fanout.run,
        integration: { ...entry.fanout.run.integration, ...patch },
      },
    };
  }

  private integrationDir(entry: RuntimeEntry): string | null {
    const worktree = entry.fanout.worktrees.find((entryWt) => entryWt.role === "LEAD");
    if (worktree === undefined || !existsSync(worktree.directory)) {
      return null;
    }
    return worktree.directory;
  }

  private async integrate(entry: RuntimeEntry): Promise<void> {
    if (entry.integrating || entry.disposed) {
      return;
    }
    entry.integrating = true;
    try {
      const fanout = entry.fanout;
      const target = fanout.plan.targetBranch;
      const directory = this.integrationDir(entry);
      const workers = fanout.plan.tasks.filter((task) => !task.lead);
      const leadLane = [...entry.lanes.values()].find((runtime) => runtime.task.lead);
      if (directory === null) {
        const merges: FanoutMergeRow[] = workers.map((task) => ({
          taskId: task.id,
          role: task.role,
          title: task.title,
          branch: fanout.worktrees.find((wt) => wt.taskId === task.id)?.branch ?? "",
          additions: 0,
          deletions: 0,
          result: "skipped",
          error: "Simulated or missing worktree.",
        }));
        this.setIntegration(entry, {
          state: "unavailable",
          merges,
          checks: [
            {
              id: "verification",
              name: "Verification",
              command: "",
              status: "skipped",
              summary: "Integration needs real git worktrees.",
              output: "",
              durationMs: 0,
            },
          ],
          report: "Integration could not run because the worktrees are simulated or missing.",
          finishedAt: this.now(),
        });
        if (leadLane !== undefined) {
          this.updateLane(entry, leadLane.task.id, {
            state: "done",
            reason: null,
            finishedAt: this.now(),
            handoff: "Integration could not run in this environment.",
          });
        }
        entry.fanout = {
          ...entry.fanout,
          status: "done",
          run: { ...entry.fanout.run, active: false },
        };
        this.log(entry, "Integration was unavailable; the run is complete.", null);
        await this.commit(entry, true);
        return;
      }

      const targetExists = await runGit(directory, [
        "rev-parse",
        "--verify",
        `refs/heads/${target}`,
      ])
        .then((result) => result.ok)
        .catch(() => false);
      if (targetExists) {
        const rebase = await runGit(directory, ["rebase", target]).catch(() => null);
        if (rebase !== null && !rebase.ok) {
          await runGit(directory, ["rebase", "--abort"]).catch(() => undefined);
          const overlap: FanoutOverlap = {
            id: `overlap-${randomUUID()}`,
            file: "(target branch)",
            roles: ["target", "LEAD"],
            summary: `fo/integration could not be rebased onto ${target}: ${rebase.stderr || "conflict"}`,
            kept: target,
            status: "needs-you",
          };
          this.setIntegration(entry, {
            state: "overlaps",
            overlaps: [overlap],
            report: `The target branch moved and could not be rebased automatically.`,
            finishedAt: this.now(),
          });
          if (leadLane !== undefined) {
            this.updateLane(entry, leadLane.task.id, {
              state: "needs-you",
              reason: "Target branch conflict",
              finishedAt: null,
            });
          }
          this.log(entry, "Integration stopped: the target branch could not be rebased.", null);
          await this.commit(entry, true);
          return;
        }
      }

      const merges: FanoutMergeRow[] = [];
      const overlaps: FanoutOverlap[] = [];
      let hardFailure: string | null = null;
      // Lanes finished by an older runtime may still have uncommitted work.
      for (const task of workers) {
        const laneRuntime = entry.lanes.get(task.id);
        if (laneRuntime?.lane.state !== "done") {
          continue;
        }
        const committed = await this.commitLane(entry, laneRuntime).catch(() => null);
        if (committed !== null && !committed.ok) {
          this.log(
            entry,
            `${task.role} could not be committed before integration: ${committed.reason ?? "git commit failed"}.`,
            task.id,
            task.role,
          );
        }
      }
      for (const task of workers) {
        const lane = entry.lanes.get(task.id)?.lane;
        const worktree = fanout.worktrees.find((wt) => wt.taskId === task.id);
        if (lane?.state === "skipped") {
          merges.push({
            taskId: task.id,
            role: task.role,
            title: task.title,
            branch: worktree?.branch ?? "",
            additions: 0,
            deletions: 0,
            result: "skipped",
            error: null,
          });
          continue;
        }
        if (worktree === undefined || worktree.branch.length === 0) {
          merges.push({
            taskId: task.id,
            role: task.role,
            title: task.title,
            branch: "",
            additions: 0,
            deletions: 0,
            result: "failed",
            error: "No worktree branch recorded.",
          });
          hardFailure = `No worktree branch for ${task.role}.`;
          break;
        }
        const merge = await runGit(directory, [
          "merge",
          "--no-ff",
          "--no-edit",
          worktree.branch,
        ]).catch(() => null);
        const counts = await runGit(directory, [
          "diff",
          "--numstat",
          target,
          worktree.branch,
        ])
          .then((result) => (result.ok ? numstat(result.stdout) : { additions: 0, deletions: 0 }))
          .catch(() => ({ additions: 0, deletions: 0 }));
        if (merge !== null && merge.ok) {
          merges.push({
            taskId: task.id,
            role: task.role,
            title: task.title,
            branch: worktree.branch,
            additions: counts.additions,
            deletions: counts.deletions,
            result: "clean",
            error: null,
          });
        } else {
          const status = await runGit(directory, ["status", "--porcelain"]).catch(() => null);
          const files = status?.ok === true ? conflictedFiles(status.stdout) : [];
          let resolved = files.length > 0;
          if (resolved) {
            for (const file of files) {
              const checkout = await runGit(directory, ["checkout", "--theirs", "--", file]).catch(
                () => null,
              );
              if (checkout === null || !checkout.ok) {
                resolved = false;
                break;
              }
            }
          }
          if (resolved) {
            await runGit(directory, ["add", "-A"]).catch(() => undefined);
            const commit = await runGit(directory, ["commit", "--no-edit"]).catch(() => null);
            resolved = commit !== null && commit.ok;
          }
          if (resolved) {
            merges.push({
              taskId: task.id,
              role: task.role,
              title: task.title,
              branch: worktree.branch,
              additions: counts.additions,
              deletions: counts.deletions,
              result: "resolved",
              error: null,
            });
            for (const file of files) {
              overlaps.push({
                id: `overlap-${randomUUID()}`,
                file,
                roles: ["integration", task.role],
                summary: `Conflict in ${file}; the lead kept ${task.role}'s version.`,
                kept: task.role,
                status: "needs-you",
              });
            }
            this.log(
              entry,
              `Lead resolved ${String(files.length)} overlap${files.length === 1 ? "" : "s"} while merging ${task.role}.`,
              task.id,
              task.role,
            );
          } else {
            await runGit(directory, ["merge", "--abort"]).catch(() => undefined);
            merges.push({
              taskId: task.id,
              role: task.role,
              title: task.title,
              branch: worktree.branch,
              additions: counts.additions,
              deletions: counts.deletions,
              result: "needs-you",
              error: "A conflict could not be resolved automatically.",
            });
            for (const file of files) {
              overlaps.push({
                id: `overlap-${randomUUID()}`,
                file,
                roles: ["integration", task.role],
                summary: `Conflict in ${file} needs your review.`,
                kept: "",
                status: "needs-you",
              });
            }
            if (files.length === 0) {
              hardFailure = merge?.stderr.trim() || `Merge of ${task.role} failed.`;
            }
            break;
          }
        }
        this.setIntegration(entry, { merges: [...merges], overlaps: [...overlaps] });
        await this.commit(entry, false);
      }

      const stat = await runGit(directory, ["diff", "--stat", target, "HEAD"]).catch(() => null);
      const patch = await runGit(directory, ["diff", "--no-color", target, "HEAD"]).catch(() => null);
      const diffStat = stat?.stdout ?? "";
      const diffPatch = (patch?.stdout ?? "").slice(0, 24_000);
      if (hardFailure !== null) {
        this.setIntegration(entry, {
          state: overlaps.length > 0 ? "overlaps" : "failed",
          merges,
          overlaps,
          diffStat,
          diffPatch,
          report: `Integration stopped: ${hardFailure}`,
          finishedAt: this.now(),
        });
        if (leadLane !== undefined) {
          this.updateLane(entry, leadLane.task.id, {
            state: "needs-you",
            reason: "Integration failed",
            finishedAt: null,
          });
        }
        this.log(entry, `Integration failed: ${hardFailure}`, null);
        await this.commit(entry, true);
        return;
      }
      this.setIntegration(entry, {
        state: "checks",
        merges,
        overlaps,
        diffStat,
        diffPatch,
        report: `Merged ${String(merges.filter((row) => row.result !== "skipped").length)} task branches into fo/integration.`,
      });
      await this.runChecks(entry, false);
    } finally {
      entry.integrating = false;
    }
  }

  private async detectChecks(directory: string): Promise<readonly { name: string; command: string }[]> {
    let scripts: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as unknown;
      if (isRecord(parsed) && isRecord(parsed["scripts"])) {
        scripts = parsed["scripts"];
      }
    } catch {
      scripts = {};
    }
    const manager =
      existsSync(join(directory, "pnpm-lock.yaml"))
        ? "pnpm"
        : existsSync(join(directory, "yarn.lock"))
          ? "yarn"
          : "npm";
    const wanted = ["typecheck", "test", "lint", "build"] as const;
    return wanted
      .filter((name) => typeof scripts[name] === "string")
      .map((name) => ({
        name: name.charAt(0).toUpperCase() + name.slice(1),
        command: `${manager} run ${name}`,
      }));
  }

  private async runChecks(entry: RuntimeEntry, failedOnly: boolean): Promise<void> {
    const directory = this.integrationDir(entry);
    if (directory === null) {
      return;
    }
    const integration = entry.fanout.run.integration;
    const detected = await this.detectChecks(directory);
    if (detected.length === 0 && !failedOnly) {
      const checks: FanoutCheckResult[] = [
        {
          id: "verification",
          name: "Verification",
          command: "",
          status: "skipped",
          summary: "No project checks detected.",
          output: "",
          durationMs: 0,
        },
      ];
      this.finishChecks(entry, checks, integration.merges, integration.overlaps);
      return;
    }
    const checks: FanoutCheckResult[] = detected.map((check) => ({
      id: check.name.toLowerCase(),
      name: check.name,
      command: check.command,
      status: "pending",
      summary: "Pending",
      output: "",
      durationMs: 0,
    }));
    const keep = failedOnly
      ? integration.checks.filter(
          (check) => check.status !== "failed" && check.status !== "pending",
        )
      : [];
    const all = [...keep, ...checks];
    this.setIntegration(entry, { state: "checks", checks: all });
    await this.commit(entry, false);
    for (const check of checks) {
      const result = await runCommand(directory, check.command);
      const status = result.ok ? "ok" : "failed";
      const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
      const summary = result.ok
        ? `${String(Math.max(1, Math.round(result.durationMs / 1000)))} s`
        : result.timedOut
          ? "Timed out"
          : output.split("\n").filter(Boolean).slice(-1)[0]?.slice(0, 160) ?? "Failed";
      this.setIntegration(entry, {
        state: "checks",
        checks: entry.fanout.run.integration.checks.map((entryCheck) =>
          entryCheck.id === check.id
            ? {
                ...entryCheck,
                status,
                summary,
                output: output.slice(0, 8_000),
                durationMs: result.durationMs,
              }
            : entryCheck,
        ),
      });
      this.log(
        entry,
        `${check.name} ${result.ok ? "passed" : "failed"}${summary.length > 0 ? `: ${summary}` : ""}.`,
        null,
      );
      await this.commit(entry, false);
    }
    this.finishChecks(
      entry,
      entry.fanout.run.integration.checks,
      integration.merges,
      integration.overlaps,
    );
  }

  private finishChecks(
    entry: RuntimeEntry,
    checks: readonly FanoutCheckResult[],
    merges: readonly FanoutMergeRow[],
    overlaps: readonly FanoutOverlap[],
  ): void {
    const failed = checks.some((check) => check.status === "failed");
    const pendingOverlap = overlaps.filter((overlap) => overlap.status !== "accepted");
    const state = failed ? "failed" : pendingOverlap.length > 0 ? "overlaps" : "ready";
    const report = `${merges.filter((row) => row.result !== "skipped").length} branches integrated; ${checks.filter((check) => check.status === "ok").length} checks passed${failed ? `, ${checks.filter((check) => check.status === "failed").length} failed` : ""}${pendingOverlap.length > 0 ? `, ${String(pendingOverlap.length)} overlaps need review` : ""}.`;
    this.setIntegration(entry, { state, checks, report, finishedAt: this.now() });
    entry.fanout = { ...entry.fanout, status: "integrating" };
    const lead = [...entry.lanes.values()].find((runtime) => runtime.task.lead);
    if (lead !== undefined) {
      this.updateLane(entry, lead.task.id, {
        state: state === "ready" ? "done" : "needs-you",
        reason:
          state === "ready"
            ? null
            : state === "failed"
              ? "Verification failed"
              : "Overlaps need review",
        finishedAt: state === "ready" ? this.now() : null,
        handoff: state === "ready" ? report : null,
      });
    }
    this.log(
      entry,
      state === "ready"
        ? "Integration is ready for your final merge."
        : state === "failed"
          ? "Verification failed. The final merge is blocked."
          : "Integration has overlaps that need your review.",
      null,
    );
    void this.commit(entry, true);
  }

  async rerunChecks(id: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    await this.runChecks(entry, true);
    return this.snapshot(entry);
  }

  async acceptOverlap(id: string, overlapId: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const integration = entry.fanout.run.integration;
    const overlaps = integration.overlaps.map((overlap) =>
      overlap.id === overlapId ? { ...overlap, status: "accepted" as const } : overlap,
    );
    this.setIntegration(entry, { overlaps });
    const accepted = overlaps.find((overlap) => overlap.id === overlapId);
    if (accepted !== undefined) {
      this.log(entry, `You accepted the overlap resolution in ${accepted.file}.`, null);
    }
    const checksFailed = integration.checks.some((check) => check.status === "failed");
    const remaining = overlaps.filter((overlap) => overlap.status !== "accepted");
    const state = checksFailed ? "failed" : remaining.length > 0 ? "overlaps" : "ready";
    this.setIntegration(entry, {
      state,
      report: `${integration.report}${remaining.length === 0 ? " Every overlap is accepted." : ""}`,
    });
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async rejectOverlap(id: string, overlapId: string, note: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const integration = entry.fanout.run.integration;
    const overlaps = integration.overlaps.map((overlap) =>
      overlap.id === overlapId
        ? { ...overlap, status: "rejected" as const, summary: `${overlap.summary} Rejected: ${note}` }
        : overlap,
    );
    this.setIntegration(entry, {
      state: "overlaps",
      overlaps,
      report: `${integration.report} An overlap was rejected: ${note}`,
    });
    this.log(entry, `You rejected an overlap resolution: ${note}`, null);
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  async finalize(id: string): Promise<Fanout> {
    const entry = this.requireEntry(id);
    const integration = entry.fanout.run.integration;
    if (integration.state !== "ready") {
      throw new Error("Integration is not ready to merge.");
    }
    if (integration.checks.some((check) => check.status === "failed")) {
      throw new Error("Verification checks are still failing.");
    }
    if (integration.overlaps.some((overlap) => overlap.status !== "accepted")) {
      throw new Error("Every overlap must be accepted before merging.");
    }
    const directory = entry.fanout.directory;
    const target = entry.fanout.plan.targetBranch;
    const status = await runGit(directory, ["status", "--porcelain"]);
    if (!status.ok || status.stdout.trim().length > 0) {
      throw new Error("Commit or stash the project changes before merging the fanout.");
    }
    const checkout = await runGit(directory, ["checkout", target]);
    if (!checkout.ok) {
      throw new Error(checkout.stderr || `Could not switch to ${target}.`);
    }
    const taskLines = entry.fanout.plan.tasks
      .filter((task) => !task.lead)
      .map((task) => `- ${task.role}: ${task.title}`)
      .join("\n");
    const merge = await runGit(directory, [
      "merge",
      "--no-ff",
      "-m",
      `Fanout: ${entry.fanout.goal}\n\n${taskLines}`,
      "fo/integration",
    ]);
    if (!merge.ok) {
      await runGit(directory, ["merge", "--abort"]).catch(() => undefined);
      throw new Error(merge.stderr || "The final merge failed.");
    }
    this.setIntegration(entry, {
      state: "merged",
      report: `${integration.report} Merged into ${target}.`,
      finishedAt: this.now(),
    });
    entry.fanout = {
      ...entry.fanout,
      status: "merged",
      run: { ...entry.fanout.run, active: false },
    };
    const lead = [...entry.lanes.values()].find((runtime) => runtime.task.lead);
    if (lead !== undefined) {
      this.updateLane(entry, lead.task.id, {
        state: "done",
        reason: null,
        finishedAt: this.now(),
        handoff: `Merged into ${target}.`,
      });
    }
    if (entry.fanout.projectID !== null) {
      for (const worktree of entry.fanout.worktrees) {
        if (worktree.role === "LEAD") {
          continue;
        }
        await this.controller
          .removeWorktree(entry.fanout.projectID, worktree.directory, true)
          .catch(() => undefined);
        await runGit(directory, ["branch", "-D", worktree.branch]).catch(() => undefined);
      }
    }
    this.closeTaskInbox(entry, lead?.task.id ?? "", "Merged");
    this.log(entry, `Merged the fanout into ${target} and removed the task worktrees.`, null);
    await this.commit(entry, true);
    return this.snapshot(entry);
  }

  private requireEntry(id: string): RuntimeEntry {
    const entry = this.entries.get(id);
    if (entry === undefined) {
      throw new Error("This fanout is not running.");
    }
    return entry;
  }

  private laneOrThrow(entry: RuntimeEntry, taskId: string): LaneRuntime {
    const runtime = entry.lanes.get(taskId);
    if (runtime === undefined) {
      throw new Error("Unknown fanout task.");
    }
    return runtime;
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      entry.disposed = true;
      if (entry.persistTimer !== null) {
        clearTimeout(entry.persistTimer);
      }
      for (const unsubscribe of entry.unsubscribers) {
        unsubscribe();
      }
      for (const lane of entry.lanes.values()) {
        if (lane.diffTimer !== null) {
          clearTimeout(lane.diffTimer);
        }
      }
    }
    this.entries.clear();
  }

  private initialReason(fanout: Fanout, task: FanoutTask): string {
    const names = task.dependsOn
      .map((id) => fanout.plan.tasks.find((entry) => entry.id === id)?.role)
      .filter((role): role is string => role !== undefined);
    return names.length === 0 ? "Starts first" : `Waiting on ${names.join(", ")}`;
  }

  private snapshot(entry: RuntimeEntry): Fanout {
    const lanes = entry.fanout.plan.tasks
      .map((task) => entry.lanes.get(task.id)?.lane)
      .filter((lane): lane is FanoutLane => lane !== undefined);
    const snapshot: Fanout = {
      ...entry.fanout,
      run: { ...entry.fanout.run, lanes, updatedAt: this.now() },
      updatedAt: this.now(),
    };
    entry.fanout = snapshot;
    return snapshot;
  }

  private async commit(entry: RuntimeEntry, immediate: boolean): Promise<void> {
    const snapshot = this.snapshot(entry);
    this.emit?.(snapshot);
    if (immediate) {
      if (entry.persistTimer !== null) {
        clearTimeout(entry.persistTimer);
        entry.persistTimer = null;
      }
      await this.persistFanout(snapshot).catch(() => undefined);
      return;
    }
    if (entry.persistTimer !== null) {
      return;
    }
    entry.persistTimer = setTimeout(() => {
      entry.persistTimer = null;
      if (!entry.disposed) {
        void this.persistFanout(this.snapshot(entry)).catch(() => undefined);
      }
    }, PERSIST_DELAY_MS);
    entry.persistTimer.unref?.();
  }

  private touch(entry: RuntimeEntry): void {
    this.emit?.(this.snapshot(entry));
    if (entry.persistTimer === null && !entry.disposed) {
      entry.persistTimer = setTimeout(() => {
        entry.persistTimer = null;
        if (!entry.disposed) {
          void this.persistFanout(this.snapshot(entry)).catch(() => undefined);
        }
      }, PERSIST_DELAY_MS);
      entry.persistTimer.unref?.();
    }
  }

  private log(
    entry: RuntimeEntry,
    text: string,
    taskId: string | null,
    role: string | null = null,
  ): void {
    const feedEntry: FanoutFeedEntry = {
      id: `feed-${randomUUID()}`,
      at: this.now(),
      text,
      taskId,
      role,
      paths: extractPaths(text),
    };
    entry.fanout = {
      ...entry.fanout,
      run: {
        ...entry.fanout.run,
        feed: [feedEntry, ...entry.fanout.run.feed].slice(0, 200),
      },
    };
  }

  private updateLane(
    entry: RuntimeEntry,
    taskId: string,
    patch: Partial<FanoutLane>,
  ): void {
    const runtime = entry.lanes.get(taskId);
    if (runtime === undefined) {
      return;
    }
    runtime.lane = { ...runtime.lane, ...patch };
  }

  private setLaneState(
    entry: RuntimeEntry,
    taskId: string,
    state: FanoutLaneState,
    reason: string | null,
  ): void {
    this.updateLane(entry, taskId, { state, reason });
  }

  private addInbox(entry: RuntimeEntry, item: FanoutInboxItem): void {
    entry.fanout = {
      ...entry.fanout,
      run: {
        ...entry.fanout.run,
        inbox: [item, ...entry.fanout.run.inbox].slice(0, 100),
      },
    };
  }

  private markInbox(
    entry: RuntimeEntry,
    itemId: string,
    answer: string,
    answeredBy: "you" | "lead",
  ): void {
    entry.fanout = {
      ...entry.fanout,
      run: {
        ...entry.fanout.run,
        inbox: entry.fanout.run.inbox.map((item) =>
          item.id === itemId
            ? { ...item, status: "answered", answer, answeredBy }
            : item,
        ),
      },
    };
  }

  private openItems(entry: RuntimeEntry, taskId: string): readonly FanoutInboxItem[] {
    return entry.fanout.run.inbox.filter(
      (item) => item.taskId === taskId && item.status === "open",
    );
  }

  private closeTaskInbox(entry: RuntimeEntry, taskId: string, answer: string): void {
    entry.fanout = {
      ...entry.fanout,
      run: {
        ...entry.fanout.run,
        inbox: entry.fanout.run.inbox.map((item) =>
          item.taskId === taskId && item.status === "open"
            ? { ...item, status: "answered" as const, answer, answeredBy: "lead" as const }
            : item,
        ),
      },
    };
  }

  private findForm(entry: RuntimeEntry, item: FanoutInboxItem): EngineForm | null {
    return entry.forms.get(item.formId ?? "") ?? null;
  }

  private async schedule(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (
      entry === undefined ||
      entry.disposed ||
      entry.paused ||
      entry.fanout.status !== "running"
    ) {
      return;
    }
    if (entry.scheduling) {
      entry.reschedule = true;
      return;
    }
    entry.scheduling = true;
    try {
      do {
        entry.reschedule = false;
        await this.startReady(entry);
      } while (entry.reschedule);
    } finally {
      entry.scheduling = false;
    }
    await this.finalizeIfComplete(entry);
  }

  private activeCount(entry: RuntimeEntry): number {
    let active = 0;
    for (const runtime of entry.lanes.values()) {
      if (
        runtime.lane.state === "running" ||
        runtime.lane.state === "needs-you" ||
        runtime.lane.state === "asking-lead"
      ) {
        active += 1;
      }
    }
    return active;
  }

  /** A retried dependency can release lanes that were blocked by its failure. */
  private unblockReady(entry: RuntimeEntry): void {
    const run = this.snapshot(entry).run;
    for (const runtime of entry.lanes.values()) {
      if (runtime.lane.state !== "blocked") {
        continue;
      }
      const blockers = dependencyBlockers(entry.fanout.plan, run, runtime.task);
      if (blockers.failed.length === 0) {
        this.updateLane(entry, runtime.task.id, {
          state: "queued",
          reason: dependencyReason(blockers) ?? "Queued",
        });
      }
    }
  }

  private async startReady(entry: RuntimeEntry): Promise<void> {
    const plan = entry.fanout.plan;
    this.unblockReady(entry);
    const maxParallel = clampParallel(entry.fanout.run.maxParallel);
    for (const task of plan.tasks) {
      if (task.lead) {
        continue;
      }
      const runtime = entry.lanes.get(task.id);
      if (runtime === undefined) {
        continue;
      }
      if (
        runtime.lane.state === "running" ||
        runtime.lane.state === "needs-you" ||
        runtime.lane.state === "asking-lead" ||
        runtime.lane.state === "done" ||
        runtime.lane.state === "failed" ||
        runtime.lane.state === "stopped" ||
        runtime.lane.state === "blocked" ||
        runtime.lane.state === "skipped" ||
        runtime.lane.state === "paused"
      ) {
        continue;
      }

      const blockers = dependencyBlockers(plan, this.snapshot(entry).run, task);
      if (!runtime.lane.startEarly) {
        if (blockers.failed.length > 0) {
          this.setLaneState(entry, task.id, "blocked", dependencyReason(blockers));
          this.log(
            entry,
            `${task.role} is blocked because ${blockers.failed.map((item) => item.role).join(", ")} failed.`,
            task.id,
            task.role,
          );
          continue;
        }
        if (dependencyReason(blockers) !== null) {
          this.setLaneState(entry, task.id, "queued", dependencyReason(blockers));
          continue;
        }
      }

      if (this.activeCount(entry) >= maxParallel) {
        this.setLaneState(entry, task.id, "queued", "Waiting for a free parallel slot");
        continue;
      }

      const conflict = scopeConflict(plan, this.snapshot(entry).run, task);
      if (conflict !== null && !runtime.lane.startEarly) {
        const reason = `Waits for ${conflict.role} (overlapping scope)`;
        if (runtime.lane.reason !== reason) {
          this.setLaneState(entry, task.id, "queued", reason);
          this.log(
            entry,
            `${task.role} will start after ${conflict.role} because their file scopes overlap.`,
            task.id,
            task.role,
          );
        }
        continue;
      }

      await this.startTask(entry, runtime);
    }
    await this.commit(entry, true);
  }

  private async startTask(entry: RuntimeEntry, runtime: LaneRuntime): Promise<void> {
    const task = runtime.task;
    const directory = runtime.lane.directory;
    if (directory.length === 0) {
      this.failLane(entry, task, "No worktree directory is available.");
      return;
    }

    const conflict = await this.prepareWorktree(entry, runtime);
    if (conflict !== null) {
      this.failLane(entry, task, conflict);
      return;
    }

    this.updateLane(entry, task.id, {
      state: "running",
      reason: runtime.lane.startEarly ? "Started early" : null,
      startedAt: this.now(),
      finishedAt: null,
      error: null,
      now: null,
      question: null,
    });
    this.log(entry, `Lead started ${task.role}.`, task.id, task.role);
    this.touch(entry);

    try {
      const session = await this.controller.create(directory, {
        title: `${task.role} · ${task.title}`.slice(0, 80),
        ...(runtime.lane.model === null ? {} : { model: runtime.lane.model }),
      });
      await this.controller
        .updateSession({
          sessionId: session.id,
          permissions: subagentPermissions(runtime.lane.autonomy, task.scope),
          archived: true,
        })
        .catch(() => undefined);
      const unsubscribe = this.controller.subscribeEvents(session.id, (event) => {
        void this.handleEvent(entry.fanout.id, task.id, event);
      });
      entry.unsubscribers.push(unsubscribe);
      this.updateLane(entry, task.id, {
        sessionId: session.id,
        model: session.model ?? task.model,
      });
      const inheritedInterfaces = task.dependsOn.flatMap(
        (dependencyId) =>
          entry.lanes.get(dependencyId)?.lane.handoffData?.interfaces ?? [],
      );
      await this.controller.sendPrompt(session.id, {
        text: this.taskPrompt(
          entry.fanout,
          task,
          runtime.retryNotes,
          inheritedInterfaces,
        ),
      });
      await this.commit(entry, true);
    } catch (error) {
      this.failLane(entry, task, `Could not start: ${errorMessage(error)}`);
    }
  }

  /** Rebase a real worktree onto finished dependencies; fake paths are skipped. */
  private async prepareWorktree(
    entry: RuntimeEntry,
    runtime: LaneRuntime,
  ): Promise<string | null> {
    const directory = runtime.lane.directory;
    if (!existsSync(directory)) {
      return null;
    }
    // A queued or retried lane can still hold work from an earlier attempt.
    // Commit it first: a rebase refuses to run over unstaged changes, and the
    // work must survive the rebase either way.
    const settled = await this.commitLane(entry, runtime).catch(() => null);
    if (settled !== null && !settled.ok) {
      return `Could not save ${runtime.task.role}'s work before rebasing: ${
        settled.reason ?? "git commit failed"
      }`;
    }
    for (const dependencyId of runtime.task.dependsOn) {
      const dependency = entry.fanout.worktrees.find((entryWorktree) => entryWorktree.taskId === dependencyId);
      const dependencyLane = entry.lanes.get(dependencyId)?.lane;
      if (dependency === undefined || dependencyLane?.state !== "done") {
        continue;
      }
      const result = await runGit(directory, [
        "rebase",
        "--autostash",
        dependency.branch,
      ]).catch(() => null);
      if (result !== null && !result.ok) {
        await runGit(directory, ["rebase", "--abort"]).catch(() => undefined);
        return `Rebase onto ${dependency.branch} needs a lead decision: ${result.stderr || "conflict"}`;
      }
    }
    return null;
  }

  private taskPrompt(
    fanout: Fanout,
    task: FanoutTask,
    retryNotes: string | null,
    interfaces: readonly string[],
  ): string {
    const scope = task.scope.length === 0 ? "No file scope was set; stay inside the task." : task.scope.join(", ");
    return [
      `You are ${task.role} on a Fanout team. Report back to the lead, not to the developer's branch.`,
      `Fanout goal: ${fanout.goal}`,
      "",
      `Task: ${task.title}`,
      task.description.length > 0 ? `Description: ${task.description}` : "",
      task.brief.length > 0 ? `Instructions:\n${task.brief}` : "",
      `Allowed file scope: ${scope}. Do not edit outside it.`,
      task.doneWhen.length > 0 ? `Done when: ${task.doneWhen}` : "",
      retryNotes === null || retryNotes.length === 0
        ? ""
        : `The developer retried this task with this note:\n${retryNotes}`,
      interfaces.length === 0
        ? ""
        : `Interfaces provided by finished dependencies:\n${interfaces.map((entry) => `- ${entry}`).join("\n")}`,
      "",
      "Work only in this worktree. Do not merge or rebase branches; the lead integrates.",
      "Maintain a short todowrite checklist and update step statuses as you work so the run board shows progress.",
      "Finish with a fenced json handoff block using exactly these fields: summary, files, interfaces, tests, issues, followUps. List test results and any known issues.",
    ]
      .filter((line) => line.length > 0)
      .join("\n");
  }

  private noteActivity(
    entry: RuntimeEntry,
    runtime: LaneRuntime,
    activity: string | null,
  ): void {
    const now = this.now();
    runtime.lane = { ...runtime.lane, activity, lastEventAt: now };
    if (now - runtime.lastActivityEmit >= 800) {
      runtime.lastActivityEmit = now;
      this.touch(entry);
    }
  }

  private async handleEvent(
    fanoutId: string,
    taskId: string,
    event: EngineEvent,
  ): Promise<void> {
    const entry = this.entries.get(fanoutId);
    if (entry === undefined || entry.disposed) {
      return;
    }
    const runtime = entry.lanes.get(taskId);
    if (runtime === undefined) {
      return;
    }
    // After a retry the old session can still emit its final events; they must
    // not steer or finish the new attempt.
    if (runtime.lane.sessionId !== null && event.sessionId !== runtime.lane.sessionId) {
      return;
    }
    if (entry.paused) {
      return;
    }
    if (
      (event.type === "step-end" || event.type === "error") &&
      (runtime.lane.state === "stopped" ||
        runtime.lane.state === "skipped" ||
        runtime.lane.state === "paused")
    ) {
      return;
    }
    const task = runtime.task;

    switch (event.type) {
      case "text-delta": {
        runtime.lastText = `${runtime.lastText}${event.delta}`.slice(-8000);
        this.noteActivity(
          entry,
          runtime,
          `Writing: ${shortText(runtime.lastText, 120)}`,
        );
        return;
      }
      case "reasoning-delta": {
        this.noteActivity(entry, runtime, "Reasoning…");
        return;
      }
      case "tool-start": {
        if (isTodoTool(event.tool)) {
          const steps = parseTodoSteps(event.input);
          if (steps !== null) {
            this.updateLane(entry, taskId, { steps: mergeSteps(runtime.lane.steps, steps) });
          }
        }
        this.updateLane(entry, taskId, {
          now: { tool: toolTag(event.tool), target: toolTarget(event.input) },
          question: null,
          ...(runtime.lane.state === "needs-you" ? {} : { state: "running" as const, reason: null }),
        });
        this.noteActivity(
          entry,
          runtime,
          `${toolTag(event.tool)} ${toolTarget(event.input)}`.trim(),
        );
        return;
      }
      case "tool-end": {
        if (isTodoTool(event.tool)) {
          const steps = parseTodoSteps(event.output);
          if (steps !== null) {
            this.updateLane(entry, taskId, { steps: mergeSteps(runtime.lane.steps, steps) });
          }
        }
        if (looksLikeWrite(event.tool)) {
          this.queueDiff(entry, runtime);
        }
        this.updateLane(entry, taskId, { now: null });
        this.noteActivity(entry, runtime, `Finished ${toolTag(event.tool)}`);
        return;
      }
      case "tool-progress": {
        if (runtime.lane.now !== null) {
          this.updateLane(entry, taskId, {
            now: { ...runtime.lane.now, target: toolTarget(event.progress) || runtime.lane.now.target },
          });
        }
        return;
      }
      case "usage-updated": {
        const total =
          event.tokens.input +
          event.tokens.output +
          event.tokens.reasoning +
          event.tokens.cacheRead +
          event.tokens.cacheWrite;
        this.updateLane(entry, taskId, { tokens: runtime.lane.tokens + total });
        this.checkBudget(entry, taskId);
        this.noteActivity(entry, runtime, "Using the model…");
        return;
      }
      case "permission-request": {
        const text = permissionLabel(event);
        const resource = permissionResource(event.details);
        const shell = /^(shell|bash|command)$/iu.test(event.permission);
        const risk = shell ? shellRisk(resource ?? "") : null;
        if (shell && risk !== null && !risk.risky) {
          await this.controller
            .replyPermission(event.requestId, "once")
            .catch(() => undefined);
          return;
        }
        const action = event.permission.toLowerCase().replace(/[^a-z]/gu, "");
        const readOnly = /^(read|list|glob|grep)$/u.test(action);
        const deletion = /^(delete|rename)$/u.test(action);
        const editLike = /^(edit|write|multiedit|patch)$/u.test(action);
        // Permission resources are absolute; task scopes are repo-relative
        // globs. Compare the path inside the lane's worktree, or the raw path
        // when a plan declared an absolute scope.
        const relative =
          resource === null ? null : relativeToDirectory(runtime.lane.directory, resource);
        const insideWorktree = resource !== null && relative !== null && relative !== resource;
        const inScope =
          resource !== null &&
          relative !== null &&
          (task.scope.length > 0
            ? scopeOverlaps(task.scope, [relative]) || scopeOverlaps(task.scope, [resource])
            : insideWorktree);
        // The task's permission rules already allow scoped edits; approve a
        // request that still reaches us instead of interrupting the developer
        // for work inside the task's own scope. Low autonomy keeps asking.
        if (
          readOnly ||
          (editLike && !deletion && inScope && runtime.lane.autonomy !== "low")
        ) {
          await this.controller
            .replyPermission(event.requestId, "once")
            .catch(() => undefined);
          return;
        }
        const outsideScope =
          resource !== null && task.scope.length > 0 && (editLike || deletion) && !inScope;
        if (outsideScope) {
          this.log(
            entry,
            `${task.role} requested an out-of-scope edit: ${resource}. Approval is required.`,
            taskId,
            task.role,
          );
        }
        const item: FanoutInboxItem = {
          id: `inbox-${randomUUID()}`,
          kind: "approval",
          taskId,
          role: task.role,
          title: task.title,
          text,
          reason: outsideScope
            ? "Outside its approved file scope — approvals always come to you."
            : (risk?.reason ?? "Risky action — approvals always come to you."),
          options: ["Allow once", "Always allow", "Reject"],
          createdAt: this.now(),
          status: "open",
          answer: null,
          answeredBy: null,
          formId: null,
          requestId: event.requestId,
          details: permissionDetails(event.details),
        };
        this.addInbox(entry, item);
        this.updateLane(entry, taskId, {
          state: "needs-you",
          reason: "Waiting for you",
          question: text,
          now: null,
        });
        this.log(entry, `${task.role} needs approval: ${text}.`, taskId, task.role);
        await this.commit(entry, true);
        return;
      }
      case "form-request": {
        const form = event.form;
        const question = formQuestion(form);
        const decision = entry.fanout.run.decisions.find(
          (entryDecision) => entryDecision.question === question,
        );
        if (decision !== undefined) {
          this.updateLane(entry, taskId, { state: "asking-lead", reason: "Asking lead" });
          try {
            await this.controller.replyForm(form.id, formAnswers(form, decision.answer));
            this.log(
              entry,
              `Lead answered ${task.role} from your earlier decision: ${decision.answer}`,
              taskId,
              task.role,
            );
            this.updateLane(entry, taskId, { state: "running", reason: null });
          } catch {
            this.updateLane(entry, taskId, { state: "running", reason: null });
          }
          await this.commit(entry, true);
          return;
        }
        entry.forms.set(form.id, form);
        const item: FanoutInboxItem = {
          id: `inbox-${randomUUID()}`,
          kind: "question",
          taskId,
          role: task.role,
          title: task.title,
          text: question,
          reason: "The lead forwarded this because it is not answered by the approved plan.",
          options: formOptions(form),
          createdAt: this.now(),
          status: "open",
          answer: null,
          answeredBy: null,
          formId: form.id,
          requestId: null,
          details: form.fields[0]?.description ?? null,
        };
        this.addInbox(entry, item);
        this.updateLane(entry, taskId, {
          state: "needs-you",
          reason: "Waiting for you",
          question,
          now: null,
        });
        this.log(entry, `${task.role} asks: ${question}`, taskId, task.role);
        await this.commit(entry, true);
        return;
      }
      case "permission-resolved": {
        this.resolveInbox(entry, taskId, "requestId", event.requestId);
        this.refreshWaitingState(entry, runtime);
        this.touch(entry);
        return;
      }
      case "form-resolved": {
        this.resolveInbox(entry, taskId, "formId", event.formId);
        this.refreshWaitingState(entry, runtime);
        this.touch(entry);
        return;
      }
      case "step-end": {
        if (event.reason === "complete") {
          await this.completeLane(entry, runtime);
        } else if (event.reason === "cancelled") {
          this.stopLane(entry, task, "Stopped by the engine.");
        } else {
          this.failLane(entry, task, "The sub-agent stopped with an error.");
        }
        return;
      }
      case "error": {
        if (event.endsTurn === false) {
          this.log(entry, `${task.role}: ${event.message}`, taskId, task.role);
          this.touch(entry);
          return;
        }
        this.failLane(entry, task, event.message);
        return;
      }
      case "retry-scheduled": {
        this.updateLane(entry, taskId, {
          reason: event.message.length > 0 ? event.message : "Retrying…",
        });
        this.touch(entry);
        return;
      }
      default:
        return;
    }
  }

  private resolveInbox(
    entry: RuntimeEntry,
    taskId: string,
    field: "requestId" | "formId",
    id: string,
  ): void {
    let changed = false;
    entry.fanout = {
      ...entry.fanout,
      run: {
        ...entry.fanout.run,
        inbox: entry.fanout.run.inbox.map((item) => {
          if (item.taskId !== taskId || item.status !== "open" || item[field] !== id) {
            return item;
          }
          changed = true;
          return {
            ...item,
            status: "answered" as const,
            answer: "Already answered by the lead",
            answeredBy: "lead" as const,
          };
        }),
      },
    };
    if (changed) {
      this.log(entry, `Lead resolved an item for ${entry.lanes.get(taskId)?.lane.role ?? "a task"}.`, taskId);
    }
  }

  private refreshWaitingState(entry: RuntimeEntry, runtime: LaneRuntime): void {
    if (runtime.lane.state !== "needs-you" && runtime.lane.state !== "asking-lead") {
      return;
    }
    if (this.openItems(entry, runtime.task.id).length === 0) {
      this.updateLane(entry, runtime.task.id, {
        state: "running",
        reason: null,
        question: null,
      });
    }
  }

  private queueDiff(entry: RuntimeEntry, runtime: LaneRuntime): void {
    if (runtime.diffTimer !== null) {
      clearTimeout(runtime.diffTimer);
    }
    runtime.diffTimer = setTimeout(() => {
      runtime.diffTimer = null;
      void this.refreshDiff(entry, runtime).catch(() => undefined);
    }, 250);
    runtime.diffTimer.unref?.();
  }

  private async refreshDiff(entry: RuntimeEntry, runtime: LaneRuntime): Promise<void> {
    const sessionId = runtime.lane.sessionId;
    if (sessionId === null) {
      return;
    }
    const diffs = await this.controller.diff(sessionId);
    const additions = diffs.reduce((total, diff) => total + diff.additions, 0);
    const deletions = diffs.reduce((total, diff) => total + diff.deletions, 0);
    this.updateLane(entry, runtime.task.id, { additions, deletions });
    this.touch(entry);
  }

  private checkBudget(entry: RuntimeEntry, taskId: string): void {
    const budget = entry.fanout.plan.budgetTokens;
    if (budget === null || budget <= 0) {
      return;
    }
    const total = [...entry.lanes.values()].reduce(
      (sum, lane) => sum + lane.lane.tokens,
      0,
    );
    const lane = entry.lanes.get(taskId)?.lane;
    if (
      lane !== undefined &&
      entry.lanes.get(taskId)?.task.lead !== true &&
      lane.tokens >= budget * 0.4 &&
      !entry.budgetFlagged.has(taskId)
    ) {
      entry.budgetFlagged.add(taskId);
      this.log(
        entry,
        `${lane.role} has used 40% of the fanout budget.`,
        taskId,
        lane.role,
      );
    }
    if (!entry.budgetWarned && total >= budget * 0.8) {
      entry.budgetWarned = true;
      this.log(
        entry,
        `Budget warning: ${String(Math.round((total / budget) * 100))}% of the token budget is used.`,
        null,
      );
    }
    if (!entry.budgetPaused && total >= budget) {
      entry.budgetPaused = true;
      this.log(entry, "Token budget reached. The fanout was paused automatically.", null);
      void this.pause(entry.fanout.id).catch(() => undefined);
    }
  }

  private async verifyHandoff(
    runtime: LaneRuntime,
    handoff: FanoutHandoff,
    relaxScope = false,
  ): Promise<{
    readonly ok: boolean;
    readonly reason: string | null;
    readonly check?: "summary" | "scope" | "tests";
    readonly allowFiles?: readonly string[];
  }> {
    const task = runtime.task;
    if (handoff.summary.trim().length === 0) {
      return {
        ok: false,
        check: "summary",
        reason: "The agent finished without a handoff summary, so there is nothing to verify.",
      };
    }
    const directory = runtime.lane.directory;
    if (!existsSync(directory)) {
      return { ok: true, reason: null };
    }
    const status = await runGit(directory, ["status", "--porcelain"]).catch(() => null);
    if (!relaxScope && status !== null && status.ok) {
      const files = porcelainPaths(status.stdout);
      const outside = filesOutsideScope(task.scope, files);
      if (outside.length > 0) {
        return {
          ok: false,
          check: "scope",
          reason: `Changed files outside this task's approved file scope: ${outside.slice(0, 3).join(", ")}.${
            task.scope.length > 0 ? ` Approved scope: ${task.scope.slice(0, 3).join(", ")}.` : ""
          }`,
          allowFiles: outside,
        };
      }
      const declaredOutside = filesOutsideScope(task.scope, handoffFilePaths(handoff.files));
      if (declaredOutside.length > 0) {
        return {
          ok: false,
          check: "scope",
          reason: `The handoff lists files outside this task's approved file scope: ${declaredOutside.slice(0, 3).join(", ")}.${
            task.scope.length > 0 ? ` Approved scope: ${task.scope.slice(0, 3).join(", ")}.` : ""
          }`,
          allowFiles: declaredOutside,
        };
      }
    }
    const checks = await this.detectChecks(directory);
    const test = checks.find((check) => check.name.toLowerCase() === "test");
    if (test !== undefined) {
      const result = await runCommand(directory, test.command, 120_000);
      if (!result.ok) {
        const summary = result.timedOut
          ? "tests timed out"
          : [result.stdout, result.stderr]
              .filter(Boolean)
              .join("\n")
              .split("\n")
              .filter(Boolean)
              .slice(-1)[0]
              ?.slice(0, 160) ?? "tests failed";
        return { ok: false, check: "tests", reason: `The Test script failed: ${summary}` };
      }
    }
    return { ok: true, reason: null };
  }

  /**
   * Commit the lane's worktree so integration can merge its branch. Agents
   * work in a checkout but are not asked to commit; without this the worker
   * branch stays at its base and integration merges nothing.
   */
  private async commitLane(
    entry: RuntimeEntry,
    runtime: LaneRuntime,
  ): Promise<{ readonly ok: boolean; readonly reason: string | null }> {
    const directory = runtime.lane.directory;
    if (directory.length === 0 || !existsSync(directory)) {
      return { ok: true, reason: null };
    }
    const worktree = entry.fanout.worktrees.find((entryWt) => entryWt.taskId === runtime.task.id);
    const branch = worktree?.branch ?? "";
    if (branch.length === 0) {
      return { ok: false, reason: `No branch recorded for ${runtime.task.role}.` };
    }
    const status = await runGit(directory, ["status", "--porcelain"]).catch(() => null);
    if (status === null || !status.ok) {
      return { ok: true, reason: null };
    }
    if (status.stdout.length > 0) {
      await runGit(directory, ["add", "-A"]).catch(() => undefined);
      const commit = await runGit(directory, [
        "commit",
        "-m",
        `fanout(${runtime.task.role}): ${runtime.task.title}`,
      ]).catch(() => null);
      if (commit === null || !commit.ok) {
        return {
          ok: false,
          reason: `Could not commit ${runtime.task.role}'s work: ${
            commit?.stderr || "git commit failed"
          }`,
        };
      }
    }
    const current = await runGit(directory, ["branch", "--show-current"]).catch(() => null);
    if (current !== null && current.ok && current.stdout !== branch) {
      // Point the worker branch at the commit we just made (or at HEAD when the
      // agent committed itself) and check it out so integration reads it.
      const force = await runGit(directory, ["branch", "-f", branch, "HEAD"]).catch(() => null);
      if (force === null || !force.ok) {
        return {
          ok: false,
          reason: `Could not point ${branch} at the lane's work: ${force?.stderr || "git branch failed"}`,
        };
      }
      const checkout = await runGit(directory, ["checkout", branch]).catch(() => null);
      if (checkout === null || !checkout.ok) {
        return {
          ok: false,
          reason: `Could not check out ${branch}: ${checkout?.stderr || "git checkout failed"}`,
        };
      }
    }
    return { ok: true, reason: null };
  }

  private async completeLane(entry: RuntimeEntry, runtime: LaneRuntime): Promise<void> {
    const task = runtime.task;
    let handoff = runtime.lastText.trim();
    if (runtime.lane.sessionId !== null) {
      const messages = await this.controller.history(runtime.lane.sessionId).catch(() => []);
      const assistant = [...messages].reverse().find((message) => message.role === "assistant");
      if (assistant !== undefined && assistant.text.trim().length > 0) {
        handoff = assistant.text.trim();
      }
      await this.refreshDiff(entry, runtime).catch(() => undefined);
    }
    const structured = parseHandoff(handoff) ?? fallbackHandoff(handoff);
    // A developer-initiated retry carries a note: they have already seen the
    // flagged files in the recovery item, so accept them for this attempt
    // instead of dead-ending on the same scope check.
    const verification = await this.verifyHandoff(
      runtime,
      structured,
      runtime.retryNotes !== null,
    );
    if (!verification.ok) {
      const reason = verification.reason ?? "Verification failed.";
      if (runtime.verificationReturns < 1) {
        runtime.verificationReturns += 1;
        this.updateLane(entry, task.id, {
          state: "running",
          reason: "Handoff check failed — returned to the agent",
          returnedReason: reason,
          handoffData: structured,
          handoff: structured.summary,
          finishedAt: null,
        });
        this.log(entry, `Handoff check returned ${task.role}: ${reason}`, task.id, task.role);
        if (runtime.lane.sessionId !== null) {
          await this.controller
            .sendPrompt(runtime.lane.sessionId, {
              text: `The lead returned your handoff. Verification found: ${reason}. Fix it, re-run the relevant checks, and submit a new fenced json handoff.`,
            })
            .catch(() => undefined);
        }
        await this.commit(entry, true);
        return;
      }
      this.updateLane(entry, task.id, {
        state: "needs-you",
        reason: "Blocked twice by handoff checks",
        returnedReason: reason,
        handoffData: structured,
        handoff: structured.summary,
        question: `Handoff blocked again after the automatic retry: ${reason}`,
        finishedAt: null,
      });
      const allowFiles = verification.allowFiles ?? [];
      const allowLabel =
        allowFiles.length === 1
          ? `Allow ${allowFiles[0] ?? "file"} & retry`
          : `Allow ${String(allowFiles.length)} files & retry`;
      const guidance =
        verification.check === "scope" && allowFiles.length > 0
          ? `The agent changed ${allowFiles.slice(0, 3).join(", ")}, which the task was not approved to touch. “${allowLabel}” adds ${
              allowFiles.length === 1 ? "it" : "them"
            } to this task's file scope; or retry with a note asking the agent to revert ${
              allowFiles.length === 1 ? "it" : "them"
            }.`
          : verification.check === "tests"
            ? "The handoff stayed inside its file scope, but the detected Test script failed. Retry if the fix is clear; otherwise skip the task."
            : "The agent did not finish with a handoff summary. Retry with a note asking it to submit the summary in the handoff JSON.";
      const item: FanoutInboxItem = {
        id: `inbox-${randomUUID()}`,
        kind: "recovery",
        taskId: task.id,
        role: task.role,
        title: task.title,
        text: `Handoff blocked twice: ${reason}`,
        reason: `The first failure was returned to the agent automatically; this one needs you. ${guidance}`,
        options:
          allowFiles.length > 0
            ? ["Retry", allowLabel, "Skip", "Stop fanout"]
            : ["Retry", "Skip", "Stop fanout"],
        createdAt: this.now(),
        status: "open",
        answer: null,
        answeredBy: null,
        formId: null,
        requestId: null,
        details: reason,
        ...(allowFiles.length > 0 ? { files: allowFiles } : {}),
      };
      this.addInbox(entry, item);
      this.log(
        entry,
        `${task.role}'s handoff was blocked twice and needs your decision.`,
        task.id,
        task.role,
      );
      await this.commit(entry, true);
      return;
    }
    if (!task.lead) {
      const committed = await this.commitLane(entry, runtime);
      if (!committed.ok) {
        this.failLane(entry, task, committed.reason ?? "Could not commit the lane's work.");
        return;
      }
    }
    this.updateLane(entry, task.id, {
      state: "done",
      reason: null,
      now: null,
      question: null,
      finishedAt: this.now(),
      handoff: structured.summary,
      handoffData: structured,
      returnedReason: null,
    });
    this.closeTaskInbox(entry, task.id, "Resolved when the turn finished");
    this.log(
      entry,
      `Lead accepted the ${task.role} handoff${task.doneWhen.length > 0 ? ` against "${task.doneWhen}"` : ""}.`,
      task.id,
      task.role,
    );
    await this.commit(entry, true);
    void this.schedule(entry.fanout.id);
  }

  private stopLane(entry: RuntimeEntry, task: FanoutTask, reason: string): void {
    this.closeTaskInbox(entry, task.id, `Resolved when ${task.role} stopped`);
    this.updateLane(entry, task.id, {
      state: "stopped",
      reason,
      now: null,
      finishedAt: this.now(),
      error: reason,
    });
    this.log(entry, `${task.role} stopped: ${reason}`, task.id, task.role);
    void this.commit(entry, true);
    void this.schedule(entry.fanout.id);
  }

  private failLane(entry: RuntimeEntry, task: FanoutTask, reason: string): void {
    this.closeTaskInbox(entry, task.id, `Resolved when ${task.role} failed`);
    this.updateLane(entry, task.id, {
      state: "failed",
      reason,
      now: null,
      question: null,
      finishedAt: this.now(),
      error: reason,
    });
    this.log(entry, `${task.role} failed: ${reason}`, task.id, task.role);
    for (const dependent of entry.fanout.plan.tasks) {
      if (dependent.lead || !dependent.dependsOn.includes(task.id)) {
        continue;
      }
      const dependentRuntime = entry.lanes.get(dependent.id);
      if (dependentRuntime?.lane.state === "queued") {
        this.updateLane(entry, dependent.id, {
          state: "blocked",
          reason: `Blocked: ${task.role} failed`,
        });
        this.log(
          entry,
          `${dependent.role} is blocked because ${task.role} failed.`,
          dependent.id,
          dependent.role,
        );
      }
    }
    void this.commit(entry, true);
    void this.schedule(entry.fanout.id);
  }

  private async finalizeIfComplete(entry: RuntimeEntry): Promise<void> {
    if (entry.disposed || entry.paused || entry.fanout.status !== "running") {
      return;
    }
    const workers = [...entry.lanes.values()].filter((runtime) => !runtime.task.lead);
    if (workers.length === 0) {
      return;
    }
    const active = workers.filter(
      (runtime) =>
        runtime.lane.state === "running" ||
        runtime.lane.state === "needs-you" ||
        runtime.lane.state === "asking-lead",
    );
    if (active.length > 0) {
      return;
    }
    const queued = workers.filter((runtime) => runtime.lane.state === "queued");
    if (queued.length > 0) {
      return;
    }
    const failed = workers.some(
      (runtime) =>
        runtime.lane.state === "failed" ||
        runtime.lane.state === "blocked" ||
        runtime.lane.state === "stopped",
    );
    const lead = [...entry.lanes.values()].find((runtime) => runtime.task.lead);
    if (failed) {
      entry.fanout = { ...entry.fanout, status: "failed" };
      this.log(entry, "The run finished with tasks that did not complete.", null);
      await this.commit(entry, true);
      for (const unsubscribe of entry.unsubscribers.splice(0)) {
        unsubscribe();
      }
      return;
    }
    if (lead !== undefined) {
      this.updateLane(entry, lead.task.id, {
        state: "running",
        reason: "Integrating",
        finishedAt: null,
        handoff: null,
      });
    }
    entry.fanout = {
      ...entry.fanout,
      status: "integrating",
      run: {
        ...entry.fanout.run,
        integration: {
          ...emptyFanoutIntegration(),
          state: "merging",
          startedAt: this.now(),
        },
      },
    };
    this.log(entry, "Every task finished. The lead is integrating the branches.", null);
    await this.commit(entry, true);
    void this.integrate(entry);
  }
}
