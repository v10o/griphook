/**
 * Pure helpers for the Fanout run board. Sub-agent plans arrive as `todowrite`
 * tool calls; the board derives checklists, dependency blockers and scope
 * conflicts without depending on Solid or Electron.
 */
import { canRunConcurrently, scopeOverlaps } from "./fanout-plan";
import type {
  FanoutLane,
  FanoutLaneStep,
  FanoutPlan,
  FanoutRun,
  FanoutStepStatus,
  FanoutTask,
} from "./fanout-types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeStepStatus(
  value: unknown,
  current: boolean,
): FanoutStepStatus | null {
  if (current) {
    return "current";
  }
  if (typeof value !== "string") {
    return null;
  }
  const status = value.toLowerCase().replace(/[^a-z]/gu, "");
  if (status === "completed" || status === "done") {
    return "done";
  }
  if (status === "inprogress" || status === "active" || status === "current") {
    return "current";
  }
  if (status === "pending" || status === "todo" || status === "open") {
    return "pending";
  }
  if (status === "cancelled" || status === "canceled") {
    return null;
  }
  return "pending";
}

function stepList(value: unknown): readonly unknown[] | null {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("[") && !text.startsWith("{")) {
      return null;
    }
    try {
      return stepList(JSON.parse(text) as unknown);
    } catch {
      return null;
    }
  }
  if (isRecord(value)) {
    for (const key of ["todos", "items", "plan", "steps"]) {
      if (Array.isArray(value[key])) {
        return value[key];
      }
    }
    return null;
  }
  return Array.isArray(value) ? value : null;
}

/** Read the checklist carried by a todowrite tool call or its JSON output. */
export function parseTodoSteps(value: unknown): readonly FanoutLaneStep[] | null {
  const list = stepList(value);
  if (list === null) {
    return null;
  }
  const steps: FanoutLaneStep[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) {
      continue;
    }
    const content = [entry["content"], entry["title"], entry["text"], entry["step"]].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0,
    );
    if (content === undefined) {
      continue;
    }
    const status = normalizeStepStatus(entry["status"], entry["current"] === true);
    if (status === null) {
      continue;
    }
    steps.push({ content: content.trim(), status, changed: false });
  }
  return steps;
}

/** Mark steps that a later revision added or changed; unchanged steps keep their flag. */
export function mergeSteps(
  previous: readonly FanoutLaneStep[],
  next: readonly FanoutLaneStep[],
): readonly FanoutLaneStep[] {
  if (previous.length === 0) {
    return next.map((step) => ({ ...step, changed: false }));
  }
  return next.map((step, index) => {
    const old = previous[index];
    const changed =
      old === undefined || old.content !== step.content || old.status !== step.status;
    return { ...step, changed: changed || old?.changed === true };
  });
}

export function isTodoTool(tool: string): boolean {
  return tool.toLowerCase().replace(/[^a-z]/gu, "") === "todowrite";
}

const TOOL_TAGS: Readonly<Record<string, string>> = {
  edit: "EDIT",
  write: "WRITE",
  multiedit: "EDIT",
  read: "READ",
  shell: "SHELL",
  bash: "SHELL",
  grep: "GREP",
  glob: "GLOB",
  list: "LIST",
  task: "TASK",
  webfetch: "FETCH",
  todowrite: "PLAN",
};

export function toolTag(tool: string): string {
  const key = tool.toLowerCase().replace(/[^a-z]/gu, "");
  return TOOL_TAGS[key] ?? tool.toUpperCase().slice(0, 12);
}

const TARGET_KEYS = [
  "filePath",
  "file_path",
  "path",
  "file",
  "command",
  "pattern",
  "query",
  "description",
  "target",
  "url",
] as const;

/** A short target for the "now" box, e.g. apps/web/lib/foo.ts or `pnpm test`. */
export function toolTarget(input: unknown): string {
  if (typeof input === "string") {
    return input.trim().slice(0, 120);
  }
  if (isRecord(input)) {
    for (const key of TARGET_KEYS) {
      const value = input[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value.trim().slice(0, 120);
      }
    }
  }
  if (input === undefined || input === null) {
    return "";
  }
  try {
    return JSON.stringify(input).slice(0, 120);
  } catch {
    return "";
  }
}

/** File-like tokens in a sentence, used for clickable feed paths. */
export function extractPaths(text: string): readonly string[] {
  const withoutUrls = text.replace(/https?:\/\/\S+/giu, " ");
  const matches = withoutUrls.match(/[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)+/gu) ?? [];
  const paths = matches
    .filter((match) => !/^https?:/iu.test(match) && match.includes("/"))
    .map((match) => match.replace(/[),.;:]+$/u, ""))
    .filter((match) => match.length > 2);
  return [...new Set(paths)].slice(0, 4);
}

/** Changed files that fall outside the task's approved globs. */
export function filesOutsideScope(
  scope: readonly string[],
  files: readonly string[],
): readonly string[] {
  if (scope.length === 0) {
    return [];
  }
  return files.filter((file) => !scopeOverlaps(scope, [file]));
}

/**
 * Paths from `git status --porcelain` v1 output. The two status columns sit
 * before the first space, so the line must not be trimmed before slicing —
 * doing that eats the first character of a path such as "package.json".
 */
export function porcelainPaths(output: string): readonly string[] {
  const paths: string[] = [];
  for (const line of output.split("\n")) {
    if (line.length < 4) {
      continue;
    }
    const entry = line.slice(3).trim();
    if (entry.length === 0) {
      continue;
    }
    const arrow = entry.indexOf(" -> ");
    const path = (arrow >= 0 ? entry.slice(arrow + 4) : entry).trim();
    const unquoted =
      path.length > 1 && path.startsWith('"') && path.endsWith('"')
        ? path.slice(1, -1)
        : path;
    if (unquoted.length > 0) {
      paths.push(unquoted);
    }
  }
  return paths;
}

export function laneById(run: FanoutRun, taskId: string): FanoutLane | undefined {
  return run.lanes.find((lane) => lane.taskId === taskId);
}

export interface DependencyBlockers {
  readonly waitingOn: readonly FanoutTask[];
  readonly failed: readonly FanoutTask[];
  readonly active: readonly FanoutTask[];
}

/** Why a task cannot start because of its dependencies. */
export function dependencyBlockers(
  plan: FanoutPlan,
  run: FanoutRun,
  task: FanoutTask,
): DependencyBlockers {
  const waitingOn: FanoutTask[] = [];
  const failed: FanoutTask[] = [];
  const active: FanoutTask[] = [];
  for (const dependencyId of task.dependsOn) {
    const dependency = plan.tasks.find((entry) => entry.id === dependencyId);
    if (dependency === undefined) {
      continue;
    }
    const lane = laneById(run, dependencyId);
    if (lane?.state === "done" || lane?.state === "skipped") {
      continue;
    }
    if (lane?.state === "failed" || lane?.state === "blocked" || lane?.state === "stopped") {
      failed.push(dependency);
    } else if (lane?.state === "running" || lane?.state === "needs-you") {
      active.push(dependency);
    } else {
      waitingOn.push(dependency);
    }
  }
  return { waitingOn, failed, active };
}

export function dependencyReason(blockers: DependencyBlockers): string | null {
  if (blockers.failed.length > 0) {
    return `Blocked: ${blockers.failed.map((task) => task.role).join(", ")} failed`;
  }
  const waiting = [...blockers.active, ...blockers.waitingOn].map((task) => task.role);
  return waiting.length === 0 ? null : `Waiting on ${waiting.join(", ")}`;
}

/** A running task whose scope overlaps this one and can run concurrently. */
export function scopeConflict(
  plan: FanoutPlan,
  run: FanoutRun,
  task: FanoutTask,
): FanoutLane | null {
  if (task.lead || task.scope.length === 0) {
    return null;
  }
  for (const lane of run.lanes) {
    if (lane.state !== "running" && lane.state !== "needs-you") {
      continue;
    }
    if (lane.taskId === task.id) {
      continue;
    }
    const other = plan.tasks.find((entry) => entry.id === lane.taskId);
    if (other === undefined || other.lead || other.scope.length === 0) {
      continue;
    }
    if (!canRunConcurrently(plan, task, other)) {
      continue;
    }
    if (scopeOverlaps(task.scope, other.scope)) {
      return lane;
    }
  }
  return null;
}

export interface LaneCounts {
  readonly total: number;
  readonly done: number;
  readonly running: number;
  readonly needsYou: number;
  readonly failed: number;
  readonly queued: number;
}

export function laneCounts(run: FanoutRun): LaneCounts {
  let done = 0;
  let running = 0;
  let needsYou = 0;
  let failed = 0;
  let queued = 0;
  for (const lane of run.lanes) {
    if (lane.state === "done" || lane.state === "skipped") {
      done += 1;
    } else if (lane.state === "running") {
      running += 1;
    } else if (lane.state === "needs-you") {
      needsYou += 1;
    } else if (lane.state === "failed" || lane.state === "blocked" || lane.state === "stopped") {
      failed += 1;
    } else {
      queued += 1;
    }
  }
  return { total: run.lanes.length, done, running, needsYou, failed, queued };
}

/** Compact status words shared by the lane and the dependency map. */
export function laneStateLabel(lane: FanoutLane): string {
  switch (lane.state) {
    case "running": {
      const current = lane.steps.findIndex((step) => step.status === "current");
      if (current >= 0 && lane.steps.length > 0) {
        return `Running · step ${String(current + 1)} of ${String(lane.steps.length)}`;
      }
      return "Running";
    }
    case "needs-you":
      return "Waiting for you";
    case "asking-lead":
      return "Asking lead";
    case "done":
      return "Done";
    case "skipped":
      return "Skipped";
    case "paused":
      return "Paused";
    case "failed":
      return "Failed";
    case "stopped":
      return "Stopped";
    case "blocked":
      return lane.reason ?? "Blocked";
    default:
      return lane.reason ?? "Queued";
  }
}

/** Map short state words, used by the rail tree and the dependency map. */
export function laneShortState(lane: FanoutLane): string {
  switch (lane.state) {
    case "running":
      return "Run";
    case "needs-you":
      return "Ask";
    case "done":
      return "Done";
    case "skipped":
      return "Skip";
    case "paused":
      return "Pause";
    case "failed":
      return "Fail";
    case "stopped":
      return "Stop";
    case "blocked":
      return "Wait";
    default:
      return "Wait";
  }
}
