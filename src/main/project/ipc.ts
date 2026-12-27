import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { dialog, shell } from "electron";
import { handleIpc } from "../ipc-guard";
import { PROJECT_CHANNELS } from "../../shared/project-types";
import type { ProjectWorkingTree } from "../../shared/project-types";
import { ProjectService } from "./project-service";
import { commitChanges } from "./commit";
import { readTestCommand } from "./test-script";

function runGit(args: readonly string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      [...args],
      // A large working tree, with untracked folders listed one file at a
      // time, can answer slowly and well past a megabyte.
      { timeout: 15_000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolvePromise(stdout);
      },
    );
  });
}

async function readGitBranch(directory: string): Promise<string | null> {
  try {
    const inside = (
      await runGit(["-C", directory, "rev-parse", "--is-inside-work-tree"])
    ).trim();
    if (inside !== "true") {
      return null;
    }
    // `branch --show-current` names unborn branches too; rev-parse HEAD fails
    // in a fresh repository with no commits.
    const branch = (await runGit(["-C", directory, "branch", "--show-current"])).trim();
    return branch.length === 0 ? "detached" : branch;
  } catch {
    return null;
  }
}

/**
 * Every path with staged, unstaged or untracked changes. NUL separation keeps
 * spaces and non-ASCII names byte-exact so they can be compared with the
 * session's diff list; renames list the new path first, then the old one.
 */
async function readWorkingTree(directory: string): Promise<ProjectWorkingTree> {
  try {
    const output = await runGit([
      "-C",
      directory,
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ]);
    const records = output.split("\0");
    const files: string[] = [];
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      if (record === undefined || record.length < 4) {
        continue;
      }
      const status = record.slice(0, 2);
      files.push(record.slice(3));
      if (status.includes("R") || status.includes("C")) {
        index += 1;
      }
    }
    return { repository: true, files };
  } catch {
    return { repository: false, files: [] };
  }
}

/**
 * Files the repository pins as generated through `.gitattributes`, alongside
 * the built-in lockfile and build-output rules. Unknown paths and non-git
 * folders simply contribute nothing.
 */
async function readGeneratedPaths(
  directory: string,
  files: readonly string[],
): Promise<readonly string[]> {
  try {
    const output = await runGit([
      "-C",
      directory,
      "check-attr",
      "-z",
      "linguist-generated",
      "--",
      ...files,
    ]);
    // NUL output gives three fields per file, in the order path, attribute,
    // value, and leaves a path unquoted whatever characters it holds.
    const fields = output.split("\0");
    const generated: string[] = [];
    for (let index = 0; index + 2 < fields.length; index += 3) {
      const path = fields[index];
      const attribute = fields[index + 1];
      const valueField = fields[index + 2];
      if (path === undefined || attribute !== "linguist-generated" || valueField === undefined) {
        continue;
      }
      const value = valueField.trim().toLowerCase();
      if (value === "set" || value === "true" || value === "1" || value === "yes") {
        generated.push(path);
      }
    }
    return generated;
  } catch {
    return [];
  }
}

async function chooseFolder(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: "Open a project folder",
    buttonLabel: "Open project",
    properties: ["openDirectory"],
  });
  if (result.canceled) {
    return null;
  }
  const [selected] = result.filePaths;
  return selected ?? null;
}

export function registerProjectIpc(recentsFile: string): void {
  const service = new ProjectService({
    recentsFile,
    chooseFolder,
    readBranch: readGitBranch,
  });

  handleIpc(PROJECT_CHANNELS.listRecent, () => service.listRecent());
  handleIpc(PROJECT_CHANNELS.openFolder, () => service.openFolder());
  handleIpc(PROJECT_CHANNELS.openRecent, (_event, path: unknown) =>
    service.openRecent(typeof path === "string" ? path : ""),
  );
  handleIpc(PROJECT_CHANNELS.relink, (_event, path: unknown) =>
    service.relink(typeof path === "string" ? path : ""),
  );
  handleIpc(PROJECT_CHANNELS.removeRecent, (_event, path: unknown) =>
    service.removeRecent(typeof path === "string" ? path : ""),
  );
  handleIpc(PROJECT_CHANNELS.rename, (_event, path: unknown, name: unknown) =>
    service.rename(
      typeof path === "string" ? path : "",
      typeof name === "string" ? name : "",
    ),
  );
  handleIpc(PROJECT_CHANNELS.reorder, (_event, paths: unknown) => {
    if (!Array.isArray(paths)) {
      return [];
    }
    return service.reorder(paths.filter((path): path is string => typeof path === "string"));
  });
  handleIpc(PROJECT_CHANNELS.reveal, (_event, path: unknown) => {
    if (typeof path !== "string" || path.trim().length === 0) {
      return;
    }
    shell.showItemInFolder(resolve(path));
  });
  handleIpc(PROJECT_CHANNELS.branch, (_event, path: unknown) =>
    service.branch(typeof path === "string" ? path : ""),
  );
  handleIpc(
    PROJECT_CHANNELS.createBranch,
    async (_event, path: unknown, name: unknown, from: unknown) => {
      if (typeof path !== "string" || path.trim().length === 0) {
        throw new Error("A folder path is required.");
      }
      const branch = typeof name === "string" ? name.trim() : "";
      if (branch.length === 0) {
        throw new Error("A branch name is required.");
      }
      const start =
        typeof from === "string" && from.trim().length > 0 ? from.trim() : null;
      const directory = resolve(path);
      await runGit(["-C", directory, "check-ref-format", "--branch", branch]);
      try {
        await runGit(["-C", directory, "rev-parse", "--verify", "HEAD"]);
      } catch {
        throw new Error(
          "This repository has no commits yet. Make the first commit before creating a branch.",
        );
      }
      await runGit([
        "-C",
        directory,
        "branch",
        "--",
        branch,
        ...(start === null ? [] : [start]),
      ]);
    },
  );
  handleIpc(PROJECT_CHANNELS.workingTree, async (_event, path: unknown) => {
    if (typeof path !== "string" || path.trim().length === 0) {
      return { repository: false, files: [] } satisfies ProjectWorkingTree;
    }
    return readWorkingTree(resolve(path));
  });
  handleIpc(
    PROJECT_CHANNELS.generatedPaths,
    async (_event, path: unknown, files: unknown) => {
      if (typeof path !== "string" || !Array.isArray(files)) {
        return [];
      }
      const paths = files.filter((file): file is string => typeof file === "string");
      if (paths.length === 0) {
        return [];
      }
      return readGeneratedPaths(resolve(path), paths);
    },
  );
  handleIpc(
    PROJECT_CHANNELS.commit,
    (_event, directory: unknown, files: unknown, message: unknown) => {
      if (typeof directory !== "string" || directory.trim().length === 0) {
        return { status: "failed", message: "The chat has no folder to commit in.", output: "" };
      }
      if (typeof message !== "string") {
        return { status: "failed", message: "Write a commit message first.", output: "" };
      }
      const paths = Array.isArray(files)
        ? files.filter((file): file is string => typeof file === "string")
        : [];
      return commitChanges(resolve(directory), paths, message);
    },
  );
  handleIpc(PROJECT_CHANNELS.testCommand, (_event, path: unknown) => {
    if (typeof path !== "string" || path.trim().length === 0) {
      return null;
    }
    return readTestCommand(resolve(path));
  });
}
