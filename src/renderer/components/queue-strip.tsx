import { For, Show, createEffect, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import { HookMark } from "./hook-mark";
import { queueStep } from "../queue";
import type { QueueEntry } from "../queue";
import type { Plan } from "../plan";

export interface QueueStripProps {
  readonly running: boolean;
  readonly stopping: boolean;
  readonly plan: Plan | null;
  readonly entries: readonly QueueEntry[];
  readonly error: string | null;
  /** Live reasoning for the current turn, shown when there is no plan step yet. */
  readonly reasoning?: string;
  readonly onEdit: (itemId: string, text: string) => Promise<boolean>;
  readonly onRemove: (itemId: string) => Promise<void>;
}

/**
 * L-305: the working indicator, current plan step, and the prompts waiting
 * behind the turn. It sits directly above the composer, so the spinning hook
 * is next to the input rather than in the transcript.
 * Queued text stays here until the engine delivers it, so editing and
 * removing rows cannot leave stale bubbles in the transcript.
 */
export function QueueStrip(props: QueueStripProps): JSX.Element {
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editText, setEditText] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const entries = () => props.entries;
  // The spinning hook lives above the composer and is the single working
  // indicator; the transcript's marks stay still. Show the row for every
  // running turn, even before the engine publishes a plan or a queued prompt.
  // When the turn ends, only queued prompts and errors remain here; the plan
  // itself stays in the Plan panel.
  const visible = (): boolean =>
    props.running || props.stopping || entries().length > 0 || props.error !== null;
  const step = () => queueStep(props.plan, props.stopping);
  let detailsEl: HTMLDetailsElement | undefined;
  let reasoningEl: HTMLPreElement | undefined;

  function scrollReasoningToEnd(): void {
    queueMicrotask(() => {
      const element = reasoningEl;
      if (element !== undefined) {
        element.scrollTop = element.scrollHeight;
      }
    });
  }

  // Follow the newest line while the disclosure is open and tokens arrive.
  createEffect(() => {
    const text = props.reasoning ?? "";
    void text;
    if (detailsEl?.open !== true) {
      return;
    }
    scrollReasoningToEnd();
  });

  function beginEdit(itemId: string, text: string): void {
    if (saving()) {
      return;
    }
    setEditingId(itemId);
    setEditText(text);
  }

  function cancelEdit(): void {
    if (saving()) {
      return;
    }
    setEditingId(null);
    setEditText("");
  }

  async function saveEdit(itemId: string, original: string): Promise<void> {
    const text = editText().trim();
    if (text.length === 0) {
      return;
    }
    if (text === original) {
      cancelEdit();
      return;
    }
    setSaving(true);
    try {
      if (await props.onEdit(itemId, text)) {
        setEditingId(null);
        setEditText("");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Show when={visible()}>
      <section class="queue-strip" aria-label="Queue">
        <Show when={props.running || props.stopping}>
          <Show
            when={(props.reasoning ?? "").trim().length > 0}
            fallback={
              <div class="queue-step">
                <HookMark size={16} spinning title="Griphook is working" />
                <span class="queue-step-text">{step().text}</span>
                <Show when={step().count}>
                  {(count) => <span class="queue-step-count">{count()}</span>}
                </Show>
              </div>
            }
          >
            <details
              class="queue-reasoning"
              open={step().text === "Working"}
              ref={(element) => {
                detailsEl = element;
              }}
              onToggle={(event) => {
                if (event.currentTarget.open) {
                  scrollReasoningToEnd();
                }
              }}
            >
              <summary class="queue-step">
                <HookMark size={16} spinning title="Griphook is working" />
                <span class="queue-step-text">{step().text}</span>
                <Show when={step().count}>
                  {(count) => <span class="queue-step-count">{count()}</span>}
                </Show>
                <span class="queue-reasoning-hint">Reasoning</span>
              </summary>
              <pre
                class="queue-reasoning-text"
                ref={(element) => {
                  reasoningEl = element;
                }}
              >
                {props.reasoning}
              </pre>
            </details>
          </Show>
        </Show>

        <Show when={props.error}>
          {(error) => <p class="queue-error">{error()}</p>}
        </Show>

        <Show when={entries().length > 0}>
          <ol class="queue-list">
            <For each={entries()}>
              {(entry, index) => (
                <li class="queue-item">
                  <span class="queue-number" aria-hidden="true">
                    {index() + 1}
                  </span>
                  <Show
                    when={editingId() === entry.id}
                    fallback={<span class="queue-text">{entry.text}</span>}
                  >
                    <textarea
                      class="queue-edit"
                      aria-label={`Edit queued message ${String(index() + 1)}`}
                      rows={2}
                      value={editText()}
                      ref={(element) => element.focus()}
                      onInput={(event) => setEditText(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          cancelEdit();
                        }
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.isComposing
                        ) {
                          event.preventDefault();
                          void saveEdit(entry.id, entry.text);
                        }
                      }}
                    />
                  </Show>
                  <span class="queue-delivery">
                    {entry.delivery === "steer" ? "Steers next" : "Queued"}
                  </span>
                  <div class="queue-actions">
                    <Show
                      when={editingId() === entry.id}
                      fallback={
                        <>
                          <Show when={entry.editable}>
                            <button
                              class="queue-action"
                              type="button"
                              disabled={saving()}
                              aria-label={`Edit queued message ${String(index() + 1)}`}
                              onClick={() => beginEdit(entry.id, entry.text)}
                            >
                              Edit
                            </button>
                          </Show>
                          <button
                            class="queue-action"
                            type="button"
                            disabled={saving()}
                            aria-label={`Remove queued message ${String(index() + 1)}`}
                            onClick={() => void props.onRemove(entry.id)}
                          >
                            Remove
                          </button>
                        </>
                      }
                    >
                      <button
                        class="queue-action"
                        type="button"
                        disabled={saving() || editText().trim().length === 0}
                        onClick={() => void saveEdit(entry.id, entry.text)}
                      >
                        Save
                      </button>
                      <button
                        class="queue-action"
                        type="button"
                        disabled={saving()}
                        onClick={cancelEdit}
                      >
                        Cancel
                      </button>
                    </Show>
                  </div>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </section>
    </Show>
  );
}
