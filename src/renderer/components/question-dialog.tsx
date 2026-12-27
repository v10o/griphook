import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { EngineForm, EngineFormField } from "../../shared/engine-types";
import { matchesDisabled, trapTabKey } from "../focus";

export interface QuestionDialogProps {
  readonly form: EngineForm;
  readonly answers: Record<string, string | readonly string[]>;
  readonly error: string | null;
  readonly submitting: boolean;
  readonly onSetAnswer: (key: string, value: string | readonly string[]) => void;
  readonly onToggleOption: (field: EngineFormField, value: string, checked: boolean) => void;
  readonly onAnswer: () => void;
  /** Leave the questions unanswered. `message` tells the agent what to do instead. */
  readonly onSkip: (message?: string) => void;
}

export function QuestionDialog(props: QuestionDialogProps): JSX.Element {
  const [instruction, setInstruction] = createSignal("");
  let panel: HTMLDivElement | undefined;
  let firstControl: HTMLElement | undefined;
  let restoreTarget: HTMLElement | null = null;

  onMount(() => {
    restoreTarget =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    firstControl?.focus();
  });

  onCleanup(() => {
    const target = restoreTarget;
    restoreTarget = null;
    if (
      target !== null &&
      target !== document.body &&
      target.isConnected &&
      !matchesDisabled(target)
    ) {
      target.focus();
      return;
    }
    document.querySelector<HTMLElement>(".composer textarea")?.focus();
  });

  const answerText = (key: string): string => {
    const answer = props.answers[key];
    return typeof answer === "string" ? answer : "";
  };

  const isSelected = (key: string, value: string): boolean => {
    const answer = props.answers[key];
    return Array.isArray(answer) ? answer.includes(value) : answer === value;
  };

  return (
    <div class="modal-scrim" role="presentation">
      <div
        class="permission-modal question-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="question-title"
        aria-describedby="question-description"
        ref={(element) => {
          panel = element;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onSkip();
            return;
          }
          if (event.key === "Tab") {
            trapTabKey(event, panel);
          }
        }}
      >
        <div class="permission-modal-head">
          <div class="permission-eyebrow">
            <span class="dot dot-warn" aria-hidden="true" />
            Waiting for you
          </div>
          <h2 id="question-title">{props.form.title}</h2>
          <p id="question-description">
            Answer the question so the agent can continue. Skip cancels this request; an
          instruction tells the agent what to do instead.
          </p>
        </div>
        <div class="question-fields">
          <For each={props.form.fields}>
            {(field) => (
              <fieldset class="question-field">
                <legend>
                  {field.title}
                  {field.required ? "" : " (optional)"}
                </legend>
                <Show when={field.description}>
                  {(description) => <p class="question-help">{description()}</p>}
                </Show>
                <Show
                  when={field.options.length > 0}
                  fallback={
                    <input
                      class="question-input"
                      type="text"
                      value={answerText(field.key)}
                      placeholder="Type an answer"
                      onInput={(event) => {
                        props.onSetAnswer(field.key, event.currentTarget.value);
                      }}
                      ref={(element) => {
                        if (firstControl === undefined) {
                          firstControl = element;
                        }
                      }}
                    />
                  }
                >
                  <div class="question-options">
                    <For each={field.options}>
                      {(option) => (
                        <label
                          class={`question-option ${isSelected(field.key, option.value) ? "question-option-active" : ""}`}
                        >
                          <input
                            type={field.type === "multiselect" ? "checkbox" : "radio"}
                            name={field.key}
                            value={option.value}
                            checked={isSelected(field.key, option.value)}
                            onChange={(event) => {
                              props.onToggleOption(
                                field,
                                option.value,
                                event.currentTarget.checked,
                              );
                            }}
                            ref={(element) => {
                              if (firstControl === undefined) {
                                firstControl = element;
                              }
                            }}
                          />
                          <span class="question-option-text">
                            <b>{option.label}</b>
                            <Show when={option.description}>
                              {(description) => <span>{description()}</span>}
                            </Show>
                          </span>
                        </label>
                      )}
                    </For>
                  </div>
                </Show>
              </fieldset>
            )}
          </For>
        </div>
        <div class="question-instruction">
          <label class="permission-reject-label" for="question-instruction">
            Or tell the agent what to do instead. This skips the questions and sends your words as
            a note.
          </label>
          <textarea
            id="question-instruction"
            class="permission-reason"
            rows={2}
            placeholder="For example: use pnpm test instead of npm test"
            value={instruction()}
            disabled={props.submitting}
            onInput={(event) => setInstruction(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                if (instruction().trim().length > 0) {
                  props.onSkip(instruction());
                }
              }
            }}
          />
        </div>
        <Show when={props.error}>
          {(message) => (
            <p class="question-error" role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="permission-modal-foot">
          <button
            class="button button-small button-danger"
            type="button"
            disabled={props.submitting}
            onClick={() => props.onSkip()}
          >
            Skip <span class="kbd">Esc</span>
          </button>
          <button
            class="button button-small"
            type="button"
            disabled={props.submitting || instruction().trim().length === 0}
            onClick={() => props.onSkip(instruction())}
          >
            Send instruction
          </button>
          <button
            class="button button-small button-primary"
            type="button"
            disabled={props.submitting}
            onClick={() => props.onAnswer()}
          >
            Send answer
          </button>
        </div>
      </div>
    </div>
  );
}
