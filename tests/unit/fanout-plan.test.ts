import { describe, expect, it } from "vitest";
import type { FanoutPlan, FanoutTask } from "../../src/shared/fanout-types";
import {
  MAX_TASKS,
  canRunConcurrently,
  scopeOverlaps,
  validateFanoutPlan,
} from "../../src/shared/fanout-plan";
import {
  addTask,
  answerQuestion,
  formatEstimate,
  mergeTasks,
  moveTask,
  planStats,
  removeTask,
  removeTaskAndDependants,
  splitTask,
  updateTask,
} from "../../src/renderer/fanout-plan";

let counter = 0;

function task(overrides: Partial<FanoutTask> = {}): FanoutTask {
  counter += 1;
  return {
    id: `task-${String(counter)}`,
    role: `W${String(counter)}`,
    title: `Task ${String(counter)}`,
    description: "",
    brief: "",
    scope: [],
    model: null,
    autonomy: "medium",
    dependsOn: [],
    estimate: "~5 min",
    doneWhen: "",
    edited: false,
    changed: false,
    lead: false,
    ...overrides,
  };
}

function lead(dependsOn: readonly string[] = []): FanoutTask {
  counter += 1;
  return task({
    id: `lead-${String(counter)}`,
    role: "LEAD",
    title: "Integrate and verify",
    dependsOn,
    lead: true,
    autonomy: "high",
  });
}

function plan(tasks: readonly FanoutTask[], overrides: Partial<FanoutPlan> = {}): FanoutPlan {
  return {
    draft: 1,
    summary: "A test plan.",
    targetBranch: "feat/test",
    maxParallel: 2,
    budgetTokens: null,
    tasks,
    questions: [],
    ...overrides,
  };
}

describe("validateFanoutPlan", () => {
  it("accepts a plan whose LEAD task is last", () => {
    const w1 = task({ scope: ["src/**"] });
    const result = validateFanoutPlan(plan([w1, lead([w1.id])]));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("requires exactly one LEAD task at the end", () => {
    const w1 = task();
    expect(validateFanoutPlan(plan([lead([w1.id]), w1])).errors).toContain(
      "The LEAD integration task must be last.",
    );
    expect(validateFanoutPlan(plan([w1])).errors).toContain(
      "The plan needs exactly one LEAD integration task.",
    );
  });

  it("names the two tasks in a dependency cycle", () => {
    const w1 = task({ role: "W1" });
    const w2 = task({ role: "W2" });
    const linkedOne = { ...w1, dependsOn: [w2.id] };
    const linkedTwo = { ...w2, dependsOn: [w1.id] };
    const result = validateFanoutPlan(plan([linkedOne, linkedTwo, lead([w1.id, w2.id])]));
    expect(result.errors).toContain("W1 and W2 depend on each other.");
  });

  it("warns when concurrent tasks have overlapping scopes", () => {
    const w1 = task({ scope: ["src/**"] });
    const w2 = task({ scope: ["src/lib/**"] });
    const result = validateFanoutPlan(plan([w1, w2, lead([w1.id, w2.id])]));
    expect(result.warnings.some((warning) => warning.includes("overlapping file scopes"))).toBe(
      true,
    );
  });

  it("does not warn about overlap when one task waits for the other", () => {
    const w1 = task({ scope: ["src/**"] });
    const w2 = task({ scope: ["src/lib/**"], dependsOn: [w1.id] });
    const result = validateFanoutPlan(plan([w1, w2, lead([w2.id])]));
    expect(result.warnings).toEqual([]);
  });

  it("warns above eight sub-agents", () => {
    const workers = Array.from({ length: MAX_TASKS + 1 }, () => task());
    const result = validateFanoutPlan(plan([...workers, lead(workers.map((entry) => entry.id))]));
    expect(result.warnings).toContain("More than eight sub-agents is costly to coordinate.");
  });
});

describe("scopeOverlaps and canRunConcurrently", () => {
  it("treats shared concrete prefixes as overlaps", () => {
    expect(scopeOverlaps(["apps/web/**"], ["apps/web/lib/**"])).toBe(true);
    expect(scopeOverlaps(["src/**"], ["tests/**"])).toBe(false);
    expect(scopeOverlaps(["**/*.ts"], ["src/app.ts"])).toBe(true);
  });

  it("only runs tasks together when neither depends on the other", () => {
    const first = task();
    const second = task();
    const chained = { ...second, dependsOn: [first.id] };
    expect(canRunConcurrently(plan([first, chained, lead([chained.id])]), first, chained)).toBe(
      false,
    );
    expect(canRunConcurrently(plan([first, second, lead([first.id, second.id])]), first, second)).toBe(
      true,
    );
  });
});

describe("fanout plan edits", () => {
  it("adds a blank task before the LEAD task and makes the lead wait for it", () => {
    const w1 = task();
    const next = addTask(plan([w1, lead([w1.id])]));
    expect(next.tasks.map((entry) => entry.role)).toEqual(["W1", "W2", "LEAD"]);
    const added = next.tasks[1];
    const last = next.tasks[2];
    expect(added?.edited).toBe(true);
    expect(last?.dependsOn).toContain(added?.id);
  });

  it("removes a task and re-plans its dependants", () => {
    const w1 = task();
    const w2 = task({ dependsOn: [w1.id] });
    const next = removeTask(plan([w1, w2, lead([w2.id])]), w1.id);
    expect(next.tasks.map((entry) => entry.role)).toEqual(["W1", "LEAD"]);
    expect(next.tasks[0]?.id).toBe(w2.id);
    expect(next.tasks[0]?.dependsOn).toEqual([]);
  });

  it("can remove a task together with every dependant", () => {
    const w1 = task();
    const w2 = task({ dependsOn: [w1.id] });
    const w3 = task({ dependsOn: [w2.id] });
    const w4 = task();
    const next = removeTaskAndDependants(
      plan([w1, w2, w3, w4, lead([w3.id, w4.id])]),
      w1.id,
    );
    expect(next.tasks.map((entry) => entry.id)).toEqual([w4.id, next.tasks[1]?.id]);
    expect(next.tasks[0]?.role).toBe("W1");
    expect(next.tasks[1]?.role).toBe("LEAD");
    expect(next.tasks[1]?.dependsOn).toEqual([w4.id]);
  });

  it("reorders display order and renumbers roles", () => {
    const w1 = task();
    const w2 = task();
    const w3 = task();
    const next = moveTask(plan([w1, w2, w3, lead()]), w3.id, -1);
    expect(next.tasks.map((entry) => entry.id)).toEqual([w1.id, w3.id, w2.id, next.tasks[3]?.id]);
    expect(next.tasks.map((entry) => entry.role)).toEqual(["W1", "W2", "W3", "LEAD"]);
  });

  it("splits a task and makes dependants wait for the second half", () => {
    const w1 = task({ title: "Build it", scope: ["src/**"] });
    const w2 = task({ dependsOn: [w1.id] });
    const next = splitTask(plan([w1, w2, lead([w1.id, w2.id])]), w1.id);
    expect(next.tasks.length).toBe(4);
    const partOne = next.tasks[0];
    const partTwo = next.tasks[1];
    const dependant = next.tasks[2];
    const last = next.tasks[3];
    expect(partOne?.id).toBe(w1.id);
    expect(partOne?.title).toBe("Build it (part 1)");
    expect(partTwo?.title).toBe("Build it (part 2)");
    expect(dependant?.dependsOn).toEqual([partTwo?.id]);
    expect(last?.dependsOn).toContain(partTwo?.id);
  });

  it("merges two selected tasks, unions their scopes, and remaps the lead", () => {
    const w1 = task({ title: "First", scope: ["src/a/**"] });
    const w2 = task();
    const w3 = task({ title: "Third", scope: ["src/b/**"] });
    const next = mergeTasks(plan([w1, w2, w3, lead([w3.id])]), w1.id, w3.id);
    expect(next.tasks.map((entry) => entry.id)).toEqual([w1.id, w2.id, next.tasks[2]?.id]);
    const merged = next.tasks[0];
    expect(merged?.title).toBe("First + Third");
    expect(merged?.scope).toEqual(["src/a/**", "src/b/**"]);
    expect(next.tasks[2]?.dependsOn).toEqual([w1.id]);
  });

  it("does not create a cycle when merging across a dependency chain", () => {
    const w1 = task();
    const w2 = task({ dependsOn: [w1.id] });
    const w3 = task({ dependsOn: [w2.id] });
    const next = mergeTasks(plan([w1, w2, w3, lead([w1.id, w2.id, w3.id])]), w1.id, w3.id);
    const merged = next.tasks.find((entry) => entry.id === w1.id);
    expect(merged?.dependsOn).toEqual([]);
    expect(validateFanoutPlan(next).errors).toEqual([]);
  });

  it("updates one task and marks it edited", () => {
    const w1 = task();
    const next = updateTask(plan([w1, lead([w1.id])]), w1.id, {
      title: "Hand-written",
      scope: ["src/**"],
    });
    expect(next.tasks[0]?.title).toBe("Hand-written");
    expect(next.tasks[0]?.scope).toEqual(["src/**"]);
    expect(next.tasks[0]?.edited).toBe(true);
  });
});

describe("questions and estimates", () => {
  it("records an answer and bumps the draft", () => {
    const next = answerQuestion(
      plan([task(), lead()], {
        questions: [
          {
            id: "q1",
            question: "Which approach?",
            options: [{ label: "A", recommended: true }],
            defaultAnswer: "A",
            answer: null,
          },
        ],
      }),
      "q1",
      "A",
    );
    expect(next.draft).toBe(2);
    expect(next.questions[0]?.answer).toBe("A");
    expect(next.questions[0]?.defaultAnswer).toBe("A");
  });

  it("ignores an empty answer", () => {
    const before = plan([task(), lead()]);
    expect(answerQuestion(before, "q1", "   ")).toBe(before);
  });

  it("accounts for parallelism and the lead task in the estimate", () => {
    const w1 = task({ estimate: "~10 min" });
    const w2 = task({ estimate: "~20 min" });
    const last = { ...lead([w1.id, w2.id]), estimate: "~6 min" };
    const stats = planStats(plan([w1, w2, last], { maxParallel: 2 }));
    expect(stats.subAgents).toBe(2);
    expect(stats.tasks).toBe(3);
    expect(stats.estimate).toBe("~21 min");
    expect(stats.unanswered).toBe(0);
  });

  it("formats estimates", () => {
    expect(formatEstimate(0)).toBe("est. unknown");
    expect(formatEstimate(45)).toBe("~45 min");
    expect(formatEstimate(120)).toBe("~2 h");
    expect(formatEstimate(135)).toBe("~2 h 15 min");
  });
});
