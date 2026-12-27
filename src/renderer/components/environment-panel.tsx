import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { BrowserBounds, BrowserState } from "../../shared/browser-types";
import type { EngineContextUsage, EngineFileDiff, EngineSession } from "../../shared/engine-types";
import type { ProjectSummary } from "../../shared/project-types";
import type { TerminalApi } from "../../shared/terminal-types";
import { autonomyPreset } from "../autonomy";
import type { AutonomyLevel } from "../autonomy";
import type { PanelTab } from "../browser";
import { BrowserPanel } from "./browser-panel";
import { TerminalPanel } from "./terminal-panel";
import { groupDiffFiles, orderedDiffFiles, splitFilePath } from "../changes";
import { CONTEXT_SEGMENTS, contextMeter } from "../context";
import { diffStatusLabel, directoryName } from "../format";

export interface EnvironmentDecision {
  readonly at: number;
  readonly reply: "once" | "always" | "reject";
  readonly detail: string;
}

export interface EnvironmentPanelProps {
  readonly session: EngineSession | null;
  readonly project: ProjectSummary | null;
  readonly branch: string | null;
  readonly diffs: readonly EngineFileDiff[];
  readonly generated: ReadonlySet<string>;
  readonly outsideChanges: number;
  readonly decisions: readonly EnvironmentDecision[];
  readonly context: EngineContextUsage | null;
  readonly autonomy: AutonomyLevel;
  readonly busy: boolean;
  readonly running: boolean;
  readonly stopping: boolean;
  readonly onMove: () => void;
  readonly onReload: () => void;
  readonly onReview: () => void;
  readonly onReviewPermissions: () => void;
  readonly onCompact: () => void;
  readonly onSelectFile: (file: string) => void;
  readonly panelTab: PanelTab;
  readonly onPanelTab: (tab: PanelTab) => void;
  readonly browserTabOpen: boolean;
  readonly onOpenBrowserTab: () => void;
  readonly onCloseBrowserTab: () => void;
  readonly terminalTabOpen: boolean;
  readonly terminal: TerminalApi;
  readonly onOpenTerminalTab: () => void;
  readonly onCloseTerminalTab: () => void;
  readonly onHidePanel: () => void;
  /** Keeps the native browser view hidden while the add-tab menu overlaps it. */
  readonly onAddMenuOpen: (open: boolean) => void;
  readonly browserState: BrowserState;
  readonly browserObscured: boolean;
  readonly onBrowserNavigate: (input: string) => void;
  readonly onBrowserBack: () => void;
  readonly onBrowserForward: () => void;
  readonly onBrowserReload: () => void;
  readonly onBrowserStop: () => void;
  readonly onBrowserOpenFile: () => void;
  readonly onBrowserBounds: (bounds: BrowserBounds | null) => void;
}

export function EnvironmentPanel(props: EnvironmentPanelProps): JSX.Element {
  const [addOpen, setAddOpen] = createSignal(false);

  onMount(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (!addOpen()) {
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest(".panel-tab-add-wrap") !== null) {
        return;
      }
      setAddOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && addOpen()) {
        event.preventDefault();
        setAddOpen(false);
      }
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      props.onAddMenuOpen(false);
    });
  });

  // The add-tab menu overlaps the browser slot, and native views always paint
  // above the renderer, so hide the view while the menu is open.
  createEffect(() => {
    props.onAddMenuOpen(addOpen());
  });

  const decisionLabel = (reply: EnvironmentDecision["reply"]): string => {
    switch (reply) {
      case "once":
        return "Allowed once";
      case "always":
        return "Always allowed";
      default:
        return "Rejected";
    }
  };

  const decisionTime = (at: number): string =>
    new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const totals = (): { additions: number; deletions: number } => {
    let additions = 0;
    let deletions = 0;
    for (const diff of props.diffs) {
      additions += diff.additions;
      deletions += diff.deletions;
    }
    return { additions, deletions };
  };

  const groups = (): ReturnType<typeof groupDiffFiles> =>
    groupDiffFiles(props.diffs, props.generated);
  const ordered = (): ReturnType<typeof orderedDiffFiles> =>
    orderedDiffFiles(props.diffs, props.generated);

  return (
    <Show when={props.session}>
      {(activeSession) => (
        <aside
          class={`panel ${props.panelTab === "browser" ? "is-browser" : ""} ${
            props.panelTab === "terminal" ? "is-terminal" : ""
          }`}
          aria-label="Right panel"
        >
          <div class="panel-tabs" role="tablist" aria-label="Right panel">
            <div
              class={`panel-tab-group ${props.panelTab === "environment" ? "is-active" : ""}`}
            >
              <button
                class="panel-tab"
                type="button"
                role="tab"
                aria-selected={props.panelTab === "environment"}
                onClick={() => props.onPanelTab("environment")}
              >
                Environment
              </button>
            </div>

            <Show when={props.browserTabOpen}>
              <div
                class={`panel-tab-group ${props.panelTab === "browser" ? "is-active" : ""}`}
              >
                <button
                  class="panel-tab"
                  type="button"
                  role="tab"
                  aria-selected={props.panelTab === "browser"}
                  onClick={() => props.onPanelTab("browser")}
                >
                  Browser
                </button>
                <button
                  class="panel-tab-close"
                  type="button"
                  title="Close browser tab"
                  aria-label="Close browser tab"
                  onClick={(event) => {
                    event.stopPropagation();
                    props.onCloseBrowserTab();
                  }}
                >
                  ×
                </button>
              </div>
            </Show>

            <Show when={props.terminalTabOpen}>
              <div
                class={`panel-tab-group ${props.panelTab === "terminal" ? "is-active" : ""}`}
              >
                <button
                  class="panel-tab"
                  type="button"
                  role="tab"
                  aria-selected={props.panelTab === "terminal"}
                  onClick={() => props.onPanelTab("terminal")}
                >
                  Terminal
                </button>
                <button
                  class="panel-tab-close"
                  type="button"
                  title="Close terminal tab"
                  aria-label="Close terminal tab"
                  onClick={(event) => {
                    event.stopPropagation();
                    props.onCloseTerminalTab();
                  }}
                >
                  ×
                </button>
              </div>
            </Show>

            <div class="panel-tab-add-wrap">
              <button
                class="panel-tab-add"
                type="button"
                title="Add a tab"
                aria-label="Add a tab"
                aria-haspopup="menu"
                aria-expanded={addOpen()}
                onClick={() => setAddOpen((open) => !open)}
              >
                +
              </button>
              <Show when={addOpen()}>
                <div class="panel-tab-menu" role="menu" aria-label="Add a tab">
                  <button
                    class="menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddOpen(false);
                      props.onOpenBrowserTab();
                    }}
                  >
                    <span class="menu-item-label">Browser</span>
                  </button>
                  <button
                    class="menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddOpen(false);
                      props.onOpenTerminalTab();
                    }}
                  >
                    <span class="menu-item-label">Terminal</span>
                  </button>
                </div>
              </Show>
            </div>

            <span class="spacer" />
            <button
              class="panel-tab-action"
              type="button"
              title="Hide panel"
              aria-label="Hide panel"
              onClick={() => props.onHidePanel()}
            >
              »
            </button>
          </div>

          <Show when={props.panelTab === "environment"}>
          <section>
            <h2 class="panel-head">Environment</h2>
            <div class="kv-row">
              <span class="kv-key">Runs on</span>
              <span class="kv-value">Local machine</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Folder</span>
              <span class="kv-value mono" title={activeSession().directory}>
                {directoryName(activeSession().directory)}
              </span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Branch</span>
              <Show
                when={props.branch}
                fallback={
                  <span class="kv-value is-muted">
                    {props.project === null ? "Off" : "Not a repository"}
                  </span>
                }
              >
                {(branch) => (
                  <span class="kv-value mono" title={branch()}>
                    {branch()}
                  </span>
                )}
              </Show>
            </div>
            <div class="kv-row">
              <span class="kv-key">Worktree</span>
              <Show
                when={
                  props.project !== null && activeSession().directory !== props.project.path
                    ? activeSession().directory
                    : null
                }
                fallback={<span class="kv-value is-muted">Off</span>}
              >
                {(worktree) => (
                  <span class="kv-value mono" title={worktree()}>
                    {worktree()}
                  </span>
                )}
              </Show>
            </div>
            <Show when={props.outsideChanges > 0}>
              <p class="env-warning">
                <span class="dot dot-warn" aria-hidden="true" /> {props.outsideChanges} file
                {props.outsideChanges === 1 ? "" : "s"} changed outside this session
              </p>
            </Show>
            <div class="kv-row">
              <span class="kv-key">Autonomy</span>
              <span class="kv-value">{autonomyPreset(props.autonomy).label}</span>
            </div>
            <p class="panel-note">{autonomyPreset(props.autonomy).description}</p>
            <button
              class="panel-link panel-link-left"
              type="button"
              onClick={() => props.onReviewPermissions()}
            >
              Saved rules for this project
            </button>
            <div class="panel-actions">
              <button
                class="button button-small button-quiet"
                type="button"
                disabled={props.busy || props.running || props.stopping}
                onClick={() => props.onMove()}
              >
                Move…
              </button>
              <button
                class="button button-small button-quiet"
                type="button"
                disabled={props.busy || props.running || props.stopping}
                onClick={() => props.onReload()}
              >
                Reload
              </button>
            </div>
          </section>

          <Show when={props.decisions.length > 0}>
            <section>
              <h2 class="panel-head">Decisions</h2>
              <For each={[...props.decisions].slice(-3).reverse()}>
                {(entry) => (
                  <div class="decision-row">
                    <span class="decision-time mono">{decisionTime(entry.at)}</span>
                    <span class="decision-choice">{decisionLabel(entry.reply)}</span>
                    <Show when={entry.detail.length > 0}>
                      <span class="decision-detail mono" title={entry.detail}>
                        {entry.detail}
                      </span>
                    </Show>
                  </div>
                )}
              </For>
            </section>
          </Show>

          <section>
            <h2 class="panel-head">
              Changes
              <button
                class="panel-link"
                type="button"
                onClick={() => props.onReview()}
              >
                Review
              </button>
            </h2>
            <Show
              when={props.diffs.length > 0}
              fallback={<p class="panel-empty">No changes yet.</p>}
            >
              <For each={ordered().slice(0, 8)}>
                {(diff) => {
                  const path = splitFilePath(diff.file);
                  return (
                    <button
                      class={`panel-file ${groups().generated.includes(diff) ? "is-generated" : ""}`}
                      type="button"
                      title={diff.file}
                      onClick={() => props.onSelectFile(diff.file)}
                    >
                      <span class={`panel-file-status file-status-${diff.status}`}>
                        {diffStatusLabel(diff.status)}
                      </span>
                      <span class="panel-file-path">
                        <span class="panel-file-dir">{path.dir}</span>
                        {path.base}
                      </span>
                      <span class="panel-file-count">
                        <span class="add">+{diff.additions}</span>{" "}
                        <span class="del">−{diff.deletions}</span>
                      </span>
                    </button>
                  );
                }}
              </For>
              <Show when={props.diffs.length > 8}>
                <p class="panel-empty">and {props.diffs.length - 8} more</p>
              </Show>
              <div class="panel-total">
                <span>
                  {props.diffs.length} file{props.diffs.length === 1 ? "" : "s"} ·{" "}
                  {groups().generated.length} generated
                </span>
                <span class="mono">
                  <span class="add">+{totals().additions}</span>{" "}
                  <span class="del">−{totals().deletions}</span>
                </span>
              </div>
            </Show>
          </section>

          <section>
            <h2 class="panel-head">Context</h2>
            <Show
              when={props.context}
              fallback={<p class="panel-empty">Not measured yet.</p>}
            >
              {(usage) => {
                const meter = (): ReturnType<typeof contextMeter> => contextMeter(usage());
                return (
                  <Show
                    when={meter().available}
                    fallback={<p class="panel-note">{meter().label}</p>}
                  >
                    <div
                      class={`context-bar ${meter().nearLimit ? "is-warn" : ""}`}
                      role="meter"
                      aria-label="Context"
                      aria-valuemin={0}
                      aria-valuemax={meter().limit}
                      aria-valuenow={meter().tokens}
                      aria-valuetext={`${meter().label} · ${meter().share ?? ""}`}
                      title={`${meter().label} · ${meter().share ?? ""}`}
                    >
                      <For each={Array.from({ length: CONTEXT_SEGMENTS }, (_, index) => index)}>
                        {(index) => (
                          <span class={index < meter().filled ? "context-seg is-on" : "context-seg"} />
                        )}
                      </For>
                    </div>
                    <div class={meter().nearLimit ? "context-legend is-warn" : "context-legend"}>
                      <span>{meter().label}</span>
                      <span class="mono">{meter().share}</span>
                    </div>
                    <Show when={meter().nearLimit}>
                      <button
                        class="button button-small button-quiet"
                        type="button"
                        disabled={props.busy || props.running || props.stopping}
                        onClick={() => props.onCompact()}
                      >
                        Compact conversation
                      </button>
                    </Show>
                  </Show>
                );
              }}
            </Show>
          </section>
          </Show>

          <Show when={props.browserTabOpen && props.panelTab === "browser"}>
            <BrowserPanel
              state={props.browserState}
              root={activeSession().directory}
              obscured={props.browserObscured}
              onNavigate={props.onBrowserNavigate}
              onBack={props.onBrowserBack}
              onForward={props.onBrowserForward}
              onReload={props.onBrowserReload}
              onStop={props.onBrowserStop}
              onOpenFile={props.onBrowserOpenFile}
              onBounds={props.onBrowserBounds}
            />
          </Show>

          <Show when={props.terminalTabOpen}>
            <div
              class="panel-terminal-slot"
              classList={{ "is-hidden": props.panelTab !== "terminal" }}
            >
              <TerminalPanel
                directory={activeSession().directory}
                terminal={props.terminal}
                active={props.panelTab === "terminal"}
              />
            </div>
          </Show>
        </aside>
      )}
    </Show>
  );
}
