import { describe, expect, it } from "vitest";
import type { Engine } from "../../src/main/engine/engine";
import { InMemoryEngine } from "../../src/main/engine/fake/in-memory-engine";
import type { EngineEvent } from "../../src/shared/engine-types";

const DIRECTORY = "/tmp/griphook-adapter-fixture";

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function subscribe(engine: Engine, sessionId: string): EngineEvent[] {
  const events: EngineEvent[] = [];
  engine.events$(sessionId).subscribe((event) => {
    events.push(event);
  });
  return events;
}

function permissionRequest(events: readonly EngineEvent[]): Extract<EngineEvent, { type: "permission-request" }> {
  const event = events.find((candidate) => candidate.type === "permission-request");
  if (event === undefined || event.type !== "permission-request") {
    throw new Error("expected a permission-request event");
  }
  return event;
}

describe("InMemoryEngine", () => {
  it("starts with a handle, creates a session, and stops only with that handle", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);

    expect(handle).toMatchObject({
      directory: DIRECTORY,
      version: "fake-0.0.0",
    });

    const session = await engine.createSession(DIRECTORY, { title: "smoke" });
    expect(session.directory).toBe(DIRECTORY);

    await engine.stopEngine(handle);
    expect(() => engine.events$(session.id)).toThrow("unknown session");
    await expect(engine.createSession(DIRECTORY)).rejects.toThrow("engine is not running");
  });

  it("emits the scripted turn and completes after an approval", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "add a route" });
    await flushMicrotasks();

    expect(events.map((event) => event.type)).toEqual([
      "tool-start",
      "tool-end",
      "reasoning-delta",
      "text-delta",
      "tool-start",
      "permission-request",
    ]);

    await engine.replyPermission(permissionRequest(events).requestId, "once");

    expect(events.map((event) => event.type)).toEqual([
      "tool-start",
      "tool-end",
      "reasoning-delta",
      "text-delta",
      "tool-start",
      "permission-request",
      "tool-end",
      "tool-start",
      "tool-end",
      "text-delta",
      "usage-updated",
      "step-end",
    ]);

    const stepEnd = events.at(-1);
    expect(stepEnd?.type).toBe("step-end");
    if (stepEnd?.type === "step-end") {
      expect(stepEnd.reason).toBe("complete");
    }

    await engine.stopEngine(handle);
  });

  it("queues follow-ups and promotes the oldest after the turn", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "start" });
    await flushMicrotasks();
    await engine.sendPrompt(session.id, {
      id: "queued-1",
      text: "next step",
      delivery: "queue",
    });
    await flushMicrotasks();

    expect(await engine.listInbox(session.id)).toMatchObject([
      { id: "queued-1", type: "user", delivery: "queue", text: "next step" },
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "inbox-changed",
        inboxId: "queued-1",
        kind: "enqueued",
        delivery: "queue",
      }),
    );
    expect(
      (await engine.history(session.id))
        .filter((message) => message.role === "user")
        .map((message) => message.text),
    ).toEqual(["start"]);

    await engine.replyPermission(permissionRequest(events).requestId, "once");
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "inbox-changed",
        inboxId: "queued-1",
        kind: "delivered",
      }),
    );
    expect(await engine.listInbox(session.id)).toEqual([]);
    const users = (await engine.history(session.id)).filter(
      (message) => message.role === "user",
    );
    expect(users.map((message) => message.text)).toEqual(["start", "next step"]);
    expect(users[1]?.id).toBe("queued-1");

    await engine.stopEngine(handle);
  });

  it("reports cumulative usage tokens after each turn", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);
    const latestRequest = (): string => {
      const event = events.filter((item) => item.type === "permission-request").at(-1);
      if (event === undefined || event.type !== "permission-request") {
        throw new Error("expected a permission-request event");
      }
      return event.requestId;
    };

    await engine.sendPrompt(session.id, { text: "add a route" });
    await flushMicrotasks();
    await engine.replyPermission(latestRequest(), "once");
    await engine.sendPrompt(session.id, { text: "add another route" });
    await flushMicrotasks();
    await engine.replyPermission(latestRequest(), "once");

    const usage = events.filter((event) => event.type === "usage-updated");
    expect(usage.map((event) => event.tokens.input)).toEqual([2_400, 4_800]);
    expect(usage.map((event) => event.tokens.output)).toEqual([260, 520]);

    await engine.stopEngine(handle);
  });

  it("rewrites or cancels queued prompts without writing them to history", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "start" });
    await flushMicrotasks();
    await engine.sendPrompt(session.id, { id: "queued-1", text: "first", delivery: "queue" });
    await engine.sendPrompt(session.id, { id: "queued-2", text: "second", delivery: "steer" });

    await engine.updateInbox(session.id, "queued-1", "steer");
    await engine.cancelInbox(session.id, "queued-2");

    expect(await engine.listInbox(session.id)).toMatchObject([
      { id: "queued-1", delivery: "steer", text: "first" },
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "inbox-changed",
        inboxId: "queued-1",
        kind: "updated",
        delivery: "steer",
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "inbox-changed",
        inboxId: "queued-2",
        kind: "cancelled",
      }),
    );
    expect(
      (await engine.history(session.id))
        .filter((message) => message.role === "user")
        .map((message) => message.text),
    ).toEqual(["start"]);

    await engine.stopEngine(handle);
  });

  it("ends the turn as cancelled when permission is rejected", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "run the suite" });
    await flushMicrotasks();
    await engine.replyPermission(
      permissionRequest(events).requestId,
      "reject",
      "Use the existing helper instead",
    );

    const stepEnd = events.at(-1);
    expect(stepEnd?.type).toBe("step-end");
    if (stepEnd?.type === "step-end") {
      expect(stepEnd.reason).toBe("cancelled");
    }
    const rejection = events.find(
      (event) => event.type === "tool-end" && event.tool === "shell",
    );
    expect(rejection).toMatchObject({
      status: "cancelled",
      error: "Permission rejected: Use the existing helper instead",
    });
    const history = await engine.history(session.id);
    expect(history[1]?.tools.at(-1)).toMatchObject({
      tool: "shell",
      status: "cancelled",
      error: "Permission rejected: Use the existing helper instead",
    });

    await engine.stopEngine(handle);
  });

  it("cancels an in-flight turn and rejects a second prompt", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "first" });
    await flushMicrotasks();
    await expect(engine.sendPrompt(session.id, { text: "second" })).rejects.toThrow(
      "already has a prompt in flight",
    );

    await engine.cancelPrompt(session.id);

    const stepEnd = events.at(-1);
    expect(stepEnd?.type).toBe("step-end");
    if (stepEnd?.type === "step-end") {
      expect(stepEnd.reason).toBe("cancelled");
    }

    await expect(engine.replyPermission(permissionRequest(events).requestId, "once")).rejects.toThrow(
      "unknown permission request",
    );

    await engine.stopEngine(handle);
  });

  it("lists sessions for a directory", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const first = await engine.createSession(DIRECTORY, { title: "first" });
    const second = await engine.createSession(DIRECTORY);

    const sessions = await engine.listSessions({ directory: DIRECTORY });
    expect(sessions.map((session) => session.id)).toEqual([first.id, second.id]);
    expect(sessions[0]?.title).toBe("first");
    await expect(engine.listSessions()).resolves.toHaveLength(2);
    await expect(engine.listSessions({ directory: "/tmp/other" })).resolves.toEqual([]);

    await engine.stopEngine(handle);
  });

  it("reports live activity, persisted outcome, and renames sessions", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY, { title: "old" });
    const other = await engine.createSession(DIRECTORY, { title: "Release notes" });
    const events = subscribe(engine, session.id);

    const renamed = await engine.renameSession(session.id, "  New title  ");
    expect(renamed.title).toBe("New title");
    await expect(engine.renameSession(session.id, "   ")).rejects.toThrow("cannot be empty");

    await expect(engine.listSessions({ search: "release" })).resolves.toEqual([
      expect.objectContaining({ id: other.id }),
    ]);

    await engine.sendPrompt(session.id, { text: "run tests" });
    await flushMicrotasks();

    expect(await engine.runningSessions()).toEqual([session.id]);
    await expect(engine.pendingPermissions(DIRECTORY)).resolves.toEqual([
      { requestId: permissionRequest(events).requestId, sessionId: session.id, action: "shell" },
    ]);

    await engine.replyPermission(permissionRequest(events).requestId, "once");

    expect(await engine.runningSessions()).toEqual([]);
    await expect(engine.pendingPermissions(DIRECTORY)).resolves.toEqual([]);

    const listed = await engine.listSessions({ directory: DIRECTORY });
    const updated = listed.find((item) => item.id === session.id);
    expect(updated?.outcome).toBe("succeeded");
    expect(updated?.busySince).toBeNull();
    expect(updated?.updatedAt).toBeGreaterThanOrEqual(session.updatedAt);

    await engine.stopEngine(handle);
  });

  it("returns file diffs after an approved turn", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "change a file" });
    await flushMicrotasks();
    await engine.replyPermission(permissionRequest(events).requestId, "once");

    const diffs = await engine.diff(session.id);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({
      file: "src/example.ts",
      status: "modified",
      additions: 1,
      deletions: 0,
    });
    expect(diffs[0]?.patch).toContain("+export const changed = true;");

    await engine.stopEngine(handle);
  });

  it("reverts session changes and restores them on undo", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "change a file" });
    await flushMicrotasks();
    await engine.replyPermission(permissionRequest(events).requestId, "once");

    await expect(engine.revertChanges(session.id, DIRECTORY)).resolves.toEqual({
      files: ["src/example.ts"],
      lines: 1,
    });
    await expect(engine.diff(session.id)).resolves.toEqual([]);
    await expect(engine.revertChanges(session.id, DIRECTORY)).rejects.toThrow(
      "no changes to revert",
    );

    await engine.undoRevert(session.id);
    await expect(engine.diff(session.id)).resolves.toHaveLength(1);
    await expect(engine.undoRevert(session.id)).rejects.toThrow("no revert to undo");

    await engine.stopEngine(handle);
  });

  it("stops an approved turn, keeps its changes and marks the session interrupted", async () => {
    const previous = process.env["GRIPHOOK_FAKE_TURN_MS"];
    process.env["GRIPHOOK_FAKE_TURN_MS"] = "40";
    try {
      const engine = new InMemoryEngine();
      const handle = await engine.startEngine(DIRECTORY);
      const session = await engine.createSession(DIRECTORY);
      const events = subscribe(engine, session.id);

      await engine.sendPrompt(session.id, { text: "change then stop" });
      await flushMicrotasks();
      const reply = engine.replyPermission(permissionRequest(events).requestId, "once");
      await engine.cancelPrompt(session.id);
      await reply;

      const stepEnd = events.at(-1);
      expect(stepEnd?.type).toBe("step-end");
      if (stepEnd?.type === "step-end") {
        expect(stepEnd.reason).toBe("cancelled");
      }
      expect(await engine.diff(session.id)).toHaveLength(1);
      const [stopped] = await engine.listSessions();
      expect(stopped?.outcome).toBe("interrupted");

      await engine.stopEngine(handle);
    } finally {
      if (previous === undefined) {
        delete process.env["GRIPHOOK_FAKE_TURN_MS"];
      } else {
        process.env["GRIPHOOK_FAKE_TURN_MS"] = previous;
      }
    }
  });

  it("persists Always rules and revokes them", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "run" });
    await flushMicrotasks();
    await engine.replyPermission(permissionRequest(events).requestId, "always");

    const rules = await engine.listSavedPermissions();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      projectID: session.projectID,
      action: "shell",
      resource: "pnpm test",
    });

    const firstRule = rules[0];
    if (firstRule !== undefined) {
      await engine.revokeSavedPermission(firstRule.id);
    }
    await expect(engine.listSavedPermissions()).resolves.toEqual([]);

    await engine.stopEngine(handle);
  });

  it("accepts steered input while a prompt is running", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);

    await engine.sendPrompt(session.id, { text: "first" });
    await flushMicrotasks();
    await expect(
      engine.sendPrompt(session.id, { text: "steer this", delivery: "steer" }),
    ).resolves.toBeUndefined();

    expect(await engine.listInbox(session.id)).toMatchObject([
      { type: "user", delivery: "steer", text: "steer this" },
    ]);
    expect(
      (await engine.history(session.id)).map((message) => message.text),
    ).not.toContain("steer this");

    await engine.cancelPrompt(session.id);
    await engine.stopEngine(handle);
  });

  it("returns durable conversation history for resume", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "run the suite" });
    await flushMicrotasks();
    await engine.replyPermission(permissionRequest(events).requestId, "once");

    const history = await engine.history(session.id);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ role: "user", text: "run the suite" });
    expect(history[1]).toMatchObject({
      role: "assistant",
      reasoning: "Inspecting the repository before making changes.",
    });
    expect(history[1]?.tools[0]).toMatchObject({ tool: "todowrite", status: "ok" });
    expect(history[1]?.tools[1]).toMatchObject({ tool: "shell", status: "ok", output: "Tests passed" });

    await engine.stopEngine(handle);
  });

  it("moves a session to another directory and keeps its history", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);
    const events = subscribe(engine, session.id);

    await engine.sendPrompt(session.id, { text: "keep me" });
    await flushMicrotasks();
    await engine.replyPermission(permissionRequest(events).requestId, "once");
    const before = await engine.history(session.id);

    const target = "/tmp/griphook-other-codebase";
    await engine.moveSession(session.id, target);

    const moved = await engine.listSessions({ directory: target });
    expect(moved.find((item) => item.id === session.id)?.directory).toBe(target);
    expect(
      (await engine.listSessions({ directory: DIRECTORY })).some((item) => item.id === session.id),
    ).toBe(false);
    expect(await engine.history(session.id)).toEqual(before);

    await engine.stopEngine(handle);
  });

  it("rejects a second engine start and unknown sessions", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);

    await expect(engine.startEngine(DIRECTORY)).rejects.toThrow("already running");
    await expect(engine.sendPrompt("missing", { text: "hello" })).rejects.toThrow("unknown session");
    await expect(engine.cancelPrompt("missing")).rejects.toThrow("unknown session");

    await engine.stopEngine(handle);
  });

  it("asks a question form and finishes the turn when it is answered", async () => {
    process.env["GRIPHOOK_FAKE_QUESTION"] = "1";
    try {
      const engine = new InMemoryEngine();
      const handle = await engine.startEngine(DIRECTORY);
      const session = await engine.createSession(DIRECTORY);
      const events = subscribe(engine, session.id);

      await engine.sendPrompt(session.id, { text: "run docker" });
      await flushMicrotasks();
      await engine.replyPermission(permissionRequest(events).requestId, "once");
      await flushMicrotasks();

      const request = events.find((event) => event.type === "form-request");
      if (request === undefined || request.type !== "form-request") {
        throw new Error("expected a form-request event");
      }
      expect(request.form.fields.map((field) => field.key)).toEqual(["q0", "q1"]);
      await expect(engine.pendingForms(session.id)).resolves.toHaveLength(1);

      await engine.replyForm(request.form.id, { q0: "List running containers", q1: [] });
      await flushMicrotasks();

      expect(events.some((event) => event.type === "form-resolved")).toBe(true);
      expect(events.at(-1)).toMatchObject({ type: "step-end", reason: "complete" });
      await expect(engine.pendingForms(session.id)).resolves.toEqual([]);

      await engine.stopEngine(handle);
    } finally {
      delete process.env["GRIPHOOK_FAKE_QUESTION"];
    }
  });

  it("serves the widened contract with scripted models, inbox, worktrees, and vcs", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY, {
      model: "fake-provider/fake-fast",
      agent: "plan",
    });
    expect(session.model).toBe("fake-provider/fake-fast");
    expect(session.agent).toBe("plan");

    const models = await engine.listModels();
    expect(models.map((model) => `${model.providerID}/${model.id}`)).toEqual([
      "fake-provider/fake-model",
      "fake-provider/fake-fast",
      "fake-cloud/fake-unkeyed",
    ]);
    expect(models[0]?.variants).toEqual(["low", "high"]);
    expect(models[2]?.enabled).toBe(false);

    const events = subscribe(engine, session.id);
    await engine.setSessionModel(session.id, "fake-provider/fake-model");
    expect(events.at(-1)).toMatchObject({
      type: "model-selected",
      model: "fake-provider/fake-model",
      previous: "fake-provider/fake-fast",
    });

    await expect(
      engine.updateSession({ sessionId: session.id, title: "Renamed", archived: true }),
    ).resolves.toMatchObject({ title: "Renamed", archived: true });
    await expect(
      engine.updateSession({ sessionId: session.id, title: "   " }),
    ).rejects.toThrow("session title cannot be empty");

    // A follow-up sent while a turn is in flight waits in the inbox.
    await engine.sendPrompt(session.id, { text: "run the tests" });
    await engine.sendPrompt(session.id, { text: "then lint", delivery: "queue" });
    await flushMicrotasks();

    const queued = (await engine.listInbox(session.id))[0];
    if (queued === undefined) {
      throw new Error("expected a queued inbox item");
    }
    expect(queued).toMatchObject({ type: "user", delivery: "queue", text: "then lint" });
    await engine.updateInbox(session.id, queued.id, "steer");
    expect((await engine.listInbox(session.id))[0]?.delivery).toBe("steer");
    await engine.cancelInbox(session.id, queued.id);
    await expect(engine.listInbox(session.id)).resolves.toEqual([]);

    await engine.replyPermission(permissionRequest(events).requestId, "always");
    const rules = await engine.listSavedPermissions();
    const rule = rules[0];
    if (rule === undefined) {
      throw new Error("expected a saved permission rule");
    }
    await engine.updateSavedPermission(rule.id, { resource: "git status" });
    expect((await engine.listSavedPermissions())[0]).toMatchObject({
      id: rule.id,
      action: "shell",
      resource: "git status",
    });
    await expect(engine.updateSavedPermission("rule-missing", {})).rejects.toThrow(
      "unknown saved permission",
    );

    const forked = await engine.forkSession(session.id);
    expect(forked.id).not.toBe(session.id);
    const exported = await engine.exportSession(session.id);
    expect(exported.session.id).toBe(session.id);
    expect(exported.messages.length).toBeGreaterThanOrEqual(2);
    const partial = await engine.forkSession(forked.id, exported.messages.at(-1)?.id);
    expect(partial.id).not.toBe(forked.id);
    expect(await engine.history(partial.id)).toEqual(exported.messages.slice(0, -1));

    const usage = await engine.contextUsage(session.id);
    expect(usage.limit).toBe(200_000);
    expect(usage.buckets[0]).toMatchObject({ id: "baseline", tokens: 1_200 });
    await expect(engine.compactSession(session.id)).resolves.toBeUndefined();
    await expect(engine.usageLimits()).resolves.toBeNull();

    const worktree = await engine.createWorktree("project-1", { name: "probe" });
    expect(worktree).toBe("/tmp/griphook-fake-worktrees/probe");
    await expect(engine.listWorktrees("project-1")).resolves.toEqual([worktree]);
    await engine.removeWorktree("project-1", worktree);
    await expect(engine.listWorktrees("project-1")).resolves.toEqual([]);

    expect((await engine.vcsStatus()).map((file) => file.status)).toEqual([
      "modified",
      "added",
    ]);
    await expect(engine.listBranches()).resolves.toEqual(["main"]);
    await expect(engine.searchFiles(DIRECTORY, "session")).resolves.toEqual(["src/session.ts"]);
    await expect(engine.searchFiles(DIRECTORY, "src", 1)).resolves.toEqual(["src/example.ts"]);

    await engine.stopEngine(handle);
  });

  it("lists project commands and runs one as a turn", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);

    await expect(engine.listCommands(DIRECTORY)).resolves.toEqual([
      { name: "review", description: "Review the current changes" },
      { name: "summarize", description: "Summarize this conversation" },
    ]);

    const events = subscribe(engine, session.id);
    await engine.runCommand(session.id, "/review", "the diff", ["/tmp/example.ts"]);
    await flushMicrotasks();

    expect(events.map((event) => event.type)).toEqual(["text-delta", "step-end"]);
    expect(events[0]).toMatchObject({
      type: "text-delta",
      delta: "Ran /review the diff (1 file).",
    });
    await expect(engine.history(session.id)).resolves.toMatchObject([
      { role: "user", text: "/review the diff" },
      { role: "assistant", text: "Ran /review the diff (1 file)." },
    ]);
    await expect(engine.runCommand("missing", "review", "")).rejects.toThrow(
      "unknown session",
    );

    await engine.stopEngine(handle);
  });

  it("lists global and project skills and activates one", async () => {
    const engine = new InMemoryEngine();
    const handle = await engine.startEngine(DIRECTORY);
    const session = await engine.createSession(DIRECTORY);

    const skills = await engine.listSkills(DIRECTORY);
    expect(skills.map((skill) => skill.name)).toEqual(["global-demo", "project-demo"]);
    expect(skills[1]?.path).toContain(`${DIRECTORY}/.opencode/skills/`);

    await expect(
      engine.activateSkill(session.id, "skill-global-demo"),
    ).resolves.toBeUndefined();
    await expect(engine.activateSkill(session.id, "missing-skill")).rejects.toThrow(
      "unknown skill",
    );
    await expect(engine.activateSkill("missing-session", "skill-global-demo")).rejects.toThrow(
      "unknown session",
    );

    await engine.stopEngine(handle);
  });

  it("opens a fake terminal, runs commands, and replays the buffer", async () => {
    const engine = new InMemoryEngine();
    await engine.startEngine(DIRECTORY);
    const output: string[] = [];
    const unsubscribe = engine.onTerminalEvent((event) => {
      if (event.type === "output") {
        output.push(event.data);
      }
    });

    const info = await engine.ensureTerminal({ directory: DIRECTORY, cols: 80, rows: 24 });
    expect(info.replay).toContain("Griphook fake terminal");
    await engine.writeTerminal(info.id, "pwd\r");
    expect(output.join("")).toContain(DIRECTORY);
    await engine.writeTerminal(info.id, "echo hello\r");
    expect(output.join("")).toContain("hello");

    const again = await engine.ensureTerminal({ directory: DIRECTORY, cols: 90, rows: 30 });
    expect(again.id).toBe(info.id);
    expect(again.replay).toContain("pwd");

    await engine.closeTerminal(info.id);
    unsubscribe();
  });
});
