import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectService, type ProjectServiceOptions } from "../../src/main/project/project-service";

let workspace = "";
let recentsFile = "";
let projectA = "";
let projectB = "";

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "griphook-project-test-"));
  recentsFile = join(workspace, "recent-projects.json");
  projectA = join(workspace, "ledger");
  projectB = join(workspace, "other-repo");
  await mkdir(projectA);
  await mkdir(projectB);
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

function makeService(
  overrides: Partial<ProjectServiceOptions> = {},
): ProjectService {
  return new ProjectService({
    recentsFile,
    chooseFolder: async () => projectA,
    readBranch: async () => "feature/test",
    now: () => 1_000,
    ...overrides,
  });
}

describe("ProjectService", () => {
  it("opens and persists a validated folder with its local git branch", async () => {
    const chooseFolder = vi.fn(async () => projectA);
    const readBranch = vi.fn(async () => "feature/test");
    const service = makeService({ chooseFolder, readBranch });

    const result = await service.openFolder();
    expect(result.status).toBe("opened");
    if (result.status !== "opened") return;

    const canonical = await realpath(projectA);
    expect(result.project).toMatchObject({
      path: canonical,
      name: "ledger",
      branch: "feature/test",
      lastOpenedAt: 1_000,
      lastSessionSummary: null,
    });
    expect(readBranch).toHaveBeenCalledWith(canonical);
    expect(await service.listRecent()).toEqual([result.project]);
  });

  it("reads the branch of any directory without touching recents", async () => {
    const readBranch = vi.fn(async () => "main");
    const service = makeService({ readBranch });

    await expect(service.branch(projectA)).resolves.toBe("main");
    expect(readBranch).toHaveBeenCalledWith(await realpath(projectA));
    await expect(service.branch("")).resolves.toBeNull();
    await expect(service.listRecent()).resolves.toEqual([]);
  });

  it("returns null when the branch of a directory cannot be read", async () => {
    const service = makeService({
      readBranch: async () => {
        throw new Error("not a git repository");
      },
    });

    await expect(service.branch(projectA)).resolves.toBeNull();
  });

  it("returns cancelled without writing anything when the picker is dismissed", async () => {
    const service = makeService({ chooseFolder: async () => null });

    await expect(service.openFolder()).resolves.toEqual({ status: "cancelled" });
    await expect(service.listRecent()).resolves.toEqual([]);
  });

  it("returns missing and keeps the recent entry when a saved folder disappears", async () => {
    const service = makeService();
    const opened = await service.openFolder();
    expect(opened.status).toBe("opened");

    await rm(projectA, { recursive: true, force: true });
    const result = await service.openRecent(projectA);

    expect(result).toEqual({ status: "missing", path: projectA });
    expect(await service.listRecent()).toHaveLength(1);
  });

  it("relinks a missing project to a new folder and removes the old path", async () => {
    const service = makeService();
    await service.openFolder();
    await rm(projectA, { recursive: true, force: true });

    const relink = makeService({
      chooseFolder: async () => projectB,
      readBranch: async () => "main",
    });
    const result = await relink.relink(projectA);

    expect(result.status).toBe("opened");
    if (result.status !== "opened") return;
    expect(result.project.path).toBe(await realpath(projectB));
    expect(result.project.branch).toBe("main");

    const recents = await relink.listRecent();
    expect(recents.map((project) => project.name)).toEqual(["other-repo"]);
  });

  it("rejects a file path and preserves the last session summary on reopen", async () => {
    const service = makeService();
    await service.openFolder();
    const canonical = await realpath(projectA);

    await writeFile(
      recentsFile,
      `${JSON.stringify({
        version: 1,
        projects: [
          {
            path: canonical,
            name: "ledger",
            branch: "feature/test",
            lastOpenedAt: 500,
            lastSessionSummary: "CSV export",
          },
        ],
      })}\n`,
    );

    const reopened = await service.openRecent(projectA);
    expect(reopened.status).toBe("opened");
    if (reopened.status !== "opened") return;
    expect(reopened.project.lastSessionSummary).toBe("CSV export");

    const file = join(workspace, "not-a-folder.txt");
    await writeFile(file, "x");
    await expect(service.openRecent(file)).resolves.toMatchObject({
      status: "invalid",
      path: file,
    });
  });

  it("ignores a corrupt recents file and can rewrite it", async () => {
    await writeFile(recentsFile, "not json");
    const service = makeService();

    await expect(service.listRecent()).resolves.toEqual([]);
    const result = await service.openFolder();
    expect(result.status).toBe("opened");
    await expect(service.listRecent()).resolves.toHaveLength(1);
  });

  it("removes a recent project", async () => {
    const service = makeService();
    await service.openFolder();
    const canonical = await realpath(projectA);

    await service.removeRecent(canonical);
    await expect(service.listRecent()).resolves.toEqual([]);
    expect((await stat(projectA)).isDirectory()).toBe(true);
  });

  it("keeps both projects when two opens overlap", async () => {
    const service = makeService();

    const [first, second] = await Promise.all([
      service.openRecent(projectA),
      service.openRecent(projectB),
    ]);

    expect(first.status).toBe("opened");
    expect(second.status).toBe("opened");
    const names = (await service.listRecent()).map((project) => project.name).sort();
    expect(names).toEqual(["ledger", "other-repo"]);
  });

  it("renames a Fanout project and keeps the name when it reopens", async () => {
    const service = makeService();
    await service.openFolder();
    const canonical = await realpath(projectA);

    await expect(service.rename(canonical, "Ledger app")).resolves.toMatchObject({
      path: canonical,
      name: "Ledger app",
    });
    await expect(service.rename(canonical, "   ")).rejects.toThrow(/name is required/i);

    const reopened = await service.openRecent(projectA);
    expect(reopened.status).toBe("opened");
    if (reopened.status !== "opened") return;
    expect(reopened.project.name).toBe("Ledger app");
  });

  it("persists the Fanout order and reopening a project does not move it", async () => {
    const chooseFolder = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(projectA)
      .mockResolvedValueOnce(projectB);
    const service = makeService({ chooseFolder });

    await service.openFolder();
    await service.openFolder();
    const first = await realpath(projectA);
    const second = await realpath(projectB);
    expect((await service.listRecent()).map((project) => project.path)).toEqual([
      second,
      first,
    ]);

    await expect(service.reorder([first, second])).resolves.toMatchObject([
      { path: first },
      { path: second },
    ]);
    await service.openRecent(second);
    expect((await service.listRecent()).map((project) => project.path)).toEqual([
      first,
      second,
    ]);
  });

  it("relinks a stale project to a folder that is already listed", async () => {
    const first = makeService();
    await first.openFolder();
    await rm(projectA, { recursive: true, force: true });

    // The user opens the folder's new location, then relinks the stale entry.
    const moved = makeService({ chooseFolder: async () => projectB });
    await moved.openFolder();
    const relinked = await moved.relink(projectA);

    expect(relinked.status).toBe("opened");
    const recents = await moved.listRecent();
    expect(recents.map((project) => project.path)).toEqual([await realpath(projectB)]);
  });
});
