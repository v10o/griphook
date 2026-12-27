import { describe, expect, it } from "vitest";
import type { EngineMessage, EngineToolRun } from "../../src/shared/engine-types";
import {
  changedPlanSteps,
  isPlanTool,
  latestPlan,
  planProgress,
  planSignature,
  planStepsFromTool,
} from "../../src/renderer/plan";

function tool(overrides: Partial<EngineToolRun> & Pick<EngineToolRun, "tool">): EngineToolRun {
  return {
    toolCallId: "tool-1",
    input: {},
    status: "ok",
    output: null,
    error: null,
    ...overrides,
  };
}

function message(tools: readonly EngineToolRun[], createdAt = 1_000): EngineMessage {
  return {
    id: `message-${String(createdAt)}`,
    role: "assistant",
    text: "",
    reasoning: "",
    tools,
    createdAt,
  };
}

describe("plan derivation", () => {
  it("recognises the plan tool by name", () => {
    expect(isPlanTool("todowrite")).toBe(true);
    expect(isPlanTool("todo_write")).toBe(true);
    expect(isPlanTool("TodoWrite")).toBe(true);
    expect(isPlanTool("read")).toBe(false);
  });

  it("reads steps from the tool input", () => {
    const steps = planStepsFromTool(
      tool({
        tool: "todowrite",
        input: {
          todos: [
            { content: "Read the router", status: "completed" },
            { content: "Add the route", status: "in_progress" },
            { content: "Run tests" },
          ],
        },
      }),
    );
    expect(steps).toEqual([
      { content: "Read the router", status: "completed" },
      { content: "Add the route", status: "in_progress" },
      { content: "Run tests", status: "pending" },
    ]);
  });

  it("falls back to JSON output and drops cancelled steps", () => {
    const steps = planStepsFromTool(
      tool({
        tool: "todowrite",
        input: null,
        output: JSON.stringify([
          { title: "Draft", status: "done" },
          { title: "Drop this", status: "cancelled" },
          { title: "Ship", status: "pending" },
        ]),
      }),
    );
    expect(steps).toEqual([
      { content: "Draft", status: "completed" },
      { content: "Ship", status: "pending" },
    ]);
  });

  it("ignores non-plan tools and malformed payloads", () => {
    expect(planStepsFromTool(tool({ tool: "read", input: { todos: [] } }))).toBeNull();
    expect(planStepsFromTool(tool({ tool: "todowrite", input: { todos: [] } }))).toBeNull();
    expect(planStepsFromTool(tool({ tool: "todowrite", output: "not json" }))).toBeNull();
  });

  it("uses the latest plan in the transcript", () => {
    const messages = [
      message([tool({ tool: "todowrite", input: { todos: [{ content: "Old", status: "pending" }] } })]),
      message(
        [tool({ tool: "todowrite", input: { todos: [{ content: "New", status: "in_progress" }] } })],
        2_000,
      ),
      message([tool({ tool: "shell", input: { command: "ls" } })], 3_000),
    ];
    expect(latestPlan(messages)?.steps).toEqual([{ content: "New", status: "in_progress" }]);
    expect(latestPlan([])).toBeNull();
  });

  it("reports position, done count and label", () => {
    expect(
      planProgress([
        { content: "one", status: "completed" },
        { content: "two", status: "in_progress" },
        { content: "three", status: "pending" },
      ]),
    ).toMatchObject({ done: 1, total: 3, current: 1, label: "2 of 3 in progress" });
    expect(
      planProgress([
        { content: "one", status: "completed" },
        { content: "two", status: "pending" },
      ]),
    ).toMatchObject({ done: 1, total: 2, current: 1, label: "2 of 2 next" });
    expect(
      planProgress([
        { content: "one", status: "completed" },
        { content: "two", status: "completed" },
      ]),
    ).toMatchObject({ done: 2, total: 2, current: null, label: "2 of 2 done" });
  });

  it("detects revisions by content and status", () => {
    const previous = [
      { content: "Read", status: "completed" as const },
      { content: "Edit", status: "in_progress" as const },
    ];
    const next = [
      { content: "Read", status: "completed" as const },
      { content: "Edit two files", status: "in_progress" as const },
      { content: "Test", status: "pending" as const },
    ];
    expect(changedPlanSteps(previous, next)).toEqual([1, 2]);
    expect(changedPlanSteps(previous, previous)).toEqual([]);
    expect(planSignature({ steps: previous, updatedAt: 1 })).toBe(
      planSignature({ steps: previous, updatedAt: 99 }),
    );
  });
});
