export interface ProjectSummary {
  readonly path: string;
  readonly name: string;
  readonly branch: string | null;
  readonly lastOpenedAt: number;
  readonly lastSessionSummary: string | null;
}

export interface ProjectWorkingTree {
  /** False when the directory is missing or not a git repository. */
  readonly repository: boolean;
  /** Paths with uncommitted changes, relative to the repository root. */
  readonly files: readonly string[];
}

export type CommitResult =
  | {
      readonly status: "committed";
      readonly hash: string;
      /** Git's own output, including hook chatter. */
      readonly output: string;
    }
  | {
      readonly status: "failed";
      readonly message: string;
      /** Hook and git output, shown verbatim in the commit sheet. */
      readonly output: string;
    };

export type ProjectOpenResult =
  | { readonly status: "opened"; readonly project: ProjectSummary }
  | { readonly status: "cancelled" }
  | { readonly status: "missing"; readonly path: string }
  | { readonly status: "invalid"; readonly path: string; readonly message: string };

export interface ProjectsApi {
  listRecent(): Promise<ProjectSummary[]>;
  openFolder(): Promise<ProjectOpenResult>;
  openRecent(path: string): Promise<ProjectOpenResult>;
  relink(path: string): Promise<ProjectOpenResult>;
  removeRecent(path: string): Promise<void>;
  /** Rename a Fanout project without touching the folder. */
  rename(path: string, name: string): Promise<ProjectSummary>;
  /** Persist the Fanout order given by the caller. */
  reorder(paths: readonly string[]): Promise<readonly ProjectSummary[]>;
  /** Show a project folder in the OS file manager. */
  reveal(path: string): Promise<void>;
  /** Current git branch for a directory, or null when it is not a repository. */
  branch(path: string): Promise<string | null>;
  /** Create a local branch without checking it out. */
  createBranch(path: string, name: string, from?: string): Promise<void>;
  /** Uncommitted files in a directory, used to warn about outside edits. */
  workingTree(path: string): Promise<ProjectWorkingTree>;
  /** Files marked `linguist-generated` in git attributes. */
  generatedPaths(path: string, files: readonly string[]): Promise<readonly string[]>;
  /** Stage and commit exactly these paths, leaving other changes alone. */
  commit(directory: string, files: readonly string[], message: string): Promise<CommitResult>;
  /** Test command found in the folder, or null when none is configured. */
  testCommand(path: string): Promise<string | null>;
}

export const PROJECT_CHANNELS = {
  listRecent: "projects:list-recent",
  openFolder: "projects:open-folder",
  openRecent: "projects:open-recent",
  relink: "projects:relink",
  removeRecent: "projects:remove-recent",
  rename: "projects:rename",
  reorder: "projects:reorder",
  reveal: "projects:reveal",
  branch: "projects:branch",
  createBranch: "projects:create-branch",
  workingTree: "projects:working-tree",
  generatedPaths: "projects:generated-paths",
  commit: "projects:commit",
  testCommand: "projects:test-command",
} as const;
