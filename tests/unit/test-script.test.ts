import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readTestCommand, testCommandFrom } from "../../src/main/project/test-script";

describe("test command detection", () => {
  it("picks the runner that owns the lockfile", () => {
    const scripts = { test: "vitest run" };
    expect(testCommandFrom(scripts, ["pnpm-lock.yaml"])).toBe("pnpm test");
    expect(testCommandFrom(scripts, ["yarn.lock"])).toBe("yarn test");
    expect(testCommandFrom(scripts, ["bun.lockb"])).toBe("bun test");
    expect(testCommandFrom(scripts, [])).toBe("npm test");
  });

  it("prefers pnpm when several lockfiles exist", () => {
    expect(testCommandFrom({ test: "vitest run" }, ["yarn.lock", "pnpm-lock.yaml"])).toBe(
      "pnpm test",
    );
  });

  it("returns null without a usable test script", () => {
    expect(testCommandFrom(undefined, [])).toBeNull();
    expect(testCommandFrom({}, ["pnpm-lock.yaml"])).toBeNull();
    expect(testCommandFrom({ test: "   " }, [])).toBeNull();
    expect(testCommandFrom({ test: 42 }, [])).toBeNull();
  });
});

let workspace = "";

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "griphook-test-script-"));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe("readTestCommand", () => {
  it("reads package.json and the lockfile from the folder", async () => {
    await writeFile(join(workspace, "package.json"), JSON.stringify({ scripts: { test: "vitest" } }));
    await writeFile(join(workspace, "pnpm-lock.yaml"), "lockfileVersion: 9\n");

    await expect(readTestCommand(workspace)).resolves.toBe("pnpm test");
  });

  it("reports no command when package.json is not valid JSON", async () => {
    await writeFile(join(workspace, "package.json"), "{ scripts: ");
    await writeFile(join(workspace, "pnpm-lock.yaml"), "lockfileVersion: 9\n");

    await expect(readTestCommand(workspace)).resolves.toBeNull();
  });

  it("reports no command when the folder has no package.json", async () => {
    await expect(readTestCommand(workspace)).resolves.toBeNull();
  });
});
