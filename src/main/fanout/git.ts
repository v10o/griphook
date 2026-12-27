import { spawn } from "node:child_process";

export interface GitResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export function runGit(directory: string, args: readonly string[]): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-C", directory, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => {
      resolve({ ok: code === 0, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

export async function isGitRepository(directory: string): Promise<boolean> {
  try {
    const result = await runGit(directory, ["rev-parse", "--is-inside-work-tree"]);
    return result.ok && result.stdout === "true";
  } catch {
    return false;
  }
}

const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u;

export function isSafeBranchName(branch: string): boolean {
  return (
    BRANCH_PATTERN.test(branch) &&
    !branch.includes("..") &&
    !branch.endsWith("/") &&
    !branch.endsWith(".")
  );
}

export async function branchExists(directory: string, branch: string): Promise<boolean> {
  if (!isSafeBranchName(branch)) {
    return false;
  }
  const result = await runGit(directory, ["branch", "--list", branch]);
  return (
    result.ok &&
    result.stdout
      .split("\n")
      .some((line) => line.trim().replace(/^[*+]\s*/u, "") === branch)
  );
}

/** Create a branch from an explicit base when it does not exist yet. */
export async function ensureBranchAt(
  directory: string,
  branch: string,
  base: string,
): Promise<void> {
  if (!isSafeBranchName(branch)) {
    throw new Error(`invalid branch name: ${branch}`);
  }
  if (await branchExists(directory, branch)) {
    return;
  }
  const result = await runGit(directory, ["branch", branch, base]);
  if (!result.ok) {
    throw new Error(result.stderr || `could not create branch ${branch}`);
  }
}

/** Paths of worktrees currently checked out on `branch`. */
export async function worktreesForBranch(
  directory: string,
  branch: string,
): Promise<readonly string[]> {
  const result = await runGit(directory, ["worktree", "list", "--porcelain"]);
  if (!result.ok) {
    return [];
  }
  const paths: string[] = [];
  for (const block of result.stdout.split(/\n\s*\n/u)) {
    const lines = block.split("\n");
    if (!lines.includes(`branch refs/heads/${branch}`)) {
      continue;
    }
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    if (path !== undefined && path.length > 0) {
      paths.push(path);
    }
  }
  return [...new Set(paths)];
}

/** Create or reset a branch to an explicit base. Refuses the project's own checkout. */
export async function resetBranch(
  directory: string,
  branch: string,
  base: string,
): Promise<void> {
  if (!isSafeBranchName(branch)) {
    throw new Error(`invalid branch name: ${branch}`);
  }
  const current = await runGit(directory, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (current.ok && current.stdout.trim() === branch) {
    throw new Error(`The branch ${branch} is checked out in the project root; switch away first.`);
  }
  const result = await runGit(directory, ["branch", "-f", branch, base]);
  if (!result.ok) {
    throw new Error(result.stderr || `could not reset branch ${branch}`);
  }
}

/** Create the target branch from HEAD when it does not exist yet. */
export async function ensureBranch(directory: string, branch: string): Promise<void> {
  if (!isSafeBranchName(branch)) {
    throw new Error(`invalid branch name: ${branch}`);
  }
  if (await branchExists(directory, branch)) {
    return;
  }
  const result = await runGit(directory, ["branch", branch]);
  if (!result.ok) {
    throw new Error(result.stderr || `could not create branch ${branch}`);
  }
}
