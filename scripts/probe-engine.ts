#!/usr/bin/env node
/**
 * Engine capability probe.
 *
 * Starts the pinned engine on a throwaway git repository and calls every API
 * the v2 stories depend on, then writes a report under docs/engine/. The point
 * is to learn what the pinned release actually does before the adapter grows
 * surface for it: several of these endpoints are experimental.
 *
 * Runs fully isolated: engine state, data, config and cache live under a temp
 * directory, so the user's own engine and sessions are untouched. With no
 * credentials available, probes that need a model call are listed as not
 * exercised rather than skipped silently.
 *
 * Usage: pnpm probe:engine [--keep] [--help]
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { OpenCode } from "@opencode/client/promise";
import { ensure, headers, stop } from "@opencode/client/service";
import type {
  ConfigEntry,
  CredentialEntry,
  FileSystemEntry,
  ModelInfo,
  PermissionSavedInfo,
  Project,
  SessionContextUsageInfo,
  SessionInboxInfo,
  SessionTransferData,
  VcsBase,
  VcsBranchList,
  VcsFileStatus,
  VcsInfo,
  WorktreeInfo,
} from "@opencode/client/promise";

const execFileAsync = promisify(execFile);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BINARY_PATH = join(REPO_ROOT, "resources", "bin", "opencode");
const LOCK_PATH = join(REPO_ROOT, "src", "main", "engine", "opencode", "engine.lock.json");
const REPORT_DIR = join(REPO_ROOT, "docs", "engine");
const PROBE_TIMEOUT_MS = 15_000;
const EVENT_TIMEOUT_MS = 5_000;

type Status = "ok" | "failed" | "skipped";

interface ProbeResult {
  readonly id: string;
  readonly story: string;
  readonly status: Status;
  readonly critical: boolean;
  readonly ms: number;
  readonly note: string;
}

/** A probe body either reports a note, or declares itself skipped. */
type Outcome = string | { readonly skipped: string };

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const record = error as unknown as Record<string, unknown>;
    const status = record["status"];
    const body = record["body"];
    const parts: string[] = [error.message];
    if (status !== undefined) {
      parts.push(`status ${String(status)}`);
    }
    if (body !== undefined) {
      parts.push(truncate(JSON.stringify(body), 180));
    }
    return parts.join(" · ");
  }
  return String(error);
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`;
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

function cell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}

async function git(cwd: string, args: readonly string[]): Promise<void> {
  await execFileAsync("git", [
    "-c",
    "user.email=probe@griphook.local",
    "-c",
    "user.name=Griphook Probe",
    "-C",
    cwd,
    ...args,
  ]);
}

/**
 * The engine's default service port is shared by every install, so a probe must
 * claim its own port instead of fighting a running app instance for it.
 */
async function freePort(): Promise<number> {
  return new Promise<number>((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("could not reserve a local port"));
        return;
      }
      const port = address.port;
      server.close(() => {
        resolvePort(port);
      });
    });
  });
}

function printUsage(): void {
  console.log(`Engine capability probe.

Usage:
  pnpm probe:engine [--keep] [--help]

Options:
  --keep   Keep the temp repo and engine state for inspection.
  --help   Show this message.

Exit codes: 0 all probes passed, 1 probe setup or engine start failed,
2 a critical probe failed.`);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    printUsage();
    return 0;
  }
  const unknown = args.filter((arg) => arg !== "--keep");
  if (unknown.length > 0) {
    console.error(`unknown argument: ${unknown.join(" ")}\n`);
    printUsage();
    return 1;
  }
  const keep = args.includes("--keep");

  const lock = JSON.parse(await readFile(LOCK_PATH, "utf8")) as { version?: unknown };
  const version = typeof lock.version === "string" ? lock.version : null;
  if (version === null) {
    console.error(`engine.lock.json has no version at ${LOCK_PATH}`);
    return 1;
  }
  if (!existsSync(BINARY_PATH)) {
    console.error(`engine binary missing at ${BINARY_PATH}; run pnpm fetch-engine`);
    return 1;
  }

  const root = await mkdtemp(join(tmpdir(), "griphook-probe-"));
  const repo = join(root, "repo");
  const empty = join(root, "empty");
  const stateHome = join(root, "state");
  const serviceFile = join(stateHome, "opencode", "service.json");
  const configDir = join(root, "config-opencode");

  await mkdir(repo, { recursive: true });
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(empty, { recursive: true });
  await mkdir(stateHome, { recursive: true });
  await mkdir(configDir, { recursive: true });
  await writeFile(
    join(configDir, "opencode.json"),
    `${JSON.stringify({ experimental: { todo: true } }, null, 2)}\n`,
  );
  await writeFile(join(repo, "README.md"), "# Griphook probe repo\n\nScratch repository.\n");
  await writeFile(join(repo, "src", "hello.ts"), 'export const hello = (): string => "hello";\n');
  await git(repo, ["init", "-b", "main"]);
  await git(repo, ["add", "-A"]);
  await git(repo, ["commit", "-m", "probe: initial commit"]);
  await writeFile(
    join(repo, "src", "hello.ts"),
    'export const hello = (): string => "hello world";\nexport const extra = 1;\n',
  );
  await writeFile(join(repo, "src", "added.ts"), "export const added = true;\n");

  console.log(`probe repo: ${repo}`);
  console.log(`isolated engine state: ${stateHome}`);

  const startedAt = Date.now();
  const port = await freePort();
  console.log(`engine port: ${String(port)}`);
  let endpoint: Awaited<ReturnType<typeof ensure>>;
  try {
    endpoint = await ensure({
      command: [BINARY_PATH, "serve", "--service", "--port", String(port)],
      version,
      file: serviceFile,
      env: {
        XDG_STATE_HOME: stateHome,
        XDG_DATA_HOME: join(root, "data"),
        XDG_CONFIG_HOME: join(root, "config"),
        XDG_CACHE_HOME: join(root, "cache"),
        OPENCODE_CONFIG_DIR: configDir,
        OPENCODE_FLAGS: "todo",
      },
      onStart: (reason) => {
        console.log(`engine starting (${reason})`);
      },
    });
  } catch (error) {
    console.error(`engine failed to start: ${errorMessage(error)}`);
    if (keep) {
      console.error(`kept: ${root}`);
    } else {
      await rm(root, { recursive: true, force: true });
    }
    return 1;
  }

  const client = OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) });
  const results: ProbeResult[] = [];

  const probe = async (
    id: string,
    story: string,
    critical: boolean,
    body: (signal: AbortSignal) => Promise<Outcome>,
  ): Promise<void> => {
    const started = Date.now();
    let result: ProbeResult;
    try {
      const outcome = await body(AbortSignal.timeout(PROBE_TIMEOUT_MS));
      result =
        typeof outcome === "string"
          ? {
              id,
              story,
              status: "ok",
              critical,
              ms: Date.now() - started,
              note: outcome,
            }
          : {
              id,
              story,
              status: "skipped",
              critical,
              ms: Date.now() - started,
              note: outcome.skipped,
            };
    } catch (error) {
      result = {
        id,
        story,
        status: "failed",
        critical,
        ms: Date.now() - started,
        note: errorMessage(error),
      };
    }
    results.push(result);
    const mark = result.status === "ok" ? "ok  " : result.status === "failed" ? "FAIL" : "skip";
    console.log(`${mark} ${id.padEnd(32)} ${String(result.ms).padStart(5)}ms  ${result.note}`);
  };

  const location = { directory: repo };
  const samples: Record<string, unknown> = {};

  let projectID: string | null = null;
  let sessionID: string | null = null;
  let permissionSessionID: string | null = null;
  let forkedID: string | null = null;
  let models: readonly ModelInfo[] = [];
  let worktree: string | null = null;

  await probe("server.info", "infra", true, async (signal) => {
    const info = await client.server.info({ signal });
    return `v${info.version}, pid ${String(info.pid)}`;
  });

  await probe("experimental.flag.get", "L-302", true, async (signal) => {
    const flags = await client.experimental.flag.get({ location }, { signal });
    const todo = flags.data["todo"] === true;
    return `todo flag ${todo ? "enabled" : "disabled"}`;
  });

  await probe("config.get", "L-704", false, async (signal) => {
    const entries: readonly ConfigEntry[] = await client.config.get({ location }, { signal });
    const document = entries.find((entry) => entry.type === "document");
    const experimental = document === undefined ? undefined : document.info.experimental;
    samples["configEntries"] = entries.length;
    return `${String(entries.length)} config entries, path ${
      document?.path ?? "none"
    }, experimental ${JSON.stringify(experimental ?? {})}`;
  });

  await probe("location.get", "L-103", true, async (signal) => {
    const info = await client.location.get({ location }, { signal });
    projectID = info.project.id;
    return `project ${info.project.id}, canonical ${info.project.canonical}`;
  });

  await probe("project.list", "L-103", false, async (signal) => {
    const projects: readonly Project[] = await client.project.list(undefined, { signal });
    const match = projects.find((entry) => entry.id === projectID);
    if (match !== undefined && projectID === null) {
      projectID = match.id;
    }
    return `${plural(projects.length, "project")}${match === undefined ? "" : ", probe repo registered"}`;
  });

  await probe("model.list", "L-203", false, async (signal) => {
    const output = await client.model.list({ location }, { signal });
    models = output.data;
    samples["models"] = models.slice(0, 5).map((model) => ({
      id: model.id,
      modelID: model.modelID,
      providerID: model.providerID,
      name: model.name,
    }));
    const sample = models
      .slice(0, 3)
      .map((model) => `${model.providerID}/${model.modelID}`)
      .join(", ");
    return `${plural(models.length, "model")}${sample === "" ? "" : ` (${sample})`}`;
  });

  await probe("model.default", "L-203", false, async (signal) => {
    const output = await client.model.default({ location }, { signal });
    return output.data === null
      ? "no default model"
      : `${output.data.providerID}/${output.data.modelID}`;
  });

  await probe("integration.list", "L-702", false, async (signal) => {
    const output = await client.integration.list({ location }, { signal });
    const list = output.data;
    samples["integrations"] = list.slice(0, 10).map((integration) => ({
      id: integration.id,
      name: integration.name,
      methods: integration.methods.map((method) => method.type),
    }));
    return `${plural(list.length, "integration")}${
      list.length === 0 ? "" : ` (${list.slice(0, 4).map((item) => item.id).join(", ")})`
    }`;
  });

  await probe("provider.list", "L-704", false, async (signal) => {
    const output = await client.provider.list({ location }, { signal });
    const list = output.data;
    samples["providers"] = list.slice(0, 10).map((provider) => ({
      id: provider.id,
      name: provider.name,
      activation: provider.activation,
    }));
    return `${plural(list.length, "provider")}${
      list.length === 0 ? "" : ` (${list.slice(0, 4).map((p) => p.id).join(", ")})`
    }`;
  });

  await probe("credential.list", "L-704", false, async (signal) => {
    const list: readonly CredentialEntry[] = await client.credential.list({ signal });
    const integrations = [...new Set(list.map((entry) => entry.integrationID))];
    samples["credentialCount"] = list.length;
    return `${plural(list.length, "credential")}${
      integrations.length === 0 ? "" : ` (${integrations.join(", ")})`
    }`;
  });

  await probe("agent.list", "L-203", false, async (signal) => {
    const output = await client.agent.list({ location }, { signal });
    const list = output.data;
    samples["agentCount"] = list.length;
    return `${plural(list.length, "agent")}${
      list.length === 0 ? "" : ` (${list.slice(0, 4).map((a) => a.name).join(", ")})`
    }`;
  });

  await probe("session.create", "L-201", true, async (signal) => {
    const created = await client.session.create(
      { title: "Griphook capability probe", location },
      { signal },
    );
    sessionID = created.id;
    return `id ${created.id}, title ${JSON.stringify(created.title ?? "")}, model ${
      created.model === undefined ? "default" : `${created.model.providerID}/${created.model.id}`
    }`;
  });

  await probe("session.list directory filter", "L-104", true, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const scoped = await client.session.list({ directory: repo, limit: 50 }, { signal });
    const other = await client.session.list({ directory: empty, limit: 50 }, { signal });
    const present = scoped.data.some((entry) => entry.id === sessionID);
    const leaked = other.data.some((entry) => entry.id === sessionID);
    return `${plural(scoped.data.length, "session")} in repo (probe present: ${String(
      present,
    )}), ${String(other.data.length)} in empty dir, leaked: ${String(leaked)}`;
  });

  await probe("session.list search", "L-102", false, async (signal) => {
    const found = await client.session.list({ search: "capability probe", limit: 10 }, { signal });
    const hasCursor = found.cursor.previous !== undefined && found.cursor.previous !== null;
    return `${plural(found.data.length, "match")}, previous cursor ${hasCursor ? "present" : "absent"}`;
  });

  await probe("session.get", "L-301", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const info = await client.session.get({ sessionID }, { signal });
    return `outcome ${info.outcome ?? "none"}, tokens ${JSON.stringify(info.tokens)}, cost ${String(
      info.cost,
    )}`;
  });

  await probe("session.update title", "L-301", true, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    await client.session.update({ sessionID, title: "Probe renamed" }, { signal });
    const info = await client.session.get({ sessionID }, { signal });
    return `title ${JSON.stringify(info.title ?? "")}`;
  });

  await probe("session.update archived", "L-307", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    await client.session.update({ sessionID, archived: true }, { signal });
    const archived = await client.session.list({ archived: true, limit: 50 }, { signal });
    const listed = archived.data.some((entry) => entry.id === sessionID);
    await client.session.update({ sessionID, archived: false }, { signal });
    return `archived list contains probe: ${String(listed)}`;
  });

  await probe("session.update permissions", "L-203", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    await client.session.update(
      {
        sessionID,
        permissions: [{ action: "shell", resource: "git status", effect: "ask" }],
      },
      { signal },
    );
    return "permission preset accepted";
  });

  await probe("session.create with preset", "L-203", false, async (signal) => {
    const created = await client.session.create(
      {
        title: "Griphook capability probe (preset)",
        location,
        permissions: [
          { action: "shell", resource: "*", effect: "ask" },
          { action: "read", resource: "*", effect: "allow" },
        ],
      },
      { signal },
    );
    permissionSessionID = created.id;
    return `id ${created.id}`;
  });

  await probe("session.switchModel", "L-203", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const model = models[0];
    if (model === undefined) {
      return { skipped: "no models configured" };
    }
    const attempts = [
      { id: model.id, providerID: model.providerID },
      { id: model.modelID, providerID: model.providerID },
    ];
    const failures: string[] = [];
    for (const candidate of attempts) {
      try {
        await client.session.switchModel({ sessionID, model: candidate }, { signal });
        return `accepted id=${candidate.id === model.id ? "model.id" : "model.modelID"} (${
          model.providerID
        }/${candidate.id})`;
      } catch (error) {
        failures.push(`${candidate.id}: ${errorMessage(error)}`);
      }
    }
    throw new Error(`both model refs rejected: ${failures.join(" | ")}`);
  });

  await probe("permission.request.list", "L-501", true, async (signal) => {
    const output = await client.permission.request.list({ location }, { signal });
    return `${plural(output.data.length, "pending request")}`;
  });

  await probe("permission.saved.list", "L-504", true, async (signal) => {
    const rules: readonly PermissionSavedInfo[] =
      projectID === null
        ? await client.permission.saved.list(undefined, { signal })
        : await client.permission.saved.list({ projectID }, { signal });
    samples["savedPermissionCount"] = rules.length;
    return `${plural(rules.length, "saved rule")}`;
  });

  let probeFormID: string | null = null;

  await probe("form.create", "L-501", true, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const form = await client.session.form.create(
      {
        sessionID,
        title: "Griphook probe question",
        metadata: { kind: "question" },
        fields: [
          {
            key: "q0",
            title: "Which command should run?",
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
            title: "Extra context",
            type: "multiselect",
            options: [{ value: "Include sizes", label: "Include sizes" }],
            default: ["Include sizes"],
          },
        ],
      },
      { signal },
    );
    probeFormID = form.id;
    samples["form"] = form;
    return `${form.id}, ${plural(form.fields.length, "field")}`;
  });

  await probe("form.list", "L-501", true, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const forms = await client.session.form.list({ sessionID }, { signal });
    const present = forms.some((entry) => entry.id === probeFormID);
    return `${plural(forms.length, "pending form")} (probe present: ${String(present)})`;
  });

  await probe("form.get", "L-501", false, async (signal) => {
    if (sessionID === null || probeFormID === null) {
      return { skipped: "no form" };
    }
    const detail = await client.session.form.get({ sessionID, formID: probeFormID }, { signal });
    return `status ${detail.state.status}, ${plural(detail.fields.length, "field")}`;
  });

  await probe("form.reply", "L-501", true, async (signal) => {
    if (sessionID === null || probeFormID === null) {
      return { skipped: "no form" };
    }
    await client.session.form.reply(
      {
        sessionID,
        formID: probeFormID,
        answer: { q0: "List running containers", q1: ["Include sizes"] },
      },
      { signal },
    );
    const detail = await client.session.form.get({ sessionID, formID: probeFormID }, { signal });
    return `status ${detail.state.status}`;
  });

  await probe("form.cancel", "L-501", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const form = await client.session.form.create(
      {
        sessionID,
        title: "Griphook probe cancellation",
        fields: [{ key: "q0", title: "Cancel me", type: "string" }],
      },
      { signal },
    );
    await client.session.form.cancel({ sessionID, formID: form.id }, { signal });
    const detail = await client.session.form.get({ sessionID, formID: form.id }, { signal });
    return `status ${detail.state.status}`;
  });

  await probe("vcs.get", "L-401", true, async (signal) => {
    const output = await client.vcs.get({ location }, { signal });
    const info: VcsInfo = output.data;
    return `${info.provider ?? "no provider"}, branch ${info.branch.current ?? "?"} (default ${
      info.branch.default ?? "?"
    })`;
  });

  await probe("vcs.branch.list", "L-202", false, async (signal) => {
    const output = await client.vcs.branch.list({ location, limit: 20 }, { signal });
    const branches: VcsBranchList = output.data;
    samples["vcsBranches"] = branches;
    return `${plural(branches.length, "branch")} (${branches.slice(0, 4).join(", ")})`;
  });

  await probe("vcs.status", "L-402", true, async (signal) => {
    const output = await client.vcs.status({ location }, { signal });
    const files: readonly VcsFileStatus[] = output.data;
    samples["vcsStatus"] = files;
    const sample = files
      .slice(0, 3)
      .map((entry) => `${entry.file} ${entry.status} +${String(entry.additions)}/-${String(entry.deletions)}`)
      .join(", ");
    return `${plural(files.length, "file")}${sample === "" ? "" : ` (${sample})`}`;
  });

  await probe("vcs.base", "L-401", false, async (signal) => {
    const output = await client.vcs.base({ location }, { signal });
    const base: VcsBase | null = output.data;
    return base === null ? "no base" : `${base.name} ${base.ref} (${base.source})`;
  });

  await probe("vcs.diff working", "L-602", true, async (signal) => {
    const output = await client.vcs.diff({ location, mode: "working", context: 3 }, { signal });
    const diffs = output.data;
    const patchBytes = diffs.reduce((total, entry) => total + entry.patch.length, 0);
    return `${plural(diffs.length, "diff")}, ${String(patchBytes)} patch bytes`;
  });

  await probe("worktree.list", "L-202", false, async (signal) => {
    if (projectID === null) {
      return { skipped: "no project" };
    }
    const list = await client.worktree.list({ projectID }, { signal });
    return `${plural(list.length, "worktree")}`;
  });

  await probe("worktree.create", "L-202", false, async (signal) => {
    if (projectID === null) {
      return { skipped: "no project" };
    }
    const created: WorktreeInfo = await client.worktree.create(
      { projectID, name: "griphook-probe" },
      { signal },
    );
    worktree = created.directory;
    return `${created.directory} (exists: ${String(existsSync(created.directory))})`;
  });

  await probe("worktree.remove", "L-202", false, async (signal) => {
    if (projectID === null || worktree === null) {
      return { skipped: "no worktree" };
    }
    await client.worktree.remove({ projectID, directory: worktree, force: true }, { signal });
    return `removed, exists: ${String(existsSync(worktree))}`;
  });

  await probe("session.diff", "L-601", true, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const diffs = await client.session.diff({ sessionID, context: 3 }, { signal });
    samples["sessionDiffCount"] = diffs.length;
    return `${plural(diffs.length, "file")} (agent edits only)`;
  });

  await probe("experimental.contextUsage", "L-403", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const usage: SessionContextUsageInfo = await client.experimental.session.contextUsage(
      { sessionID },
      { signal },
    );
    samples["contextUsage"] = usage;
    return `estimated ${String(usage.estimatedTotal)} of window ${truncate(
      JSON.stringify(usage.window),
      80,
    )}, buckets ${String(usage.buckets.length)}`;
  });

  await probe("usage.limits", "L-105", false, async (signal) => {
    const output = await client.usage.limits({ location }, { signal });
    return output.data === null ? "null (local-only account)" : truncate(JSON.stringify(output.data), 160);
  });

  await probe("experimental.contextRaw", "L-302", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const raw = await client.experimental.session.contextRaw(
      { sessionID, includePrompt: true },
      { signal },
    );
    const toolParts = raw.parts.filter((part) => part.slot === "tools");
    const todoVisible = raw.parts.some(
      (part) => part.title.includes("todo") || (part.text ?? "").includes("todowrite"),
    );
    samples["contextRaw"] = {
      parts: raw.parts.length,
      toolParts: toolParts.length,
      toolTitles: toolParts.slice(0, 20).map((part) => part.title),
      todoVisible,
    };
    return `${String(raw.parts.length)} parts, ${String(toolParts.length)} tool parts, todowrite visible: ${String(
      todoVisible,
    )}`;
  });

  await probe("session.inbox.list", "L-305", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const items: readonly SessionInboxInfo[] = await client.session.inbox.list(
      { sessionID },
      { signal },
    );
    samples["inboxCount"] = items.length;
    return `${plural(items.length, "queued item")}`;
  });

  await probe("session.fork", "L-307", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    try {
      const forked = await client.session.fork({ sessionID }, { signal });
      forkedID = forked.id;
      return `id ${forked.id}, parent ${forked.parentID ?? "none"}`;
    } catch (error) {
      const message = errorMessage(error);
      if (message.includes("empty session")) {
        return "rejected empty session (expected: fork needs at least one message)";
      }
      throw error;
    }
  });

  await probe("experimental.export", "L-307", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const data: SessionTransferData = await client.experimental.session.export(
      { sessionID, sanitize: true },
      { signal },
    );
    samples["exportedMessageCount"] = data.messages.length;
    return `${plural(data.messages.length, "message")}, info ${data.info.id}`;
  });

  await probe("session.compact", "L-403", false, async (signal) => {
    if (sessionID === null) {
      return { skipped: "no session" };
    }
    const queued = await client.session.compact({ sessionID }, { signal });
    return `accepted, inbox id ${queued.id}`;
  });

  await probe("file.find", "L-102", true, async (signal) => {
    const output = await client.file.find({ location, query: "hello", limit: 10 }, { signal });
    const entries: readonly FileSystemEntry[] = output.data;
    return `${plural(entries.length, "match")} (${entries
      .slice(0, 3)
      .map((entry) => entry.path)
      .join(", ")})`;
  });

  await probe("file.list", "L-102", false, async (signal) => {
    const output = await client.file.list({ location }, { signal });
    return `${String(output.data.length)} entries`;
  });

  await probe("event.subscribe", "L-304", true, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, EVENT_TIMEOUT_MS);
    try {
      for await (const event of client.event.subscribe({ signal: controller.signal })) {
        return `first event: ${event.type}`;
      }
      return "stream ended without events";
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  });

  await probe("session.remove", "cleanup", false, async (signal) => {
    const ids = [sessionID, permissionSessionID, forkedID].filter(
      (id): id is string => id !== null,
    );
    for (const id of ids) {
      await client.session.remove({ sessionID: id }, { signal });
    }
    return `removed ${plural(ids.length, "session")}`;
  });

  let stopError: string | null = null;
  try {
    await stop({ file: serviceFile, pty: "clear" });
  } catch (error) {
    stopError = errorMessage(error);
  }

  const elapsed = Date.now() - startedAt;
  const failedCritical = results.filter(
    (result) => result.critical && result.status === "failed",
  );
  const reportPath = join(REPORT_DIR, `probe-${version}.md`);
  const jsonPath = join(REPORT_DIR, `probe-${version}.json`);
  await mkdir(REPORT_DIR, { recursive: true });
  await writeFile(
    reportPath,
    buildReport({
      version,
      elapsed,
      results,
      endpointUrl: endpoint.url,
      stopError,
      repo,
      kept: keep,
    }),
  );
  await writeFile(
    jsonPath,
    `${JSON.stringify(
      {
        version,
        generatedAt: new Date().toISOString(),
        elapsedMs: elapsed,
        engineUrl: endpoint.url,
        results,
        samples,
      },
      null,
      2,
    )}\n`,
  );

  const okCount = results.filter((result) => result.status === "ok").length;
  const failedCount = results.filter((result) => result.status === "failed").length;
  const skippedCount = results.filter((result) => result.status === "skipped").length;
  const elapsedSeconds = String(Math.round(elapsed / 100) / 10);
  console.log("");
  console.log(
    `probe finished in ${elapsedSeconds}s: ${String(okCount)} ok, ${String(
      failedCount,
    )} failed, ${String(skippedCount)} skipped`,
  );
  if (stopError !== null) {
    console.warn(`engine stop reported: ${stopError}`);
  }
  console.log(`report: ${reportPath}`);

  if (!keep) {
    await rm(root, { recursive: true, force: true });
  } else {
    console.log(`kept: ${root}`);
  }

  if (failedCritical.length > 0) {
    console.error(
      `critical probes failed: ${failedCritical.map((result) => result.id).join(", ")}`,
    );
    return 2;
  }
  return 0;
}

interface ReportInput {
  readonly version: string;
  readonly elapsed: number;
  readonly results: readonly ProbeResult[];
  readonly endpointUrl: string;
  readonly stopError: string | null;
  readonly repo: string;
  readonly kept: boolean;
}

function buildReport(input: ReportInput): string {
  const ok = input.results.filter((result) => result.status === "ok").length;
  const failed = input.results.filter((result) => result.status === "failed");
  const skipped = input.results.filter((result) => result.status === "skipped");
  const lines: string[] = [];

  lines.push(`# Engine capability probe — opencode ${input.version}`);
  lines.push("");
  lines.push(
    `> Generated by \`pnpm probe:engine\` on ${new Date().toISOString()}. Machine: ${
      process.platform
    } ${process.arch}, Node ${process.version}.`,
  );
  lines.push(
    "> The probe runs the pinned binary on a throwaway git repository with isolated engine state, data, config and cache.",
  );
  lines.push("");
  lines.push(
    `${String(ok)} of ${String(input.results.length)} probes passed in ${String(
      Math.round(input.elapsed / 100) / 10,
    )}s, against ${input.endpointUrl}.`,
  );
  if (input.stopError !== null) {
    lines.push(`Engine stop reported: ${input.stopError}`);
  }
  if (input.kept) {
    lines.push(`Temp workspace kept at \`${input.repo}\` for inspection.`);
  }
  lines.push("");

  lines.push("## Results");
  lines.push("");
  lines.push("| Probe | Story | Result | ms | Notes |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const result of input.results) {
    lines.push(
      `| \`${result.id}\` | ${result.story} | ${result.status}${
        result.critical ? " (critical)" : ""
      } | ${String(result.ms)} | ${cell(result.note)} |`,
    );
  }
  lines.push("");

  lines.push("## Failures");
  lines.push("");
  if (failed.length === 0) {
    lines.push("None.");
  } else {
    for (const result of failed) {
      lines.push(
        `- \`${result.id}\` (${result.story}${result.critical ? ", critical" : ""}): ${result.note}`,
      );
    }
  }
  lines.push("");

  lines.push("## Skipped");
  lines.push("");
  if (skipped.length === 0) {
    lines.push("None.");
  } else {
    for (const result of skipped) {
      lines.push(`- \`${result.id}\` (${result.story}): ${result.note}`);
    }
  }
  lines.push("");

  lines.push("## Not exercised");
  lines.push("");
  lines.push(
    "These need a configured model provider, which the isolated probe deliberately lacks. Run them once a credential exists, before the stories that depend on them:",
  );
  lines.push("");
  lines.push("- A real turn: text, reasoning, tool and step events, `session.tool.progress` for live shell output (L-303, L-304).");
  lines.push("- `todowrite` input shape on a real turn, and plan revision diffs (L-302, L-305, L-501).");
  lines.push("- `permission.asked` payload on a blocked command: reads, network, metadata, source (L-501, L-502).");
  lines.push("- Reject with a reason reaching the agent, and the saved rule pattern created by \"Always allow\" (L-502, L-504).");
  lines.push("- `session.interrupt` latency and child-process teardown (L-306).");
  lines.push("- Queue delivery: `inbox.enqueued`, `inbox.delivered`, steering mid-turn (L-305).");
  lines.push("- `session.usage.updated` and `session.step.ended` token and cost payloads (L-105, L-403).");
  lines.push("- `session.revert.stage` with `files: true` and what it discards (L-603).");
  lines.push("");

  lines.push("## Method");
  lines.push("");
  lines.push(
    "- Binary: `resources/bin/opencode`, version from `src/main/engine/opencode/engine.lock.json`.",
  );
  lines.push(
    "- Engine launched through `ensure()` from `@opencode/client/service`, the same path the app uses, on a free port so it never contends with a running install.",
  );
  lines.push(
    "- Engine state, data, cache and config are isolated under a temp directory (`OPENCODE_CONFIG_DIR` included), so user sessions and config are untouched.",
  );
  lines.push(
    "- `OPENCODE_FLAGS=todo` is set for the child and `experimental.todo: true` is written to the isolated config; each enables the tool on its own.",
  );
  lines.push(
    "- `experimental.flag.get` reports the todo flag as disabled even when the tool is enabled, so it cannot be used as the gate. This probe confirms the tool through `experimental.session.contextRaw`, which lists `todowrite` among the tool parts.",
  );
  lines.push("- Each call has a 15s timeout; responses are summarized, never dumped whole.");
  lines.push("");

  return `${lines.join("\n")}\n`;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
