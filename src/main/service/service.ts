import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { OpenCode } from "@opencode/client/promise";
import {
  ensure as ensureService,
  headers as serviceHeaders,
  stop as stopService,
  type Endpoint,
  type EnsureOptions,
  type StopOptions,
} from "@opencode/client/service";

export type ServiceState = "idle" | "starting" | "ready" | "restarting" | "error" | "stopped";

export interface ServiceStatus {
  readonly state: ServiceState;
  readonly url: string | null;
  readonly version: string | null;
  /** Number of successful supervised restarts in this run. */
  readonly restarts: number;
  readonly error: string | null;
}

export interface ServiceLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface ServiceHealth {
  readonly version: string;
  readonly pid?: number;
}

export interface OpencodeServiceOptions {
  /** Absolute path to the pinned opencode binary. */
  readonly binaryPath: string;
  /** Exact engine version the daemon must report. */
  readonly version: string;
  /** Extra flags appended to `serve --service` (e.g. isolated host/port). */
  readonly serveArgs?: readonly string[];
  /**
   * Optional XDG state home. When set, the registration file and child state are
   * isolated under this directory instead of the user's shared OpenCode state.
   */
  readonly stateHome?: string;
  /** Health poll interval once ready. Default 5s. */
  readonly healthCheckIntervalMs?: number;
  /** Maximum recovery attempts before entering a visible error state. Default 3. */
  readonly maxRestarts?: number;
  /** Health request timeout. Default 5s. */
  readonly healthTimeoutMs?: number;
  readonly logger?: ServiceLogger;
  readonly ensureImpl?: (options: EnsureOptions) => Promise<Endpoint>;
  readonly stopImpl?: (options?: StopOptions) => Promise<void>;
  readonly healthCheckImpl?: (endpoint: Endpoint) => Promise<ServiceHealth>;
}

const DEFAULT_HEALTH_INTERVAL_MS = 5_000;
const DEFAULT_MAX_RESTARTS = 3;
const DEFAULT_HEALTH_TIMEOUT_MS = 5_000;

const defaultLogger: ServiceLogger = {
  info: (message) => {
    console.info(message);
  },
  warn: (message) => {
    console.warn(message);
  },
  error: (message) => {
    console.error(message);
  },
};

async function defaultHealthCheck(endpoint: Endpoint, timeoutMs: number): Promise<ServiceHealth> {
  const client = OpenCode.make({
    baseUrl: endpoint.url,
    headers: serviceHeaders(endpoint),
  });
  const info = await client.server.info({ signal: AbortSignal.timeout(timeoutMs) });
  return { version: info.version, pid: info.pid };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Owns the local OpenCode service lifecycle for the main process.
 *
 * The service password lives only in the private endpoint returned by the
 * registry; it is never part of ServiceStatus and must not be sent to the
 * renderer. Callers that need an authenticated client use createClient().
 */
export class OpencodeServiceManager {
  readonly binaryPath: string;
  readonly version: string;
  private readonly serveArgs: readonly string[];
  private readonly stateHome: string | undefined;
  private readonly healthCheckIntervalMs: number;
  private readonly maxRestarts: number;
  private readonly healthTimeoutMs: number;
  private readonly logger: ServiceLogger;
  private readonly ensureImpl: (options: EnsureOptions) => Promise<Endpoint>;
  private readonly stopImpl: (options?: StopOptions) => Promise<void>;
  private readonly healthCheckImpl: (endpoint: Endpoint) => Promise<ServiceHealth>;
  private readonly listeners = new Set<(status: ServiceStatus) => void>();

  private endpoint: Endpoint | null = null;
  private status: ServiceStatus = {
    state: "idle",
    url: null,
    version: null,
    restarts: 0,
    error: null,
  };
  private supervisor: NodeJS.Timeout | null = null;
  private starting: Promise<ServiceStatus> | null = null;
  private verifying = false;
  private recoveries = 0;
  /** Set by stop(), cleared by doStart(): blocks recovery from resurrecting a stopped daemon. */
  private stopRequested = false;

  constructor(options: OpencodeServiceOptions) {
    this.binaryPath = options.binaryPath;
    this.version = options.version;
    this.serveArgs = options.serveArgs ?? [];
    this.stateHome = options.stateHome;
    this.healthCheckIntervalMs = options.healthCheckIntervalMs ?? DEFAULT_HEALTH_INTERVAL_MS;
    this.maxRestarts = options.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    this.healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    this.logger = options.logger ?? defaultLogger;
    this.ensureImpl = options.ensureImpl ?? ensureService;
    this.stopImpl = options.stopImpl ?? stopService;
    this.healthCheckImpl =
      options.healthCheckImpl ??
      ((endpoint) => {
        return defaultHealthCheck(endpoint, this.healthTimeoutMs);
      });
  }

  getStatus(): ServiceStatus {
    return { ...this.status };
  }

  onStatusChange(listener: (status: ServiceStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Start (or adopt) the service and gate readiness on a health call. */
  start(): Promise<ServiceStatus> {
    if (this.starting !== null) {
      return this.starting;
    }
    if (this.status.state === "ready" && this.endpoint !== null) {
      return Promise.resolve(this.getStatus());
    }

    this.starting = this.doStart().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /** Stop the registered service and ensure the child is gone. */
  async stop(): Promise<void> {
    this.stopRequested = true;
    this.stopSupervisor();

    if (this.starting !== null) {
      await this.starting.catch(() => undefined);
    }

    if (this.status.state === "stopped") {
      return;
    }

    const hadEndpoint = this.endpoint !== null;
    this.endpoint = null;
    this.update({
      state: "stopped",
      url: null,
      version: null,
      error: null,
    });

    if (!hadEndpoint) {
      return;
    }

    try {
      await this.stopImpl(this.stopOptions());
      this.logger.info("engine service stopped");
    } catch (error) {
      const message = errorMessage(error);
      this.logger.error(`failed to stop engine service: ${message}`);
      this.update({ state: "error", error: message });
    }
  }

  /** Run one health probe and recover if needed. Exposed for tests and callers. */
  async verify(): Promise<ServiceStatus> {
    if (this.stopRequested || this.status.state === "stopped" || this.status.state === "error") {
      return this.getStatus();
    }
    const endpoint = this.endpoint;
    if (endpoint === null || this.verifying) {
      return this.getStatus();
    }

    this.verifying = true;
    try {
      try {
        await this.assertHealthy(endpoint);
        if (this.stopRequested) {
          return this.getStatus();
        }
        this.recoveries = 0;
        if (this.status.state !== "ready") {
          this.update({
            state: "ready",
            url: endpoint.url,
            version: this.version,
            error: null,
          });
        }
      } catch (error) {
        if (this.stopRequested) {
          return this.getStatus();
        }
        await this.recover(error);
      }
    } finally {
      this.verifying = false;
    }

    return this.getStatus();
  }

  /** Create an authenticated client. Main-process callers only; never expose to the renderer. */
  createClient(): ReturnType<typeof OpenCode.make> | null {
    if (this.endpoint === null) {
      return null;
    }
    return OpenCode.make({
      baseUrl: this.endpoint.url,
      headers: serviceHeaders(this.endpoint),
    });
  }

  private async doStart(): Promise<ServiceStatus> {
    this.stopSupervisor();
    this.stopRequested = false;
    this.recoveries = 0;
    this.endpoint = null;
    this.update({
      state: "starting",
      url: null,
      version: null,
      restarts: 0,
      error: null,
    });

    try {
      await this.assertBinary();
      const endpoint = await this.ensureImpl(this.ensureOptions());
      this.endpoint = endpoint;
      this.assertAuthenticated(endpoint);
      await this.assertHealthy(endpoint);

      this.update({
        state: "ready",
        url: endpoint.url,
        version: this.version,
        error: null,
      });
      this.startSupervisor();
      this.logger.info(`engine service ready at ${endpoint.url} (v${this.version})`);
      return this.getStatus();
    } catch (error) {
      const message = errorMessage(error);

      if (this.endpoint !== null) {
        this.endpoint = null;
        await this.stopImpl(this.stopOptions()).catch((stopError: unknown) => {
          this.logger.warn(`failed to clean up after startup error: ${errorMessage(stopError)}`);
        });
      }

      this.update({
        state: "error",
        url: null,
        version: null,
        error: message,
      });
      this.logger.error(`engine service failed to start: ${message}`);
      throw error;
    }
  }

  private async recover(cause: unknown): Promise<void> {
    if (this.stopRequested) {
      return;
    }
    const message = errorMessage(cause);

    if (this.recoveries >= this.maxRestarts) {
      this.fail(message);
      return;
    }

    this.recoveries += 1;
    this.update({
      state: "restarting",
      error: message,
      url: this.endpoint?.url ?? null,
    });
    this.logger.warn(
      `engine service unhealthy (${message}); restart attempt ${String(this.recoveries)}/${String(this.maxRestarts)}`,
    );

    try {
      const endpoint = await this.ensureImpl(this.ensureOptions());
      if (this.stopRequested) {
        // stop() ran while the restart was starting: the fresh daemon must not
        // outlive it. Clean it up and leave the manager stopped.
        await this.stopImpl(this.stopOptions()).catch((error: unknown) => {
          this.logger.warn(
            `failed to stop engine service after a cancelled restart: ${errorMessage(error)}`,
          );
        });
        return;
      }
      this.endpoint = endpoint;
      this.assertAuthenticated(endpoint);
      await this.assertHealthy(endpoint);

      if (this.stopRequested) {
        // stop() ran while this daemon was being health-checked: it must not
        // be reported ready after stop() has already shut it down.
        this.stopSupervisor();
        return;
      }
      this.recoveries = 0;
      this.update({
        state: "ready",
        url: endpoint.url,
        version: this.version,
        restarts: this.status.restarts + 1,
        error: null,
      });
      this.startSupervisor();
      this.logger.info(`engine service recovered at ${endpoint.url}`);
    } catch (error) {
      const next = errorMessage(error);
      if (this.stopRequested) {
        return;
      }
      if (this.recoveries >= this.maxRestarts) {
        this.fail(next);
        return;
      }

      this.update({ state: "restarting", error: next });
      this.logger.warn(`engine service restart failed: ${next}`);
    }
  }

  private fail(message: string): void {
    this.stopSupervisor();
    if (this.stopRequested) {
      return;
    }
    this.update({
      state: "error",
      url: this.endpoint?.url ?? null,
      error: message,
    });
    this.logger.error(`engine service is in an error state: ${message}`);
  }

  private startSupervisor(): void {
    this.stopSupervisor();
    this.supervisor = setInterval(() => {
      void this.verify();
    }, this.healthCheckIntervalMs);
    this.supervisor.unref();
  }

  private stopSupervisor(): void {
    if (this.supervisor !== null) {
      clearInterval(this.supervisor);
      this.supervisor = null;
    }
  }

  private async assertBinary(): Promise<void> {
    const mode = process.platform === "win32" ? constants.F_OK : constants.X_OK;
    try {
      await access(this.binaryPath, mode);
    } catch (error) {
      throw new Error(
        `engine binary is missing or not executable at ${this.binaryPath}: ${errorMessage(error)}`,
      );
    }
  }

  private assertAuthenticated(endpoint: Endpoint): void {
    if (endpoint.auth?.type !== "basic" || endpoint.auth.password.length === 0) {
      throw new Error("engine service did not provide basic-auth credentials");
    }
  }

  private async assertHealthy(endpoint: Endpoint): Promise<void> {
    const health = await this.healthCheckImpl(endpoint);
    if (health.version !== this.version) {
      throw new Error(
        `engine version mismatch: expected ${this.version}, service reported ${health.version}`,
      );
    }
  }

  private ensureOptions(): EnsureOptions {
    const options: EnsureOptions = {
      command: [this.binaryPath, "serve", "--service", ...this.serveArgs],
      version: this.version,
      onStart: (reason, previousVersion) => {
        this.logger.info(
          previousVersion === undefined
            ? `engine service starting (${reason})`
            : `engine service starting (${reason}; replacing v${previousVersion})`,
        );
      },
    };

    if (this.stateHome === undefined) {
      return options;
    }

    return {
      ...options,
      file: join(this.stateHome, "opencode", "service.json"),
      env: { XDG_STATE_HOME: this.stateHome },
    };
  }

  private stopOptions(): StopOptions {
    const options: StopOptions = { pty: "clear" };
    if (this.stateHome === undefined) {
      return options;
    }
    return {
      ...options,
      file: join(this.stateHome, "opencode", "service.json"),
    };
  }

  private update(patch: Partial<ServiceStatus>): void {
    const next: ServiceStatus = { ...this.status, ...patch };
    if (
      next.state === this.status.state &&
      next.url === this.status.url &&
      next.version === this.status.version &&
      next.restarts === this.status.restarts &&
      next.error === this.status.error
    ) {
      return;
    }

    this.status = next;
    for (const listener of this.listeners) {
      listener(this.getStatus());
    }
  }
}
