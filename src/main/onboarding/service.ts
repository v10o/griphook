import { constants } from "node:fs";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  ConnectionTestResult,
  OnboardingCompletion,
  OnboardingProvider,
  OnboardingStatus,
} from "../../shared/onboarding-types";
import type { OnboardingGateway } from "./gateway";

interface OnboardingState {
  readonly completed: boolean;
  readonly completedAt: number;
}

export interface OnboardingServiceOptions {
  readonly stateFile: string;
  readonly gateway: OnboardingGateway;
  readonly configRoot?: string;
  readonly now?: () => number;
}

const AGENT_NAME = "griphook";

const AGENT_CONTENT = `---
description: Griphook's default local-first coding agent
mode: primary
---

You are Griphook, a careful coding agent working in a local repository.

Follow the project's existing conventions, keep changes focused, and explain
material tradeoffs. Prefer small verifiable steps. Ask before actions that are
destructive or touch secrets.
`;

const CONFIG_CONTENT = `{
  "$schema": "https://opencode.ai/config.json",
  "default_agent": "${AGENT_NAME}",
  "permissions": [
    { "action": "read", "resource": "**/.env*", "effect": "ask" },
    { "action": "shell", "resource": "*", "effect": "ask" }
  ]
}
`;

function defaultConfigRoot(): string {
  const xdg = process.env["XDG_CONFIG_HOME"];
  return xdg !== undefined && xdg.trim().length > 0
    ? join(xdg, "opencode")
    : join(homedir(), ".config", "opencode");
}

function isMissingError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

function isExistsError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch (error) {
    if (isMissingError(error)) {
      return false;
    }
    throw error;
  }
}

async function writeIfAbsent(path: string, content: string): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, content, { encoding: "utf8", mode: 0o644, flag: "wx" });
    return true;
  } catch (error) {
    if (isExistsError(error)) {
      return false;
    }
    throw error;
  }
}

export class OnboardingService {
  private readonly stateFile: string;
  private readonly gateway: OnboardingGateway;
  private readonly configRoot: string;
  private readonly now: () => number;

  constructor(options: OnboardingServiceOptions) {
    this.stateFile = options.stateFile;
    this.gateway = options.gateway;
    this.configRoot = options.configRoot ?? defaultConfigRoot();
    this.now = options.now ?? Date.now;
  }

  async status(): Promise<OnboardingStatus> {
    const state = await this.readState();
    return {
      completed: state?.completed === true,
      configPath: await this.findConfigFile(),
    };
  }

  providers(): Promise<readonly OnboardingProvider[]> {
    return this.gateway.listProviders();
  }

  async testConnection(providerID: string, key: string | null): Promise<ConnectionTestResult> {
    let stored: string | null = null;
    if (key !== null && key.trim().length > 0) {
      stored = await this.gateway.saveKey(providerID, key);
    }
    // The engine can only test a key it holds, so the key is stored first. A
    // key that fails is removed again, so a mistyped key is not left behind
    // to pile up with each attempt.
    let result: ConnectionTestResult;
    try {
      result = await this.gateway.testConnection(providerID);
    } catch (cause) {
      await this.discardKey(stored);
      throw cause;
    }
    if (!result.ok) {
      await this.discardKey(stored);
      const note = "The key was not saved.";
      return {
        ...result,
        detail: result.detail.length > 0 ? `${result.detail} ${note}` : note,
      };
    }
    return result;
  }

  private async discardKey(credentialID: string | null): Promise<void> {
    if (credentialID !== null) {
      await this.gateway.removeKey(credentialID).catch(() => undefined);
    }
  }

  async complete(_options: OnboardingCompletion): Promise<void> {
    await this.seedDefaults();
    await this.writeState({ completed: true, completedAt: this.now() });
  }

  async skip(): Promise<void> {
    await this.writeState({ completed: true, completedAt: this.now() });
  }

  private async seedDefaults(): Promise<void> {
    await mkdir(this.configRoot, { recursive: true });
    await writeIfAbsent(join(this.configRoot, "agents", `${AGENT_NAME}.md`), AGENT_CONTENT);

    if ((await this.findConfigFile()) === null) {
      await writeIfAbsent(join(this.configRoot, "opencode.jsonc"), CONFIG_CONTENT);
    }
  }

  private async findConfigFile(): Promise<string | null> {
    for (const name of ["opencode.jsonc", "opencode.json"]) {
      const path = join(this.configRoot, name);
      if (await exists(path)) {
        return path;
      }
    }
    return null;
  }

  private async readState(): Promise<OnboardingState | null> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.stateFile, "utf8"));
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        !("completed" in parsed) ||
        typeof parsed.completed !== "boolean" ||
        !("completedAt" in parsed) ||
        typeof parsed.completedAt !== "number"
      ) {
        return null;
      }
      return { completed: parsed.completed, completedAt: parsed.completedAt };
    } catch {
      return null;
    }
  }

  private async writeState(state: OnboardingState): Promise<void> {
    await mkdir(dirname(this.stateFile), { recursive: true });
    const temporary = `${this.stateFile}.${String(process.pid)}.${String(this.now())}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, this.stateFile);
  }
}
