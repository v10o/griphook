import { mkdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type { ProjectOpenResult, ProjectSummary } from "../../shared/project-types";

interface ProjectStore {
  readonly version: 1;
  readonly projects: readonly ProjectSummary[];
}

interface OkInspection {
  readonly status: "ok";
  readonly path: string;
}

interface MissingInspection {
  readonly status: "missing";
  readonly path: string;
}

interface InvalidInspection {
  readonly status: "invalid";
  readonly path: string;
  readonly message: string;
}

type Inspection = OkInspection | MissingInspection | InvalidInspection;

export interface ProjectServiceOptions {
  readonly recentsFile: string;
  readonly chooseFolder: () => Promise<string | null>;
  readonly readBranch: (directory: string) => Promise<string | null>;
  readonly now?: () => number;
  readonly maxRecents?: number;
}

const DEFAULT_MAX_RECENTS = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProject(value: unknown): ProjectSummary | null {
  if (!isRecord(value)) {
    return null;
  }

  const path = value["path"];
  const name = value["name"];
  const lastOpenedAt = value["lastOpenedAt"];
  if (typeof path !== "string" || typeof name !== "string" || typeof lastOpenedAt !== "number") {
    return null;
  }

  return {
    path,
    name,
    branch: typeof value["branch"] === "string" ? value["branch"] : null,
    lastOpenedAt,
    lastSessionSummary:
      typeof value["lastSessionSummary"] === "string" ? value["lastSessionSummary"] : null,
  };
}

function isMissingError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = error.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function displayError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * App-side project registry. It validates directories and reads git locally;
 * it deliberately has no engine dependency so a missing folder can never reach
 * the daemon.
 */
export class ProjectService {
  private readonly recentsFile: string;
  private readonly chooseFolder: () => Promise<string | null>;
  private readonly readBranch: (directory: string) => Promise<string | null>;
  private readonly now: () => number;
  private readonly maxRecents: number;
  private mutation: Promise<unknown> = Promise.resolve();
  private writeSequence = 0;

  constructor(options: ProjectServiceOptions) {
    this.recentsFile = options.recentsFile;
    this.chooseFolder = options.chooseFolder;
    this.readBranch = options.readBranch;
    this.now = options.now ?? Date.now;
    this.maxRecents = options.maxRecents ?? DEFAULT_MAX_RECENTS;
  }

  async listRecent(): Promise<ProjectSummary[]> {
    return this.orderedProjects(await this.readStore());
  }

  async openFolder(): Promise<ProjectOpenResult> {
    const selected = await this.chooseFolder();
    if (selected === null) {
      return { status: "cancelled" };
    }
    return this.enqueue(() => this.openPath(selected));
  }

  async openRecent(path: string): Promise<ProjectOpenResult> {
    return this.enqueue(() => this.openPath(path));
  }

  async relink(oldPath: string): Promise<ProjectOpenResult> {
    const selected = await this.chooseFolder();
    if (selected === null) {
      return { status: "cancelled" };
    }
    return this.enqueue(() => this.openPath(selected, oldPath));
  }

  async removeRecent(path: string): Promise<void> {
    return this.enqueue(async () => {
      const canonical = resolve(path);
      const store = await this.readStore();
      const projects = store.projects.filter((project) => project.path !== canonical);
      if (projects.length !== store.projects.length) {
        await this.writeStore(projects);
      }
    });
  }

  async rename(path: string, name: string): Promise<ProjectSummary> {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      throw new Error("A project name is required.");
    }
    return this.enqueue(async () => {
      const canonical = resolve(path);
      const store = await this.readStore();
      const current = store.projects.find((project) => project.path === canonical);
      if (current === undefined) {
        throw new Error("That project is not in Fanout.");
      }
      const updated: ProjectSummary = { ...current, name: trimmed };
      await this.writeStore(
        store.projects.map((project) => (project.path === canonical ? updated : project)),
      );
      return updated;
    });
  }

  /** Persist the exact Fanout order, appending any projects the caller omitted. */
  async reorder(paths: readonly string[]): Promise<readonly ProjectSummary[]> {
    return this.enqueue(async () => {
      const store = await this.readStore();
      const byPath = new Map(store.projects.map((project) => [project.path, project]));
      const ordered: ProjectSummary[] = [];
      const seen = new Set<string>();
      for (const path of paths) {
        if (typeof path !== "string") {
          continue;
        }
        const canonical = resolve(path);
        const project = byPath.get(canonical);
        if (project !== undefined && !seen.has(canonical)) {
          ordered.push(project);
          seen.add(canonical);
        }
      }
      for (const project of store.projects) {
        if (!seen.has(project.path)) {
          ordered.push(project);
        }
      }
      await this.writeStore(ordered);
      return ordered;
    });
  }

  /**
   * Current branch for any directory a chat belongs to, not just opened
   * projects. The rail shows it on each row; unreadable or non-git directories
   * resolve to null.
   */
  async branch(path: string): Promise<string | null> {
    if (typeof path !== "string" || path.trim().length === 0) {
      return null;
    }
    try {
      return await this.readBranch(resolve(path));
    } catch {
      return null;
    }
  }

  /**
   * Serialize recents mutations. Each open is a read-modify-write of the same
   * file, so two overlapping opens would otherwise drop one project or race on
   * the temporary file.
   */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.mutation.then(task, task);
    this.mutation = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async openPath(rawPath: string, replacePath?: string): Promise<ProjectOpenResult> {
    if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
      return { status: "invalid", path: String(rawPath), message: "A folder path is required." };
    }

    const requestedPath = resolve(rawPath);
    const inspection = await this.inspect(requestedPath);
    if (inspection.status !== "ok") {
      return inspection;
    }

    const store = await this.readStore();
    const replaced = replacePath === undefined ? undefined : resolve(replacePath);
    const existingIndex = store.projects.findIndex(
      (project) => project.path === inspection.path,
    );
    const replacedIndex =
      replaced === undefined
        ? -1
        : store.projects.findIndex((project) => project.path === replaced);
    const previous =
      existingIndex >= 0
        ? store.projects[existingIndex]
        : replacedIndex >= 0
          ? store.projects[replacedIndex]
          : undefined;

    let branch: string | null = null;
    try {
      branch = await this.readBranch(inspection.path);
    } catch {
      branch = null;
    }

    const project: ProjectSummary = {
      path: inspection.path,
      // Reopening a renamed project must not replace the user's name. A relink
      // to a different folder takes the new folder's name.
      name:
        previous?.path === inspection.path
          ? previous.name
          : basename(inspection.path) || inspection.path,
      branch,
      lastOpenedAt: this.now(),
      lastSessionSummary: previous?.lastSessionSummary ?? null,
    };

    let projects: ProjectSummary[];
    if (existingIndex >= 0 && replacedIndex >= 0) {
      // The chosen folder is already listed. The stale entry is gone now,
      // so the folder is not listed twice.
      projects = store.projects.flatMap((candidate, index) =>
        index === replacedIndex ? [] : index === existingIndex ? [project] : [candidate],
      );
    } else if (existingIndex >= 0) {
      projects = store.projects.map((candidate) =>
        candidate.path === project.path ? project : candidate,
      );
    } else if (replacedIndex >= 0) {
      projects = store.projects.map((candidate, index) =>
        index === replacedIndex ? project : candidate,
      );
    } else {
      projects = [project, ...store.projects];
    }
    await this.writeStore(projects);

    return { status: "opened", project };
  }

  private async inspect(path: string): Promise<Inspection> {
    let canonical: string;
    try {
      const info = await stat(path);
      if (!info.isDirectory()) {
        return { status: "invalid", path, message: "The selected path is not a folder." };
      }
      canonical = await realpath(path);
    } catch (error) {
      if (isMissingError(error)) {
        return { status: "missing", path };
      }
      return { status: "invalid", path, message: displayError(error) };
    }
    return { status: "ok", path: canonical };
  }

  private async readStore(): Promise<ProjectStore> {
    try {
      const text = await readFile(this.recentsFile, "utf8");
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed) || parsed["version"] !== 1 || !Array.isArray(parsed["projects"])) {
        return { version: 1, projects: [] };
      }
      const projects = parsed["projects"]
        .map(parseProject)
        .filter((project): project is ProjectSummary => project !== null);
      return { version: 1, projects };
    } catch {
      return { version: 1, projects: [] };
    }
  }

  /** The stored array is the Fanout order; new opens prepend to it. */
  private orderedProjects(store: ProjectStore): ProjectSummary[] {
    return store.projects.slice(0, this.maxRecents);
  }

  private async writeStore(projects: readonly ProjectSummary[]): Promise<void> {
    const unique = new Map<string, ProjectSummary>();
    for (const project of projects) {
      if (!unique.has(project.path)) {
        unique.set(project.path, project);
      }
    }
    const ordered = [...unique.values()].slice(0, this.maxRecents);

    await mkdir(dirname(this.recentsFile), { recursive: true });
    const temporary = `${this.recentsFile}.${String(process.pid)}.${String(++this.writeSequence)}.${String(this.now())}.tmp`;
    await writeFile(
      temporary,
      `${JSON.stringify({ version: 1, projects: ordered }, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    await rename(temporary, this.recentsFile);
  }
}
