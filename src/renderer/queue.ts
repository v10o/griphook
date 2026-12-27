/**
 * View model for the L-305 queue strip: which inbox items are user prompts,
 * and which plan step the running turn is on. Pure so it can be tested
 * without the DOM or the engine.
 */
import type { EngineInboxItem, EngineMessage } from "../shared/engine-types";
import { planProgress } from "./plan";
import type { Plan } from "./plan";

export interface QueueEntry {
  readonly id: string;
  readonly text: string;
  readonly delivery: "steer" | "queue";
  /** Only user prompts can be rewritten; synthetic prompts cannot. */
  readonly editable: boolean;
}

export interface QueueStep {
  readonly text: string;
  /** `n / N`, or null before the engine publishes a plan. */
  readonly count: string | null;
}

/** User-visible prompts waiting behind the running turn. */
export function queueEntries(items: readonly EngineInboxItem[]): readonly QueueEntry[] {
  const entries: QueueEntry[] = [];
  for (const item of items) {
    const text = item.text.trim();
    if (text.length === 0 || (item.type !== "user" && item.type !== "synthetic")) {
      continue;
    }
    entries.push({
      id: item.id,
      text,
      delivery: item.delivery,
      editable: item.type === "user",
    });
  }
  return entries;
}

/** The plan step shown above the composer while a turn is in flight. */
export function queueStep(plan: Plan | null, stopping: boolean): QueueStep {
  if (plan === null || plan.steps.length === 0) {
    return { text: stopping ? "Stopping after this step" : "Working", count: null };
  }
  const progress = planProgress(plan.steps);
  if (progress.current === null) {
    return {
      text: stopping ? "Stopping after this step" : "Finishing up",
      count: `${String(progress.total)} / ${String(progress.total)}`,
    };
  }
  const step = plan.steps[progress.current];
  return {
    text: step?.content ?? (stopping ? "Stopping after this step" : "Working"),
    count: `${String(progress.current + 1)} / ${String(progress.total)}`,
  };
}

/**
 * Every reasoning block of the running turn, oldest first. The turn starts
 * after the last user message; the engine reports one assistant message per
 * tool step, so all of their reasoning belongs in the expandable panel above
 * the composer.
 */
export function turnReasoning(messages: readonly EngineMessage[]): string {
  const parts: string[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined) {
      continue;
    }
    if (message.role === "user") {
      break;
    }
    const text = message.reasoning.trim();
    if (text.length > 0) {
      parts.unshift(text);
    }
  }
  return parts.join("\n\n");
}
