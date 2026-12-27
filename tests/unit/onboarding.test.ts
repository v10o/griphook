import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingGateway } from "../../src/main/onboarding/gateway";
import { OnboardingService } from "../../src/main/onboarding/service";
import type {
  ConnectionTestResult,
  OnboardingProvider,
} from "../../src/shared/onboarding-types";

let workspace = "";
let configRoot = "";
let stateFile = "";

const providers: readonly OnboardingProvider[] = [
  { id: "anthropic", name: "Anthropic", integrationID: "anthropic" },
  { id: "ollama", name: "Ollama", integrationID: null },
];

function makeGateway(): OnboardingGateway & {
  saveKey: ReturnType<typeof vi.fn>;
  testConnection: ReturnType<typeof vi.fn>;
} {
  return {
    listProviders: vi.fn(async () => providers),
    saveKey: vi.fn(async () => "credential-1"),
    removeKey: vi.fn(async () => undefined),
    testConnection: vi.fn(
      async (): Promise<ConnectionTestResult> => ({ ok: true, detail: "3 models" }),
    ),
  } as unknown as OnboardingGateway & {
    saveKey: ReturnType<typeof vi.fn>;
    removeKey: ReturnType<typeof vi.fn>;
    testConnection: ReturnType<typeof vi.fn>;
  };
}

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "griphook-onboarding-test-"));
  configRoot = join(workspace, "config", "opencode");
  stateFile = join(workspace, "userData", "onboarding.json");
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("OnboardingService", () => {
  it("tests a key, seeds config/agent, and persists completion", async () => {
    const gateway = makeGateway();
    const service = new OnboardingService({
      stateFile,
      configRoot,
      gateway,
      now: () => 1_000,
    });

    await expect(service.status()).resolves.toEqual({ completed: false, configPath: null });
    await expect(service.testConnection("anthropic", "sk-test")).resolves.toEqual({
      ok: true,
      detail: "3 models",
    });
    expect(gateway.saveKey).toHaveBeenCalledWith("anthropic", "sk-test");

    await service.complete({ adopted: false });

    const config = await readFile(join(configRoot, "opencode.jsonc"), "utf8");
    expect(config).toContain('"default_agent": "griphook"');
    expect(config).toContain('"action": "read"');
    expect(config).toContain('"action": "shell"');
    expect(await readFile(join(configRoot, "agents", "griphook.md"), "utf8")).toContain(
      "You are Griphook",
    );
    await expect(service.status()).resolves.toEqual({
      completed: true,
      configPath: join(configRoot, "opencode.jsonc"),
    });
  });

  it("never overwrites an existing config or agent file", async () => {
    await mkdir(join(configRoot, "agents"), { recursive: true });
    const existingConfig = '{\n  "model": "anthropic/keeper"\n}\n';
    const existingAgent = "custom agent\n";
    await writeFile(join(configRoot, "opencode.json"), existingConfig);
    await writeFile(join(configRoot, "agents", "griphook.md"), existingAgent);

    const service = new OnboardingService({
      stateFile,
      configRoot,
      gateway: makeGateway(),
    });
    await service.complete({ adopted: true });

    expect(await readFile(join(configRoot, "opencode.json"), "utf8")).toBe(existingConfig);
    expect(await readFile(join(configRoot, "agents", "griphook.md"), "utf8")).toBe(
      existingAgent,
    );
    await expect(service.status()).resolves.toEqual({
      completed: true,
      configPath: join(configRoot, "opencode.json"),
    });
    await expect(access(join(configRoot, "opencode.jsonc"))).rejects.toThrow();
  });

  it("can be skipped without seeding files", async () => {
    const service = new OnboardingService({
      stateFile,
      configRoot,
      gateway: makeGateway(),
    });

    await service.skip();

    await expect(service.status()).resolves.toMatchObject({ completed: true });
    await expect(access(join(configRoot, "opencode.jsonc"))).rejects.toThrow();
  });

  it("lists providers and tests without saving when no key is supplied", async () => {
    const gateway = makeGateway();
    const service = new OnboardingService({ stateFile, configRoot, gateway });

    await expect(service.providers()).resolves.toEqual(providers);
    await service.testConnection("ollama", null);
    expect(gateway.saveKey).not.toHaveBeenCalled();
    expect(gateway.testConnection).toHaveBeenCalledWith("ollama");
  });
  it("removes a key that fails its test, so failed attempts do not pile up", async () => {
    const gateway = makeGateway();
    gateway.testConnection.mockResolvedValue({ ok: false, detail: "rejected by provider" });
    const service = new OnboardingService({ stateFile, configRoot, gateway, now: () => 1_000 });

    await expect(service.testConnection("anthropic", "sk-wrong")).resolves.toEqual({
      ok: false,
      detail: "rejected by provider The key was not saved.",
    });
    expect(gateway.removeKey).toHaveBeenCalledWith("credential-1");

    gateway.testConnection.mockRejectedValue(new Error("engine offline"));
    await expect(service.testConnection("anthropic", "sk-wrong")).rejects.toThrow("engine offline");
    expect(gateway.removeKey).toHaveBeenCalledTimes(2);
  });
});
