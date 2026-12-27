import { describe, expect, it } from "vitest";
import type { Fanout, FanoutLane, FanoutPlan } from "../../src/shared/fanout-types";
import { emptyFanoutRun } from "../../src/shared/fanout-types";
import { fanoutReportMarkdown } from "../../src/shared/fanout-report";

const plan: FanoutPlan = {
  draft: 1,
  summary: "A plan",
  targetBranch: "feat/report",
  maxParallel: 2,
  budgetTokens: 50_000,
  questions: [],
  tasks: [
    {
      id: "w1",
      role: "W1",
      title: "Build it",
      description: "Build the thing",
      brief: "Do the work",
      scope: ["src/**"],
      model: null,
      autonomy: "medium",
      dependsOn: [],
      estimate: "~8 min",
      doneWhen: "Tests pass",
      edited: false,
      changed: false,
      lead: false,
    },
    {
      id: "lead",
      role: "LEAD",
      title: "Integrate",
      description: "",
      brief: "",
      scope: [],
      model: null,
      autonomy: "high",
      dependsOn: ["w1"],
      estimate: "~5 min",
      doneWhen: "",
      edited: false,
      changed: false,
      lead: true,
    },
  ],
};

function lane(overrides: Partial<FanoutLane> = {}): FanoutLane {
  return {
    taskId: "w1",
    role: "W1",
    title: "Build it",
    branch: "fo/w1",
    directory: "/tmp/w1",
    state: "done",
    reason: null,
    steps: [],
    now: null,
    question: null,
    handoff: "Built it and tests pass.",
    model: null,
    tokens: 1234,
    additions: 3,
    deletions: 1,
    error: null,
    startedAt: 1,
    finishedAt: 2,
    sessionId: "session-1",
    startEarly: false,
    attempts: 1,
    autonomy: "medium",
    handoffData: {
      summary: "Built it and tests pass.",
      files: ["src/farewell.ts"],
      interfaces: ["farewell(name: string): string"],
      tests: ["pnpm test: 5 passed"],
      issues: [],
      followUps: ["docs"],
    },
    returnedReason: null,
    activity: null,
    lastEventAt: null,
    ...overrides,
  };
}

const fanout: Fanout = {
  id: "fanout-1",
  goal: "Add a farewell helper",
  directory: "/tmp/project",
  projectID: "project",
  leadSessionID: "lead",
  leadModel: null,
  leadReadCount: 0,
  leadSummary: "A plan",
  status: "merged",
  plan,
  planning: null,
  warning: null,
  worktrees: [],
  run: {
    ...emptyFanoutRun(),
    lanes: [lane(), lane({ taskId: "lead", role: "LEAD", title: "Integrate" })],
    decisions: [{ question: "Which style?", answer: "Match existing", at: 3 }],
    feed: [{ id: "f1", at: 4, text: "Merged.", taskId: null, role: null, paths: [] }],
    integration: {
      state: "merged",
      report: "3 branches integrated; 2 checks passed.",
      merges: [
        {
          taskId: "w1",
          role: "W1",
          title: "Build it",
          branch: "fo/w1",
          additions: 3,
          deletions: 1,
          result: "clean",
          error: null,
        },
      ],
      checks: [
        {
          id: "typecheck",
          name: "Typecheck",
          command: "npm run typecheck",
          status: "ok",
          summary: "1 s",
          output: "",
          durationMs: 1000,
        },
      ],
      overlaps: [],
      startedAt: 1,
      finishedAt: 2,
      diffStat: "src/farewell.ts | 4 +++-",
      diffPatch: "",
    },
  },
  approvedAt: 1,
  createdAt: 1,
  updatedAt: 2,
};

describe("fanoutReportMarkdown", () => {
  it("includes the plan, agent handoff, decisions, checks and cost", () => {
    const text = fanoutReportMarkdown(fanout);
    expect(text).toContain("# Fanout report: Add a farewell helper");
    expect(text).toContain("| W1 | Build it | — | ~8 min | engine default |");
    expect(text).toContain("Built it and tests pass.");
    expect(text).toContain("`src/farewell.ts`");
    expect(text).toContain("Which style? → **Match existing**");
    expect(text).toContain("Typecheck** — ok: 1 s");
    expect(text).toContain("3 branches integrated");
    expect(text).toContain("Total tokens: 2468");
    expect(text).toContain("Budget: 50000 tokens");
  });
});
