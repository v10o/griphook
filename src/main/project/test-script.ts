import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Lockfiles, in the order that decides which runner owns the test script. */
const LOCKFILES: readonly { readonly file: string; readonly runner: string }[] = [
  { file: "pnpm-lock.yaml", runner: "pnpm" },
  { file: "yarn.lock", runner: "yarn" },
  { file: "bun.lockb", runner: "bun" },
  { file: "bun.lock", runner: "bun" },
];

/**
 * Pure: turn package.json `scripts` plus the lockfiles present into a command.
 *
 * Only a non-empty string `test` script counts; anything else means the repo
 * has no test command we can honestly suggest running.
 */
export function testCommandFrom(
  scripts: unknown,
  lockfiles: readonly string[],
): string | null {
  if (typeof scripts !== "object" || scripts === null) {
    return null;
  }
  const test = (scripts as Record<string, unknown>)["test"];
  if (typeof test !== "string" || test.trim().length === 0) {
    return null;
  }
  const runner = LOCKFILES.find((entry) => lockfiles.includes(entry.file))?.runner ?? "npm";
  return `${runner} test`;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Read the folder's package.json and report the test command, if it has one. */
export async function readTestCommand(directory: string): Promise<string | null> {
  let scripts: unknown;
  try {
    const raw = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as {
      scripts?: unknown;
    };
    scripts = raw.scripts;
  } catch {
    return null;
  }
  const lockfiles = (
    await Promise.all(
      LOCKFILES.map(async (entry) => ((await exists(join(directory, entry.file))) ? entry.file : null)),
    )
  ).filter((file): file is string => file !== null);
  return testCommandFrom(scripts, lockfiles);
}
