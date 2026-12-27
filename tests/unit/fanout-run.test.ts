import { describe, expect, it } from "vitest";
import type {
  FanoutLane,
  FanoutLaneStep,
  FanoutPlan,
  FanoutRun,
  FanoutTask,
} from "../../src/shared/fanout-types";
import { emptyFanoutRun } from "../../src/shared/fanout-types";
import {
  dependencyBlockers,
  dependencyReason,
  extractPaths,
  filesOutsideScope,
  laneCounts,
  laneShortState,
  laneStateLabel,
  mergeSteps,
  parseTodoSteps,
  porcelainPaths,
  scopeConflict,
  toolTag,
  toolTarget,
} from "../../src/shared/fanout-run";

function task(overrides: Partial<FanoutTask> = {}): FanoutTask {
  return {
    id: "w1",
    role: "W1",
    title: "First task",
    description: "",
    brief: "",
    scope: ["src/**"],
    model: null,
    autonomy: "medium",
    dependsOn: [],
    estimate: "~8 min",
    doneWhen: "",
    edited: false,
    changed: false,
    lead: false,
    ...overrides,
  };
}

function lane(taskId: string, overrides: Partial<FanoutLane> = {}): FanoutLane {
  return {
    taskId,
    role: taskId.toUpperCase(),
    title: taskId,
    branch: `fo/${taskId}`,
    directory: `/tmp/${taskId}`,
    state: "queued",
    reason: null,
    steps: [],
    now: null,
    question: null,
    handoff: null,
    model: null,
    tokens: 0,
    additions: 0,
    deletions: 0,
    error: null,
    startedAt: null,
    finishedAt: null,
    sessionId: null,
    startEarly: false,
    attempts: 1,
    autonomy: "medium",
    handoffData: null,
    returnedReason: null,
    activity: null,
    lastEventAt: null,
    ...overrides,
  };
}

function run(lanes: readonly FanoutLane[]): FanoutRun {
  return { ...emptyFanoutRun(), lanes };
}

function plan(tasks: readonly FanoutTask[]): FanoutPlan {
  return {
    draft: 1,
    summary: "",
    targetBranch: "feat/test",
    maxParallel: 2,
    budgetTokens: null,
    tasks,
    questions: [],
  };
}

describe("step parsing", () => {
  it("reads todos from tool input and a JSON string", () => {
    expect(
      parseTodoSteps({
        todos: [
          { content: "Inspect", status: "completed" },
          { content: "Edit", status: "in_progress" },
          { content: "Test", status: "pending" },
        ],
      }),
    ).toEqual<FanoutLaneStep[]>([
      { content: "Inspect", status: "done", changed: false },
      { content: "Edit", status: "current", changed: false },
      { content: "Test", status: "pending", changed: false },
    ]);
    expect(
      parseTodoSteps(
        JSON.stringify([{ title: "Only", status: "completed" }, { content: "Gone", status: "cancelled" }]),
      ),
    ).toEqual([{ content: "Only", status: "done", changed: false }]);
  });

  it("returns null for non-todo payloads", () => {
    expect(parseTodoSteps({ filePath: "src/a.ts" })).toBeNull();
    expect(parseTodoSteps("rm -rf /")).toBeNull();
  });

  it("marks added or changed steps on a revision", () => {
    const previous = parseTodoSteps({
      todos: [
        { content: "Inspect", status: "completed" },
        { content: "Edit", status: "in_progress" },
      ],
    }) as readonly FanoutLaneStep[];
    const next = parseTodoSteps({
      todos: [
        { content: "Inspect", status: "completed" },
        { content: "Edit the parser", status: "in_progress" },
        { content: "Test", status: "pending" },
      ],
    }) as readonly FanoutLaneStep[];
    expect(mergeSteps(previous, next).map((step) => step.changed)).toEqual([
      false,
      true,
      true,
    ]);
  });
});

describe("tool labels", () => {
  it("maps tool names to short tags", () => {
    expect(toolTag("edit")).toBe("EDIT");
    expect(toolTag("write")).toBe("WRITE");
    expect(toolTag("shell")).toBe("SHELL");
    expect(toolTag("todowrite")).toBe("PLAN");
  });

  it("finds the useful target in a tool input", () => {
    expect(toolTarget({ filePath: "src/lib/a.ts" })).toBe("src/lib/a.ts");
    expect(toolTarget({ command: "pnpm test" })).toBe("pnpm test");
    expect(toolTarget({ pattern: "fanout" })).toBe("fanout");
    expect(toolTarget(undefined)).toBe("");
  });

  it("flags changed files outside a task scope", () => {
    expect(filesOutsideScope(["src/**"], ["src/app.ts", "README.md", "tests/app.test.ts"])).toEqual([
      "README.md",
      "tests/app.test.ts",
    ]);
    expect(filesOutsideScope([], ["anything.ts"])).toEqual([]);
  });

  it("parses porcelain paths without eating the first character", () => {
    expect(porcelainPaths("?? package.json")).toEqual(["package.json"]);
    // A modified file starts with two status columns; trimming the line first
    // used to turn " M package.json" into "ackage.json".
    expect(porcelainPaths(" M package.json")).toEqual(["package.json"]);
    expect(porcelainPaths("M  src/app.ts\n?? tests/new.test.ts")).toEqual([
      "src/app.ts",
      "tests/new.test.ts",
    ]);
    expect(porcelainPaths("R  src/old.ts -> src/new.ts")).toEqual(["src/new.ts"]);
    expect(porcelainPaths('?? "src/with space.ts"')).toEqual(["src/with space.ts"]);
    expect(porcelainPaths("")).toEqual([]);
  });

  it("extracts file paths but not bare file names", () => {
    expect(extractPaths("Edited src/app.ts and tests/app.test.ts; README.md")).toEqual([
      "src/app.ts",
      "tests/app.test.ts",
    ]);
    expect(extractPaths("https://example.com/docs/page")).toEqual([]);
  });
});

describe("dependency and scope scheduling", () => {
  it("labels a dependency that is running or finished", () => {
    const first = task();
    const second = task({
      id: "w2",
      role: "W2",
      dependsOn: ["w1"],
      scope: ["tests/**"],
    });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const currentPlan = plan([first, second, lead]);
    const running = run([lane("w1", { state: "running" }), lane("w2"), lane("lead")]);
    const blockers = dependencyBlockers(currentPlan, running, second);
    expect(blockers.active.map((entry) => entry.role)).toEqual(["W1"]);
    expect(dependencyReason(blockers)).toBe("Waiting on W1");

    const done = run([lane("w1", { state: "done" }), lane("w2"), lane("lead")]);
    expect(dependencyReason(dependencyBlockers(currentPlan, done, second))).toBeNull();

    const failed = run([lane("w1", { state: "failed" }), lane("w2"), lane("lead")]);
    expect(dependencyReason(dependencyBlockers(currentPlan, failed, second))).toBe(
      "Blocked: W1 failed",
    );
  });

  it("serialises independent tasks whose file scopes overlap", () => {
    const first = task();
    const second = task({ id: "w2", role: "W2", scope: ["src/lib/**"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const currentPlan = plan([first, second, lead]);
    const running = run([lane("w1", { state: "running" }), lane("w2"), lane("lead")]);
    expect(scopeConflict(currentPlan, running, second)?.taskId).toBe("w1");

    const dependent = { ...second, dependsOn: ["w1"] };
    const chainedPlan = plan([first, dependent, lead]);
    expect(
      scopeConflict(
        chainedPlan,
        run([lane("w1", { state: "running" }), lane("w2", { state: "queued" }), lane("lead")]),
        dependent,
      ),
    ).toBeNull();
  });
});

describe("lane summaries", () => {
  it("counts states and labels steps", () => {
    const steps: FanoutLaneStep[] = [
      { content: "One", status: "done", changed: false },
      { content: "Two", status: "current", changed: false },
      { content: "Three", status: "pending", changed: false },
    ];
    const lanes = [
      lane("w1", { state: "running", steps }),
      lane("w2", { state: "needs-you" }),
      lane("w3", { state: "done" }),
      lane("lead", { state: "queued" }),
    ];
    expect(laneCounts(run(lanes))).toEqual({
      total: 4,
      done: 1,
      running: 1,
      needsYou: 1,
      failed: 0,
      queued: 1,
    });
    expect(laneStateLabel(lanes[0] as FanoutLane)).toBe("Running · step 2 of 3");
    expect(laneStateLabel(lanes[1] as FanoutLane)).toBe("Waiting for you");
    expect(laneShortState(lanes[1] as FanoutLane)).toBe("Ask");
    expect(laneStateLabel(lanes[3] as FanoutLane)).toBe("Queued");
  });
});
