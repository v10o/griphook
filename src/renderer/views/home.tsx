import { For, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { ProjectSummary } from "../../shared/project-types";
import { fileName } from "../format";
import { slashInsertion } from "../slash";
import type { SlashCommandItem } from "../slash";
import { SlashMenu, useSlashMenu } from "../components/slash-menu";
import { HookMark } from "../components/hook-mark";
import { homeStarters } from "../starters";

export interface HomeViewProps {
  readonly project: ProjectSummary | null;
  readonly draft: string;
  readonly busy: boolean;
  readonly fanoutMode: boolean;
  readonly fanoutStarting: boolean;
  readonly onFanoutMode: (on: boolean) => void;
  readonly modelMissing: boolean;
  readonly testCommand: string | null;
  readonly automationHintDismissed: boolean;
  readonly onDismissAutomationHint: () => void;
  readonly controls?: JSX.Element;
  readonly runControls?: JSX.Element;
  readonly attachments: readonly string[];
  readonly onPasteImage: (file: File) => void;
  readonly onRemoveAttachment: (file: string) => void;
  readonly onInput: (value: string) => void;
  readonly onSend: (text: string) => void;
  readonly slash: {
    readonly commands: () => readonly SlashCommandItem[];
    readonly onRun: (name: string) => void;
  };
}

export function HomeView(props: HomeViewProps): JSX.Element {
  const slash = useSlashMenu({
    text: () => props.draft,
    commands: () => props.slash.commands(),
    onRun: (item) => props.slash.onRun(item.name),
    onInsert: (item) => props.onInput(slashInsertion(item.name)),
  });

  const subtitle = (): string => {
    const project = props.project;
    if (project === null) {
      return props.fanoutMode
        ? "Choose a git codebase for the lead to plan in."
        : "Choose a codebase to start your first chat.";
    }
    return project.branch === null
      ? `${project.name} · local machine`
      : `${project.name} on ${project.branch} · local machine`;
  };

  const fanoutDisabled = (): boolean =>
    props.project !== null && props.project.branch === null;

  const placeholder = (): string =>
    props.fanoutMode
      ? "Describe the outcome for the lead to plan"
      : "Describe a task or ask a question";

  const hint = (): string => {
    if (props.fanoutStarting) {
      return "Planning with the lead…";
    }
    if (props.modelMissing) {
      return "Connect a provider in Settings → Your API keys to send";
    }
    if (props.project === null) {
      return props.fanoutMode
        ? "A folder picker opens when you send."
        : "A folder picker opens when you send.";
    }
    if (props.fanoutMode && props.project.branch === null) {
      return "Fanout needs a git repository for worktrees";
    }
    return props.fanoutMode
      ? "Enter to plan · Shift+Enter for a newline"
      : "Enter to send · Shift+Enter for a newline";
  };

  return (
    <div class="hero">
      <div class="hero-field hero-field-a" aria-hidden="true" />
      <div class="hero-field hero-field-b" aria-hidden="true" />
      <div class="hero-inner">
        <div class="hero-mark" aria-hidden="true">
          <HookMark size={52} />
        </div>
        <h1 class="hero-title">What should we work on?</h1>
        <p class="hero-sub">{subtitle()}</p>
        <Show when={props.fanoutMode}>
          <p class="hero-fanout-hint">
            A lead agent plans, then splits the work across sub-agents
          </p>
        </Show>
        <div class="starter-grid" role="group" aria-label="Suggested tasks">
          <For
            each={homeStarters({
              projectName: props.project?.name ?? null,
              testCommand: props.testCommand,
            })}
          >
            {(card) => (
              <button
                class="starter-card"
                type="button"
                onClick={() => {
                  props.onInput(card.prompt);
                }}
              >
                <span class="starter-title">{card.title}</span>
                <span class="starter-prompt">{card.prompt}</span>
              </button>
            )}
          </For>
        </div>
        <form
          class="composer composer-hero"
          onSubmit={(event) => {
            event.preventDefault();
            if (!props.busy) {
              props.onSend(props.draft);
            }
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
            rows={2}
            value={props.draft}
            aria-label={props.fanoutMode ? "Fanout goal" : "Task"}
            placeholder={placeholder()}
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
                if (!props.busy) {
                  props.onSend(props.draft);
                }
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
          <Show when={props.runControls}>{(run) => <div class="composer-run">{run()}</div>}</Show>
          <div class="composer-bar">
            <div class="home-mode" role="group" aria-label="Start as">
              <button
                class="home-mode-option"
                classList={{ "is-on": !props.fanoutMode }}
                type="button"
                aria-pressed={!props.fanoutMode}
                onClick={() => props.onFanoutMode(false)}
              >
                Session
              </button>
              <button
                class="home-mode-option"
                classList={{ "is-on": props.fanoutMode }}
                type="button"
                aria-pressed={props.fanoutMode}
                disabled={fanoutDisabled()}
                title={
                  fanoutDisabled()
                    ? "Fanout needs a git repository for worktrees"
                    : "A lead agent plans, then splits the work across sub-agents"
                }
                onClick={() => props.onFanoutMode(true)}
              >
                Fanout
              </button>
            </div>
            {props.controls}
            <span class="hint">
              {hint()}
            </span>
            <span class="spacer" />
            <button
              class="send-button"
              type="submit"
              aria-label={props.fanoutMode ? "Plan fanout" : "Send"}
              disabled={
                props.modelMissing ||
                props.draft.trim().length === 0 ||
                props.busy ||
                (props.fanoutMode && fanoutDisabled())
              }
            >
              <span aria-hidden="true">↑</span>
            </button>
          </div>
        </form>
        <Show when={!props.automationHintDismissed}>
          <div class="automation-hint">
            <span class="automation-hint-text">
              Automate repeat work: scheduled runs are not built yet.
            </span>
            <button
              class="automation-hint-link"
              type="button"
              disabled
              title="Automations are not built yet"
            >
              Automations
            </button>
            <button
              class="automation-hint-dismiss"
              type="button"
              aria-label="Dismiss the automations hint"
              onClick={() => props.onDismissAutomationHint()}
            >
              Dismiss
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
}
