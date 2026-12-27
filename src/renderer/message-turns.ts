import type { DisplayMessage } from "./session-stream";

type ToolRun = DisplayMessage["tools"][number];

export interface AssistantTurnInfo {
  /** True on the first assistant message of a turn; later steps hide the heading. */
  readonly headings: ReadonlyMap<string, boolean>;
  /** Combined reasoning for a multi-step turn, keyed by its first message. */
  readonly reasoning: ReadonlyMap<string, string>;
  /** Later messages whose per-step reasoning is folded into the turn's block. */
  readonly hideReasoning: ReadonlySet<string>;
  /** Combined tool calls for a multi-step turn, keyed by its first message. */
  readonly tools: ReadonlyMap<string, readonly ToolRun[]>;
  /** Later messages whose tools are folded into the turn's activity card. */
  readonly hideTools: ReadonlySet<string>;
}

/**
 * The engine reports one assistant message per tool step. This folds a run of
 * consecutive assistant messages into one visual turn: a single heading, and
 * one reasoning block assembled from every step.
 */
export function assistantTurnInfo(
  messages: readonly DisplayMessage[],
): AssistantTurnInfo {
  const headings = new Map<string, boolean>();
  const reasoning = new Map<string, string>();
  const hideReasoning = new Set<string>();
  const tools = new Map<string, readonly ToolRun[]>();
  const hideTools = new Set<string>();
  let run: DisplayMessage[] = [];

  const flush = (): void => {
    if (run.length === 0) {
      return;
    }
    const first = run[0];
    if (first === undefined) {
      run = [];
      return;
    }
    headings.set(first.id, true);
    if (run.length > 1) {
      const combined = run
        .map((message) => message.reasoning.trim())
        .filter((text) => text.length > 0)
        .join("\n\n");
      if (combined.length > 0) {
        reasoning.set(first.id, combined);
        for (const message of run.slice(1)) {
          hideReasoning.add(message.id);
        }
      }
      const combinedTools = run.flatMap((message) => message.tools);
      if (combinedTools.length > 0) {
        tools.set(first.id, combinedTools);
        for (const message of run.slice(1)) {
          hideTools.add(message.id);
        }
      }
      for (const message of run.slice(1)) {
        headings.set(message.id, false);
      }
    }
    run = [];
  };

  for (const message of messages) {
    if (message.role === "assistant") {
      run.push(message);
    } else {
      flush();
    }
  }
  flush();
  return { headings, reasoning, hideReasoning, tools, hideTools };
}
