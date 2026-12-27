import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import type { ProjectSummary } from "../../shared/project-types";
import { filterBranches } from "../run-context";
import type { RunChoice } from "../run-context";

export interface RunControlsProps {
  readonly project: ProjectSummary | null;
  readonly projects: readonly ProjectSummary[];
  readonly choice: RunChoice;
  readonly branches: readonly string[];
  readonly branchesLoading: boolean;
  readonly branchesError: string | null;
  readonly onSelectProject: (project: ProjectSummary) => void;
  readonly onBranchesOpen: () => void;
  readonly onBranch: (branch: string) => void;
  readonly onCreateBranch: (name: string) => Promise<boolean>;
  readonly onWorktree: (worktree: boolean) => void;
}

/**
 * Runtime, project, branch and worktree pills for the home composer. The
 * runtime is local-only until cloud environments exist; branch selection opens
 * a worktree when it differs from the checked-out branch.
 */
export function RunControls(props: RunControlsProps): JSX.Element {
  const [open, setOpen] = createSignal<"project" | "branch" | null>(null);
  const [query, setQuery] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const [creatingBusy, setCreatingBusy] = createSignal(false);
  let root: HTMLDivElement | undefined;

  createEffect(() => {
    if (open() === null) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (root !== undefined && target instanceof Node && root.contains(target)) {
        return;
      }
      close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    });
  });

  const close = (): void => {
    setOpen(null);
    setCreating(false);
    setQuery("");
  };

  const branchLabel = (): string => {
    if (props.project === null) {
      return "No project";
    }
    return props.choice.branch ?? props.project.branch ?? "No branch";
  };

  const worktreeDisabled = (): boolean =>
    props.project === null || props.project.branch === null;

  const submitBranch = async (): Promise<void> => {
    const name = draft().trim();
    if (name.length === 0 || creatingBusy()) {
      return;
    }
    setCreatingBusy(true);
    const created = await props.onCreateBranch(name);
    setCreatingBusy(false);
    if (created) {
      setDraft("");
      close();
    }
  };

  return (
    <div
      class="run-controls"
      ref={(element) => {
        root = element;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
      onFocusOut={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
          close();
        }
      }}
    >
      <Show when={open() !== null}>
        <div class="control-scrim" aria-hidden="true" onClick={close} />
      </Show>

      <span
        class="run-pill run-pill-static"
        title="Cloud runtimes arrive with environment settings."
      >
        <span class="dot dot-running" aria-hidden="true" /> Local machine
      </span>

      <div class="control">
        <button
          class="run-pill"
          type="button"
          aria-haspopup="true"
          aria-expanded={open() === "project"}
          title="Project for the new chat"
          onClick={() => {
            setCreating(false);
            setOpen((current) => (current === "project" ? null : "project"));
          }}
        >
          <span class="run-pill-label">Project:</span>
          <span class="run-pill-value">{props.project?.name ?? "Choose"}</span>
          <span class="control-caret" aria-hidden="true">
            ▾
          </span>
        </button>
        <Show when={open() === "project"}>
          <div class="control-menu run-menu" role="group" aria-label="Project">
            <Show
              when={props.projects.length > 0}
              fallback={<p class="control-empty">No projects in Fanout yet.</p>}
            >
              <For each={props.projects}>
                {(project) => (
                  <button
                    class="control-option"
                    classList={{ "is-on": project.path === props.project?.path }}
                    type="button"
                    aria-pressed={project.path === props.project?.path}
                    onClick={() => {
                      props.onSelectProject(project);
                      close();
                    }}
                  >
                    <span class="control-option-body">
                      <span class="control-option-label">{project.name}</span>
                      <span class="control-option-note mono">
                        {project.branch ?? "No git repository"}
                      </span>
                    </span>
                    <span class="control-option-tail">
                      {project.path === props.project?.path ? "Current" : ""}
                    </span>
                  </button>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </div>

      <div class="control">
        <button
          class="run-pill"
          type="button"
          aria-haspopup="true"
          aria-expanded={open() === "branch"}
          title="Branch the new chat starts from"
          onClick={() => {
            setCreating(false);
            if (open() !== "branch") {
              props.onBranchesOpen();
            }
            setOpen((current) => (current === "branch" ? null : "branch"));
          }}
        >
          <span class="run-pill-label">Branch:</span>
          <span class="run-pill-value mono">{branchLabel()}</span>
          <span class="control-caret" aria-hidden="true">
            ▾
          </span>
        </button>
        <Show when={open() === "branch"}>
          <div class="control-menu run-menu run-branch-menu" role="group" aria-label="Branch">
            <input
              class="control-search"
              type="search"
              aria-label="Search branches"
              placeholder="Search branches"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <Show
              when={!props.branchesLoading}
              fallback={<p class="control-empty">Loading branches…</p>}
            >
              <Show
                when={props.branchesError === null}
                fallback={<p class="control-empty">{props.branchesError}</p>}
              >
                <div class="run-branch-list">
                  <For each={filterBranches(props.branches, query())}>
                    {(branch) => (
                      <button
                        class="control-option"
                        classList={{ "is-on": branch === props.choice.branch }}
                        type="button"
                        aria-pressed={branch === props.choice.branch}
                        onClick={() => {
                          props.onBranch(branch);
                          close();
                        }}
                      >
                        <span class="control-option-body">
                          <span class="control-option-label mono">{branch}</span>
                        </span>
                        <span class="control-option-tail">
                          {branch === props.project?.branch ? "Checked out" : ""}
                        </span>
                      </button>
                    )}
                  </For>
                  <Show when={filterBranches(props.branches, query()).length === 0}>
                    <p class="control-empty">No matching branches.</p>
                  </Show>
                </div>
              </Show>
            </Show>
            <Show
              when={creating()}
              fallback={
                <button
                  class="control-link"
                  type="button"
                  onClick={() => {
                    setCreating(true);
                    setDraft("");
                  }}
                >
                  Create branch…
                </button>
              }
            >
              <div class="run-create-branch">
                <input
                  class="control-search"
                  aria-label="New branch name"
                  placeholder="New branch name"
                  value={draft()}
                  ref={(element) => {
                    queueMicrotask(() => {
                      element.focus();
                    });
                  }}
                  onInput={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void submitBranch();
                    }
                  }}
                />
                <button
                  class="control-link"
                  type="button"
                  disabled={creatingBusy() || draft().trim().length === 0}
                  onClick={() => void submitBranch()}
                >
                  {creatingBusy() ? "Creating…" : "Create"}
                </button>
              </div>
              <p class="run-create-note">
                From {props.choice.branch ?? props.project?.branch ?? "HEAD"}
              </p>
            </Show>
          </div>
        </Show>
      </div>

      <label
        class="run-worktree"
        title={worktreeDisabled() ? "Requires a git repository." : "Run in a new worktree"}
      >
        <input
          type="checkbox"
          checked={props.choice.worktree}
          disabled={worktreeDisabled()}
          onChange={(event) => props.onWorktree(event.currentTarget.checked)}
        />
        Run in a worktree
      </label>
    </div>
  );
}
