import { For, Show, createEffect, createMemo, createSignal, on, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { EngineFileDiff } from "../../shared/engine-types";
import {
  buildDiffChunks,
  diffLanguage,
  diffNotice,
  groupDiffFiles,
  hunkHeader,
  moveDiffSelection,
  splitDiffLines,
  splitFilePath,
} from "../changes";
import type { DiffChunk, DiffView } from "../changes";
import { diffSign, parsePatch } from "../diff-lines";
import type { DiffLine } from "../diff-lines";
import { browserPreviewable } from "../browser";
import { diffStatusLabel } from "../format";
import { tokenizeCode } from "../syntax";

export interface ChangesViewProps {
  readonly diffs: readonly EngineFileDiff[];
  readonly generated: ReadonlySet<string>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly selected: EngineFileDiff | null;
  readonly view: DiffView;
  readonly reverting: boolean;
  readonly onSelect: (file: string) => void;
  readonly onMove: (delta: number) => void;
  readonly onView: (view: DiffView) => void;
  readonly onRefresh: () => void;
  readonly onOpenInEditor: () => void;
  readonly onPreview: () => void;
  readonly onRevert: (files: readonly string[]) => void;
  readonly onCommit: () => void;
}

function Code(props: { readonly text: string; readonly language: string }): JSX.Element {
  return (
    <For each={tokenizeCode(props.text, props.language)}>
      {(token) =>
        token.kind === "plain" ? (
          <>{token.text}</>
        ) : (
          <span class={`tok tok-${token.kind}`}>{token.text}</span>
        )
      }
    </For>
  );
}

function UnifiedRows(props: {
  readonly lines: readonly DiffLine[];
  readonly language: string;
  readonly file: string;
}): JSX.Element {
  return (
    <For each={props.lines}>
      {(line) => {
        if (line.kind === "hunk") {
          const header = hunkHeader(line);
          return (
            <tr class="diff-row diff-row-hunk">
              <td colSpan={4}>
                <span class="diff-hunk-range">{header.range}</span>{" "}
                <span class="diff-hunk-label">{header.label || props.file}</span>
              </td>
            </tr>
          );
        }
        if (line.kind === "meta") {
          return (
            <tr class="diff-row diff-row-meta">
              <td colSpan={4}>{line.text}</td>
            </tr>
          );
        }
        return (
          <tr class={`diff-row diff-row-${line.kind}`}>
            <td class="diff-ln">{line.oldLine ?? ""}</td>
            <td class="diff-ln">{line.newLine ?? ""}</td>
            <td class="diff-sign">{diffSign(line.kind)}</td>
            <td class="diff-code">
              <Code text={line.text} language={props.language} />
            </td>
          </tr>
        );
      }}
    </For>
  );
}

function SplitRows(props: {
  readonly lines: readonly DiffLine[];
  readonly language: string;
  readonly file: string;
}): JSX.Element {
  return (
    <For each={splitDiffLines(props.lines)}>
      {(row) => {
        if (row.kind !== "change") {
          if (row.kind === "hunk") {
            const header = hunkHeader({ kind: "hunk", text: row.text ?? "", oldLine: null, newLine: null });
            return (
              <tr class="diff-row diff-row-hunk">
                <td colSpan={6}>
                  <span class="diff-hunk-range">{header.range}</span>{" "}
                  <span class="diff-hunk-label">{header.label || props.file}</span>
                </td>
              </tr>
            );
          }
          return (
            <tr class="diff-row diff-row-meta">
              <td colSpan={6}>{row.text}</td>
            </tr>
          );
        }
        const old = row.old;
        const next = row.new;
        return (
          <tr class="diff-row diff-row-split">
            <td class={`diff-sign ${old?.kind === "del" ? "is-del" : ""}`}>
              {old?.kind === "del" ? "−" : ""}
            </td>
            <td class={`diff-ln ${old?.kind === "del" ? "is-del" : ""}`}>{old?.line ?? ""}</td>
            <td class={`diff-code diff-code-old ${old?.kind === "del" ? "is-del" : ""}`}>
              <Show when={old} fallback={<span class="diff-empty"> </span>}>
                {(cell) => <Code text={cell().text} language={props.language} />}
              </Show>
            </td>
            <td class={`diff-sign ${next?.kind === "add" ? "is-add" : ""}`}>
              {next?.kind === "add" ? "+" : ""}
            </td>
            <td class={`diff-ln ${next?.kind === "add" ? "is-add" : ""}`}>{next?.line ?? ""}</td>
            <td class={`diff-code diff-code-new ${next?.kind === "add" ? "is-add" : ""}`}>
              <Show when={next} fallback={<span class="diff-empty"> </span>}>
                {(cell) => <Code text={cell().text} language={props.language} />}
              </Show>
            </td>
          </tr>
        );
      }}
    </For>
  );
}

export function ChangesView(props: ChangesViewProps): JSX.Element {
  const groups = createMemo(() => groupDiffFiles(props.diffs, props.generated));
  const [generatedOpen, setGeneratedOpen] = createSignal(false);
  const [expandedChunks, setExpandedChunks] = createSignal<ReadonlySet<number>>(new Set<number>());
  const [confirmRevert, setConfirmRevert] = createSignal<readonly string[] | null>(null);
  let listElement: HTMLDivElement | undefined;

  onMount(() => {
    listElement?.focus();
  });

  createEffect(
    on(
      () => props.selected?.file,
      () => {
        setExpandedChunks(new Set<number>());
      },
    ),
  );

  const language = createMemo(() => diffLanguage(props.selected?.file ?? ""));
  const chunks = createMemo<readonly DiffChunk[]>(() => {
    const selected = props.selected;
    if (selected === null) {
      return [];
    }
    return buildDiffChunks(parsePatch(selected.patch), {
      newFile: selected.status === "added",
    });
  });
  const rows = createMemo<readonly DiffChunk[]>(() => {
    const expanded = expandedChunks();
    const result: DiffChunk[] = [];
    for (const chunk of chunks()) {
      if (chunk.kind === "lines") {
        result.push(chunk);
        continue;
      }
      if (!expanded.has(chunk.key)) {
        result.push(chunk);
        continue;
      }
      for (const line of chunk.hidden) {
        result.push({ kind: "lines", key: chunk.key, lines: [line] });
      }
    }
    return result;
  });
  const notice = createMemo(() => (props.selected === null ? null : diffNotice(props.selected)));
  const discardLines = createMemo(() => {
    const files = confirmRevert();
    if (files === null) {
      return 0;
    }
    return props.diffs
      .filter((diff) => files.includes(diff.file))
      .reduce((total, diff) => total + diff.additions + diff.deletions, 0);
  });

  createEffect(
    on(
      () => props.selected?.file,
      () => {
        setConfirmRevert(null);
      },
      { defer: true },
    ),
  );

  // A file opened from the panel or reached with the arrow keys must not stay
  // hidden inside the collapsed Generated group.
  createEffect(() => {
    const selected = props.selected;
    if (
      selected !== null &&
      !generatedOpen() &&
      groups().generated.some((diff) => diff.file === selected.file)
    ) {
      setGeneratedOpen(true);
    }
  });

  const moveSelection = (delta: number): void => {
    props.onMove(delta);
    const next = moveDiffSelection(
      props.diffs,
      props.selected?.file ?? null,
      delta,
      props.generated,
    );
    if (next !== null && groups().generated.some((diff) => diff.file === next)) {
      setGeneratedOpen(true);
    }
  };

  const fileRow = (diff: EngineFileDiff): JSX.Element => {
    const path = splitFilePath(diff.file);
    return (
      <button
        class={`change-file ${props.selected?.file === diff.file ? "is-current" : ""}`}
        type="button"
        data-file={diff.file}
        onClick={() => props.onSelect(diff.file)}
      >
        <span class={`file-status file-status-${diff.status}`}>
          {diffStatusLabel(diff.status)}
        </span>
        <span class="change-file-path mono" title={diff.file}>
          <span class="change-file-dir">{path.dir}</span>
          {path.base}
        </span>
        <span class="change-file-counts">
          <span class="add">+{diff.additions}</span>{" "}
          <span class="del">−{diff.deletions}</span>
        </span>
      </button>
    );
  };

  return (
    <section class="changes">
      <div
        class="changes-files"
        ref={(element) => {
          listElement = element;
        }}
        tabIndex={0}
        aria-label="Changed files"
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveSelection(1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            moveSelection(-1);
          }
        }}
      >
        <div class="changes-files-head">
          <span>Changed files</span>
          <span class="mono">{props.diffs.length}</span>
        </div>
        <Show when={!props.loading} fallback={<p class="changes-loading">Loading changes…</p>}>
          <Show
            when={props.diffs.length > 0}
            fallback={<p class="changes-loading">No changed files yet.</p>}
          >
            <Show when={groups().source.length > 0}>
              <div class="change-group">
                <div class="change-group-head">
                  <span>Source</span>
                  <span class="mono">{groups().source.length}</span>
                </div>
                <For each={groups().source}>{(diff) => fileRow(diff)}</For>
              </div>
            </Show>
            <Show when={groups().generated.length > 0}>
              <div class="change-group">
                <button
                  class="change-group-head change-group-toggle"
                  type="button"
                  aria-expanded={generatedOpen() || groups().source.length === 0}
                  disabled={groups().source.length === 0}
                  onClick={() => setGeneratedOpen((open) => !open)}
                >
                  <span>Generated</span>
                  <span class="mono">{groups().generated.length}</span>
                </button>
                <Show when={generatedOpen() || groups().source.length === 0}>
                  <For each={groups().generated}>{(diff) => fileRow(diff)}</For>
                </Show>
                <Show when={!generatedOpen() && groups().source.length > 0}>
                  <p class="change-group-note">Generated files are collapsed.</p>
                </Show>
              </div>
            </Show>
          </Show>
        </Show>
        <div class="changes-files-foot">
          <button
            class="button button-small"
            type="button"
            disabled={props.diffs.length === 0}
            onClick={() => props.onCommit()}
          >
            Commit…
          </button>
          <span class="spacer" />
          <button
            class="button button-small button-quiet"
            type="button"
            disabled={props.loading}
            onClick={() => props.onRefresh()}
          >
            Refresh
          </button>
        </div>
      </div>

      <div class="changes-diff">
        <Show when={props.error}>
          {(message) => (
            <div class="notice notice-error" role="alert">
              <p>{message()}</p>
            </div>
          )}
        </Show>
        <Show when={confirmRevert()}>
          {(files) => (
            <div class="revert-confirm">
              <span>
                Discard {discardLines()} line{discardLines() === 1 ? "" : "s"} in{" "}
                {files().length === 1 ? files()[0] : `${files().length} files`}?
              </span>
              <span class="spacer" />
              <button
                class="button button-small button-quiet"
                type="button"
                onClick={() => setConfirmRevert(null)}
              >
                Cancel
              </button>
              <button
                class="button button-small button-danger"
                type="button"
                disabled={props.reverting}
                onClick={() => {
                  const selection = files();
                  setConfirmRevert(null);
                  props.onRevert(selection);
                }}
              >
                Discard
              </button>
            </div>
          )}
        </Show>
        <Show
          when={props.selected}
          fallback={
            <div class="changes-empty">
              <div class="empty-mark" aria-hidden="true" />
              <p>Files touched by the agent will appear here.</p>
            </div>
          }
        >
          {(diff) => (
            <>
              <div class="diff-head">
                <h2 class="diff-title" title={diff().file}>
                  {diff().file}
                </h2>
                <span class="diff-counts">
                  <span class="add">+{diff().additions}</span>{" "}
                  <span class="del">−{diff().deletions}</span>
                </span>
                <span class="spacer" />
                <button
                  class="button button-small button-quiet"
                  type="button"
                  disabled={props.reverting}
                  onClick={() => setConfirmRevert([diff().file])}
                >
                  Revert file
                </button>
                <button
                  class="button button-small button-quiet"
                  type="button"
                  disabled={props.reverting}
                  onClick={() => setConfirmRevert(props.diffs.map((file) => file.file))}
                >
                  Revert all
                </button>
                <div class="diff-view-toggle" role="group" aria-label="Diff view">
                  <button
                    class={`diff-view ${props.view === "unified" ? "is-on" : ""}`}
                    type="button"
                    aria-pressed={props.view === "unified"}
                    onClick={() => props.onView("unified")}
                  >
                    Unified
                  </button>
                  <button
                    class={`diff-view ${props.view === "split" ? "is-on" : ""}`}
                    type="button"
                    aria-pressed={props.view === "split"}
                    onClick={() => props.onView("split")}
                  >
                    Split
                  </button>
                </div>
                <Show
                  when={
                    diff().status !== "deleted" && browserPreviewable(diff().file)
                  }
                >
                  <button
                    class="button button-small button-quiet"
                    type="button"
                    onClick={() => props.onPreview()}
                  >
                    Preview
                  </button>
                </Show>
                <button
                  class="button button-small"
                  type="button"
                  disabled={diff().status === "deleted"}
                  onClick={() => props.onOpenInEditor()}
                >
                  Open in editor
                </button>
              </div>
              <Show
                when={notice()}
                fallback={
                  <Show when={props.view === "unified"}>
                    <table class="diff-table">
                      <tbody>
                        <For each={rows()}>
                          {(chunk) =>
                            chunk.kind === "lines" ? (
                              <UnifiedRows
                                lines={chunk.lines}
                                language={language()}
                                file={diff().file}
                              />
                            ) : (
                              <tr class="diff-row diff-row-collapsed">
                                <td colSpan={4}>
                                  <button
                                    class="diff-expand"
                                    type="button"
                                    onClick={() =>
                                      setExpandedChunks((all) => {
                                        const next = new Set<number>(all);
                                        next.add(chunk.key);
                                        return next;
                                      })
                                    }
                                  >
                                    {chunk.hidden.length} more lines · Expand
                                  </button>
                                </td>
                              </tr>
                            )
                          }
                        </For>
                      </tbody>
                    </table>
                  </Show>
                }
              >
                {(message) => (
                  <p class="diff-notice">
                    <span class="dot dot-warn" aria-hidden="true" /> {message().message}
                  </p>
                )}
              </Show>
              <Show when={props.view === "split" && notice() === null}>
                <table class="diff-table diff-table-split">
                  <tbody>
                    <For each={rows()}>
                      {(chunk) =>
                        chunk.kind === "lines" ? (
                          <SplitRows
                            lines={chunk.lines}
                            language={language()}
                            file={diff().file}
                          />
                        ) : (
                          <tr class="diff-row diff-row-collapsed">
                            <td colSpan={6}>
                              <button
                                class="diff-expand"
                                type="button"
                                onClick={() =>
                                  setExpandedChunks((all) => {
                                    const next = new Set<number>(all);
                                    next.add(chunk.key);
                                    return next;
                                  })
                                }
                              >
                                {chunk.hidden.length} more lines · Expand
                              </button>
                            </td>
                          </tr>
                        )
                      }
                    </For>
                  </tbody>
                </table>
              </Show>
              <Show when={diff().more}>
                <p class="hint">Diff truncated by the engine.</p>
              </Show>
            </>
          )}
        </Show>
      </div>
    </section>
  );
}
