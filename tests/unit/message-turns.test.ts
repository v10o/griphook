import { describe, expect, it } from "vitest";
import type { EngineToolRun } from "../../src/shared/engine-types";
import type { DisplayMessage } from "../../src/renderer/session-stream";
import { assistantTurnInfo } from "../../src/renderer/message-turns";

function tool(id: string): EngineToolRun {
  return {
    toolCallId: id,
    tool: "read",
    input: { path: `${id}.ts` },
    status: "ok",
    output: null,
    error: null,
  };
}

function message(
  id: string,
  role: "user" | "assistant",
  reasoning = "",
  text = "",
  tools: readonly EngineToolRun[] = [],
): DisplayMessage {
  return { id, role, text, reasoning, tools, createdAt: 1 };
}

describe("assistant turn folding", () => {
  it("uses one heading, one reasoning block, and one tool card for a turn", () => {
    const info = assistantTurnInfo([
      message("u1", "user", "", "do it"),
      message("a1", "assistant", "first thought", "working", [tool("t1")]),
      message("a2", "assistant", "second thought", "", [tool("t2")]),
      message("a3", "assistant", "third thought", "", [tool("t3")]),
    ]);
    expect(info.headings.get("a1")).toBe(true);
    expect(info.headings.get("a2")).toBe(false);
    expect(info.headings.get("a3")).toBe(false);
    expect(info.reasoning.get("a1")).toBe("first thought\n\nsecond thought\n\nthird thought");
    expect(info.hideReasoning.has("a2")).toBe(true);
    expect(info.hideReasoning.has("a3")).toBe(true);
    expect(info.hideReasoning.has("a1")).toBe(false);
    expect(info.tools.get("a1")?.map((entry) => entry.toolCallId)).toEqual([
      "t1",
      "t2",
      "t3",
    ]);
    expect(info.hideTools.has("a2")).toBe(true);
    expect(info.hideTools.has("a3")).toBe(true);
  });

  it("keeps separate turns after a user message and leaves single steps alone", () => {
    const info = assistantTurnInfo([
      message("a1", "assistant", "one"),
      message("u1", "user"),
      message("a2", "assistant", "two"),
    ]);
    expect(info.headings.get("a1")).toBe(true);
    expect(info.headings.get("a2")).toBe(true);
    expect(info.reasoning.size).toBe(0);
    expect(info.hideReasoning.size).toBe(0);
  });

  it("hides later headings even when the steps have no reasoning", () => {
    const info = assistantTurnInfo([
      message("u1", "user"),
      message("a1", "assistant"),
      message("a2", "assistant"),
    ]);
    expect(info.headings.get("a2")).toBe(false);
    expect(info.reasoning.size).toBe(0);
    expect(info.hideReasoning.size).toBe(0);
  });
});
