import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import { formatClock, prettyValue, toolStateLabel } from "../format";
import {
  diffSign,
  editDiff,
  readRange,
  shellTail,
  splitToolTarget,
  toolDetails,
  toolTag,
  toolTarget,
} from "../tool-activity";
import Markdown from "../Markdown";
import type { DisplayMessage } from "../session-stream";
import type { EngineToolRun } from "../../shared/engine-types";
import { HookMark } from "./hook-mark";
import { LiveRegion } from "./live-region";

export interface ToolPanelProps {
  readonly tool: () => EngineToolRun | undefined;
  readonly root: string | null;
}

export function ToolPanel(props: ToolPanelProps): JSX.Element {
  const tool = createMemo(() => props.tool());
  const [open, setOpen] = createSignal(false);
  const [touched, setTouched] = createSignal(false);
  const [showAll, setShowAll] = createSignal(false);

  const tag = createMemo(() => {
    const current = tool();
    return current === undefined ? "" : toolTag(current.tool);
  });
  const target = createMemo(() => {
    const current = tool();
    return current === undefined ? "" : toolTarget(current.input);
  });
  const parts = createMemo(() => splitToolTarget(target(), props.root));
  const details = createMemo(() => {
    const current = tool();
    return current === undefined ? [] : toolDetails(current);
  });
  const range = createMemo(() => {
    const current = tool();
    return current === undefined ? null : readRange(current.input);
  });
  const diff = createMemo(() => {
    const current = tool();
    return current === undefined ? null : editDiff(current);
  });
  const tail = createMemo(() => shellTail(tool()?.output ?? ""));

  // A running row opens itself, a failure stays open, and a completed row
  // collapses again unless the user opened it by hand.
  createEffect(() => {
    const status = tool()?.status;
    if (!touched() && status !== undefined) {
      setOpen(status === "running" || status === "error");
    }
  });

  return (
    <Show when={tool()}>
      {(current) => (
        <details
          class={`tool is-${current().status}`}
          open={open()}
          onToggle={(event) => {
            const isOpen = event.currentTarget.open;
            if (isOpen !== open()) {
              setTouched(true);
              setOpen(isOpen);
            }
          }}
        >
          <summary>
            <span class="tool-caret" aria-hidden="true">
              {open() ? "▾" : "▸"}
            </span>
            <span class="tool-tag">{tag()}</span>
            <span class="tool-summary mono" title={target()}>
              <Show when={parts().prefix}>
                {(prefix) => <span class="tool-target-prefix">{prefix()}</span>}
              </Show>
              <span>{parts().rest}</span>
            </span>
            <span class="tool-detail mono">{details().join(" · ")}</span>
            <span class={`tool-state tool-state-${current().status}`}>
              <span class={`dot dot-${current().status}`} aria-hidden="true" />
              {toolStateLabel(current().status)}
            </span>
          </summary>
          <div class="tool-body">
            <Show when={range()}>
              {(label) => <p class="tool-range">{label()}</p>}
            </Show>
            <Show when={current().output}>
              {(output) => (
                <div class="tool-output-wrap">
                  <div class="tool-output-actions">
                    <Show when={tail().hidden > 0 && !showAll()}>
                      <button
                        class="code-copy"
                        type="button"
                        onClick={() => setShowAll(true)}
                      >
                        Show all ({tail().hidden} more)
                      </button>
                    </Show>
                    <button
                      class="code-copy"
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(output()).catch(() => undefined);
                      }}
                    >
                      Copy
                    </button>
                  </div>
                  <Show
                    when={diff()}
                    fallback={
                      <pre class="tool-output">
                        {showAll() ? output() : tail().lines.join("\n")}
                      </pre>
                    }
                  >
                    {(lines) => (
                      <pre class="tool-output tool-diff">
                        <For each={lines()}>
                          {(line) => (
                            <span class={`tool-diff-line tool-diff-${line.kind}`}>
                              {diffSign(line.kind)}
                              {line.text}
                              {"\n"}
                            </span>
                          )}
                        </For>
                      </pre>
                    )}
                  </Show>
                </div>
              )}
            </Show>
            <Show when={current().error}>
              {(message) => <p class="tool-error">{message()}</p>}
            </Show>
            <Show when={current().progress}>
              {(progress) => <pre class="tool-output">{progress()}</pre>}
            </Show>
            <Show
              when={
                current().output === null &&
                current().error === null &&
                current().progress === undefined
              }
            >
              <pre class="tool-output muted">{prettyValue(current().input)}</pre>
            </Show>
          </div>
        </details>
      )}
    </Show>
  );
}

export interface ToolActivityProps {
  readonly tools: readonly EngineToolRun[];
  readonly root: string | null;
}

/** All tool calls in one turn, grouped under a single activity card. */
export function ToolActivity(props: ToolActivityProps): JSX.Element {
  const running = (): number =>
    props.tools.filter((tool) => tool.status === "running").length;
  return (
    <Show when={props.tools.length > 0}>
      <section class="tool-activity" aria-label="Tool activity">
        <header class="tool-activity-head">
          <span>
            Tool activity · {props.tools.length}{" "}
            {props.tools.length === 1 ? "call" : "calls"}
          </span>
          <Show when={running() > 0}>
            <span class="tool-activity-running">{running()} running</span>
          </Show>
        </header>
        <div class="tool-activity-list">
          <For each={props.tools}>
            {(tool) => <ToolPanel tool={() => tool} root={props.root} />}
          </For>
        </div>
      </section>
    </Show>
  );
}

export interface MessageRowProps {
  readonly message: () => DisplayMessage | undefined;
  readonly streaming: () => boolean;
  readonly root: string | null;
  readonly busy: boolean;
  readonly canDuplicate: boolean;
  readonly onDuplicate: (messageId: string) => void;
  /** Open a file path that appears in the assistant's Markdown. */
  readonly onOpenFile: (file: string) => void;
  /** Consecutive assistant messages share one "Griphook" heading. */
  readonly showWho?: boolean;
  /** Combined reasoning for the whole turn, shown on its first message. */
  readonly reasoning?: string | undefined;
  /** Later messages in a turn hide their own reasoning. */
  readonly showReasoning?: boolean;
  /** Combined tool calls for the turn, shown on its first message. */
  readonly tools?: readonly EngineToolRun[] | undefined;
  /** Later messages in a turn hide their own tools. */
  readonly showTools?: boolean;
}

export function MessageRow(props: MessageRowProps): JSX.Element {
  const visible = (message: DisplayMessage): boolean => {
    if (message.role !== "assistant") {
      return true;
    }
    if (props.streaming()) {
      return true;
    }
    if (message.text.length > 0) {
      return true;
    }
    if (props.showTools !== false && (props.tools ?? message.tools).length > 0) {
      return true;
    }
    return (
      props.showReasoning !== false &&
      (props.reasoning ?? message.reasoning).trim().length > 0
    );
  };

  return (
    <Show when={props.message()}>
      {(current) => (
        <Show when={visible(current())}>
          <article class={`message message-${current().role}`}>
          <Show when={current().role === "user"}>
            <div class="message-who">
              <b>You</b>
              <span>· {formatClock(current().createdAt)}</span>
              <Show when={current().delivery}>
                {(delivery) => (
                  <span class="message-delivery">
                    {delivery() === "steer" ? "Steered" : "Queued"}
                  </span>
                )}
              </Show>
              <Show when={props.canDuplicate}>
                <button
                  class="message-action"
                  type="button"
                  disabled={props.busy}
                  title="Start a new chat with the conversation before this message"
                  onClick={() => props.onDuplicate(current().id)}
                >
                  Duplicate from here
                </button>
              </Show>
            </div>
          </Show>
          <Show
            when={
              current().role === "assistant" &&
              props.showWho !== false &&
              !(props.showReasoning !== false && (props.reasoning ?? current().reasoning))
            }
          >
            <div class="message-who">
              <HookMark size={14} />
            </div>
          </Show>
          <Show when={props.showReasoning !== false && (props.reasoning ?? current().reasoning)}>
            {(reasoning) => (
              <details class="reasoning">
                <summary>
                  <Show when={props.showWho !== false}>
                    <HookMark size={14} />
                  </Show>
                  Reasoning
                </summary>
                <pre>{reasoning()}</pre>
              </details>
            )}
          </Show>
          <Show when={current().text}>
            {(text) =>
              current().role === "assistant" ? (
                <Markdown text={text()} onOpenFile={props.onOpenFile} />
              ) : (
                <p class="message-text">{text()}</p>
              )
            }
          </Show>
          <Show when={props.streaming() && current().text.length > 0}>
            <span class="caret" aria-hidden="true" />
          </Show>
          <Show when={props.streaming()}>
            <LiveRegion text={() => current().text} streaming={props.streaming} />
          </Show>
          <Show
            when={
              props.showTools !== false && (props.tools ?? current().tools).length > 0
            }
          >
            <ToolActivity tools={props.tools ?? current().tools} root={props.root} />
          </Show>
          <Show
            when={
              current().role === "assistant" &&
              current().text.length === 0 &&
              current().tools.length === 0 &&
              props.streaming()
            }
          >
            <span class="muted">Thinking…</span>
          </Show>
        </article>
        </Show>
      )}
    </Show>
  );
}
