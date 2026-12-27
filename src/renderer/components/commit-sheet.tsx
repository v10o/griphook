import { For, Show, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { EngineFileDiff } from "../../shared/engine-types";
import { groupDiffFiles, splitFilePath } from "../changes";
import { trapTabKey } from "../focus";
import { diffStatusLabel } from "../format";
import type { CommitFailure } from "../store/app-store";

export interface CommitSheetProps {
  readonly directory: string;
  readonly branch: string | null;
  readonly diffs: readonly EngineFileDiff[];
  readonly generated: ReadonlySet<string>;
  readonly checked: readonly string[];
  readonly message: string;
  readonly busy: boolean;
  readonly failure: CommitFailure | null;
  readonly onToggle: (file: string) => void;
  readonly onMessage: (value: string) => void;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
}

/**
 * The commit sheet. It commits only the ticked paths through the main
 * process, shows hook output verbatim when git refuses, and keeps the sheet
 * open on failure so nothing is retried behind the reader's back.
 */
export function CommitSheet(props: CommitSheetProps): JSX.Element {
  const groups = (): ReturnType<typeof groupDiffFiles> =>
    groupDiffFiles(props.diffs, props.generated);
  let panel: HTMLDivElement | undefined;
  let messageField: HTMLTextAreaElement | undefined;
  let restoreTarget: HTMLElement | null = null;

  const isChecked = (file: string): boolean => props.checked.includes(file);

  onMount(() => {
    restoreTarget =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    messageField?.focus();
  });

  onCleanup(() => {
    const target = restoreTarget;
    restoreTarget = null;
    if (target !== null && target !== document.body && target.isConnected) {
      target.focus();
    }
  });

  const row = (diff: EngineFileDiff): JSX.Element => {
    const path = splitFilePath(diff.file);
    return (
      <label class="commit-file">
        <input
          type="checkbox"
          checked={isChecked(diff.file)}
          disabled={props.busy}
          onChange={() => props.onToggle(diff.file)}
        />
        <span class={`file-status file-status-${diff.status}`}>
          {diffStatusLabel(diff.status)}
        </span>
        <span class="commit-file-path mono" title={diff.file}>
          <span class="commit-file-dir">{path.dir}</span>
          {path.base}
        </span>
        <span class="commit-file-counts">
          <span class="add">+{diff.additions}</span>{" "}
          <span class="del">−{diff.deletions}</span>
        </span>
      </label>
    );
  };

  return (
    <div
      class="modal-scrim"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !props.busy) {
          props.onClose();
        }
      }}
    >
      <div
        class="permission-modal commit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="commit-title"
        ref={(element) => {
          panel = element;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            if (!props.busy) {
              props.onClose();
            }
            return;
          }
          if (event.key === "Tab") {
            trapTabKey(event, panel);
          }
        }}
      >
        <div class="permission-modal-head">
          <div class="permission-eyebrow">
            <span class="dot dot-ok" aria-hidden="true" /> Commit
          </div>
          <h2 id="commit-title">Commit changes</h2>
          <p class="commit-target mono" title={props.directory}>
            {props.branch ?? "detached"} · {props.directory}
          </p>
        </div>

        <div class="commit-body">
          <div class="commit-files" role="group" aria-label="Files to commit">
            <Show
              when={props.diffs.length > 0}
              fallback={<p class="panel-empty">No changed files to commit.</p>}
            >
              <Show when={groups().source.length > 0}>
                <div class="commit-group-head">Source</div>
                <For each={groups().source}>{(diff) => row(diff)}</For>
              </Show>
              <Show when={groups().generated.length > 0}>
                <div class="commit-group-head">Generated</div>
                <For each={groups().generated}>{(diff) => row(diff)}</For>
              </Show>
            </Show>
          </div>

          <label class="commit-field">
            <span class="commit-field-label">Message</span>
            <textarea
              class="commit-message"
              rows={5}
              aria-label="Commit message"
              value={props.message}
              disabled={props.busy}
              ref={(element) => {
                messageField = element;
              }}
              onInput={(event) => props.onMessage(event.currentTarget.value)}
            />
          </label>

          <Show when={props.failure}>
            {(failure) => (
              <div class="notice notice-error" role="alert">
                <p>{failure().message}</p>
                <Show when={failure().output.length > 0}>
                  <pre class="commit-output mono">{failure().output}</pre>
                </Show>
              </div>
            )}
          </Show>
        </div>

        <div class="permission-modal-foot">
          <span class="hint">
            {props.checked.length} of {props.diffs.length} file
            {props.diffs.length === 1 ? "" : "s"} selected
          </span>
          <span class="spacer" />
          <button
            class="button button-small button-quiet"
            type="button"
            disabled={props.busy}
            onClick={() => props.onClose()}
          >
            Cancel
          </button>
          <button
            class="button button-small"
            type="button"
            disabled={
              props.busy ||
              props.checked.length === 0 ||
              props.message.trim().length === 0
            }
            onClick={() => props.onSubmit()}
          >
            {props.busy
              ? "Committing…"
              : `Commit ${String(props.checked.length)} file${props.checked.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
