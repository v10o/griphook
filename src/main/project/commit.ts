import { execFile } from "node:child_process";
import type { CommitResult } from "../../shared/project-types";

/**
 * Git commit for the Changes tab. It stages and commits only the paths the
 * reader ticked, so unrelated work in the same tree is never swept in. Hooks
 * run as usual; their output comes back to the sheet instead of being thrown
 * away, and a failed commit is reported, never retried.
 */

const MAX_OUTPUT = 1_000_000;
const TIMEOUT_MS = 120_000;

interface GitRun {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: string | null;
}

function runGit(args: readonly string[], directory: string): Promise<GitRun> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", directory, ...args],
      { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_OUTPUT, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (error, stdout, stderr) => {
        resolve({
          ok: error === null,
          stdout,
          stderr,
          error: error === null ? null : error.message,
        });
      },
    );
  });
}

/** Git accepts any relative path; an absolute one or `..` would escape. */
function isSafePath(file: string): boolean {
  if (file.trim().length === 0 || file.startsWith("/") || file.startsWith("-")) {
    return false;
  }
  if (/^[A-Za-z]:[\\/]/u.test(file)) {
    return false;
  }
  return !file.split(/[\\/]/u).some((part) => part === "..");
}

function failure(message: string, output: string): CommitResult {
  return { status: "failed", message, output };
}

export async function commitChanges(
  directory: string,
  files: readonly string[],
  message: string,
): Promise<CommitResult> {
  const paths = [...new Set(files.map((file) => file.trim()))];
  const text = message.replace(/\r\n/gu, "\n").trim();
  if (paths.length === 0) {
    return failure("Choose at least one file to commit.", "");
  }
  if (text.length === 0) {
    return failure("Write a commit message first.", "");
  }
  if (text.length > 20_000) {
    return failure("That commit message is too long.", "");
  }
  const unsafe = paths.find((file) => !isSafePath(file));
  if (unsafe !== undefined) {
    return failure(`Git cannot commit that path: ${unsafe}`, "");
  }

  const added = await runGit(["add", "--", ...paths], directory);
  if (!added.ok) {
    return failure(
      "Git could not stage the chosen files.",
      `${added.stderr}${added.stdout}${added.error ?? ""}`.trim(),
    );
  }

  const committed = await runGit(["commit", "-m", text, "--", ...paths], directory);
  const output = `${committed.stdout}${committed.stderr}`.trim();
  if (!committed.ok) {
    return failure("The commit did not complete.", output.length > 0 ? output : (committed.error ?? ""));
  }

  const head = await runGit(["rev-parse", "--short", "HEAD"], directory);
  const hash = head.ok ? head.stdout.trim() : "";
  return { status: "committed", hash, output };
}
