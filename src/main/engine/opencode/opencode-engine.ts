import type {
  ConfigEntry,
  CredentialEntry,
  FileSystemEntry,
  ModelInfo,
  PermissionReplyInput,
  PermissionSavedInfo,
  PermissionSavedUpdateInput,
  ProviderInfo,
  SessionContextInput,
  SessionContextUsageInfo,
  SessionCreateInput,
  SessionDiffInput,
  SessionInboxInfo,
  SessionInfo,
  SessionListInput,
  SessionInboxUser,
  SessionInterruptInput,
  SessionInterruptResponse,
  SessionMessageInfo,
  SessionMoveInput,
  SessionPromptInput,
  SessionTransferData,
  SessionsResponse,
  UsageLimitsInfo,
  V2Event,
  VcsFileStatus,
  WorktreeInfo,
} from "@opencode/client/promise";
import { stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import type { Engine } from "../engine";
import { connectedProviderIDs, visibleModels } from "../model-visibility";
import type {
  CreateSessionOptions,
  EngineCommand,
  EngineContextUsage,
  EngineEvent,
  EngineEventStream,
  EngineFileDiff,
  EngineForm,
  EngineHandle,
  EngineInboxItem,
  EngineMessage,
  EngineModel,
  EnginePendingPermission,
  EnginePermissionRule,
  EngineRevert,
  EngineSession,
  EngineSessionExport,
  EngineSkill,
  EngineToolRun,
  EngineUsageLimits,
  EngineVcsFile,
  FormAnswers,
  PermissionReply,
  PromptInput,
  SavedPermissionPatch,
  SessionListOptions,
  UpdateSessionInput,
  WorktreeCreateOptions,
} from "../../../shared/engine-types";
import type {
  TerminalEnsureInput,
  TerminalEvent,
  TerminalSessionInfo,
} from "../../../shared/terminal-types";
import type { ServiceStatus } from "../../service/service";

interface FormOptionLike {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
}

interface FormFieldLike {
  readonly key: string;
  readonly type: string;
  readonly title?: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly options?: ReadonlyArray<FormOptionLike>;
  readonly default?: unknown;
}

interface FormInfoLike {
  readonly id: string;
  readonly sessionID: string;
  readonly title: string;
  readonly fields: ReadonlyArray<FormFieldLike>;
}

interface SessionModelRef {
  readonly providerID: string;
  readonly id: string;
}

/**
 * Fields of a pending request beyond what the list response type declares.
 * The engine sends them for every request; each is optional here so a shorter
 * payload still maps.
 */
interface PendingRequestLike {
  readonly resources?: readonly string[];
  readonly save?: readonly string[];
  readonly message?: string;
}

/**
 * Split a renderer model reference into the engine's model object. The
 * renderer writes "providerID/modelID"; model ids may contain slashes, so only
 * the first separator is significant.
 */
function toSessionModel(value: string): SessionModelRef {
  const trimmed = value.trim();
  const separator = trimmed.indexOf("/");
  if (separator <= 0 || separator === trimmed.length - 1) {
    throw new TypeError(`invalid model reference "${value}" (expected providerID/modelID)`);
  }
  return { providerID: trimmed.slice(0, separator), id: trimmed.slice(separator + 1) };
}

function toEngineForm(form: FormInfoLike): EngineForm {
  return {
    id: form.id,
    sessionId: form.sessionID,
    title: form.title,
    fields: form.fields
      .filter(
        (field): field is FormFieldLike & { readonly type: "string" | "multiselect" } =>
          field.type === "string" || field.type === "multiselect",
      )
      .map((field) => {
        const fallback = field.default;
        const defaultValue =
          typeof fallback === "string"
            ? fallback
            : Array.isArray(fallback) && fallback.every((item) => typeof item === "string")
              ? (fallback as readonly string[])
              : null;
        return {
          key: field.key,
          title: field.title ?? field.key,
          description: field.description ?? null,
          type: field.type,
          options: (field.options ?? []).map((option) => ({
            value: option.value,
            label: option.label,
            description: option.description ?? null,
          })),
          required: field.required ?? false,
          defaultValue,
        };
      }),
  };
}

interface EngineClient {
  readonly session: {
    create(input?: SessionCreateInput): Promise<SessionInfo>;
    get(input: { readonly sessionID: string }): Promise<SessionInfo>;
    update(input: {
      readonly sessionID: string;
      readonly title?: string;
      readonly archived?: boolean;
      readonly permissions?: ReadonlyArray<{
        readonly action: string;
        readonly resource: string;
        readonly effect: "allow" | "deny" | "ask";
      }>;
    }): Promise<void>;
    switchModel(input: {
      readonly sessionID: string;
      readonly model: {
        readonly id: string;
        readonly providerID: string;
        readonly variant?: string;
      };
    }): Promise<void>;
    fork(input: { readonly sessionID: string; readonly before?: string }): Promise<SessionInfo>;
    compact(input: { readonly sessionID: string }): Promise<unknown>;
    inbox: {
      list(input: { readonly sessionID: string }): Promise<ReadonlyArray<SessionInboxInfo>>;
      cancel(input: { readonly sessionID: string; readonly inboxID: string }): Promise<void>;
      update(input: {
        readonly sessionID: string;
        readonly inboxID: string;
        readonly delivery: "steer" | "queue";
      }): Promise<void>;
    };
    active(): Promise<Record<string, { readonly type: "running" }>>;
    prompt(input: SessionPromptInput): Promise<SessionInboxUser>;
    command(input: {
      readonly sessionID: string;
      readonly name: string;
      readonly text: string;
      readonly files?: ReadonlyArray<{
        readonly uri: string;
        readonly name?: string;
      }>;
    }): Promise<void>;
    context(input: SessionContextInput): Promise<SessionMessageInfo[]>;
    list(input?: SessionListInput): Promise<SessionsResponse>;
    diff(input: SessionDiffInput): Promise<import("@opencode/client/promise").FileDiffInfo[]>;
    interrupt(input: SessionInterruptInput): Promise<SessionInterruptResponse>;
    move(input: SessionMoveInput): Promise<void>;
    form: {
      list(input: { readonly sessionID: string }): Promise<ReadonlyArray<FormInfoLike>>;
      reply(input: {
        readonly sessionID: string;
        readonly formID: string;
        readonly answer: Readonly<Record<string, string | readonly string[]>>;
      }): Promise<void>;
      cancel(input: { readonly sessionID: string; readonly formID: string }): Promise<void>;
    };
  };
  readonly command: {
    list(input?: {
      readonly location?: {
        readonly directory?: string;
      };
    }): Promise<{
      readonly data: ReadonlyArray<{
        readonly name: string;
        readonly description?: string;
      }>;
    }>;
  };
  readonly permission: {
    reply(input: PermissionReplyInput): Promise<void>;
    request: {
      list(input?: {
        readonly location?: { readonly directory?: string };
      }): Promise<{
        readonly data: ReadonlyArray<{
          readonly id: string;
          readonly sessionID: string;
          readonly action: string;
        }>;
      }>;
    };
    saved: {
      list(input: { readonly projectID?: string }): Promise<PermissionSavedInfo[]>;
      remove(input: { readonly id: string }): Promise<void>;
      update(input: PermissionSavedUpdateInput): Promise<unknown>;
    };
  };
  readonly model: {
    list(input: {
      readonly location: { readonly directory: string };
    }): Promise<{ readonly data: ReadonlyArray<ModelInfo> }>;
  };
  readonly usage: {
    limits(input: {
      readonly location: { readonly directory: string };
    }): Promise<{ readonly data: UsageLimitsInfo | null }>;
  };
  readonly provider: {
    list(input: {
      readonly location: { readonly directory: string };
    }): Promise<{ readonly data: ReadonlyArray<ProviderInfo> }>;
  };
  readonly credential: {
    list(): Promise<ReadonlyArray<CredentialEntry>>;
  };
  readonly config: {
    get(input: {
      readonly location: { readonly directory: string };
    }): Promise<ReadonlyArray<ConfigEntry>>;
  };
  readonly worktree: {
    list(input: { readonly projectID: string }): Promise<ReadonlyArray<WorktreeInfo>>;
    create(input: {
      readonly projectID: string;
      readonly from?: string;
      readonly branch?: string;
      readonly directory?: string;
      readonly name?: string;
    }): Promise<WorktreeInfo>;
    remove(input: {
      readonly projectID: string;
      readonly directory: string;
      readonly force: boolean;
    }): Promise<void>;
  };
  readonly vcs: {
    status(input: {
      readonly location: { readonly directory: string };
    }): Promise<{ readonly data: ReadonlyArray<VcsFileStatus> }>;
    diff(input: {
      readonly location?: { readonly directory?: string };
      readonly mode: "working" | "branch" | "committed";
      readonly base?: string;
      readonly context?: number;
      readonly untracked?: "files" | "folders";
    }): Promise<{
      readonly data: ReadonlyArray<{
        readonly file: string;
        readonly patch: string;
        readonly additions: number;
        readonly deletions: number;
        readonly status: "added" | "deleted" | "modified";
        readonly more?: true;
      }>;
    }>;
    branch: {
      list(input: {
        readonly location: { readonly directory: string };
        readonly limit?: number;
      }): Promise<{ readonly data: ReadonlyArray<string> }>;
    };
  };
  readonly file: {
    find(input: {
      readonly location: { readonly directory: string };
      readonly query: string;
      readonly limit?: number;
    }): Promise<{ readonly data: ReadonlyArray<FileSystemEntry> }>;
  };
  readonly skill: {
    list(input?: {
      readonly location?: {
        readonly directory?: string;
      };
    }): Promise<{
      readonly data: ReadonlyArray<{
        readonly id: string;
        readonly name: string;
        readonly description?: string;
        readonly autoinvoke?: boolean;
        readonly path: string;
      }>;
    }>;
  };
  readonly experimental: {
    session: {
      skill(input: { readonly sessionID: string; readonly id: string }): Promise<void>;
      contextUsage(input: { readonly sessionID: string }): Promise<SessionContextUsageInfo>;
      export(input: {
        readonly sessionID: string;
        readonly sanitize?: boolean;
      }): Promise<SessionTransferData>;
    };
    persistentPty: {
      create(input: {
        readonly sessionID: string;
        readonly command?: string;
        readonly args: ReadonlyArray<string>;
        readonly cwd?: string;
        readonly title: string;
        readonly env: Readonly<Record<string, string>>;
        readonly size?: { readonly cols: number; readonly rows: number };
      }): Promise<{
        readonly id: string;
        readonly title: string;
        readonly cwd: string;
      }>;
      connectToken(input: {
        readonly ptyID: string;
        readonly "x-opencode-ticket"?: string;
      }): Promise<{ readonly ticket: string; readonly expires_in: number }>;
      remove(input: { readonly ptyID: string }): Promise<void>;
    };
  };
  readonly event: {
    subscribe(options?: {
      readonly signal?: AbortSignal;
    }): AsyncIterable<V2Event>;
  };
}

export interface EngineService {
  start(): Promise<ServiceStatus>;
  stop(): Promise<void>;
  getStatus(): ServiceStatus;
  createClient(): EngineClient | null;
  onStatusChange(listener: (status: ServiceStatus) => void): () => void;
}

export interface OpencodeEngineOptions {
  readonly service: EngineService;
}

interface ActiveTurn {
  stepId: string;
  failed: boolean;
}

function textFromContent(
  content: readonly { readonly type: string; readonly text?: string }[] | undefined,
): string | null {
  if (content === undefined) {
    return null;
  }
  const text = content
    .filter((item): item is { readonly type: "text"; readonly text: string } => {
      return item.type === "text" && typeof item.text === "string";
    })
    .map((item) => item.text)
    .join("\n");
  return text.length > 0 ? text : null;
}

function messageText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Input frame for the engine's persistent PTY socket: type, cols, rows, data. */
function terminalFrame(cols: number, rows: number, data?: Uint8Array): Uint8Array {
  const frame = new Uint8Array(5 + (data?.byteLength ?? 0));
  const view = new DataView(frame.buffer);
  frame[0] = data === undefined ? 0 : 1;
  view.setUint16(1, cols);
  view.setUint16(3, rows);
  if (data !== undefined) {
    frame.set(data, 5);
  }
  return frame;
}

function terminalShell(): string {
  if (process.platform === "win32") {
    return process.env.COMSPEC ?? "cmd.exe";
  }
  return process.env.SHELL ?? "/bin/bash";
}

function terminalEnv(): Record<string, string> {
  const env: Record<string, string> = {
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
  };
  for (const key of [
    "HOME",
    "PATH",
    "USER",
    "SHELL",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "TEMP",
    "TMP",
    "SYSTEMROOT",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "COMSPEC",
    "PATHEXT",
    "WINDIR",
  ]) {
    const value = process.env[key];
    if (value !== undefined && value.length > 0) {
      env[key] = value;
    }
  }
  return env;
}

interface TerminalRecord {
  readonly id: string;
  readonly ptyID: string;
  readonly sessionID: string;
  readonly directory: string;
  readonly socket: WebSocket;
  readonly decoder: TextDecoder;
  buffer: string;
  cols: number;
  rows: number;
  title: string;
  closed: boolean;
}

function sessionIdOf(event: V2Event): string | null {
  const data = (event as { readonly data?: unknown }).data;
  if (typeof data !== "object" || data === null || !("sessionID" in data)) {
    return null;
  }
  const sessionID = data.sessionID;
  return typeof sessionID === "string" ? sessionID : null;
}

/**
 * Apply a unified patch through git, which refuses to touch files whose
 * context no longer matches. That is what keeps a revert from clobbering an
 * edit someone made outside the session.
 */
function applyPatch(directory: string, patch: string, reverse: boolean): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      "git",
      ["-C", directory, "apply", ...(reverse ? ["-R"] : []), "--whitespace=nowarn", "-"],
      { windowsHide: true },
    );
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.stdin.on("error", () => {
      // git may exit before reading the patch; close reports the real error.
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      reject(
        new Error(
          stderr.trim() ||
            `git apply failed (${code === null ? "no exit code" : `exit ${code}`})`,
        ),
      );
    });
    child.stdin.end(patch);
  });
}

/**
 * Real engine adapter over the pinned OpenCode service and client.
 *
 * Upstream protocol types stop at this file; the public Engine surface only uses
 * our own event/message taxonomy.
 */
export class OpencodeEngine implements Engine {
  private readonly service: EngineService;
  private readonly streams = new Map<string, Set<(event: EngineEvent) => void>>();
  private readonly sessionIds = new Set<string>();
  private readonly activeTurns = new Map<string, ActiveTurn>();
  private readonly toolNames = new Map<string, string>();
  private readonly startedTools = new Set<string>();
  private readonly permissions = new Map<string, string>();
  private readonly forms = new Map<string, string>();
  /** Patches reverted from disk, hidden from `diff()` until the agent edits again. */
  private readonly revertedPatches = new Map<string, Map<string, string>>();
  private readonly lastRevert = new Map<string, { directory: string; patch: string }>();

  private handle: EngineHandle | null = null;
  private client: EngineClient | null = null;
  private clientUrl: string | null = null;
  private readonly terminals = new Map<string, TerminalRecord>();
  private readonly terminalListeners = new Set<(event: TerminalEvent) => void>();
  private abortController: AbortController | null = null;
  private generation = 0;

  constructor(options: OpencodeEngineOptions) {
    this.service = options.service;
    this.service.onStatusChange((status) => {
      if (this.handle === null) {
        return;
      }
      if (status.state === "ready" && status.url !== null) {
        this.refreshClient(status.url, true);
      } else if (status.state === "error") {
        this.emitAllError(status.error ?? "engine service is unavailable");
      } else if (status.state === "stopped") {
        this.abortSubscription();
      }
    });
  }

  async startEngine(directory: string): Promise<EngineHandle> {
    if (this.handle !== null) {
      return this.handle;
    }

    const status = await this.service.start();
    if (status.state !== "ready" || status.url === null) {
      throw new Error(status.error ?? "engine service did not become ready");
    }

    this.handle = {
      id: `engine-${String(Date.now())}`,
      directory,
      startedAt: Date.now(),
      version: status.version ?? "unknown",
    };
    this.refreshClient(status.url, true);

    if (this.client === null) {
      this.handle = null;
      throw new Error("engine client is unavailable");
    }

    return this.handle;
  }

  async stopEngine(handle: EngineHandle): Promise<void> {
    if (this.handle === null || this.handle.id !== handle.id) {
      throw new Error(`unknown engine handle: ${handle.id}`);
    }

    this.handle = null;
    this.abortSubscription();
    this.streams.clear();
    this.sessionIds.clear();
    this.activeTurns.clear();
    this.permissions.clear();
    this.toolNames.clear();
    this.startedTools.clear();
    await this.service.stop();
  }

  async createSession(directory: string, opts?: CreateSessionOptions): Promise<EngineSession> {
    const client = this.requireClient();
    const model = opts?.model === undefined ? null : toSessionModel(opts.model);
    const input: SessionCreateInput = {
      location: { directory },
      ...(opts?.title === undefined ? {} : { title: opts.title }),
      ...(opts?.agent === undefined ? {} : { agent: opts.agent }),
      ...(model === null ? {} : { model }),
    };

    const info = await client.session.create(input);
    const session = this.toEngineSession(info);
    this.ensureSession(session.id);
    return session;
  }

  private toEngineSession(info: SessionInfo): EngineSession {
    return {
      id: info.id,
      projectID: info.projectID,
      directory: info.location.directory,
      createdAt: info.time.created,
      updatedAt: info.time.updated,
      title: info.title ?? null,
      archived: info.time.archived !== undefined,
      busySince: info.time.busy ?? null,
      outcome: info.outcome ?? null,
      model:
        info.model === undefined ? null : `${info.model.providerID}/${info.model.id}`,
      agent: info.agent ?? null,
    };
  }

  /** Register a session id learned from the engine so its events reach subscribers. */
  private ensureSession(sessionId: string): void {
    this.sessionIds.add(sessionId);
    if (!this.streams.has(sessionId)) {
      this.streams.set(sessionId, new Set());
    }
  }

  async moveSession(sessionId: string, directory: string): Promise<void> {
    const target = directory.trim();
    if (target.length === 0) {
      throw new Error("directory is required");
    }

    let info;
    try {
      info = await stat(target);
    } catch {
      throw new Error(`directory does not exist: ${target}`);
    }
    if (!info.isDirectory()) {
      throw new Error(`not a directory: ${target}`);
    }

    const client = this.requireClient();
    await client.session.move({ sessionID: sessionId, directory: target });
  }

  async sendPrompt(sessionId: string, input: PromptInput): Promise<void> {
    const client = this.requireClient();
    if (!this.sessionIds.has(sessionId)) {
      throw new Error(`unknown session: ${sessionId}`);
    }

    const startsTurn = !this.activeTurns.has(sessionId);
    if (startsTurn) {
      this.activeTurns.set(sessionId, {
        stepId: `turn-${String(Date.now())}`,
        failed: false,
      });
    }

    try {
      const files = input.files?.map((file) => ({
        uri: pathToFileURL(file).href,
        name: basename(file),
      }));
      await client.session.prompt({
        sessionID: sessionId,
        text: input.text,
        ...(input.id === undefined ? {} : { id: input.id }),
        ...(files === undefined || files.length === 0 ? {} : { files }),
        ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
      });
    } catch (error) {
      if (startsTurn) {
        this.activeTurns.delete(sessionId);
      }
      this.emit(sessionId, {
        type: "error",
        sessionId,
        at: Date.now(),
        // A refused steer leaves the running turn as it is; only a refused
        // new turn never started.
        ...(startsTurn ? {} : { endsTurn: false }),
        message: messageText(error),
      });
      throw error;
    }
  }

  async listCommands(directory: string): Promise<readonly EngineCommand[]> {
    const client = this.requireClient();
    const result = await client.command.list({ location: { directory } });
    return result.data.map((command) => ({
      name: command.name.replace(/^\//u, ""),
      description: command.description ?? null,
    }));
  }

  async runCommand(
    sessionId: string,
    name: string,
    text: string,
    files?: readonly string[],
  ): Promise<void> {
    const client = this.requireClient();
    if (!this.sessionIds.has(sessionId)) {
      throw new Error(`unknown session: ${sessionId}`);
    }

    const startsTurn = !this.activeTurns.has(sessionId);
    if (startsTurn) {
      this.activeTurns.set(sessionId, {
        stepId: `command-${String(Date.now())}`,
        failed: false,
      });
    }

    try {
      const mapped = files?.map((file) => ({
        uri: pathToFileURL(file).href,
        name: basename(file),
      }));
      await client.session.command({
        sessionID: sessionId,
        name: name.replace(/^\//u, ""),
        text,
        ...(mapped === undefined || mapped.length === 0 ? {} : { files: mapped }),
      });
    } catch (error) {
      if (startsTurn) {
        this.activeTurns.delete(sessionId);
      }
      this.emit(sessionId, {
        type: "error",
        sessionId,
        at: Date.now(),
        ...(startsTurn ? {} : { endsTurn: false }),
        message: messageText(error),
      });
      throw error;
    }
  }

  async listSkills(directory: string): Promise<readonly EngineSkill[]> {
    const client = this.requireClient();
    const result = await client.skill.list({ location: { directory } });
    return result.data.map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description ?? null,
      autoinvoke: skill.autoinvoke === true,
      path: skill.path,
    }));
  }

  async activateSkill(sessionId: string, skillId: string): Promise<void> {
    const client = this.requireClient();
    if (!this.sessionIds.has(sessionId)) {
      throw new Error(`unknown session: ${sessionId}`);
    }
    await client.experimental.session.skill({ sessionID: sessionId, id: skillId });
  }

  events$(sessionId: string): EngineEventStream {
    if (!this.sessionIds.has(sessionId)) {
      throw new Error(`unknown session: ${sessionId}`);
    }

    let listeners = this.streams.get(sessionId);
    if (listeners === undefined) {
      listeners = new Set();
      this.streams.set(sessionId, listeners);
    }
    const current = listeners;

    return {
      subscribe: (listener) => {
        current.add(listener);
        return () => {
          current.delete(listener);
        };
      },
    };
  }

  async history(sessionId: string): Promise<readonly EngineMessage[]> {
    const client = this.requireClient();
    const messages = await client.session.context({ sessionID: sessionId });
    this.ensureSession(sessionId);
    return messages.flatMap((message) => {
      const mapped = this.mapHistoryMessage(message);
      return mapped === null ? [] : [mapped];
    });
  }

  async listSessions(options?: SessionListOptions): Promise<readonly EngineSession[]> {
    const client = this.requireClient();
    const input: SessionListInput = {
      ...(options?.directory === undefined ? {} : { directory: options.directory }),
      ...(options?.search === undefined ? {} : { search: options.search }),
      ...(options?.archived === undefined ? {} : { archived: options.archived }),
      ...(options?.limit === undefined ? {} : { limit: options.limit }),
    };
    const response = await client.session.list(input);
    return response.data.map((info) => {
      this.ensureSession(info.id);
      return this.toEngineSession(info);
    });
  }

  async renameSession(sessionId: string, title: string): Promise<EngineSession> {
    const next = title.trim();
    if (next.length === 0) {
      throw new Error("session title cannot be empty");
    }
    const client = this.requireClient();
    await client.session.update({ sessionID: sessionId, title: next });
    const info = await client.session.get({ sessionID: sessionId });
    this.ensureSession(info.id);
    return this.toEngineSession(info);
  }

  async runningSessions(): Promise<readonly string[]> {
    const client = this.requireClient();
    const active = await client.session.active();
    return Object.entries(active)
      .filter(([, state]) => state.type === "running")
      .map(([sessionId]) => sessionId);
  }

  async pendingPermissions(directory?: string): Promise<readonly EnginePendingPermission[]> {
    const client = this.requireClient();
    const response = await client.permission.request.list(
      directory === undefined ? {} : { location: { directory } },
    );
    // The list is typed loosely upstream, so read the payload the way the
    // ask event carries it. The mapping mirrors the `permission-request`
    // event, so a client that missed the event can still show the dialog.
    const mapped = response.data.map((request) => {
      const payload = request as PendingRequestLike;
      return {
        requestId: request.id,
        sessionId: request.sessionID,
        action: request.action,
        ...(payload.message === undefined ? {} : { description: payload.message }),
        details: { resources: payload.resources ?? [], save: payload.save ?? [] },
      };
    });
    // A request can be pending before its ask event reaches this client, such
    // as one the app adopted with the running daemon. Record each one so a
    // reply to it is accepted.
    for (const request of response.data) {
      this.permissions.set(request.id, request.sessionID);
    }
    return mapped;
  }

  async diff(sessionId: string): Promise<readonly EngineFileDiff[]> {
    const client = this.requireClient();
    const files = await client.session.diff({ sessionID: sessionId });
    const suppressed = this.revertedPatches.get(sessionId);
    return files
      .filter((file) => {
        if (suppressed === undefined) {
          return true;
        }
        if (suppressed.get(file.file) !== file.patch) {
          suppressed.delete(file.file);
          return true;
        }
        return false;
      })
      .map((file) => ({
        file: file.file,
        patch: file.patch,
        additions: file.additions,
        deletions: file.deletions,
        status: file.status,
        more: file.more === true,
      }));
  }

  async revertChanges(
    sessionId: string,
    directory: string,
    files?: readonly string[],
  ): Promise<EngineRevert> {
    const all = await this.workingDiff(directory);
    const selected =
      files === undefined ? all : all.filter((diff) => files.includes(diff.file));
    if (selected.length === 0) {
      throw new Error("There are no changes to revert.");
    }
    const truncated = selected.find((diff) => diff.more);
    if (truncated !== undefined) {
      throw new Error(
        `The engine truncated the diff for ${truncated.file}, so it cannot be reverted safely here.`,
      );
    }
    const empty = selected.find((diff) => diff.patch.trim().length === 0);
    if (empty !== undefined) {
      throw new Error(`${empty.file} has no textual patch to revert.`);
    }
    const patch = selected
      .map((diff) => (diff.patch.endsWith("\n") ? diff.patch : `${diff.patch}\n`))
      .join("");
    await applyPatch(directory, patch, true);
    this.lastRevert.set(sessionId, { directory, patch });
    const suppressed = new Map(this.revertedPatches.get(sessionId) ?? []);
    for (const diff of selected) {
      suppressed.set(diff.file, diff.patch);
    }
    this.revertedPatches.set(sessionId, suppressed);
    return {
      files: selected.map((diff) => diff.file),
      lines: selected.reduce((total, diff) => total + diff.additions + diff.deletions, 0),
    };
  }

  async undoRevert(sessionId: string): Promise<void> {
    const last = this.lastRevert.get(sessionId);
    if (last === undefined) {
      throw new Error("There is no revert to undo.");
    }
    await applyPatch(last.directory, last.patch, false);
    this.lastRevert.delete(sessionId);
    this.revertedPatches.delete(sessionId);
  }

  async replyPermission(
    requestId: string,
    reply: PermissionReply,
    message?: string,
  ): Promise<void> {
    const client = this.requireClient();
    const sessionId = this.permissions.get(requestId);
    if (sessionId === undefined) {
      throw new Error(`unknown permission request: ${requestId}`);
    }

    await client.permission.reply({
      sessionID: sessionId,
      requestID: requestId,
      decision: reply,
      ...(message === undefined || message.trim().length === 0
        ? {}
        : { message: message.trim() }),
    });
    this.permissions.delete(requestId);
  }

  async pendingForms(sessionId: string): Promise<readonly EngineForm[]> {
    const client = this.requireClient();
    const forms = await client.session.form.list({ sessionID: sessionId });
    const mapped = forms.map((form) => toEngineForm(form));
    for (const form of mapped) {
      this.forms.set(form.id, form.sessionId);
    }
    return mapped;
  }

  async replyForm(formId: string, answer: FormAnswers): Promise<void> {
    const sessionId = this.forms.get(formId);
    if (sessionId === undefined) {
      throw new Error(`unknown form: ${formId}`);
    }
    const client = this.requireClient();
    await client.session.form.reply({ sessionID: sessionId, formID: formId, answer });
  }

  async cancelForm(formId: string, message?: string): Promise<void> {
    const sessionId = this.forms.get(formId);
    if (sessionId === undefined) {
      throw new Error(`unknown form: ${formId}`);
    }
    const client = this.requireClient();
    await client.session.form.cancel({
      sessionID: sessionId,
      formID: formId,
      ...(message === undefined ? {} : { message }),
    });
  }

  async listSavedPermissions(): Promise<readonly EnginePermissionRule[]> {
    const client = this.requireClient();
    const rules = await client.permission.saved.list({});
    return rules.map((rule) => ({
      id: rule.id,
      projectID: rule.projectID,
      action: rule.action,
      resource: rule.resource,
      createdAt: rule.time.created,
      updatedAt: rule.time.updated,
    }));
  }

  async revokeSavedPermission(id: string): Promise<void> {
    const client = this.requireClient();
    await client.permission.saved.remove({ id });
  }

  async cancelPrompt(sessionId: string): Promise<void> {
    const client = this.requireClient();
    await client.session.interrupt({ sessionID: sessionId });
  }

  onTerminalEvent(listener: (event: TerminalEvent) => void): () => void {
    this.terminalListeners.add(listener);
    return () => {
      this.terminalListeners.delete(listener);
    };
  }

  async ensureTerminal(input: TerminalEnsureInput): Promise<TerminalSessionInfo> {
    for (const record of this.terminals.values()) {
      if (record.directory === input.directory && !record.closed) {
        record.cols = input.cols;
        record.rows = input.rows;
        return {
          id: record.id,
          title: record.title,
          cwd: record.directory,
          replay: record.buffer,
        };
      }
    }
    const client = this.requireClient();
    const status = this.service.getStatus();
    if (status.state !== "ready" || status.url === null) {
      throw new Error("engine service is not ready");
    }
    const title = input.title ?? `Terminal · ${basename(input.directory)}`;
    const session = await client.session.create({
      location: { directory: input.directory },
      title,
    });
    await client.session.update({ sessionID: session.id, archived: true }).catch(() => undefined);
    const pty = await client.experimental.persistentPty.create({
      sessionID: session.id,
      command: terminalShell(),
      args: [],
      cwd: input.directory,
      title,
      env: terminalEnv(),
      size: { cols: input.cols, rows: input.rows },
    });
    const token = await client.experimental.persistentPty.connectToken({
      ptyID: pty.id,
      "x-opencode-ticket": "1",
    });
    const base = new URL(status.url);
    if (!base.pathname.endsWith("/")) {
      base.pathname += "/";
    }
    const socketUrl = new URL(
      `api/experimental/persistent-pty/${encodeURIComponent(pty.id)}/connect`,
      base,
    );
    socketUrl.searchParams.set("ticket", token.ticket);
    socketUrl.searchParams.set("cursor", "0");
    socketUrl.searchParams.set("attachment_id", randomUUID());
    socketUrl.searchParams.set("takeover", "true");
    socketUrl.searchParams.set("input_protocol", "1");
    socketUrl.protocol = base.protocol === "https:" ? "wss:" : "ws:";

    const socket = new WebSocket(socketUrl);
    socket.binaryType = "arraybuffer";
    const id = pty.id;
    const record: TerminalRecord = {
      id,
      ptyID: pty.id,
      sessionID: session.id,
      directory: input.directory,
      socket,
      decoder: new TextDecoder(),
      buffer: "",
      cols: input.cols,
      rows: input.rows,
      title: pty.title.length > 0 ? pty.title : title,
      closed: false,
    };
    this.terminals.set(id, record);
    socket.addEventListener("message", (event) => {
      this.handleTerminalMessage(record, event.data);
    });
    const finish = (): void => {
      if (record.closed) {
        return;
      }
      record.closed = true;
      this.terminals.delete(id);
      this.emitTerminal({ type: "exit", id, code: null });
    };
    socket.addEventListener("close", finish);
    socket.addEventListener("error", finish);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("terminal connection timed out"));
      }, 10_000);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error("terminal connection failed"));
        },
        { once: true },
      );
    }).catch(async (error: unknown) => {
      record.closed = true;
      this.terminals.delete(id);
      socket.close();
      await client.experimental.persistentPty.remove({ ptyID: pty.id }).catch(() => undefined);
      throw error;
    });
    return { id, title: record.title, cwd: input.directory, replay: "" };
  }

  async writeTerminal(id: string, data: string): Promise<void> {
    const record = this.terminals.get(id);
    if (record === undefined || record.closed) {
      return;
    }
    record.socket.send(terminalFrame(record.cols, record.rows, new TextEncoder().encode(data)));
  }

  async resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
    const record = this.terminals.get(id);
    if (record === undefined || record.closed) {
      return;
    }
    record.cols = cols;
    record.rows = rows;
    record.socket.send(terminalFrame(cols, rows));
  }

  async closeTerminal(id: string): Promise<void> {
    const record = this.terminals.get(id);
    if (record === undefined) {
      return;
    }
    record.closed = true;
    this.terminals.delete(id);
    record.socket.close();
    const client = this.client;
    if (client !== null) {
      await client.experimental.persistentPty
        .remove({ ptyID: record.ptyID })
        .catch(() => undefined);
    }
  }

  private handleTerminalMessage(record: TerminalRecord, data: unknown): void {
    if (typeof data === "string") {
      try {
        const message = JSON.parse(data) as {
          readonly type?: string;
          readonly title?: string;
          readonly exitCode?: number | null;
        };
        if (message.type === "title_changed" && typeof message.title === "string") {
          record.title = message.title;
          this.emitTerminal({ type: "title", id: record.id, title: message.title });
          return;
        }
        if (message.type === "exited") {
          if (!record.closed) {
            record.closed = true;
            this.terminals.delete(record.id);
            this.emitTerminal({
              type: "exit",
              id: record.id,
              code: typeof message.exitCode === "number" ? message.exitCode : null,
            });
          }
          return;
        }
        return;
      } catch {
        this.pushTerminalOutput(record, data);
        return;
      }
    }
    if (data instanceof ArrayBuffer) {
      this.pushTerminalOutput(record, record.decoder.decode(new Uint8Array(data), { stream: true }));
      return;
    }
    if (ArrayBuffer.isView(data)) {
      this.pushTerminalOutput(
        record,
        record.decoder.decode(
          new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
          { stream: true },
        ),
      );
    }
  }

  private pushTerminalOutput(record: TerminalRecord, text: string): void {
    if (text.length === 0 || record.closed) {
      return;
    }
    record.buffer = `${record.buffer}${text}`.slice(-200_000);
    this.emitTerminal({ type: "output", id: record.id, data: text });
  }

  private emitTerminal(event: TerminalEvent): void {
    for (const listener of this.terminalListeners) {
      listener(event);
    }
  }

  async listModels(directory: string): Promise<readonly EngineModel[]> {
    const client = this.requireClient();
    // Models follow the providers the user actually connected. The engine's
    // catalog alone is not a connection: catalog-only providers stay hidden.
    const [response, providers, credentials, config] = await Promise.all([
      client.model.list({ location: { directory } }),
      client.provider.list({ location: { directory } }),
      client.credential.list(),
      client.config.get({ location: { directory } }).catch(() => []),
    ]);
    const configuredProviderIDs = config.flatMap((entry) =>
      entry.type === "document" ? Object.keys(entry.info.providers ?? {}) : [],
    );
    const connected = connectedProviderIDs({
      providers: providers.data.map((provider) => ({
        id: provider.id,
        integrationID: provider.integrationID ?? null,
        activation: provider.activation,
      })),
      activeIntegrationIDs: credentials
        .filter((credential) => credential.active)
        .map((credential) => credential.integrationID),
      configuredProviderIDs,
    });
    return visibleModels(
      response.data.map((model) => ({
        providerID: model.providerID,
        id: model.modelID,
        name: model.name,
        status: model.status,
        enabled: model.enabled,
        contextLimit: model.limit.context,
        outputLimit: model.limit.output,
        variants: model.variants.map((variant) => variant.id),
      })),
      connected,
    );
  }

  async setSessionModel(sessionId: string, model: string): Promise<void> {
    const client = this.requireClient();
    await client.session.switchModel({ sessionID: sessionId, model: toSessionModel(model) });
  }

  async updateSession(input: UpdateSessionInput): Promise<EngineSession> {
    const client = this.requireClient();
    await client.session.update({
      sessionID: input.sessionId,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.archived === undefined ? {} : { archived: input.archived }),
      ...(input.permissions === undefined ? {} : { permissions: input.permissions }),
    });
    const info = await client.session.get({ sessionID: input.sessionId });
    this.ensureSession(info.id);
    return this.toEngineSession(info);
  }

  async forkSession(sessionId: string, before?: string): Promise<EngineSession> {
    const client = this.requireClient();
    const info = await client.session.fork({
      sessionID: sessionId,
      ...(before === undefined ? {} : { before }),
    });
    this.ensureSession(info.id);
    return this.toEngineSession(info);
  }

  async exportSession(sessionId: string): Promise<EngineSessionExport> {
    const client = this.requireClient();
    const data = await client.experimental.session.export({
      sessionID: sessionId,
      sanitize: true,
    });
    this.ensureSession(data.info.id);
    const messages = data.messages.flatMap((message) => {
      const mapped = this.mapHistoryMessage(message);
      return mapped === null ? [] : [mapped];
    });
    return { session: this.toEngineSession(data.info), messages };
  }

  async compactSession(sessionId: string): Promise<void> {
    const client = this.requireClient();
    await client.session.compact({ sessionID: sessionId });
  }

  async contextUsage(sessionId: string): Promise<EngineContextUsage> {
    const client = this.requireClient();
    const usage = await client.experimental.session.contextUsage({ sessionID: sessionId });
    return {
      estimatedTotal: usage.estimatedTotal,
      limit: usage.window.limit,
      measured: usage.window.measured,
      lastOutput: usage.window.lastOutput,
      lastReasoning: usage.window.lastReasoning,
      compacted: usage.compacted,
      compactionCount: usage.compactionCount,
      buckets: usage.buckets.map((bucket) => ({
        id: bucket.id,
        tokens: bucket.tokens,
        count: bucket.count,
      })),
    };
  }

  async usageLimits(directory: string): Promise<EngineUsageLimits | null> {
    const client = this.requireClient();
    const response = await client.usage.limits({ location: { directory } });
    const limits = response.data;
    if (limits === null) {
      return null;
    }
    return {
      workspace: {
        id: limits.workspace.id,
        name: limits.workspace.name ?? null,
        usageURL: limits.workspace.usageURL,
      },
      budgets: limits.budgets.map((budget) => ({
        id: budget.id,
        limit: budget.limit,
        spent: budget.spent,
        scope: budget.scope,
        per: budget.per,
        resetsAt: budget.resetsAt,
      })),
    };
  }

  async listInbox(sessionId: string): Promise<readonly EngineInboxItem[]> {
    const client = this.requireClient();
    const items = await client.session.inbox.list({ sessionID: sessionId });
    return items.map((item) => ({
      id: item.id,
      type: item.type,
      delivery: item.delivery,
      text: item.type === "user" || item.type === "synthetic" ? item.payload.text : "",
      createdAt: item.time.created,
    }));
  }

  async cancelInbox(sessionId: string, itemId: string): Promise<void> {
    const client = this.requireClient();
    await client.session.inbox.cancel({ sessionID: sessionId, inboxID: itemId });
  }

  async updateInbox(
    sessionId: string,
    itemId: string,
    delivery: "steer" | "queue",
  ): Promise<void> {
    const client = this.requireClient();
    await client.session.inbox.update({
      sessionID: sessionId,
      inboxID: itemId,
      delivery,
    });
  }

  async listWorktrees(projectId: string): Promise<readonly string[]> {
    const client = this.requireClient();
    const worktrees = await client.worktree.list({ projectID: projectId });
    return worktrees.map((worktree) => worktree.directory);
  }

  async createWorktree(projectId: string, options?: WorktreeCreateOptions): Promise<string> {
    const client = this.requireClient();
    const worktree = await client.worktree.create({
      projectID: projectId,
      ...(options?.name === undefined ? {} : { name: options.name }),
      ...(options?.branch === undefined ? {} : { branch: options.branch }),
      ...(options?.from === undefined ? {} : { from: options.from }),
      ...(options?.directory === undefined ? {} : { directory: options.directory }),
    });
    return worktree.directory;
  }

  async removeWorktree(projectId: string, directory: string, force = true): Promise<void> {
    const client = this.requireClient();
    await client.worktree.remove({ projectID: projectId, directory, force });
  }

  async vcsStatus(directory: string): Promise<readonly EngineVcsFile[]> {
    const client = this.requireClient();
    const response = await client.vcs.status({ location: { directory } });
    return response.data.map((file) => ({
      file: file.file,
      additions: file.additions,
      deletions: file.deletions,
      status: file.status,
    }));
  }

  async workingDiff(directory: string): Promise<readonly EngineFileDiff[]> {
    const client = this.requireClient();
    const response = await client.vcs.diff({
      location: { directory },
      mode: "working",
      untracked: "files",
    });
    return response.data.map((file) => ({
      file: file.file,
      patch: file.patch,
      additions: file.additions,
      deletions: file.deletions,
      status: file.status,
      more: file.more === true,
    }));
  }

  async listBranches(directory: string, limit?: number): Promise<readonly string[]> {
    const client = this.requireClient();
    const response = await client.vcs.branch.list({
      location: { directory },
      ...(limit === undefined ? {} : { limit }),
    });
    return response.data;
  }

  async searchFiles(
    directory: string,
    query: string,
    limit?: number,
  ): Promise<readonly string[]> {
    const client = this.requireClient();
    const response = await client.file.find({
      location: { directory },
      query,
      ...(limit === undefined ? {} : { limit }),
    });
    return response.data.map((entry) => entry.path);
  }

  async updateSavedPermission(id: string, patch: SavedPermissionPatch): Promise<void> {
    const client = this.requireClient();
    await client.permission.saved.update({
      id,
      ...(patch.action === undefined ? {} : { action: patch.action }),
      ...(patch.resource === undefined ? {} : { resource: patch.resource }),
    });
  }

  private requireClient(): EngineClient {
    if (this.client !== null) {
      return this.client;
    }

    const status = this.service.getStatus();
    if (status.state !== "ready" || status.url === null) {
      throw new Error("engine service is not ready");
    }

    this.refreshClient(status.url, false);
    if (this.client === null) {
      throw new Error("engine client is unavailable");
    }
    return this.client;
  }

  private refreshClient(url: string, force: boolean): void {
    if (!force && this.client !== null && this.clientUrl === url) {
      return;
    }

    this.abortSubscription();
    const client = this.service.createClient();
    if (client === null) {
      this.client = null;
      this.clientUrl = null;
      return;
    }

    this.client = client;
    this.clientUrl = url;
    this.subscribe(client);
  }

  private subscribe(client: EngineClient): void {
    const controller = new AbortController();
    this.abortController = controller;
    const generation = ++this.generation;
    void this.consumeEvents(client, generation, controller);
  }

  /**
   * Reopen the event stream after it dropped. The wait gives the service time
   * to come back, and only a ready service is worth subscribing to: during a
   * restart the old address is still on record and would fail again.
   */
  private scheduleResubscribe(): void {
    setTimeout(() => {
      if (this.handle === null) {
        return;
      }
      const status = this.service.getStatus();
      if (status.state === "ready" && status.url !== null) {
        this.refreshClient(status.url, true);
      }
    }, 1_000).unref();
  }

  private async consumeEvents(
    client: EngineClient,
    generation: number,
    controller: AbortController,
  ): Promise<void> {
    try {
      for await (const event of client.event.subscribe({ signal: controller.signal })) {
        if (generation !== this.generation) {
          return;
        }
        this.handleEvent(event);
      }
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) {
        return;
      }
      // The turn keeps running on the engine; the reopened stream carries on.
      this.emitAllError(`event stream disconnected: ${messageText(error)}`, false);
      this.scheduleResubscribe();
      return;
    }
    // The stream can also end without an error, when the daemon closes it.
    // Nothing would tell the sessions, so reopen it in the same way.
    if (generation !== this.generation || controller.signal.aborted) {
      return;
    }
    this.scheduleResubscribe();
  }

  private abortSubscription(): void {
    this.generation += 1;
    this.abortController?.abort();
    this.abortController = null;
    this.client = null;
    this.clientUrl = null;
  }

  private handleEvent(event: V2Event): void {
    // Form events do not carry a top-level sessionID, so handle them first.
    if (event.type === "form.created") {
      const form = toEngineForm(event.data.form);
      this.forms.set(form.id, form.sessionId);
      this.emit(form.sessionId, {
        type: "form-request",
        sessionId: form.sessionId,
        at: event.created,
        form,
      });
      return;
    }
    if (event.type === "form.replied" || event.type === "form.cancelled") {
      this.forms.delete(event.data.id);
      this.emit(event.data.sessionID, {
        type: "form-resolved",
        sessionId: event.data.sessionID,
        at: event.created,
        formId: event.data.id,
      });
      return;
    }

    const sessionId = sessionIdOf(event);
    if (sessionId === null) {
      return;
    }

    switch (event.type) {
      case "session.text.delta":
        this.emit(sessionId, {
          type: "text-delta",
          sessionId,
          at: event.created,
          messageId: event.data.assistantMessageID,
          delta: event.data.delta,
        });
        break;
      case "session.reasoning.delta":
        this.emit(sessionId, {
          type: "reasoning-delta",
          sessionId,
          at: event.created,
          messageId: event.data.assistantMessageID,
          delta: event.data.delta,
        });
        break;
      case "session.tool.input.started":
        this.toolNames.set(`${sessionId}:${event.data.id}`, event.data.name);
        break;
      case "session.tool.called": {
        const key = `${sessionId}:${event.data.id}`;
        if (this.startedTools.has(key)) {
          break;
        }
        this.startedTools.add(key);
        this.emit(sessionId, {
          type: "tool-start",
          sessionId,
          at: event.created,
          toolCallId: event.data.id,
          tool: this.toolNames.get(key) ?? "tool",
          input: event.data.input,
        });
        break;
      }
      case "session.tool.success":
        this.finishTool(sessionId, event.data.id, "ok", textFromContent(event.data.content), null);
        break;
      case "session.tool.failed":
        this.finishTool(
          sessionId,
          event.data.id,
          "error",
          textFromContent(event.data.content),
          event.data.error.message,
        );
        break;
      case "permission.asked":
        this.permissions.set(event.data.id, sessionId);
        this.emit(sessionId, {
          type: "permission-request",
          sessionId,
          at: event.created,
          requestId: event.data.id,
          permission: event.data.action,
          ...(event.data.message === undefined ? {} : { description: event.data.message }),
          details: { resources: event.data.resources, save: event.data.save ?? [] },
        });
        break;
      case "session.step.started":
        this.activeTurns.set(sessionId, {
          stepId: `step-${event.data.assistantMessageID}`,
          failed: false,
        });
        break;
      case "session.step.failed": {
        const active = this.activeTurns.get(sessionId);
        if (active !== undefined) {
          active.failed = true;
        }
        this.emit(sessionId, {
          type: "error",
          sessionId,
          at: event.created,
          message: event.data.error.message,
        });
        break;
      }
      case "session.execution.succeeded":
        this.finishTurn(sessionId, "complete");
        break;
      case "session.execution.failed":
        this.emit(sessionId, {
          type: "error",
          sessionId,
          at: event.created,
          message: event.data.error.message,
        });
        this.finishTurn(sessionId, "error");
        break;
      case "session.execution.interrupted":
        this.finishTurn(sessionId, "cancelled");
        break;
      case "session.idle": {
        const active = this.activeTurns.get(sessionId);
        this.finishTurn(sessionId, active?.failed === true ? "error" : "complete");
        break;
      }
      case "session.usage.updated":
        this.emit(sessionId, {
          type: "usage-updated",
          sessionId,
          at: event.created,
          cost: event.data.cost,
          tokens: {
            input: event.data.tokens.input,
            output: event.data.tokens.output,
            reasoning: event.data.tokens.reasoning,
            cacheRead: event.data.tokens.cache.read,
            cacheWrite: event.data.tokens.cache.write,
          },
        });
        break;
      case "session.model.selected":
        this.emit(sessionId, {
          type: "model-selected",
          sessionId,
          at: event.created,
          model: `${event.data.model.providerID}/${event.data.model.id}`,
          previous:
            event.data.previous === undefined
              ? null
              : `${event.data.previous.providerID}/${event.data.previous.id}`,
        });
        break;
      case "session.renamed":
        this.emit(sessionId, {
          type: "session-updated",
          sessionId,
          at: event.created,
          title: event.data.title,
        });
        break;
      case "session.archived":
        this.emit(sessionId, {
          type: "session-updated",
          sessionId,
          at: event.created,
          archived: true,
        });
        break;
      case "session.unarchived":
        this.emit(sessionId, {
          type: "session-updated",
          sessionId,
          at: event.created,
          archived: false,
        });
        break;
      case "session.inbox.enqueued":
        this.emit(sessionId, {
          type: "inbox-changed",
          sessionId,
          at: event.created,
          inboxId: event.data.inboxID,
          delivery: event.data.item.delivery,
          kind: "enqueued",
        });
        break;
      case "session.inbox.delivered":
        this.emit(sessionId, {
          type: "inbox-changed",
          sessionId,
          at: event.created,
          inboxId: event.data.inboxID,
          kind: "delivered",
        });
        break;
      case "session.inbox.cancelled":
        this.emit(sessionId, {
          type: "inbox-changed",
          sessionId,
          at: event.created,
          inboxId: event.data.inboxID,
          kind: "cancelled",
        });
        break;
      case "session.inbox.delivery.changed":
        this.emit(sessionId, {
          type: "inbox-changed",
          sessionId,
          at: event.created,
          inboxId: event.data.inboxID,
          delivery: event.data.delivery,
          kind: "updated",
        });
        break;
      case "permission.replied":
        this.permissions.delete(event.data.requestID);
        this.emit(sessionId, {
          type: "permission-resolved",
          sessionId,
          at: event.created,
          requestId: event.data.requestID,
          reply: event.data.reply,
        });
        break;
      case "session.tool.progress":
        this.emit(sessionId, {
          type: "tool-progress",
          sessionId,
          at: event.created,
          toolCallId: event.data.id,
          tool: this.toolNames.get(`${sessionId}:${event.data.id}`) ?? "tool",
          progress: event.data.metadata,
        });
        break;
      case "session.retry.scheduled":
        this.emit(sessionId, {
          type: "retry-scheduled",
          sessionId,
          at: event.created,
          attempt: event.data.attempt,
          scheduledAt: event.data.at,
          message: event.data.error.message,
        });
        break;
      case "session.compaction.started":
        this.emit(sessionId, {
          type: "compaction",
          sessionId,
          at: event.created,
          state: "started",
          reason: event.data.reason,
        });
        break;
      case "session.compaction.ended":
        this.emit(sessionId, {
          type: "compaction",
          sessionId,
          at: event.created,
          state: "ended",
          reason: event.data.reason,
        });
        break;
      case "session.compaction.failed":
        this.emit(sessionId, {
          type: "compaction",
          sessionId,
          at: event.created,
          state: "failed",
          reason: event.data.reason,
          message: event.data.error.message,
        });
        break;
      default:
        break;
    }
  }

  private finishTool(
    sessionId: string,
    toolCallId: string,
    status: "ok" | "error",
    output: string | null,
    error: string | null,
  ): void {
    const key = `${sessionId}:${toolCallId}`;
    this.startedTools.delete(key);
    this.emit(sessionId, {
      type: "tool-end",
      sessionId,
      at: Date.now(),
      toolCallId,
      tool: this.toolNames.get(key) ?? "tool",
      status,
      ...(output === null ? {} : { output }),
      ...(error === null ? {} : { error }),
    });
    this.toolNames.delete(key);
  }

  private finishTurn(sessionId: string, reason: "complete" | "cancelled" | "error"): void {
    const active = this.activeTurns.get(sessionId);
    if (active === undefined) {
      return;
    }
    this.activeTurns.delete(sessionId);
    this.emit(sessionId, {
      type: "step-end",
      sessionId,
      at: Date.now(),
      stepId: active.stepId,
      reason,
    });
  }

  private emit(sessionId: string, event: EngineEvent): void {
    const listeners = this.streams.get(sessionId);
    if (listeners === undefined) {
      return;
    }
    for (const listener of listeners) {
      listener(event);
    }
  }

  /**
   * Send one error to every known session. `endsTurn` is false when the
   * turn outlives the error.
   */
  private emitAllError(message: string, endsTurn = true): void {
    for (const sessionId of this.sessionIds) {
      this.emit(sessionId, {
        type: "error",
        sessionId,
        at: Date.now(),
        ...(endsTurn ? {} : { endsTurn: false }),
        message,
      });
    }
  }

  private mapHistoryMessage(message: SessionMessageInfo): EngineMessage | null {
    if (message.type === "user") {
      return {
        id: message.id,
        role: "user",
        text: message.text,
        reasoning: "",
        tools: [],
        createdAt: message.time.created,
      };
    }

    if (message.type !== "assistant") {
      return null;
    }

    const texts: string[] = [];
    const reasoning: string[] = [];
    const tools: EngineToolRun[] = [];

    for (const part of message.content) {
      if (part.type === "text") {
        texts.push(part.text);
      } else if (part.type === "reasoning") {
        reasoning.push(part.text);
      } else if (part.type === "tool") {
        tools.push(this.mapTool(part));
      }
    }

    return {
      id: message.id,
      role: "assistant",
      text: texts.join(""),
      reasoning: reasoning.join(""),
      tools,
      createdAt: message.time.created,
    };
  }

  private mapTool(part: Extract<SessionMessageInfo, { type: "assistant" }>["content"][number] & {
    type: "tool";
  }): EngineToolRun {
    const state = part.state;
    let status: EngineToolRun["status"] = "running";
    let output: string | null = null;
    let error: string | null = null;

    if (state.status === "completed") {
      status = "ok";
      output = textFromContent(state.content);
    } else if (state.status === "error") {
      status = "error";
      output = textFromContent(state.content);
      error = state.error.message;
    }

    return {
      toolCallId: part.id,
      tool: part.name,
      input: state.input,
      status,
      output,
      error,
    };
  }
}
