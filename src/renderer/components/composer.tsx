import { For, Show } from "solid-js";
import type { JSX } from "solid-js";
import { fileName } from "../format";
import { slashInsertion } from "../slash";
import type { SlashCommandItem } from "../slash";
import { SlashMenu, useSlashMenu } from "./slash-menu";

export interface ComposerProps {
  readonly draft: string;
  readonly running: boolean;
  readonly stopping: boolean;
  readonly busy: boolean;
  readonly attachments: readonly string[];
  /** True when no provider is connected, so sending has no model to run. */
  readonly modelMissing?: boolean;
  readonly controls?: JSX.Element;
  readonly status?: JSX.Element;
  readonly onInput: (value: string) => void;
  readonly onSend: (delivery?: "steer" | "queue") => void;
  readonly onStop: () => void;
  readonly onPickAttachments: () => void;
  readonly onPasteImage: (file: File) => void;
  readonly onRemoveAttachment: (file: string) => void;
  readonly slash: {
    readonly commands: () => readonly SlashCommandItem[];
    readonly onRun: (name: string) => void;
  };
}

export function Composer(props: ComposerProps): JSX.Element {
  const slash = useSlashMenu({
    text: () => props.draft,
    commands: () => props.slash.commands(),
    onRun: (item) => props.slash.onRun(item.name),
    onInsert: (item) => props.onInput(slashInsertion(item.name)),
  });

  return (
    <div class="composer-slot">
      <Show when={props.status}>{props.status}</Show>
      <form
        class="composer"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSend(props.running ? "steer" : undefined);
        }}
      >
        <Show when={props.attachments.length > 0}>
          <div class="attachment-list">
            <For each={props.attachments}>
              {(file) => (
                <span class="attachment-chip">
                  <span class="mono">{fileName(file)}</span>
                  <button
                    class="attachment-remove"
                    type="button"
                    aria-label={`Remove ${fileName(file)}`}
                    onClick={() => props.onRemoveAttachment(file)}
                  >
                    ×
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>
        <textarea
          class="composer-input"
          value={props.draft}
          aria-label="Message"
          placeholder={
            props.running ? "Steer or queue a message…" : "Reply, or describe the next change…"
          }
          rows={3}
          onInput={(event) => {
            props.onInput(event.currentTarget.value);
          }}
          onPaste={(event) => {
            const files = event.clipboardData?.files;
            if (files === null || files === undefined || files.length === 0) {
              return;
            }
            const images = Array.from(files).filter((file) =>
              file.type.startsWith("image/"),
            );
            if (images.length === 0) {
              return;
            }
            event.preventDefault();
            for (const image of images) {
              props.onPasteImage(image);
            }
          }}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Element && next.closest(".slash-menu") !== null) {
              return;
            }
            slash.dismiss();
          }}
          onKeyDown={(event) => {
            if (slash.handleKeyDown(event)) {
              return;
            }
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              const delivery = props.running
                ? event.ctrlKey || event.metaKey
                  ? "queue"
                  : "steer"
                : undefined;
              props.onSend(delivery);
            }
          }}
        />
        <Show when={slash.open()}>
          <SlashMenu
            items={slash.items()}
            activeIndex={slash.activeIndex()}
            onRun={slash.run}
            onInsert={slash.insert}
            onHover={slash.hover}
          />
        </Show>
        <div class="composer-bar">
          <button
            class="icon-button"
            type="button"
            aria-label="Attach files"
            disabled={props.stopping}
            onClick={() => props.onPickAttachments()}
          >
            <span aria-hidden="true">+</span>
          </button>
          {props.controls}
          <span class="hint" classList={{ "is-running": props.running }}>
            {props.modelMissing === true
              ? "Connect a provider in Settings → Your API keys to send"
              : props.running
                ? "Enter steers · Ctrl+Enter queues"
                : "Enter to send · Shift+Enter for a newline"}
          </span>
          <span class="spacer" />
          <Show when={props.running}>
            <button class="button button-small" type="button" onClick={() => props.onStop()}>
              Stop
            </button>
          </Show>
          <Show when={props.stopping}>
            <button class="button button-small" type="button" disabled>
              Stopping…
            </button>
          </Show>
          <Show when={props.running}>
            <button
              class="button button-small"
              type="button"
              disabled={props.stopping || props.draft.trim().length === 0}
              onClick={() => props.onSend("steer")}
            >
              Steer
            </button>
            <button
              class="button button-small"
              type="button"
              disabled={props.stopping || props.draft.trim().length === 0}
              onClick={() => props.onSend("queue")}
            >
              Queue
            </button>
          </Show>
          <Show when={!props.running && !props.stopping}>
            <button
              class="send-button"
              type="submit"
              aria-label="Send"
              disabled={
                props.busy || props.modelMissing === true || props.draft.trim().length === 0
              }
            >
              <span aria-hidden="true">↑</span>
            </button>
          </Show>
        </div>
      </form>
    </div>
  );
}
