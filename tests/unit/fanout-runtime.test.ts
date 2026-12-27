import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EngineEvent, EngineForm, EngineSession } from "../../src/shared/engine-types";
import type { Fanout, FanoutPlan, FanoutTask } from "../../src/shared/fanout-types";
import { emptyFanoutRun } from "../../src/shared/fanout-types";
import { FanoutRuntime } from "../../src/main/fanout/runtime";
import type { SessionController } from "../../src/main/session/session-controller";

type EventWithoutBase<T> = T extends EngineEvent ? Omit<T, "sessionId" | "at"> : never;
type EmitEvent = EventWithoutBase<EngineEvent>;

interface FakeSession {
  readonly session: EngineSession;
  listener: ((event: EngineEvent) => void) | null;
}

class FakeController {
  readonly sessions = new Map<string, FakeSession>();
  readonly prompts: { sessionId: string; text: string }[] = [];
  readonly permissionReplies: { requestId: string; reply: string }[] = [];
  readonly formReplies: { formId: string; answer: unknown }[] = [];
  readonly cancelled: string[] = [];
  readonly models: { sessionId: string; model: string }[] = [];
  pending: {
    requestId: string;
    sessionId: string;
    action: string;
    description?: string;
    details?: unknown;
  }[] = [];
  historyText = "The task is done and verified.";
  private next = 0;

  async create(directory: string): Promise<EngineSession> {
    this.next += 1;
    const session: EngineSession = {
      id: `session-${String(this.next)}`,
      projectID: "project",
      directory,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      title: null,
      archived: false,
      busySince: null,
      outcome: null,
      model: "fake/model",
      agent: "build",
    };
    this.sessions.set(session.id, { session, listener: null });
    return session;
  }

  async updateSession(): Promise<EngineSession> {
    const first = this.firstSession();
    return first?.session ?? (await this.create("/tmp"));
  }

  subscribeEvents(sessionId: string, listener: (event: EngineEvent) => void): () => void {
    const state = this.sessions.get(sessionId);
    if (state !== undefined) {
      state.listener = listener;
    }
    return () => {
      if (state !== undefined) {
        state.listener = null;
      }
    };
  }

  async sendPrompt(sessionId: string, input: { text: string }): Promise<void> {
    this.prompts.push({ sessionId, text: input.text });
  }

  async diff(): Promise<readonly never[]> {
    return [];
  }

  async history(): Promise<readonly { role: string; text: string }[]> {
    return this.historyText.length > 0
      ? [{ role: "assistant", text: this.historyText }]
      : [];
  }

  async replyPermission(requestId: string, reply: string): Promise<void> {
    this.permissionReplies.push({ requestId, reply });
  }

  async replyForm(formId: string, answer: unknown): Promise<void> {
    this.formReplies.push({ formId, answer });
  }

  async cancelPrompt(sessionId: string): Promise<void> {
    this.cancelled.push(sessionId);
  }

  async setSessionModel(sessionId: string, model: string): Promise<void> {
    this.models.push({ sessionId, model });
  }

  async pendingPermissions(): Promise<typeof this.pending> {
    return this.pending;
  }

  async pendingForms(): Promise<readonly never[]> {
    return [];
  }

  emit(sessionId: string, event: EmitEvent): void {
    this.sessions.get(sessionId)?.listener?.({
      ...event,
      sessionId,
      at: Date.now(),
    } as EngineEvent);
  }

  sessionIdForTask(taskId: string): string {
    const index = this.prompts.findIndex((prompt) => prompt.text.includes(`You are ${taskId}`));
    if (index < 0) {
      return "";
    }
    return this.prompts[index]?.sessionId ?? "";
  }

  private firstSession(): FakeSession | undefined {
    return [...this.sessions.values()][0];
  }
}

function task(overrides: Partial<FanoutTask> & Pick<FanoutTask, "id" | "role">): FanoutTask {
  return {
    title: overrides.role,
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

function fanout(plan: FanoutPlan, directories: Readonly<Record<string, string>> = {}): Fanout {
  return {
    id: "fanout-1",
    goal: "A test fanout",
    directory: "/tmp/project",
    projectID: "project",
    leadSessionID: null,
    leadModel: null,
    leadReadCount: 0,
    leadSummary: "",
    status: "running",
    plan,
    planning: null,
    warning: null,
    worktrees: plan.tasks
      .filter((entry) => !entry.lead)
      .map((entry) => ({
        taskId: entry.id,
        role: entry.role,
        branch: `fo/${entry.role.toLowerCase()}`,
        directory: directories[entry.role] ?? `/tmp/${entry.role.toLowerCase()}`,
      }))
      .concat(
        plan.tasks.some((entry) => entry.lead)
          ? [
              {
                taskId: plan.tasks.find((entry) => entry.lead)?.id ?? "lead",
                role: "LEAD",
                branch: "fo/integration",
                directory: "/tmp/integration",
              },
            ]
          : [],
      ),
    run: emptyFanoutRun(),
    approvedAt: Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function plan(tasks: readonly FanoutTask[], maxParallel = 3): FanoutPlan {
  return {
    draft: 1,
    summary: "",
    targetBranch: "feat/test",
    maxParallel,
    budgetTokens: null,
    tasks,
    questions: [],
  };
}

async function flush(ticks = 8): Promise<void> {
  for (let index = 0; index < ticks; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Git work in the runtime is async; wait for the observable state instead. */
async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("waitFor timed out");
}

function createRuntime(controller: FakeController): FanoutRuntime {
  return new FanoutRuntime({
    controller: controller as unknown as SessionController,
    persist: async () => undefined,
    emit: () => undefined,
    now: () => Date.now(),
  });
}

describe("FanoutRuntime scheduling", () => {
  it("starts independent work, waits for dependencies, and finishes the run", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
    const w2 = task({
      id: "w2",
      role: "W2",
      scope: ["tests/**"],
      dependsOn: ["w1"],
    });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));

    await runtime.start(value);
    await flush();

    expect(controller.prompts).toHaveLength(1);
    expect(controller.sessions.size).toBe(1);
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("running");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("queued");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.reason).toBe(
      "Waiting on W1",
    );

    const w1Session = controller.sessionIdForTask("W1");
    controller.emit(w1Session, {
      type: "tool-start",
      toolCallId: "todo-1",
      tool: "todowrite",
      input: {
        todos: [
          { content: "Inspect", status: "completed" },
          { content: "Edit", status: "in_progress" },
          { content: "Test", status: "pending" },
        ],
      },
    });
    await flush(2);
    snapshot = runtime.snapshotById(value.id);
    const running = snapshot?.run.lanes.find((lane) => lane.taskId === "w1");
    expect(running?.steps.map((step) => step.status)).toEqual(["done", "current", "pending"]);

    controller.emit(w1Session, {
      type: "permission-request",
      requestId: "permission-1",
      permission: "shell",
      description: "Run the test suite",
    });
    await flush(2);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(1);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe(
      "needs-you",
    );

    const item = snapshot?.run.inbox[0];
    await runtime.answer(value.id, item?.id ?? "", "once");
    expect(controller.permissionReplies).toEqual([
      { requestId: "permission-1", reply: "once" },
    ]);

    controller.emit(w1Session, {
      type: "step-end",
      stepId: "step-1",
      reason: "complete",
    });
    await flush(12);

    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("done");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.handoff).toBe(
      "The task is done and verified.",
    );
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("running");
    expect(controller.prompts).toHaveLength(2);

    const w2Session = controller.sessionIdForTask("W2");
    controller.emit(w2Session, {
      type: "step-end",
      stepId: "step-2",
      reason: "complete",
    });
    await flush(12);

    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.status).toBe("done");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "lead")?.state).toBe("done");
    expect(snapshot?.run.feed.length).toBeGreaterThan(2);
    runtime.dispose();
  });

  it("serialises overlapping independent tasks", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
    const w2 = task({ id: "w2", role: "W2", scope: ["src/lib/**"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));

    await runtime.start(value);
    await flush();
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("running");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("queued");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.reason).toBe(
      "Waits for W1 (overlapping scope)",
    );
    expect(snapshot?.run.feed.some((entry) => entry.text.includes("file scopes overlap"))).toBe(
      true,
    );

    const w1Session = controller.sessionIdForTask("W1");
    controller.emit(w1Session, { type: "step-end", stepId: "s1", reason: "complete" });
    await flush(12);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("running");
    runtime.dispose();
  });

  it("blocks dependants when a task fails", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const w2 = task({ id: "w2", role: "W2", dependsOn: ["w1"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));

    await runtime.start(value);
    await flush();
    const w1Session = controller.sessionIdForTask("W1");
    controller.emit(w1Session, {
      type: "error",
      message: "The build failed",
    });
    await flush(12);

    const snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("failed");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("blocked");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.reason).toBe(
      "Blocked: W1 failed",
    );
    expect(snapshot?.status).toBe("failed");
    runtime.dispose();
  });

  it("never exceeds the maximum parallel limit", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const w2 = task({ id: "w2", role: "W2" });
    const w3 = task({ id: "w3", role: "W3" });
    const lead = task({
      id: "lead",
      role: "LEAD",
      lead: true,
      dependsOn: ["w1", "w2", "w3"],
    });
    const value = fanout(plan([w1, w2, w3, lead], 1));

    await runtime.start(value);
    await flush();
    expect(controller.prompts).toHaveLength(1);
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.filter((lane) => lane.state === "running")).toHaveLength(1);

    controller.emit(controller.sessionIdForTask("W1"), {
      type: "step-end",
      stepId: "s1",
      reason: "complete",
    });
    await flush(12);
    expect(controller.prompts).toHaveLength(2);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.filter((lane) => lane.state === "running")).toHaveLength(1);
    runtime.dispose();
  });

  it("starts a dependency early after the developer asks", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const w2 = task({ id: "w2", role: "W2", dependsOn: ["w1"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));

    await runtime.start(value);
    await flush();
    await runtime.startEarly(value.id, "w2");
    await flush(12);
    const snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("running");
    expect(controller.prompts).toHaveLength(2);
    runtime.dispose();
  });
});

describe("FanoutRuntime controls", () => {
  it("pauses, resumes and stops the fanout", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await runtime.start(value);
    await flush();
    const paused = await runtime.pause(value.id);
    expect(paused.status).toBe("paused");
    expect(paused.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("paused");
    expect(controller.cancelled).toHaveLength(1);

    const resumed = await runtime.resume(value.id);
    expect(resumed.status).toBe("running");
    expect(resumed.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("running");
    expect(controller.prompts.length).toBe(2);

    const stopped = await runtime.stop(value.id);
    expect(stopped.status).toBe("stopped");
    expect(stopped.run.active).toBe(false);
    expect(stopped.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("stopped");
    runtime.dispose();
  });

  it("messages a sub-agent, changes its model and stops it", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const w2 = task({ id: "w2", role: "W2", dependsOn: ["w1"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));

    await runtime.start(value);
    await flush();
    await runtime.message(value.id, "w1", "Please check the edge case.");
    expect(controller.prompts.at(-1)?.text).toContain("edge case");
    await runtime.setModel(value.id, "w1", "acme/pro");
    expect(controller.models).toEqual([{ sessionId: controller.sessionIdForTask("W1"), model: "acme/pro" }]);
    await runtime.stopTask(value.id, "w1");
    await flush(8);
    const snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("stopped");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.reason).toBe(
      "Blocked: W1 stopped",
    );
    runtime.dispose();
  });

  it("auto-approves safe shell commands and forwards risky ones", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await runtime.start(value);
    await flush();
    const w1Session = controller.sessionIdForTask("W1");
    controller.emit(w1Session, {
      type: "permission-request",
      requestId: "safe-shell",
      permission: "shell",
      description: "Run the test suite",
      details: { resources: ["pnpm test"], metadata: { command: "pnpm test" } },
    });
    await flush(2);
    expect(controller.permissionReplies).toContainEqual({
      requestId: "safe-shell",
      reply: "once",
    });
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(0);

    controller.emit(w1Session, {
      type: "permission-request",
      requestId: "risky-shell",
      permission: "shell",
      description: "Remove the source tree",
      details: { resources: ["rm -rf src"] },
    });
    await flush(2);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(1);
    expect(
      snapshot?.run.inbox.every(
        (item) => item.reason === null || item.reason !== "Risky action — approvals always come to you.",
      ),
    ).toBe(true);
    expect(snapshot?.run.inbox[0]?.reason).toContain("delete");
    runtime.dispose();
  });

  it("auto-approves in-scope edits while out-of-scope edits and deletions still ask", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await runtime.start(value);
    await flush();
    const w1Session = controller.sessionIdForTask("W1");

    // Permission resources arrive absolute; the task scope is repo-relative.
    controller.emit(w1Session, {
      type: "permission-request",
      requestId: "in-scope-edit",
      permission: "edit",
      description: "Edit src/app.ts",
      details: { resources: ["/tmp/w1/src/app.ts"] },
    });
    await flush(2);
    expect(controller.permissionReplies).toContainEqual({
      requestId: "in-scope-edit",
      reply: "once",
    });
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(0);

    controller.emit(w1Session, {
      type: "permission-request",
      requestId: "outside-edit",
      permission: "write",
      description: "Write a scratch file",
      details: { resources: ["/tmp/scratch/package.json"] },
    });
    await flush(2);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(1);
    expect(controller.permissionReplies.some((reply) => reply.requestId === "outside-edit")).toBe(
      false,
    );

    controller.emit(w1Session, {
      type: "permission-request",
      requestId: "delete-file",
      permission: "delete",
      description: "Delete src/app.ts",
      details: { resources: ["/tmp/w1/src/app.ts"] },
    });
    await flush(2);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(2);
    expect(controller.permissionReplies.some((reply) => reply.requestId === "delete-file")).toBe(
      false,
    );
    runtime.dispose();
  });

  it("keeps asking for scoped edits when the lane's autonomy is low", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1", scope: ["src/**"], autonomy: "low" });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await runtime.start(value);
    await flush();
    controller.emit(controller.sessionIdForTask("W1"), {
      type: "permission-request",
      requestId: "low-edit",
      permission: "edit",
      description: "Edit src/app.ts",
      details: { resources: ["/tmp/w1/src/app.ts"] },
    });
    await flush(2);
    const snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(1);
    expect(controller.permissionReplies.some((reply) => reply.requestId === "low-edit")).toBe(
      false,
    );
    runtime.dispose();
  });

  it("returns a failed handoff once, then offers recovery and resets that budget on retry", async () => {
    const controller = new FakeController();
    // No summary makes handoff verification fail without needing a real repo.
    controller.historyText = "";
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await runtime.start(value);
    await flush();
    const w1Session = controller.sessionIdForTask("W1");
    controller.emit(w1Session, { type: "step-end", stepId: "s1", reason: "complete" });
    await flush(12);

    // First failure: returned to the same session automatically.
    expect(controller.prompts.at(-1)?.text).toContain("The lead returned your handoff");
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe("running");
    expect(snapshot?.run.inbox.filter((item) => item.status === "open")).toHaveLength(0);

    // Second failure: the developer gets a recovery item.
    controller.emit(w1Session, { type: "step-end", stepId: "s2", reason: "complete" });
    await flush(12);
    snapshot = runtime.snapshotById(value.id);
    const recovery = snapshot?.run.inbox.find(
      (item) => item.kind === "recovery" && item.status === "open",
    );
    expect(recovery?.text).toContain("blocked twice");
    expect(recovery?.reason).toContain("returned to the agent automatically");
    expect(recovery?.text).toContain("handoff summary");

    // A manual retry is a new attempt with a fresh automatic return.
    await runtime.answer(value.id, recovery?.id ?? "", "Retry");
    await flush(12);
    snapshot = runtime.snapshotById(value.id);
    const retried = snapshot?.run.lanes.find((lane) => lane.taskId === "w1");
    expect(retried?.attempts).toBe(2);
    expect(retried?.state).toBe("running");
    const before = controller.prompts.length;
    controller.emit(retried?.sessionId ?? "", {
      type: "step-end",
      stepId: "s3",
      reason: "complete",
    });
    await flush(12);
    expect(controller.prompts.length).toBe(before + 1);
    expect(controller.prompts.at(-1)?.text).toContain("The lead returned your handoff");
    runtime.dispose();
  });

  it("names the flagged file and widens the task scope when the developer allows it", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const repo = await mkdtemp(join(tmpdir(), "griphook-verify-"));
    try {
      execFileSync("git", ["init", "-q", repo]);
      execFileSync("git", ["-C", repo, "config", "user.email", "fanout@test.local"]);
      execFileSync("git", ["-C", repo, "config", "user.name", "Fanout Test"]);
      await writeFile(join(repo, "README.md"), "init\n");
      execFileSync("git", ["-C", repo, "add", "-A"]);
      execFileSync("git", ["-C", repo, "commit", "-q", "-m", "init"]);
      const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
      const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
      const value = fanout(plan([w1, lead], 2), { W1: repo });

      await runtime.start(value);
      await waitFor(() => {
        const lane = runtime
          .snapshotById(value.id)
          ?.run.lanes.find((entry) => entry.taskId === "w1");
        return lane?.state === "running" && lane.sessionId !== null;
      });
      const w1Session = controller.sessionIdForTask("W1");
      // The agent creates the out-of-scope file while it works.
      await writeFile(join(repo, "package.json"), "{}\n");
      controller.emit(w1Session, { type: "step-end", stepId: "s1", reason: "complete" });
      await flush(12);
      controller.emit(w1Session, { type: "step-end", stepId: "s2", reason: "complete" });
      await waitFor(() =>
        (runtime.snapshotById(value.id)?.run.inbox ?? []).some(
          (item) => item.kind === "recovery" && item.status === "open",
        ),
      );

      let snapshot = runtime.snapshotById(value.id);
      const recovery = snapshot?.run.inbox.find(
        (item) => item.kind === "recovery" && item.status === "open",
      );
      expect(recovery?.text).toContain("package.json");
      expect(recovery?.reason).toContain("package.json");
      expect(recovery?.files).toEqual(["package.json"]);
      expect(recovery?.options).toContain("Allow package.json & retry");

      await runtime.answer(value.id, recovery?.id ?? "", "Allow package.json & retry");
      await waitFor(() => {
        const lane = runtime
          .snapshotById(value.id)
          ?.run.lanes.find((entry) => entry.taskId === "w1");
        return lane?.state === "running" && lane.sessionId !== null;
      });
      snapshot = runtime.snapshotById(value.id);
      expect(snapshot?.plan.tasks.find((entry) => entry.id === "w1")?.scope).toEqual([
        "src/**",
        "package.json",
      ]);
      const retried = snapshot?.run.lanes.find((lane) => lane.taskId === "w1");

      controller.emit(retried?.sessionId ?? "", {
        type: "step-end",
        stepId: "s3",
        reason: "complete",
      });
      await waitFor(
        () =>
          runtime.snapshotById(value.id)?.run.lanes.find((entry) => entry.taskId === "w1")
            ?.state === "done",
      );
    } finally {
      runtime.dispose();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("recovers a stalled lane and ignores late events from its old session", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await runtime.start(value);
    await flush();
    const first = controller.sessionIdForTask("W1");

    const recovered = await runtime.recover(value.id, "w1");
    expect(controller.cancelled).toContain(first);
    await flush();
    const snapshot = runtime.snapshotById(value.id);
    const lane = snapshot?.run.lanes.find((entry) => entry.taskId === "w1");
    expect(lane?.state).toBe("running");
    expect(lane?.attempts).toBe(2);
    expect(lane?.sessionId).not.toBe(first);
    expect(recovered.status).toBe("running");

    // The aborted session can still emit its final event; it must not finish
    // the new attempt.
    controller.emit(first, { type: "step-end", stepId: "old", reason: "complete" });
    await flush(4);
    const after = runtime.snapshotById(value.id);
    expect(after?.run.lanes.find((entry) => entry.taskId === "w1")?.state).toBe("running");
    runtime.dispose();
  });

  it("commits a finished lane so integration can merge its branch", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const repo = await mkdtemp(join(tmpdir(), "griphook-lane-commit-"));
    try {
      execFileSync("git", ["init", "-q", repo]);
      execFileSync("git", ["-C", repo, "config", "user.email", "fanout@test.local"]);
      execFileSync("git", ["-C", repo, "config", "user.name", "Fanout Test"]);
      await writeFile(join(repo, "README.md"), "init\n");
      execFileSync("git", ["-C", repo, "add", "-A"]);
      execFileSync("git", ["-C", repo, "commit", "-q", "-m", "init"]);
      await mkdir(join(repo, "src"), { recursive: true });
      await writeFile(join(repo, "src", "app-store.js"), "export const x = 1;\n");

      const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
      const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
      const value = fanout(plan([w1, lead], 2), { W1: repo });
      await runtime.start(value);
      await waitFor(() => {
        const lane = runtime
          .snapshotById(value.id)
          ?.run.lanes.find((entry) => entry.taskId === "w1");
        return lane?.state === "running" && lane.sessionId !== null;
      });
      controller.emit(controller.sessionIdForTask("W1"), {
        type: "step-end",
        stepId: "s1",
        reason: "complete",
      });
      await waitFor(
        () =>
          runtime.snapshotById(value.id)?.run.lanes.find((lane) => lane.taskId === "w1")
            ?.state === "done",
      );

      const log = execFileSync("git", ["-C", repo, "log", "--oneline", "fo/w1"]).toString();
      expect(log).toContain("fanout(W1)");
      const content = execFileSync("git", [
        "-C",
        repo,
        "show",
        "fo/w1:src/app-store.js",
      ]).toString();
      expect(content).toContain("export const x");
      runtime.dispose();
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("recovers a persisted run by keeping a verified handoff", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const repo = await mkdtemp(join(tmpdir(), "griphook-recover-"));
    try {
      execFileSync("git", ["init", "-q", repo]);
      execFileSync("git", ["-C", repo, "config", "user.email", "fanout@test.local"]);
      execFileSync("git", ["-C", repo, "config", "user.name", "Fanout Test"]);
      await writeFile(join(repo, "README.md"), "init\n");
      execFileSync("git", ["-C", repo, "add", "-A"]);
      execFileSync("git", ["-C", repo, "commit", "-q", "-m", "init"]);
      await mkdir(join(repo, "src"), { recursive: true });
      await writeFile(join(repo, "src", "app-store.js"), "export const x = 1;\n");

      const w1 = task({ id: "w1", role: "W1", scope: ["src/**"] });
      const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
      const saved: Fanout = {
        ...fanout(plan([w1, lead], 2), { W1: repo }),
        status: "failed",
        run: {
          ...emptyFanoutRun(),
          active: false,
          lanes: [
            {
              taskId: "w1",
              role: "W1",
              title: w1.title,
              branch: "fo/w1",
              directory: repo,
              state: "stopped",
              reason: "Stopped by the engine.",
              steps: [],
              now: null,
              question: null,
              handoff: "The task is done and verified.",
              model: null,
              tokens: 10,
              additions: 1,
              deletions: 0,
              error: null,
              startedAt: Date.now() - 1000,
              finishedAt: null,
              sessionId: null,
              startEarly: false,
              attempts: 1,
              autonomy: "medium",
              handoffData: null,
              returnedReason: null,
              activity: null,
              lastEventAt: null,
            },
          ],
        },
      };
      runtime.adopt(saved);
      await runtime.recoverRun(saved.id);
      await waitFor(
        () =>
          runtime.snapshotById(saved.id)?.run.lanes.find((lane) => lane.taskId === "w1")
            ?.state === "done",
      );
      const log = execFileSync("git", ["-C", repo, "log", "--oneline", "fo/w1"]).toString();
      expect(log).toContain("fanout(W1)");
      expect(
        runtime.snapshotById(saved.id)?.run.lanes.find((lane) => lane.taskId === "w1")?.handoff,
      ).toContain("verified");
      runtime.dispose();
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("commits a dependent lane's WIP before rebasing it onto its dependency", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const root = await mkdtemp(join(tmpdir(), "griphook-rebase-"));
    const repo = join(root, "repo");
    const w1dir = join(root, "w1");
    const w2dir = join(root, "w2");
    try {
      execFileSync("git", ["init", "-q", repo]);
      execFileSync("git", ["-C", repo, "config", "user.email", "fanout@test.local"]);
      execFileSync("git", ["-C", repo, "config", "user.name", "Fanout Test"]);
      await writeFile(join(repo, "README.md"), "init\n");
      execFileSync("git", ["-C", repo, "add", "-A"]);
      execFileSync("git", ["-C", repo, "commit", "-q", "-m", "init"]);
      execFileSync("git", ["-C", repo, "branch", "fo/w1"]);
      execFileSync("git", ["-C", repo, "branch", "fo/w2"]);
      execFileSync("git", ["-C", repo, "worktree", "add", w1dir, "fo/w1"]);
      execFileSync("git", ["-C", repo, "worktree", "add", w2dir, "fo/w2"]);
      await mkdir(join(w1dir, "src"), { recursive: true });
      await writeFile(join(w1dir, "src", "w1.txt"), "from w1\n");
      execFileSync("git", ["-C", w1dir, "add", "-A"]);
      execFileSync("git", ["-C", w1dir, "commit", "-q", "-m", "w1 work"]);
      await mkdir(join(w2dir, "src"), { recursive: true });
      await writeFile(join(w2dir, "src", "w2.txt"), "from w2\n");

      const w1 = task({ id: "w1", role: "W1" });
      const w2 = task({ id: "w2", role: "W2", dependsOn: ["w1"] });
      const value: Fanout = {
        ...fanout(plan([w1, w2], 2), { W1: w1dir, W2: w2dir }),
        status: "paused",
        run: {
          ...emptyFanoutRun(),
          active: false,
          lanes: [
            {
              taskId: "w1",
              role: "W1",
              title: w1.title,
              branch: "fo/w1",
              directory: w1dir,
              state: "done",
              reason: null,
              steps: [],
              now: null,
              question: null,
              handoff: "W1 finished.",
              model: null,
              tokens: 10,
              additions: 1,
              deletions: 0,
              error: null,
              startedAt: Date.now() - 2000,
              finishedAt: Date.now() - 1000,
              sessionId: null,
              startEarly: false,
              attempts: 1,
              autonomy: "medium",
              handoffData: null,
              returnedReason: null,
              activity: null,
              lastEventAt: null,
            },
            {
              taskId: "w2",
              role: "W2",
              title: w2.title,
              branch: "fo/w2",
              directory: w2dir,
              state: "queued",
              reason: "Waiting on W1",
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
            },
          ],
        },
      };
      runtime.adopt(value);
      await runtime.resume(value.id);
      await waitFor(
        () =>
          runtime.snapshotById(value.id)?.run.lanes.find((lane) => lane.taskId === "w2")
            ?.state === "running",
      );

      const status = execFileSync("git", ["-C", w2dir, "status", "--porcelain"]).toString();
      expect(status.trim()).toBe("");
      execFileSync("git", ["-C", w2dir, "merge-base", "--is-ancestor", "fo/w1", "fo/w2"]);
      const log = execFileSync("git", ["-C", w2dir, "log", "--oneline", "fo/w2"]).toString();
      expect(log).toContain("fanout(W2)");
      runtime.dispose();
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("warns at 80% of the token budget and pauses at 100%", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout({ ...plan([w1, lead], 2), budgetTokens: 1000 });

    await runtime.start(value);
    await flush();
    const sessionId = controller.sessionIdForTask("W1");
    controller.emit(sessionId, {
      type: "usage-updated",
      cost: 0,
      tokens: {
        input: 900,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
    });
    await flush(4);
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.feed.some((entry) => entry.text.includes("Budget warning"))).toBe(
      true,
    );

    controller.emit(sessionId, {
      type: "usage-updated",
      cost: 0,
      tokens: {
        input: 200,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
    });
    await flush(8);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.status).toBe("paused");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.tokens).toBe(1100);
    expect(
      snapshot?.run.feed.some((entry) => entry.text.includes("Token budget reached")),
    ).toBe(true);
    runtime.dispose();
  });

  it("recovers a pending approval after a relaunch instead of leaving the lane running", async () => {
    const controller = new FakeController();
    const firstRuntime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1"] });
    const value = fanout(plan([w1, lead], 2));

    await firstRuntime.start(value);
    await flush();
    const w1Session = controller.sessionIdForTask("W1");
    const persisted = firstRuntime.snapshotById(value.id);
    firstRuntime.dispose();

    controller.pending = [
      {
        requestId: "request-restart",
        sessionId: w1Session,
        action: "shell",
        description: "Run the test suite",
      },
    ];
    const secondRuntime = createRuntime(controller);
    if (persisted === null) {
      throw new Error("missing snapshot");
    }
    secondRuntime.adopt({ ...persisted, status: "paused" });
    await secondRuntime.resume(value.id);
    await flush(4);

    const snapshot = secondRuntime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w1")?.state).toBe(
      "needs-you",
    );
    expect(snapshot?.run.inbox.some((item) => item.requestId === "request-restart" && item.status === "open")).toBe(
      true,
    );
    secondRuntime.dispose();
  });

  it("skips a task and lets its dependants continue", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const w2 = task({ id: "w2", role: "W2", dependsOn: ["w1"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));

    await runtime.start(value);
    await flush();
    await runtime.skipTask(value.id, "w2");
    await flush(4);
    let snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "w2")?.state).toBe("skipped");

    controller.emit(controller.sessionIdForTask("W1"), {
      type: "step-end",
      stepId: "s1",
      reason: "complete",
    });
    await flush(12);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.status).toBe("done");
    expect(snapshot?.run.lanes.find((lane) => lane.taskId === "lead")?.state).toBe("done");
    runtime.dispose();
  });
});

describe("FanoutRuntime inbox", () => {
  it("forwards questions, stores the answer, and reuses it for the same question", async () => {
    const controller = new FakeController();
    const runtime = createRuntime(controller);
    const w1 = task({ id: "w1", role: "W1" });
    const w2 = task({ id: "w2", role: "W2", dependsOn: ["w1"], scope: ["tests/**"] });
    const lead = task({ id: "lead", role: "LEAD", lead: true, dependsOn: ["w1", "w2"] });
    const value = fanout(plan([w1, w2, lead], 2));
    const form: EngineForm = {
      id: "form-1",
      sessionId: "session-1",
      title: "Which path?",
      fields: [
        {
          key: "choice",
          title: "Which path should this take?",
          description: null,
          type: "string",
          options: [
            { value: "a", label: "Option A", description: null },
            { value: "b", label: "Option B", description: null },
          ],
          required: true,
          defaultValue: null,
        },
      ],
    };

    await runtime.start(value);
    await flush();
    const w1Session = controller.sessionIdForTask("W1");
    controller.emit(w1Session, { type: "form-request", form });
    await flush(2);

    let snapshot = runtime.snapshotById(value.id);
    const item = snapshot?.run.inbox.find((entry) => entry.status === "open");
    expect(item?.text).toBe("Which path should this take?");
    expect(item?.options).toEqual(["Option A", "Option B"]);

    await runtime.answer(value.id, item?.id ?? "", "Option A");
    expect(controller.formReplies).toEqual([
      { formId: "form-1", answer: { choice: "a" } },
    ]);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.decisions[0]?.answer).toBe("Option A");

    controller.emit(w1Session, { type: "step-end", stepId: "s1", reason: "complete" });
    await flush(12);
    const w2Session = controller.sessionIdForTask("W2");
    expect(w2Session.length).toBeGreaterThan(0);
    controller.emit(w2Session, {
      type: "form-request",
      form: {
        ...form,
        id: "form-2",
        sessionId: w2Session,
        fields: [{ ...form.fields[0]!, title: "Which path should this take?" }],
      },
    });
    await flush(2);
    snapshot = runtime.snapshotById(value.id);
    expect(snapshot?.run.inbox.filter((entry) => entry.status === "open")).toHaveLength(0);
    expect(controller.formReplies[1]).toEqual({
      formId: "form-2",
      answer: { choice: "a" },
    });
    runtime.dispose();
  });
});
