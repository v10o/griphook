import { For, Show, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import type { EngineSession } from "../../shared/engine-types";
import type { FanoutSummary } from "../../shared/fanout-types";
import type { ProjectSummary } from "../../shared/project-types";
import { directoryName, formatWhen } from "../format";
import { moveProjectPath } from "../project-order";
import {
  SESSION_STATES,
  SESSION_STATE_LABELS,
} from "../session-list";
import type { SessionStatusFilter } from "../session-list";
import type { FanoutProject, SessionGroup } from "../store/app-store";
import { formatTokens } from "../usage";
import type { UsageMeter } from "../usage";

export interface RailProps {
  readonly project: ProjectSummary | null;
  readonly projects: readonly FanoutProject[];
  readonly fanouts: readonly FanoutSummary[];
  readonly currentFanoutId: string | undefined;
  readonly fanoutOpen: boolean;
  readonly fanoutTokens: number;
  readonly sessionsLoading: boolean;
  readonly groups: readonly SessionGroup[];
  readonly archived: readonly EngineSession[];
  readonly currentSessionId: string | undefined;
  readonly busy: boolean;
  readonly version: string;
  readonly usage: UsageMeter;
  readonly title: (item: EngineSession) => string;
  readonly status: (item: EngineSession) => string;
  readonly dot: (item: EngineSession) => string;
  readonly tone: (item: EngineSession) => string;
  readonly branch: (item: EngineSession) => string | null;
  readonly filterStatus: SessionStatusFilter;
  readonly filterDirectory: string | null;
  readonly filterActive: boolean;
  readonly filterSummary: string;
  readonly projectOptions: readonly { readonly directory: string; readonly label: string }[];
  readonly securityOpen: boolean;
  readonly securityFindings: number;
  readonly onOpenSecurity: () => void;
  readonly onNew: () => void;
  readonly onNewFanout: () => void;
  readonly onOpenFanout: (id: string) => void;
  readonly onOpenFanoutTask: (id: string, taskId: string) => void;
  readonly onOpenCodebase: () => void;
  readonly onSelect: (item: EngineSession) => void;
  readonly onRestore: (item: EngineSession) => void;
  readonly onSettings: () => void;
  readonly onStatusFilter: (status: SessionStatusFilter) => void;
  readonly onDirectoryFilter: (directory: string | null) => void;
  readonly onClearFilter: () => void;
  readonly onAddProject: () => void;
  readonly onSelectProject: (project: ProjectSummary) => void;
  readonly onRenameProject: (path: string, name: string) => void;
  readonly onRemoveProject: (path: string) => void;
  readonly onRevealProject: (path: string) => void;
  readonly onReorderProjects: (paths: readonly string[]) => void;
}

export function Rail(props: RailProps): JSX.Element {
  const [filterOpen, setFilterOpen] = createSignal(false);
  const [contextMenu, setContextMenu] = createSignal<{ path: string; x: number; y: number } | null>(null);
  const [renamingPath, setRenamingPath] = createSignal<string | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [draggingPath, setDraggingPath] = createSignal<string | null>(null);
  const [expandedFanout, setExpandedFanout] = createSignal<string | null>(null);

  const activity = (row: FanoutProject): string | null => {
    const parts: string[] = [];
    if (row.running > 0) {
      parts.push(`${row.running} running`);
    }
    if (row.approval > 0) {
      parts.push(`${row.approval} ${row.approval === 1 ? "needs" : "need"} approval`);
    }
    return parts.length === 0 ? null : parts.join(" · ");
  };

  const activityTone = (row: FanoutProject): string =>
    row.approval > 0 ? "rail-project-activity is-ask" : "rail-project-activity is-running";

  const needsYouCount = (summary: FanoutSummary): number =>
    summary.lanes.reduce((total, lane) => (lane.state === "needs-you" ? total + 1 : total), 0);

  const fanoutStatusLabel = (summary: FanoutSummary): string => {
    switch (summary.status) {
      case "planning":
        return "Planning";
      case "running":
        return "Running";
      case "paused":
        return "Paused";
      case "integrating":
        return "Integrating";
      case "merged":
        return "Merged";
      case "done":
        return "Done";
      case "failed":
        return "Failed";
      default:
        return "Stopped";
    }
  };

  const fanoutLaneState = (state: FanoutSummary["lanes"][number]["state"]): string => {
    switch (state) {
      case "done":
        return "Done";
      case "running":
        return "Run";
      case "needs-you":
        return "Ask";
      case "paused":
        return "Pause";
      case "skipped":
        return "Skip";
      case "failed":
      case "blocked":
        return "Fail";
      case "stopped":
        return "Stop";
      default:
        return "Wait";
    }
  };

  const fanoutStatusTone = (summary: FanoutSummary): string => {
    switch (summary.status) {
      case "planning":
        return "rail-state";
      case "running":
        return "rail-state rail-state-run";
      case "paused":
        return "rail-state rail-state-ask";
      case "integrating":
        return "rail-state rail-state-run";
      case "merged":
        return "rail-state rail-state-ok";
      case "done":
        return "rail-state rail-state-ok";
      case "failed":
        return "rail-state rail-state-ask";
      default:
        return "rail-state";
    }
  };

  const beginRename = (project: ProjectSummary): void => {
    setContextMenu(null);
    setRenamingPath(project.path);
    setRenameDraft(project.name);
  };

  const commitRename = (path: string): void => {
    if (renamingPath() !== path) {
      return;
    }
    const name = renameDraft().trim();
    setRenamingPath(null);
    if (name.length > 0) {
      props.onRenameProject(path, name);
    }
  };

  const totalChats = (): number =>
    props.groups.reduce((total, group) => total + group.items.length, 0);

  const dropOn = (target: string): void => {
    const from = draggingPath();
    setDraggingPath(null);
    if (from === null || from === target) {
      return;
    }
    const order = props.projects.map((row) => row.project.path);
    props.onReorderProjects(moveProjectPath(order, from, target));
  };

  return (
    <aside
      class="rail"
      aria-label="Chats and codebases"
      onClick={(event) => {
        if (!(event.target as Element).closest(".rail-project-menu")) {
          setContextMenu(null);
        }
      }}
    >
      <div class="rail-actions">
      <button
        class="rail-action"
        type="button"
        disabled={props.busy}
        onClick={() => props.onNew()}
      >
        <span class="rail-action-glyph" aria-hidden="true">
          +
        </span>
        New session
      </button>
      <button
        class="rail-action"
        type="button"
        disabled={props.busy}
        onClick={() => props.onOpenCodebase()}
      >
        <span class="rail-action-glyph" aria-hidden="true">
          ⌂
        </span>
        Open codebase…
      </button>
      <button
        class="rail-action rail-security"
        classList={{ "is-on": props.securityOpen }}
        type="button"
        title="Scan this project for security issues"
        onClick={() => props.onOpenSecurity()}
      >
        <span class="rail-action-glyph rail-security-glyph" aria-hidden="true">
          <svg viewBox="0 0 16 16" fill="none">
            <path
              d="M8 1.5 13.5 3.5v4.2c0 3.2-2.3 5.3-5.5 6.8-3.2-1.5-5.5-3.6-5.5-6.8V3.5L8 1.5Z"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-linejoin="round"
            />
            <path
              d="m5.6 7.7 1.6 1.6 3.2-3.2"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
        Security
        <Show when={props.securityFindings > 0}>
          <span class="rail-security-badge mono">{props.securityFindings}</span>
        </Show>
      </button>
      </div>

      <div class="rail-group">
        <div class="rail-group-head">
          <span class="rail-section-label">Projects</span>
          <span class="rail-group-count mono">{props.projects.length}</span>
          <span class="spacer" />
          <button
            class="rail-group-add"
            type="button"
            aria-label="Add a project"
            title="Add a project"
            onClick={(event) => {
              event.stopPropagation();
              props.onAddProject();
            }}
          >
            +
          </button>
        </div>
        <Show
          when={props.projects.length > 0}
          fallback={<p class="rail-empty">No open projects</p>}
        >
          <div class="rail-project-list">
            <For each={props.projects}>
            {(row) => {
              const project = row.project;
              const isCurrent = (): boolean => props.project?.path === project.path;
              return (
                <div
                  class="rail-project-wrap"
                  classList={{ "is-current": isCurrent() }}
                  draggable={renamingPath() !== project.path}
                  onDragStart={(event) => {
                    if (renamingPath() === project.path) {
                      event.preventDefault();
                      return;
                    }
                    setDraggingPath(project.path);
                    event.dataTransfer?.setData("text/plain", project.path);
                    if (event.dataTransfer !== null) {
                      event.dataTransfer.effectAllowed = "move";
                    }
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (event.dataTransfer !== null) {
                      event.dataTransfer.dropEffect = "move";
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropOn(project.path);
                  }}
                  onDragEnd={() => {
                    setDraggingPath(null);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({ path: project.path, x: event.clientX, y: event.clientY });
                  }}
                >
                  <Show
                    when={renamingPath() === project.path}
                    fallback={
                      <button
                        class="rail-project"
                        type="button"
                        aria-current={isCurrent() ? "true" : undefined}
                        title={project.path}
                        onClick={() => props.onSelectProject(project)}
                      >
                        <span class="rail-project-line">
                          <span class="rail-project-name">{project.name}</span>
                          <Show when={project.branch}>
                            {(branch) => (
                              <span class="rail-project-branch mono">{branch()}</span>
                            )}
                          </Show>
                          <Show when={project.branch === null}>
                            <span
                              class="rail-project-warning-dot"
                              title="No git repository"
                              aria-label="No git repository"
                            />
                          </Show>
                        </span>
                        <Show when={activity(row)}>
                          {(text) => <span class={activityTone(row)}>{text()}</span>}
                        </Show>
                      </button>
                    }
                  >
                    <form
                      class="rail-project-rename"
                      onSubmit={(event) => {
                        event.preventDefault();
                        commitRename(project.path);
                      }}
                    >
                      <input
                        class="rail-project-input"
                        aria-label="Project name"
                        value={renameDraft()}
                        ref={(element) => {
                          // The click that opened the menu still owns focus;
                          // wait until it finishes before taking focus.
                          queueMicrotask(() => {
                            element.focus();
                            element.select();
                          });
                        }}
                        onInput={(event) => {
                          setRenameDraft(event.currentTarget.value);
                        }}
                        onBlur={() => {
                          commitRename(project.path);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            setRenamingPath(null);
                          }
                        }}
                      />
                    </form>
                  </Show>
                  <Show when={contextMenu()?.path === project.path}>
                    <div
                      class="rail-project-menu"
                      role="menu"
                      aria-label="Project actions"
                      style={`left: ${String(contextMenu()?.x ?? 0)}px; top: ${String(
                        Math.min(contextMenu()?.y ?? 0, window.innerHeight - 120),
                      )}px;`}
                    >
                      <button
                        class="rail-project-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setContextMenu(null);
                          props.onRevealProject(project.path);
                        }}
                      >
                        Reveal in file manager
                      </button>
                      <button
                        class="rail-project-menu-item"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          beginRename(project);
                        }}
                      >
                        Rename
                      </button>
                      <button
                        class="rail-project-menu-item is-danger"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setContextMenu(null);
                          props.onRemoveProject(project.path);
                        }}
                      >
                        Remove project
                      </button>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
          </div>
        </Show>
      </div>

      <div class="rail-group">
        <div class="rail-group-head">
          <span class="rail-section-label">Fanout</span>
          <span class="rail-group-count mono">{props.fanouts.length}</span>
          <span class="spacer" />
          <button
            class="rail-group-add"
            type="button"
            aria-label="Start a fanout"
            title="Start a fanout"
            onClick={(event) => {
              event.stopPropagation();
              props.onNewFanout();
            }}
          >
            +
          </button>
        </div>
        <Show
          when={props.fanouts.length > 0}
          fallback={<p class="rail-empty">No fanouts yet</p>}
        >
          <div class="rail-fanout-list">
            <For each={props.fanouts}>
              {(summary) => (
                <div
                  class="rail-fanout-wrap"
                  classList={{ "is-current": props.currentFanoutId === summary.id }}
                >
                  <div class="rail-fanout-line">
                    <button
                      class="rail-fanout-toggle"
                      type="button"
                      aria-label={`${expandedFanout() === summary.id ? "Collapse" : "Expand"} ${summary.goal}`}
                      aria-expanded={expandedFanout() === summary.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        setExpandedFanout(expandedFanout() === summary.id ? null : summary.id);
                      }}
                    >
                      {expandedFanout() === summary.id ? "▾" : "▸"}
                    </button>
                    <button
                      class="rail-fanout"
                      type="button"
                      title={`${summary.goal} · ${summary.targetBranch}`}
                      onClick={() => props.onOpenFanout(summary.id)}
                    >
                      <span class="rail-fanout-goal">{summary.goal}</span>
                      <span class="rail-fanout-meta">
                        <Show
                          when={needsYouCount(summary) > 0}
                          fallback={
                            <span class={fanoutStatusTone(summary)}>
                              {fanoutStatusLabel(summary)}
                            </span>
                          }
                        >
                          <span
                            class="rail-fanout-needs"
                            title={`${String(needsYouCount(summary))} ${
                              needsYouCount(summary) === 1 ? "agent needs" : "agents need"
                            } you`}
                          >
                            <span class="rail-fanout-needs-dot" aria-hidden="true" />
                            Needs you
                          </span>
                        </Show>
                        <span class="rail-fanout-count mono">
                          {summary.agentCount} {summary.agentCount === 1 ? "agent" : "agents"}
                        </span>
                        <span class="rail-fanout-branch mono">{summary.targetBranch}</span>
                      </span>
                    </button>
                  </div>
                  <Show when={expandedFanout() === summary.id}>
                    <div class="rail-fanout-children">
                      <Show
                        when={summary.lanes.length > 0}
                        fallback={<p class="rail-fanout-empty">No agents yet</p>}
                      >
                        <For each={summary.lanes}>
                          {(lane) => (
                            <button
                              class="rail-fanout-child"
                              type="button"
                              title={`${lane.role} · ${fanoutLaneState(lane.state)}`}
                              onClick={() => props.onOpenFanoutTask(summary.id, lane.taskId)}
                            >
                              <span class="rail-fanout-child-role mono">{lane.role}</span>
                              <span class={`rail-fanout-child-state is-${lane.state}`}>
                                {fanoutLaneState(lane.state)}
                              </span>
                            </button>
                          )}
                        </For>
                      </Show>
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>

      <div class="rail-chats-head">
        <span class="rail-section-label">Chats</span>
        <span class="rail-group-count mono">{totalChats()}</span>
        <span class="spacer" />
        <button
          class="rail-filter-chip"
          classList={{ "is-on": props.filterActive }}
          type="button"
          aria-expanded={filterOpen()}
          aria-label={props.filterActive ? `Filter chats: ${props.filterSummary}` : "Filter chats"}
          title={props.filterActive ? props.filterSummary : "Filter chats"}
          onClick={() => setFilterOpen((open) => !open)}
        >
          <span>Filter</span>
          <Show when={props.filterActive}>
            <span class="rail-filter-chip-dot" aria-hidden="true" />
          </Show>
          <span class="rail-filter-caret" aria-hidden="true">
            {filterOpen() ? "▴" : "▾"}
          </span>
        </button>
      </div>
        <Show when={filterOpen()}>
          <div class="rail-filter-panel" role="group" aria-label="Filter chats">
            <p class="rail-filter-head">Status</p>
            <div class="rail-filter-options">
              <button
                class="rail-filter-option"
                classList={{ "is-on": props.filterStatus === "all" }}
                type="button"
                aria-pressed={props.filterStatus === "all"}
                onClick={() => props.onStatusFilter("all")}
              >
                All
              </button>
              <For each={SESSION_STATES}>
                {(state) => (
                  <button
                    class="rail-filter-option"
                    classList={{ "is-on": props.filterStatus === state }}
                    type="button"
                    aria-pressed={props.filterStatus === state}
                    onClick={() => props.onStatusFilter(state)}
                  >
                    {SESSION_STATE_LABELS[state]}
                  </button>
                )}
              </For>
            </div>
            <p class="rail-filter-head">Project</p>
            <div class="rail-filter-options">
              <button
                class="rail-filter-option"
                classList={{ "is-on": props.filterDirectory === null }}
                type="button"
                aria-pressed={props.filterDirectory === null}
                onClick={() => props.onDirectoryFilter(null)}
              >
                All projects
              </button>
              <For each={props.projectOptions}>
                {(option) => (
                  <button
                    class="rail-filter-option"
                    classList={{ "is-on": props.filterDirectory === option.directory }}
                    type="button"
                    aria-pressed={props.filterDirectory === option.directory}
                    title={option.directory}
                    onClick={() => props.onDirectoryFilter(option.directory)}
                  >
                    {option.label}
                  </button>
                )}
              </For>
            </div>
            <Show when={props.filterActive}>
              <button
                class="rail-filter-clear button button-small button-quiet"
                type="button"
                onClick={() => props.onClearFilter()}
              >
                Clear filter
              </button>
            </Show>
          </div>
        </Show>

      <div class="rail-scroll">
        <Show when={!props.sessionsLoading} fallback={<p class="rail-empty">Loading chats…</p>}>
          <Show
            when={props.groups.length > 0}
            fallback={
              <p class="rail-empty">
                {props.filterActive ? "No chats match this filter." : "No chats yet."}
              </p>
            }
          >
            <For each={props.groups}>
              {(group) => (
                <div class="rail-group">
                  <div class="rail-group-head">
                    <span>{group.label}</span>
                    <span class="rail-group-count mono">{group.items.length}</span>
                  </div>
                  <For each={group.items}>
                    {(item) => (
                      <button
                        class={`rail-session ${props.currentSessionId === item.id ? "is-current" : ""}`}
                        type="button"
                        disabled={props.busy}
                        onClick={() => props.onSelect(item)}
                      >
                        <span class="rail-session-line">
                          <span class={`dot ${props.dot(item)}`} aria-hidden="true" />
                          <span class="rail-session-name">{props.title(item)}</span>
                          <span class="rail-session-when">{formatWhen(item.createdAt)}</span>
                        </span>
                        <span class="rail-session-meta">
                          <span class={props.tone(item)}>{props.status(item)}</span>
                          <Show
                            when={props.branch(item)}
                            fallback={
                              <span class="rail-session-dir mono">
                                {directoryName(item.directory)}
                              </span>
                            }
                          >
                            {(branch) => (
                              <span class="rail-session-dir mono" title={branch()}>
                                {branch()}
                              </span>
                            )}
                          </Show>
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </Show>

        <Show when={props.archived.length > 0}>
          <details class="rail-archived">
            <summary class="rail-archived-head">
              <span>Archived</span>
              <span class="rail-group-count mono">{props.archived.length}</span>
            </summary>
            <For each={props.archived}>
              {(item) => (
                <div class="rail-archived-row">
                  <span class="rail-archived-name" title={props.title(item)}>
                    {props.title(item)}
                  </span>
                  <button
                    class="rail-archived-restore"
                    type="button"
                    title="Restore this chat"
                    onClick={() => props.onRestore(item)}
                  >
                    Restore
                  </button>
                </div>
              )}
            </For>
          </details>
        </Show>
      </div>

      <div class="rail-foot">
        <div
          class="rail-usage"
          classList={{ "is-warn": !props.fanoutOpen && props.usage.tone === "warn" }}
        >
          <div class="rail-usage-head">
            <span class="rail-usage-label">
              {props.fanoutOpen ? "This fanout" : "Usage today"}
            </span>
            <span
              class="rail-usage-count mono"
              title={props.fanoutOpen ? "Tokens across every agent in this fanout" : props.usage.detail}
            >
              {formatTokens(props.fanoutOpen ? props.fanoutTokens : props.usage.used)} tokens
            </span>
          </div>
          <Show when={!props.fanoutOpen && props.usage.limit}>
            {(limit) => (
              <div
                class="rail-usage-meter"
                role="meter"
                aria-label="Usage today"
                aria-valuemin={0}
                aria-valuemax={limit()}
                aria-valuenow={props.usage.used}
                aria-valuetext={`${props.usage.detail} · ${props.usage.label}`}
                title={props.usage.detail}
              >
                <span
                  class="rail-usage-fill"
                  style={{ width: `${String(props.usage.width)}%` }}
                />
              </div>
            )}
          </Show>
          <span class="rail-usage-note">
            {props.fanoutOpen ? "Live total across agents" : props.usage.label}
          </span>
        </div>
        <div class="rail-foot-row">
          <button
            class="button button-small button-quiet"
            type="button"
            onClick={() => props.onSettings()}
          >
            Settings
          </button>
          <span class="spacer" />
          <span class="rail-version mono">{props.version}</span>
        </div>
      </div>
    </aside>
  );
}
