import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitChanges } from "../../src/main/project/commit";
import { commitSubject, draftCommitMessage } from "../../src/renderer/commit";
import type { EngineFileDiff } from "../../src/shared/engine-types";

const run = promisify(execFile);

let workspace = "";

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "griphook-commit-test-"));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

async function git(args: readonly string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", workspace, ...args]);
  return stdout;
}

async function initRepo(): Promise<void> {
  await git(["init", "--initial-branch=main"]);
  await git(["config", "user.email", "dev@example.com"]);
  await git(["config", "user.name", "Griphook Test"]);
  await writeFile(join(workspace, "README.md"), "# repo\n");
  await git(["add", "README.md"]);
  await git(["commit", "-m", "Initial commit"]);
}

function diff(file: string): EngineFileDiff {
  return { file, status: "modified", additions: 3, deletions: 1, patch: "", more: false };
}

describe("draftCommitMessage", () => {
  it("uses the chat title as the subject for a single file", () => {
    expect(draftCommitMessage("Add a health-check route", [diff("src/health.ts")])).toBe(
      "Add a health-check route",
    );
  });

  it("appends the file list when several files change", () => {
    expect(draftCommitMessage("Add a health check", [diff("src/health.ts"), diff("src/app.ts")])).toBe(
      "Add a health check\n\n- src/health.ts\n- src/app.ts",
    );
  });

  it("falls back to a file count when the chat has no title", () => {
    expect(commitSubject(null, 1)).toBe("Update 1 file");
    expect(commitSubject("  ", 3)).toBe("Update 3 files");
  });

  it("shortens a long title to a readable subject", () => {
    const subject = commitSubject("x".repeat(120), 2);
    expect(subject.length).toBeLessThanOrEqual(72);
    expect(subject.endsWith("…")).toBe(true);
  });
});

describe("commitChanges", () => {
  it("commits only the chosen paths", async () => {
    await initRepo();
    await writeFile(join(workspace, "one.txt"), "one\n");
    await writeFile(join(workspace, "two.txt"), "two\n");

    const result = await commitChanges(workspace, ["one.txt"], "Add one");

    expect(result.status).toBe("committed");
    if (result.status !== "committed") {
      return;
    }
    expect(result.hash.length).toBeGreaterThan(0);
    expect((await git(["log", "-1", "--pretty=%s"])).trim()).toBe("Add one");
    const status = await git(["status", "--porcelain"]);
    expect(status).toContain("two.txt");
    expect(status).not.toContain("one.txt");
  });

  it("reports hook output and leaves the history alone", async () => {
    await initRepo();
    await writeFile(join(workspace, "one.txt"), "one\n");
    await git(["add", "one.txt"]);
    await git(["commit", "-m", "Add one"]);
    await writeFile(join(workspace, "one.txt"), "changed\n");
    const hook = join(workspace, ".git", "hooks", "pre-commit");
    await writeFileHook(hook);

    const result = await commitChanges(workspace, ["one.txt"], "Change one");

    expect(result.status).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.output).toContain("hook says no");
    expect((await git(["log", "--oneline"])).trim().split("\n")).toHaveLength(2);
  });

  it("refuses a path outside the repository", async () => {
    await initRepo();

    const result = await commitChanges(workspace, ["../outside.txt"], "Escape");

    expect(result.status).toBe("failed");
  });

  it("refuses an empty file selection or message", async () => {
    await initRepo();

    await expect(commitChanges(workspace, [], "Nothing")).resolves.toMatchObject({
      status: "failed",
    });
    await expect(commitChanges(workspace, ["README.md"], "   ")).resolves.toMatchObject({
      status: "failed",
    });
  });
});

async function writeFileHook(path: string): Promise<void> {
  await writeFile(path, "#!/bin/sh\necho \"hook says no\" 1>&2\nexit 1\n");
  await chmod(path, 0o755);
}
