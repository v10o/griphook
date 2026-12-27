import type { V2Event } from "@opencode/client/promise";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import type { EngineService } from "../../src/main/engine/opencode/opencode-engine";
import { OpencodeEngine } from "../../src/main/engine/opencode/opencode-engine";
import type { EngineEvent, EngineMessage } from "../../src/shared/engine-types";

type TestClient = NonNullable<ReturnType<EngineService["createClient"]>>;
import type { ServiceStatus } from "../../src/main/service/service";

const STATUS: ServiceStatus = {
  state: "ready",
  url: "http://127.0.0.1:4096",
  version: "2.5.1",
  restarts: 0,
  error: null,
};

class EventFeed {
  private readonly queue: V2Event[] = [];
  private waiter: (() => void) | null = null;

  push(event: V2Event): void {
    this.queue.push(event);
    this.waiter?.();
  }

  async *subscribe(options?: { readonly signal?: AbortSignal }): AsyncIterable<V2Event> {
    while (options?.signal?.aborted !== true) {
      const next = this.queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
        options?.signal?.addEventListener("abort", () => { resolve(); }, { once: true });
      });
      this.waiter = null;
    }
  }
}

function event(type: V2Event["type"], data: Record<string, unknown>): V2Event {
  return { id: `event-${String(Math.random())}`, created: Date.now(), type, data } as V2Event;
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe("OpencodeEngine", () => {
  it("maps upstream events to the public taxonomy and keeps auth in main", async () => {
    const feed = new EventFeed();
    const sessionInfo = {
      id: "session-1",
      location: { directory: "/repo" },
      time: { created: 1000, updated: 1000 },
    };
    const client = {
      session: {
        create: vi.fn(async () => sessionInfo),
        prompt: vi.fn(async () => ({ id: "message-1" })),
        context: vi.fn(async () => []),
        diff: vi.fn(async () => []),
        interrupt: vi.fn(async () => ({ interrupted: true })),
      },
      permission: {
        reply: vi.fn(async () => undefined),
        saved: {
          list: vi.fn(async () => []),
          remove: vi.fn(async () => undefined),
        },
      },
      event: {
        subscribe: feed.subscribe.bind(feed),
      },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    const handle = await engine.startEngine("/repo");
    const session = await engine.createSession("/repo", { title: "Smoke" });
    const events: EngineEvent[] = [];
    engine.events$(session.id).subscribe((item) => {
      events.push(item);
    });

    await engine.sendPrompt(session.id, {
      text: "hello",
      files: ["/tmp/example.ts"],
      delivery: "steer",
    });
    expect(client.session.prompt).toHaveBeenCalledWith({
      sessionID: session.id,
      text: "hello",
      files: [{ uri: "file:///tmp/example.ts", name: "example.ts" }],
      delivery: "steer",
    });
    await flush();

    feed.push(
      event("session.reasoning.delta", {
        sessionID: session.id,
        assistantMessageID: "assistant-1",
        ordinal: 0,
        delta: "thinking",
      }),
    );
    feed.push(
      event("session.text.delta", {
        sessionID: session.id,
        assistantMessageID: "assistant-1",
        ordinal: 0,
        delta: "Hello",
      }),
    );
    feed.push(
      event("session.tool.input.started", {
        sessionID: session.id,
        assistantMessageID: "assistant-1",
        id: "tool-1",
        name: "bash",
      }),
    );
    feed.push(
      event("session.tool.called", {
        sessionID: session.id,
        assistantMessageID: "assistant-1",
        id: "tool-1",
        input: { command: "ls" },
        executed: false,
      }),
    );
    feed.push(
      event("permission.asked", {
        id: "permission-1",
        sessionID: session.id,
        action: "bash",
        resources: ["ls"],
        message: "Run ls?",
      }),
    );
    await flush();

    expect(events.map((item) => item.type)).toEqual([
      "reasoning-delta",
      "text-delta",
      "tool-start",
      "permission-request",
    ]);
    if (events[2]?.type === "tool-start") {
      expect(events[2]).toMatchObject({ tool: "bash", input: { command: "ls" } });
    }

    await engine.replyPermission("permission-1", "once");
    expect(client.permission.reply).toHaveBeenCalledWith({
      sessionID: session.id,
      requestID: "permission-1",
      decision: "once",
    });

    feed.push(
      event("session.tool.success", {
        sessionID: session.id,
        assistantMessageID: "assistant-1",
        id: "tool-1",
        content: [{ type: "text", text: "file.txt" }],
        executed: true,
      }),
    );
    feed.push(event("session.idle", { sessionID: session.id }));
    await flush();

    expect(events.map((item) => item.type)).toEqual([
      "reasoning-delta",
      "text-delta",
      "tool-start",
      "permission-request",
      "tool-end",
      "step-end",
    ]);
    const toolEnd = events[4];
    expect(toolEnd?.type).toBe("tool-end");
    if (toolEnd?.type === "tool-end") {
      expect(toolEnd.status).toBe("ok");
      expect(toolEnd.output).toBe("file.txt");
    }
    expect(JSON.stringify(events)).not.toContain("password");

    await engine.cancelPrompt(session.id);
    expect(client.session.interrupt).toHaveBeenCalledWith({ sessionID: session.id });
    await engine.stopEngine(handle);
    expect(service.stop).toHaveBeenCalled();
  });

  it("passes a session model through when creating a session", async () => {
    const sessionInfo = {
      id: "session-1",
      projectID: "project-1",
      location: { directory: "/repo" },
      time: { created: 1, updated: 1 },
    };
    const create = vi.fn(async () => sessionInfo);
    const client = {
      session: { create, context: vi.fn(async () => []), interrupt: vi.fn() },
      permission: { reply: vi.fn() },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    const handle = await engine.startEngine("/repo");

    await engine.createSession("/repo", { model: "anthropic/claude-sonnet-4-5" });
    expect(create).toHaveBeenCalledWith({
      location: { directory: "/repo" },
      model: { providerID: "anthropic", id: "claude-sonnet-4-5" },
    });

    // Model ids may contain slashes; only the first one separates the provider.
    await engine.createSession("/repo", { model: "openrouter/anthropic/claude-3.5" });
    expect(create).toHaveBeenLastCalledWith({
      location: { directory: "/repo" },
      model: { providerID: "openrouter", id: "anthropic/claude-3.5" },
    });

    await expect(engine.createSession("/repo", { model: "claude-sonnet-4-5" })).rejects.toThrow(
      "expected providerID/modelID",
    );
    expect(create).toHaveBeenCalledTimes(2);
    await engine.stopEngine(handle);
  });

  it("lists engine sessions for a directory", async () => {
    const client = {
      session: {
        create: vi.fn(),
        prompt: vi.fn(),
        context: vi.fn(async () => []),
        list: vi.fn(async () => ({
          data: [
            {
              id: "session-1",
              projectID: "project-1",
              location: { directory: "/repo" },
              time: { created: 10, updated: 20 },
              title: "Review",
            },
          ],
          cursor: {},
        })),
        diff: vi.fn(async () => []),
        interrupt: vi.fn(),
      },
      permission: {
        reply: vi.fn(),
        saved: { list: vi.fn(async () => []), remove: vi.fn(async () => undefined) },
      },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");
    await expect(engine.listSessions({ directory: "/repo" })).resolves.toEqual([
      {
        id: "session-1",
        projectID: "project-1",
        directory: "/repo",
        createdAt: 10,
        updatedAt: 20,
        title: "Review",
        archived: false,
        busySince: null,
        outcome: null,
        model: null,
        agent: null,
      },
    ]);
    expect(client.session.list).toHaveBeenCalledWith({ directory: "/repo" });

    // A session learned from a list can be prompted after a relaunch.
    await engine.sendPrompt("session-1", { text: "resume" });
    expect(client.session.prompt).toHaveBeenCalledWith(
      expect.objectContaining({ sessionID: "session-1", text: "resume" }),
    );
  });

  it("maps activity, pending permissions, and renames", async () => {
    const sessionInfo = {
      id: "session-1",
      projectID: "project-1",
      location: { directory: "/repo" },
      time: { created: 10, updated: 30, busy: 25 },
      title: "Renamed",
      outcome: "interrupted",
    };
    const client = {
      session: {
        create: vi.fn(),
        get: vi.fn(async () => sessionInfo),
        update: vi.fn(async () => undefined),
        active: vi.fn(async () => ({
          "session-1": { type: "running" },
          "session-2": { type: "idle" },
        })),
        prompt: vi.fn(),
        context: vi.fn(async () => []),
        list: vi.fn(),
        diff: vi.fn(async () => []),
        interrupt: vi.fn(),
      },
      permission: {
        reply: vi.fn(),
        request: {
          list: vi.fn(async () => ({
            location: { directory: "/repo" },
            data: [
              {
                id: "request-1",
                sessionID: "session-1",
                action: "shell",
                resources: ["ls -la"],
                save: ["ls *"],
              },
              {
                id: "request-2",
                sessionID: "session-2",
                action: "write",
                resources: ["/repo/src/app.ts"],
                message: "The agent wants to edit a file.",
              },
            ],
          })),
        },
        saved: { list: vi.fn(async () => []), remove: vi.fn(async () => undefined) },
      },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");

    await expect(engine.runningSessions()).resolves.toEqual(["session-1"]);
    await expect(engine.pendingPermissions("/repo")).resolves.toEqual([
      {
        requestId: "request-1",
        sessionId: "session-1",
        action: "shell",
        details: { resources: ["ls -la"], save: ["ls *"] },
      },
      {
        requestId: "request-2",
        sessionId: "session-2",
        action: "write",
        description: "The agent wants to edit a file.",
        details: { resources: ["/repo/src/app.ts"], save: [] },
      },
    ]);
    expect(client.permission.request.list).toHaveBeenCalledWith({
      location: { directory: "/repo" },
    });
    // "request-1" never arrived as an ask event here: the list alone must be
    // enough to answer it.
    await engine.replyPermission("request-1", "once");
    expect(client.permission.reply).toHaveBeenCalledWith({
      sessionID: "session-1",
      requestID: "request-1",
      decision: "once",
    });
    await expect(engine.replyPermission("request-2", "reject")).resolves.toBeUndefined();

    const renamed = await engine.renameSession("session-1", "  Renamed  ");
    expect(client.session.update).toHaveBeenCalledWith({
      sessionID: "session-1",
      title: "Renamed",
    });
    expect(renamed).toMatchObject({
      title: "Renamed",
      outcome: "interrupted",
      busySince: 25,
      updatedAt: 30,
    });

    await expect(engine.renameSession("session-1", "   ")).rejects.toThrow("cannot be empty");
    await expect(engine.sendPrompt("session-1", { text: "after rename" })).resolves.toBeUndefined();
  });

  it("maps session file diffs", async () => {
    const client = {
      session: {
        create: vi.fn(),
        prompt: vi.fn(),
        context: vi.fn(async () => []),
        diff: vi.fn(async () => [
          {
            file: "src/example.ts",
            patch: "@@ -1 +1 @@\n-export const ok = false;\n+export const ok = true;\n",
            additions: 1,
            deletions: 1,
            status: "modified",
            more: true,
          },
        ]),
        interrupt: vi.fn(),
      },
      permission: {
        reply: vi.fn(),
        saved: { list: vi.fn(async () => []), remove: vi.fn(async () => undefined) },
      },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");
    await expect(engine.diff("session-1")).resolves.toEqual([
      {
        file: "src/example.ts",
        patch: "@@ -1 +1 @@\n-export const ok = false;\n+export const ok = true;\n",
        additions: 1,
        deletions: 1,
        status: "modified",
        more: true,
      },
    ]);
  });

  it("lists and revokes saved permission rules", async () => {
    const client = {
      session: {
        create: vi.fn(),
        prompt: vi.fn(),
        context: vi.fn(async () => []),
        diff: vi.fn(async () => []),
        interrupt: vi.fn(),
      },
      permission: {
        reply: vi.fn(),
        saved: {
          list: vi.fn(async () => [
            {
              id: "rule-1",
              projectID: "project-1",
              action: "shell",
              resource: "pnpm test",
              time: { created: 10, updated: 20 },
            },
          ]),
          remove: vi.fn(async () => undefined),
        },
      },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");

    await expect(engine.listSavedPermissions()).resolves.toEqual([
      {
        id: "rule-1",
        projectID: "project-1",
        action: "shell",
        resource: "pnpm test",
        createdAt: 10,
        updatedAt: 20,
      },
    ]);
    await engine.revokeSavedPermission("rule-1");
    expect(client.permission.saved.remove).toHaveBeenCalledWith({ id: "rule-1" });
  });

  it("maps durable history for resume", async () => {
    const history = [
      {
        id: "message-user",
        type: "user",
        text: "hello",
        time: { created: 1 },
      },
      {
        id: "message-assistant",
        type: "assistant",
        time: { created: 2 },
        content: [
          { type: "text", text: "done" },
          { type: "reasoning", text: "thought" },
          {
            type: "tool",
            id: "tool-1",
            name: "bash",
            state: {
              status: "completed",
              input: { command: "ls" },
              content: [{ type: "text", text: "file.txt" }],
            },
            time: { created: 3 },
          },
        ],
      },
    ];
    const client = {
      session: {
        create: vi.fn(),
        prompt: vi.fn(),
        context: vi.fn(async () => history),
        interrupt: vi.fn(),
      },
      permission: { reply: vi.fn() },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");
    const messages: readonly EngineMessage[] = await engine.history("session-1");

    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ role: "user", text: "hello" });
    expect(messages[1]).toMatchObject({ role: "assistant", text: "done", reasoning: "thought" });
    expect(messages[1]?.tools[0]).toMatchObject({
      tool: "bash",
      status: "ok",
      output: "file.txt",
    });
  });

  it("maps question forms, answers them, and clears them when resolved", async () => {
    const feed = new EventFeed();
    const form = {
      id: "form-1",
      sessionID: "session-1",
      title: "Questions",
      fields: [
        {
          key: "q0",
          title: "Docker command",
          description: "Pick one",
          type: "string",
          required: true,
          options: [
            {
              value: "List running containers",
              label: "List running containers",
              description: "docker ps",
            },
          ],
        },
        {
          key: "q1",
          type: "multiselect",
          options: [{ value: "Include sizes", label: "Include sizes" }],
          default: ["Include sizes"],
        },
      ],
    };
    const list = vi.fn(async () => [form]);
    const reply = vi.fn(async () => undefined);
    const cancel = vi.fn(async () => undefined);
    const sessionInfo = {
      id: "session-1",
      location: { directory: "/repo" },
      time: { created: 1, updated: 1 },
    };
    const client = {
      session: {
        create: vi.fn(async () => sessionInfo),
        get: vi.fn(async () => sessionInfo),
        update: vi.fn(async () => undefined),
        active: vi.fn(async () => ({})),
        prompt: vi.fn(async () => ({ id: "message-1" })),
        context: vi.fn(async () => []),
        diff: vi.fn(async () => []),
        interrupt: vi.fn(async () => ({ interrupted: true })),
        form: { list, reply, cancel },
      },
      permission: { reply: vi.fn(async () => undefined) },
      event: { subscribe: feed.subscribe.bind(feed) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");
    const session = await engine.createSession("/repo");
    const events: EngineEvent[] = [];
    engine.events$(session.id).subscribe((item) => {
      events.push(item);
    });

    feed.push(event("form.created", { form }));
    await flush();

    const request = events.find((item) => item.type === "form-request");
    expect(request?.type === "form-request" ? request.form : null).toMatchObject({
      id: "form-1",
      sessionId: "session-1",
      title: "Questions",
      fields: [
        { key: "q0", type: "string", description: "Pick one", required: true },
        { key: "q1", type: "multiselect", defaultValue: ["Include sizes"] },
      ],
    });

    await expect(engine.pendingForms("session-1")).resolves.toHaveLength(1);
    expect(list).toHaveBeenCalledWith({ sessionID: "session-1" });

    await engine.replyForm("form-1", { q0: "List running containers", q1: [] });
    expect(reply).toHaveBeenCalledWith({
      sessionID: "session-1",
      formID: "form-1",
      answer: { q0: "List running containers", q1: [] },
    });

    feed.push(event("form.replied", { id: "form-1", sessionID: "session-1", answer: {} }));
    await flush();
    expect(events.some((item) => item.type === "form-resolved" && item.formId === "form-1")).toBe(
      true,
    );

    await expect(engine.cancelForm("form-1")).rejects.toThrow("unknown form");
  });

  it("moves a session to a resolved directory", async () => {
    const move = vi.fn(async () => undefined);
    const client = {
      session: {
        create: vi.fn(),
        move,
        context: vi.fn(async () => []),
        interrupt: vi.fn(),
      },
      permission: { reply: vi.fn() },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");
    await engine.moveSession("session-1", process.cwd());

    expect(move).toHaveBeenCalledWith({
      sessionID: "session-1",
      directory: process.cwd(),
    });
  });

  it("rejects a move to a missing directory before calling the engine", async () => {
    const move = vi.fn(async () => undefined);
    const client = {
      session: {
        create: vi.fn(),
        move,
        context: vi.fn(async () => []),
        interrupt: vi.fn(),
      },
      permission: { reply: vi.fn() },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    await engine.startEngine("/repo");
    const missing = join(tmpdir(), `griphook-missing-${String(Date.now())}`);

    await expect(engine.moveSession("session-1", missing)).rejects.toThrow(
      "directory does not exist",
    );
    expect(move).not.toHaveBeenCalled();
  });

  it("maps models, session edits, exports, context, inbox, worktrees, and vcs", async () => {
    const sessionInfo = {
      id: "session-1",
      projectID: "project-1",
      location: { directory: "/repo" },
      time: { created: 10, updated: 20 },
      model: { id: "claude-sonnet", providerID: "anthropic" },
      agent: "build",
    };
    const update = vi.fn(async () => undefined);
    const switchModel = vi.fn(async () => undefined);
    const fork = vi.fn(async () => ({ ...sessionInfo, id: "session-2" }));
    const inbox = {
      list: vi.fn(async () => [
        {
          id: "inbox-1",
          sessionID: "session-1",
          time: { created: 5 },
          type: "user",
          payload: { text: "queued prompt" },
          delivery: "queue",
        },
        {
          id: "inbox-2",
          sessionID: "session-1",
          time: { created: 6 },
          type: "compaction",
          payload: {},
          delivery: "steer",
        },
      ]),
      cancel: vi.fn(async () => undefined),
      update: vi.fn(async () => undefined),
    };
    const listModels = vi.fn(async () => ({
      data: [
        {
          id: "claude",
          modelID: "claude-sonnet",
          providerID: "anthropic",
          name: "Claude Sonnet",
          status: "active",
          enabled: true,
          limit: { context: 200_000, output: 32_000 },
          variants: [{ id: "low" }, { id: "high" }],
        },
        {
          id: "zen",
          modelID: "zen-model",
          providerID: "opencode",
          name: "Vendor model",
          status: "active",
          enabled: true,
          limit: { context: 128_000, output: 16_000 },
          variants: [],
        },
      ],
    }));
    const listProviders = vi.fn(async () => ({
      data: [
        { id: "anthropic", name: "Anthropic", integrationID: "anthropic", activation: "enabled" },
        { id: "opencode", name: "Vendor", integrationID: "opencode", activation: "enabled" },
      ],
    }));
    const listCredentials = vi.fn(async () => [
      {
        id: "cred-1",
        integrationID: "anthropic",
        label: "Griphook",
        active: true,
        value: { type: "key", key: "sk-test" },
      },
    ]);
    const limits = vi.fn(async () => ({
      data: {
        workspace: { id: "ws-1", name: "Local", usageURL: "https://example.test/usage" },
        budgets: [
          { id: "budget-1", limit: 10, spent: 2, scope: "combined", per: "set", resetsAt: 99 },
        ],
      },
    }));
    const worktreeList = vi.fn(async () => [{ directory: "/tmp/worktree-1" }]);
    const worktreeCreate = vi.fn(async () => ({ directory: "/tmp/worktree-2" }));
    const worktreeRemove = vi.fn(async () => undefined);
    const updateSaved = vi.fn(async () => undefined);
    const compact = vi.fn(async () => ({ id: "inbox-3" }));
    const exportSession = vi.fn(async () => ({
      info: sessionInfo,
      messages: [
        { id: "message-1", type: "user", text: "hello", time: { created: 1 } },
      ],
    }));

    const client = {
      session: {
        create: vi.fn(),
        get: vi.fn(async () => sessionInfo),
        update,
        switchModel,
        fork,
        compact,
        inbox,
        context: vi.fn(async () => []),
        interrupt: vi.fn(),
      },
      permission: {
        reply: vi.fn(),
        saved: {
          list: vi.fn(async () => []),
          remove: vi.fn(async () => undefined),
          update: updateSaved,
        },
      },
      model: { list: listModels },
      provider: { list: listProviders },
      credential: { list: listCredentials },
      config: { get: vi.fn(async () => []) },
      usage: { limits },
      worktree: { list: worktreeList, create: worktreeCreate, remove: worktreeRemove },
      vcs: {
        status: vi.fn(async () => ({
          data: [{ file: "src/a.ts", additions: 2, deletions: 1, status: "modified" }],
        })),
        diff: vi.fn(async () => ({
          data: [
            {
              file: "src/a.ts",
              patch: "@@ -1 +2 @@",
              additions: 2,
              deletions: 1,
              status: "modified",
              more: true,
            },
          ],
        })),
        branch: { list: vi.fn(async () => ({ data: ["main", "dev"] })) },
      },
      file: { find: vi.fn(async () => ({ data: [{ path: "src/a.ts", type: "file" }] })) },
      experimental: {
        session: {
          contextUsage: vi.fn(async () => ({
            estimatedTotal: 500,
            window: { measured: 100, limit: 200_000, lastOutput: 3, lastReasoning: 4 },
            compacted: false,
            compactionCount: 1,
            buckets: [{ id: "files", tokens: 10, count: 2 }],
          })),
          export: exportSession,
        },
      },
      event: { subscribe: vi.fn(() => (async function* () {})()) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    const handle = await engine.startEngine("/repo");

    await expect(engine.listModels("/repo")).resolves.toEqual([
      {
        providerID: "anthropic",
        id: "claude-sonnet",
        name: "Claude Sonnet",
        status: "active",
        enabled: true,
        contextLimit: 200_000,
        outputLimit: 32_000,
        variants: ["low", "high"],
      },
    ]);

    await engine.setSessionModel("session-1", "anthropic/claude-sonnet");
    expect(switchModel).toHaveBeenCalledWith({
      sessionID: "session-1",
      model: { providerID: "anthropic", id: "claude-sonnet" },
    });

    const updated = await engine.updateSession({
      sessionId: "session-1",
      title: "Renamed",
      archived: true,
      permissions: [{ action: "shell", resource: "git status", effect: "ask" }],
    });
    expect(update).toHaveBeenCalledWith({
      sessionID: "session-1",
      title: "Renamed",
      archived: true,
      permissions: [{ action: "shell", resource: "git status", effect: "ask" }],
    });
    expect(updated.model).toBe("anthropic/claude-sonnet");
    expect(updated.agent).toBe("build");

    await expect(engine.forkSession("session-1", "message-1")).resolves.toMatchObject({
      id: "session-2",
    });
    expect(fork).toHaveBeenCalledWith({ sessionID: "session-1", before: "message-1" });

    const exported = await engine.exportSession("session-1");
    expect(exportSession).toHaveBeenCalledWith({ sessionID: "session-1", sanitize: true });
    expect(exported.messages).toEqual([
      {
        id: "message-1",
        role: "user",
        text: "hello",
        reasoning: "",
        tools: [],
        createdAt: 1,
      },
    ]);

    await engine.compactSession("session-1");
    expect(compact).toHaveBeenCalledWith({ sessionID: "session-1" });

    await expect(engine.contextUsage("session-1")).resolves.toEqual({
      estimatedTotal: 500,
      limit: 200_000,
      measured: 100,
      lastOutput: 3,
      lastReasoning: 4,
      compacted: false,
      compactionCount: 1,
      buckets: [{ id: "files", tokens: 10, count: 2 }],
    });

    await expect(engine.usageLimits("/repo")).resolves.toEqual({
      workspace: { id: "ws-1", name: "Local", usageURL: "https://example.test/usage" },
      budgets: [{ id: "budget-1", limit: 10, spent: 2, scope: "combined", per: "set", resetsAt: 99 }],
    });

    await expect(engine.listInbox("session-1")).resolves.toEqual([
      {
        id: "inbox-1",
        type: "user",
        delivery: "queue",
        text: "queued prompt",
        createdAt: 5,
      },
      { id: "inbox-2", type: "compaction", delivery: "steer", text: "", createdAt: 6 },
    ]);
    await engine.cancelInbox("session-1", "inbox-1");
    expect(inbox.cancel).toHaveBeenCalledWith({ sessionID: "session-1", inboxID: "inbox-1" });
    await engine.updateInbox("session-1", "inbox-2", "queue");
    expect(inbox.update).toHaveBeenCalledWith({
      sessionID: "session-1",
      inboxID: "inbox-2",
      delivery: "queue",
    });

    await expect(engine.listWorktrees("project-1")).resolves.toEqual(["/tmp/worktree-1"]);
    await expect(engine.createWorktree("project-1", { name: "probe" })).resolves.toBe(
      "/tmp/worktree-2",
    );
    expect(worktreeCreate).toHaveBeenCalledWith({ projectID: "project-1", name: "probe" });
    await engine.removeWorktree("project-1", "/tmp/worktree-2");
    expect(worktreeRemove).toHaveBeenCalledWith({
      projectID: "project-1",
      directory: "/tmp/worktree-2",
      force: true,
    });

    await expect(engine.vcsStatus("/repo")).resolves.toEqual([
      { file: "src/a.ts", additions: 2, deletions: 1, status: "modified" },
    ]);
    await expect(engine.workingDiff("/repo")).resolves.toEqual([
      {
        file: "src/a.ts",
        patch: "@@ -1 +2 @@",
        additions: 2,
        deletions: 1,
        status: "modified",
        more: true,
      },
    ]);
    await expect(engine.listBranches("/repo", 5)).resolves.toEqual(["main", "dev"]);
    await expect(engine.searchFiles("/repo", "a.ts", 3)).resolves.toEqual(["src/a.ts"]);

    await engine.updateSavedPermission("rule-1", { resource: "git status" });
    expect(updateSaved).toHaveBeenCalledWith({ id: "rule-1", resource: "git status" });

    await engine.stopEngine(handle);
  });

  it("lists project commands and runs one through the client", async () => {
    const feed = new EventFeed();
    const sessionInfo = {
      id: "session-1",
      location: { directory: "/repo" },
      time: { created: 1000, updated: 1000 },
    };
    const commandList = vi.fn(async () => ({
      location: { directory: "/repo" },
      data: [
        { name: "review", description: "Review the changes" },
        { name: "summarize" },
      ],
    }));
    const sessionCommand = vi.fn(async () => undefined);
    const client = {
      session: {
        create: vi.fn(async () => sessionInfo),
        command: sessionCommand,
      },
      command: { list: commandList },
      event: { subscribe: feed.subscribe.bind(feed) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    const handle = await engine.startEngine("/repo");
    const session = await engine.createSession("/repo");

    await expect(engine.listCommands("/repo")).resolves.toEqual([
      { name: "review", description: "Review the changes" },
      { name: "summarize", description: null },
    ]);
    expect(commandList).toHaveBeenCalledWith({ location: { directory: "/repo" } });

    await engine.runCommand(session.id, "/review", "the diff", ["/tmp/a.ts"]);
    expect(sessionCommand).toHaveBeenCalledWith({
      sessionID: session.id,
      name: "review",
      text: "the diff",
      files: [{ uri: "file:///tmp/a.ts", name: "a.ts" }],
    });

    await engine.stopEngine(handle);
  });

  it("lists skills and activates one for a session", async () => {
    const feed = new EventFeed();
    const sessionInfo = {
      id: "session-1",
      location: { directory: "/repo" },
      time: { created: 1000, updated: 1000 },
    };
    const skillList = vi.fn(async () => ({
      location: { directory: "/repo" },
      data: [
        {
          id: "skill-demo",
          name: "demo",
          description: "A demo skill",
          autoinvoke: true,
          path: "/repo/.opencode/skills/demo/SKILL.md",
        },
        {
          id: "skill-opencode",
          name: "OpenCode",
          path: "skill://opencode/SKILL.md",
        },
      ],
    }));
    const activate = vi.fn(async () => undefined);
    const client = {
      session: {
        create: vi.fn(async () => sessionInfo),
      },
      skill: { list: skillList },
      experimental: {
        session: { skill: activate },
      },
      event: { subscribe: feed.subscribe.bind(feed) },
    } as unknown as TestClient;
    const service: EngineService = {
      start: vi.fn(async () => STATUS),
      stop: vi.fn(async () => undefined),
      getStatus: () => STATUS,
      createClient: () => client,
      onStatusChange: () => () => undefined,
    };

    const engine = new OpencodeEngine({ service });
    const handle = await engine.startEngine("/repo");
    const session = await engine.createSession("/repo");

    await expect(engine.listSkills("/repo")).resolves.toEqual([
      {
        id: "skill-demo",
        name: "demo",
        description: "A demo skill",
        autoinvoke: true,
        path: "/repo/.opencode/skills/demo/SKILL.md",
      },
      {
        id: "skill-opencode",
        name: "OpenCode",
        description: null,
        autoinvoke: false,
        path: "skill://opencode/SKILL.md",
      },
    ]);
    expect(skillList).toHaveBeenCalledWith({ location: { directory: "/repo" } });

    await engine.activateSkill(session.id, "skill-demo");
    expect(activate).toHaveBeenCalledWith({ sessionID: session.id, id: "skill-demo" });
    await expect(engine.activateSkill("missing", "skill-demo")).rejects.toThrow(
      "unknown session",
    );

    await engine.stopEngine(handle);
  });
});
