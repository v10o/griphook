import { describe, expect, it } from "vitest";
import { queueEntries, queueStep, turnReasoning } from "../../src/renderer/queue";

describe("queue strip view model", () => {
  it("keeps only user-visible prompts and marks user rows editable", () => {
    const entries = queueEntries([
      { id: "u1", type: "user", delivery: "queue", text: "  fix the test  ", createdAt: 1 },
      {
        id: "s1",
        type: "synthetic",
        delivery: "steer",
        text: "Summarize the diff",
        createdAt: 2,
      },
      { id: "c1", type: "compaction", delivery: "queue", text: "", createdAt: 3 },
      { id: "m1", type: "move", delivery: "queue", text: "", createdAt: 4 },
      { id: "u2", type: "user", delivery: "steer", text: "   ", createdAt: 5 },
    ]);

    expect(entries).toEqual([
      { id: "u1", text: "fix the test", delivery: "queue", editable: true },
      {
        id: "s1",
        text: "Summarize the diff",
        delivery: "steer",
        editable: false,
      },
    ]);
  });

  it("shows the active plan step and its 1-based count", () => {
    expect(
      queueStep(
        {
          updatedAt: 1,
          steps: [
            { content: "Inspect", status: "completed" },
            { content: "Make the change", status: "in_progress" },
            { content: "Run tests", status: "pending" },
          ],
        },
        false,
      ),
    ).toEqual({ text: "Make the change", count: "2 / 3" });
  });

  it("falls back to a working label before a plan exists", () => {
    expect(queueStep(null, false)).toEqual({ text: "Working", count: null });
    expect(queueStep(null, true)).toEqual({
      text: "Stopping after this step",
      count: null,
    });
  });

  it("reports completion when every plan step is done", () => {
    expect(
      queueStep(
        {
          updatedAt: 1,
          steps: [
            { content: "Inspect", status: "completed" },
            { content: "Ship", status: "completed" },
          ],
        },
        false,
      ),
    ).toEqual({ text: "Finishing up", count: "2 / 2" });
  });

  it("collects every reasoning block of the running turn, oldest first", () => {
    expect(
      turnReasoning([
        {
          id: "a0",
          role: "assistant",
          text: "",
          reasoning: "previous turn",
          tools: [],
          createdAt: 1,
        },
        {
          id: "u1",
          role: "user",
          text: "go",
          reasoning: "",
          tools: [],
          createdAt: 2,
        },
        {
          id: "a1",
          role: "assistant",
          text: "",
          reasoning: "first step",
          tools: [],
          createdAt: 3,
        },
        {
          id: "a2",
          role: "assistant",
          text: "",
          reasoning: "second step",
          tools: [],
          createdAt: 4,
        },
      ]),
    ).toBe("first step\n\nsecond step");
  });

  it("has no reasoning before the running turn produces any", () => {
    expect(
      turnReasoning([
        {
          id: "u1",
          role: "user",
          text: "go",
          reasoning: "",
          tools: [],
          createdAt: 1,
        },
      ]),
    ).toBe("");
  });
});
