import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Endpoint, EnsureOptions } from "@opencode/client/service";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpencodeServiceManager, type ServiceLogger } from "../../src/main/service/service";

const VERSION = "2.5.1";
const ENDPOINT: Endpoint = {
  url: "http://127.0.0.1:4096",
  auth: { type: "basic", username: "opencode", password: "not-for-the-renderer" },
};

const logger: ServiceLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

let workspace = "";
let binaryPath = "";

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "griphook-service-test-"));
  binaryPath = join(workspace, "opencode");
  await writeFile(binaryPath, "#!/bin/sh\n", { mode: 0o755 });
  await chmod(binaryPath, 0o755);
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

function makeManager(
  overrides: Partial<ConstructorParameters<typeof OpencodeServiceManager>[0]> = {},
): {
  manager: OpencodeServiceManager;
  ensureImpl: ReturnType<typeof vi.fn>;
  stopImpl: ReturnType<typeof vi.fn>;
  healthCheckImpl: ReturnType<typeof vi.fn>;
} {
  const ensureImpl = vi.fn(async (_options: EnsureOptions) => ENDPOINT);
  const stopImpl = vi.fn(async () => undefined);
  const healthCheckImpl = vi.fn(async () => ({ version: VERSION, pid: 4242 }));

  const manager = new OpencodeServiceManager({
    binaryPath,
    version: VERSION,
    logger,
    ensureImpl,
    stopImpl,
    healthCheckImpl,
    healthCheckIntervalMs: 60_000,
    maxRestarts: 2,
    ...overrides,
  });

  return { manager, ensureImpl, stopImpl, healthCheckImpl };
}

describe("OpencodeServiceManager", () => {
  it("starts the pinned command, gates ready on health, and stops cleanly", async () => {
    const { manager, ensureImpl, stopImpl } = makeManager();
    const statuses: string[] = [];
    manager.onStatusChange((status) => {
      statuses.push(status.state);
    });

    const status = await manager.start();

    expect(ensureImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        command: [binaryPath, "serve", "--service"],
        version: VERSION,
      }),
    );
    expect(status).toMatchObject({
      state: "ready",
      url: ENDPOINT.url,
      version: VERSION,
      restarts: 0,
      error: null,
    });
    expect(statuses).toEqual(["starting", "ready"]);
    expect(JSON.stringify(status)).not.toContain(ENDPOINT.auth?.password);
    expect(manager.createClient()).not.toBeNull();

    await manager.stop();

    expect(stopImpl).toHaveBeenCalledWith({ pty: "clear" });
    expect(manager.getStatus().state).toBe("stopped");
    expect(manager.getStatus().url).toBeNull();

    await manager.stop();
    expect(stopImpl).toHaveBeenCalledTimes(1);
  });

  it("reports a missing binary without calling the service layer", async () => {
    const { manager, ensureImpl } = makeManager({ binaryPath: join(workspace, "missing") });

    await expect(manager.start()).rejects.toThrow("binary is missing or not executable");
    expect(ensureImpl).not.toHaveBeenCalled();
    expect(manager.getStatus().state).toBe("error");
  });

  it("restarts after a health failure and reports the successful restart", async () => {
    const { manager, ensureImpl, healthCheckImpl, stopImpl } = makeManager();
    await manager.start();
    expect(ensureImpl).toHaveBeenCalledTimes(1);

    healthCheckImpl.mockRejectedValueOnce(new Error("daemon died"));
    const status = await manager.verify();

    expect(ensureImpl).toHaveBeenCalledTimes(2);
    expect(status).toMatchObject({
      state: "ready",
      restarts: 1,
      error: null,
    });

    await manager.stop();
    expect(stopImpl).toHaveBeenCalledTimes(1);
  });

  it("enters a visible error state after the bounded restart budget", async () => {
    const { manager, healthCheckImpl } = makeManager();
    await manager.start();

    healthCheckImpl.mockRejectedValue(new Error("daemon died"));
    await manager.verify();
    expect(manager.getStatus().state).toBe("restarting");

    const finalStatus = await manager.verify();
    expect(finalStatus).toMatchObject({
      state: "error",
      error: "daemon died",
    });

    await manager.stop();
  });

  it("cleans up when the service does not provide an auth secret", async () => {
    const { manager, stopImpl } = makeManager({
      ensureImpl: vi.fn(async () => ({ url: "http://127.0.0.1:4096" })),
    });

    await expect(manager.start()).rejects.toThrow("did not provide basic-auth credentials");
    expect(stopImpl).toHaveBeenCalledWith({ pty: "clear" });
    expect(manager.getStatus().state).toBe("error");
  });

  it("cleans up when the initial health check fails", async () => {
    const healthCheckImpl = vi.fn(async () => ({ version: "0.0.0", pid: 1 }));
    const { manager, stopImpl } = makeManager({ healthCheckImpl });

    await expect(manager.start()).rejects.toThrow("engine version mismatch");
    expect(stopImpl).toHaveBeenCalledWith({ pty: "clear" });
    expect(manager.getStatus().state).toBe("error");
  });

  it("passes the isolated state home to ensure and stop", async () => {
    const stateHome = join(workspace, "state");
    const { manager, ensureImpl, stopImpl } = makeManager({ stateHome });
    await manager.start();

    expect(ensureImpl).toHaveBeenCalledWith(
      expect.objectContaining({
        file: join(stateHome, "opencode", "service.json"),
        env: { XDG_STATE_HOME: stateHome },
      }),
    );

    await manager.stop();
    expect(stopImpl).toHaveBeenCalledWith({
      pty: "clear",
      file: join(stateHome, "opencode", "service.json"),
    });
  });

  it("does not restart the daemon when a health probe finishes after stop", async () => {
    let rejectProbe: (error: Error) => void = () => undefined;
    const pendingProbe = new Promise<{ version: string; pid: number }>((_resolve, reject) => {
      rejectProbe = reject;
    });
    const healthCheckImpl = vi.fn();
    healthCheckImpl
      .mockResolvedValueOnce({ version: VERSION, pid: 1 })
      .mockImplementationOnce(() => pendingProbe)
      .mockResolvedValue({ version: VERSION, pid: 4242 });
    const { manager, ensureImpl, stopImpl } = makeManager({ healthCheckImpl });

    await manager.start();
    const verifying = manager.verify();
    await manager.stop();
    rejectProbe(new Error("daemon died after stop"));
    await verifying;

    expect(ensureImpl).toHaveBeenCalledTimes(1);
    expect(stopImpl).toHaveBeenCalledTimes(1);
    expect(manager.getStatus()).toMatchObject({ state: "stopped", url: null });

    await manager.start();
    expect(manager.getStatus().state).toBe("ready");
  });
});
