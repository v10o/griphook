import { describe, expect, it } from "vitest";
import {
  FANOUT_PLAN_MARKER,
  buildPlanningPrompt,
  fakeLeadPlanText,
  planFromLead,
  planFromParsed,
} from "../../src/main/fanout/plan";

describe("lead plan parsing", () => {
  it("parses the fenced JSON plan and appends the protected LEAD task", () => {
    const parsed = planFromLead(fakeLeadPlanText(), "Add a farewell helper");
    expect(parsed.targetBranch).toBe("feat/fanout-plan");
    expect(parsed.maxParallel).toBe(2);
    expect(parsed.questions).toHaveLength(2);
    expect(parsed.tasks.map((task) => task.role)).toEqual(["W1", "W2", "W3", "LEAD"]);
    const last = parsed.tasks[parsed.tasks.length - 1];
    expect(last?.lead).toBe(true);
    expect(last?.dependsOn).toEqual(parsed.tasks.slice(0, 3).map((task) => task.id));
  });

  it("accepts prose around a JSON object and normalises missing fields", () => {
    const parsed = planFromLead(
      `Here is the plan:\n${JSON.stringify({
        tasks: [{ key: "W1", title: "Only task", scope: ["src/**"] }],
        questions: [{ question: "Pick one?", options: ["A", "B"], default: "B" }],
      })}`,
      "A goal",
    );
    expect(parsed.targetBranch).toBe("feat/a-goal");
    expect(parsed.maxParallel).toBe(3);
    expect(parsed.tasks[0]?.autonomy).toBe("medium");
    expect(parsed.questions[0]?.defaultAnswer).toBe("B");
    expect(parsed.tasks[1]?.lead).toBe(true);
  });

  it("rejects a response without a JSON object", () => {
    expect(() => planFromLead("I could not inspect the repo.", "A goal")).toThrow(
      "the lead did not return a JSON object",
    );
  });

  it("builds a marked prompt that carries conversation context", () => {
    const prompt = buildPlanningPrompt(
      "Continue the change",
      "/tmp/demo",
      "user: Explain the helper\nassistant: It returns a greeting.",
    );
    expect(prompt.startsWith(FANOUT_PLAN_MARKER)).toBe(true);
    expect(prompt).toContain("/tmp/demo");
    expect(prompt).toContain("Treat it as context");
    expect(prompt).toContain("user: Explain the helper");
  });

  it("turns a parsed lead plan into a plan the renderer can hold", () => {
    const plan = planFromParsed(
      planFromLead(
        JSON.stringify({
          summary: "Do the work.",
          targetBranch: "feat/work",
          maxParallel: 4,
          questions: [],
          tasks: [{ key: "W1", title: "Work", scope: ["src/**"] }],
        }),
        "goal",
      ),
    );
    expect(plan.draft).toBe(1);
    expect(plan.summary).toBe("Do the work.");
    expect(plan.targetBranch).toBe("feat/work");
    expect(plan.maxParallel).toBe(4);
    expect(plan.tasks).toHaveLength(2);
  });
});
