import { describe, expect, it } from "vitest";
import type { Fanout, FanoutLane, FanoutPlan } from "../../src/shared/fanout-types";
import { emptyFanoutRun } from "../../src/shared/fanout-types";
import { cleanHandoffText, fanoutQaHandoverMarkdown } from "../../src/shared/fanout-summary";

const plan: FanoutPlan = {
  draft: 1,
  summary: "A plan",
  targetBranch: "feat/report",
  maxParallel: 2,
  budgetTokens: null,
  questions: [],
  tasks: [
    {
      id: "w1",
      role: "W1",
      title: "Build it",
      description: "",
      brief: "",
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
      issues: ["none"],
      followUps: ["docs"],
    },
    returnedReason: null,
    activity: null,
    lastEventAt: null,
    ...overrides,
  };
}

function fanout(runOverrides: Partial<Fanout["run"]> = {}): Fanout {
  return {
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
      integration: {
        state: "merged",
        report: "1 branch integrated; 1 check passed.",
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
            id: "check-1",
            name: "Tests",
            command: "pnpm test",
            status: "ok",
            summary: "5 passed",
            output: "",
            durationMs: 100,
          },
        ],
        overlaps: [],
        diffStat: "",
        diffPatch: "",
        startedAt: 1,
        finishedAt: 2,
      },
      ...runOverrides,
    },
    approvedAt: 10,
    createdAt: 1,
    updatedAt: 20,
  };
}

describe("fanout QA handover", () => {
  it("keeps the handoff prose and drops the fenced JSON payload", () => {
    expect(
      cleanHandoffText(
        "Implemented the helper.\n\n```json\n{\"summary\":\"Implemented\"}\n```\nAll tests pass.",
      ),
    ).toBe("Implemented the helper. All tests pass.");
  });

  it("lists what was implemented and what QA should test", () => {
    const markdown = fanoutQaHandoverMarkdown(fanout());
    expect(markdown).toContain("# QA handover: Add a farewell helper");
    expect(markdown).toContain("- Target branch: `feat/report`");
    expect(markdown).toContain("## What was implemented");
    expect(markdown).toContain("### W1 · Build it");
    expect(markdown).toContain("Built it and tests pass.");
    expect(markdown).toContain("Files: `src/farewell.ts`");
    expect(markdown).toContain("## What to test");
    expect(markdown).toContain("- W1: Tests pass");
    expect(markdown).toContain("- W1 ran: pnpm test: 5 passed");
    expect(markdown).toContain("## Verification commands");
    expect(markdown).toContain("**Tests** — `pnpm test` (ok): 5 passed");
    expect(markdown).toContain("## Files to review");
    expect(markdown).toContain("- `src/farewell.ts`");
    expect(markdown).toContain("## Known issues and follow-ups");
    expect(markdown).toContain("- docs");
    expect(markdown).toContain("## Decisions");
    expect(markdown).toContain("Which style? → **Match existing**");
    expect(markdown).toContain("## Integration");
    expect(markdown).toContain("1 branch integrated; 1 check passed.");
  });

  it("says so when a plan has no test notes yet", () => {
    const value = fanout();
    const markdown = fanoutQaHandoverMarkdown({
      ...value,
      plan: {
        ...value.plan,
        tasks: value.plan.tasks.map((task) => ({ ...task, doneWhen: "" })),
      },
      run: {
        ...value.run,
        lanes: value.run.lanes.map((entry) => ({
          ...entry,
          handoff: null,
          handoffData: null,
        })),
      },
    });
    expect(markdown).toContain("- No done-when criteria or test notes were recorded.");
    expect(markdown).toContain("No handoff summary yet.");
  });
});
