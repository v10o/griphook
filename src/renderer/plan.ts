/**
 * Derives the agent's plan from `todowrite` tool runs.
 *
 * The engine exposes no dedicated plan event: the plan arrives as a tool call
 * whose input (or JSON output) lists steps with a status. This module is pure
 * so the checklist, progress segments and revision highlight can be tested
 * without the DOM.
 */
import type { EngineMessage, EngineToolRun } from "../shared/engine-types";

export type PlanStepStatus = "pending" | "in_progress" | "completed";

export interface PlanStep {
  readonly content: string;
  readonly status: PlanStepStatus;
}

export interface Plan {
  readonly steps: readonly PlanStep[];
  readonly updatedAt: number;
}

export interface PlanProgress {
  readonly done: number;
  readonly total: number;
  /** Zero-based index of the step the agent is on, or null when all are done. */
  readonly current: number | null;
  /** Human label, e.g. "2 of 5 in progress" or "5 of 5 done". */
  readonly label: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeStatus(value: unknown): PlanStepStatus | null {
  if (typeof value !== "string") {
    return null;
  }
  const status = value.toLowerCase().replace(/[^a-z]/gu, "");
  if (status === "completed" || status === "done") {
    return "completed";
  }
  if (status === "inprogress" || status === "active" || status === "current") {
    return "in_progress";
  }
  if (status === "pending" || status === "todo" || status === "open") {
    return "pending";
  }
  // Cancelled steps are dropped from the checklist entirely.
  return null;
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

function readSteps(value: unknown): readonly PlanStep[] | null {
  const list = stepList(value);
  if (list === null) {
    return null;
  }
  const steps: PlanStep[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) {
      continue;
    }
    const raw = [entry["content"], entry["title"], entry["text"], entry["step"]].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate.trim().length > 0,
    );
    if (raw === undefined) {
      continue;
    }
    const status = normalizeStatus(entry["status"]);
    if (status === null && typeof entry["status"] === "string") {
      continue;
    }
    steps.push({ content: raw.trim(), status: status ?? "pending" });
  }
  return steps.length > 0 ? steps : null;
}

/** True for the engine tool that carries the plan (`todowrite`, `todo_write`, …). */
export function isPlanTool(name: string): boolean {
  return name.toLowerCase().replace(/[^a-z]/gu, "") === "todowrite";
}

/** Steps carried by a single tool run: its input first, then its JSON output. */
export function planStepsFromTool(tool: EngineToolRun): readonly PlanStep[] | null {
  if (!isPlanTool(tool.tool)) {
    return null;
  }
  return readSteps(tool.input) ?? readSteps(tool.output);
}

/** The most recent plan in a transcript, or null when the agent made none. */
export function latestPlan(messages: readonly EngineMessage[]): Plan | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined) {
      continue;
    }
    for (let toolIndex = message.tools.length - 1; toolIndex >= 0; toolIndex -= 1) {
      const tool = message.tools[toolIndex];
      if (tool === undefined) {
        continue;
      }
      const steps = planStepsFromTool(tool);
      if (steps !== null) {
        return { steps, updatedAt: tool.endedAt ?? tool.startedAt ?? message.createdAt };
      }
    }
  }
  return null;
}

export function planProgress(steps: readonly PlanStep[]): PlanProgress {
  const done = steps.filter((step) => step.status === "completed").length;
  const total = steps.length;
  const active = steps.findIndex((step) => step.status === "in_progress");
  const current = active === -1 ? steps.findIndex((step) => step.status === "pending") : active;
  if (current === -1) {
    return { done, total, current: null, label: `${String(total)} of ${String(total)} done` };
  }
  const word = steps[current]?.status === "in_progress" ? "in progress" : "next";
  return {
    done,
    total,
    current,
    label: `${String(current + 1)} of ${String(total)} ${word}`,
  };
}

/** Stable identity for a plan that ignores timestamps and tool ids. */
export function planSignature(plan: Plan | null): string {
  if (plan === null) {
    return "";
  }
  return JSON.stringify(plan.steps.map((step) => [step.content, step.status]));
}

/** Indexes whose step text or status changed between two plans. */
export function changedPlanSteps(
  previous: readonly PlanStep[],
  next: readonly PlanStep[],
): readonly number[] {
  const changed: number[] = [];
  const length = Math.max(previous.length, next.length);
  for (let index = 0; index < length; index += 1) {
    const before = previous[index];
    const after = next[index];
    if (before === undefined || after === undefined) {
      changed.push(index);
    } else if (before.content !== after.content || before.status !== after.status) {
      changed.push(index);
    }
  }
  return changed;
}
