import { For, createEffect, createMemo, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import type { SlashCommandItem } from "../slash";
import { slashSuggestions } from "../slash";

export interface SlashMenuProps {
  readonly items: readonly SlashCommandItem[];
  readonly activeIndex: number;
  readonly onRun: (item: SlashCommandItem) => void;
  readonly onInsert: (item: SlashCommandItem) => void;
  readonly onHover: (index: number) => void;
}

export function SlashMenu(props: SlashMenuProps): JSX.Element {
  return (
    <div class="slash-menu" role="listbox" aria-label="Slash commands">
      <div class="slash-menu-head">
        <span>Commands</span>
        <span class="slash-menu-hint">Enter runs · Tab inserts · Esc closes</span>
      </div>
      <div class="slash-menu-list">
        <For each={props.items}>
          {(item, index) => (
            <button
              class="slash-option"
              classList={{ "is-active": index() === props.activeIndex }}
              type="button"
              role="option"
              aria-selected={index() === props.activeIndex}
              onPointerEnter={() => props.onHover(index())}
              onClick={() => props.onRun(item)}
            >
              <span class="slash-option-name">/{item.name}</span>
              <span class={`slash-option-source is-${item.source}`}>
                {item.source === "app" ? "app" : "project"}
              </span>
              <span class="slash-option-description">{item.description}</span>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

export interface SlashMenuController {
  readonly open: () => boolean;
  readonly items: () => readonly SlashCommandItem[];
  readonly activeIndex: () => number;
  readonly handleKeyDown: (event: KeyboardEvent) => boolean;
  readonly run: (item: SlashCommandItem) => void;
  readonly insert: (item: SlashCommandItem) => void;
  readonly hover: (index: number) => void;
  readonly dismiss: () => void;
}

export interface SlashMenuOptions {
  readonly text: () => string;
  readonly commands: () => readonly SlashCommandItem[];
  readonly onRun: (item: SlashCommandItem) => void;
  readonly onInsert: (item: SlashCommandItem) => void;
}

/**
 * Keyboard and filtering state shared by both composers. Enter runs the
 * highlighted command, Tab inserts it so arguments can be typed, and Escape
 * dismisses the menu without touching the draft.
 */
export function useSlashMenu(options: SlashMenuOptions): SlashMenuController {
  const [index, setIndex] = createSignal(0);
  const [dismissed, setDismissed] = createSignal(false);

  const items = createMemo(() => slashSuggestions(options.text(), options.commands()));
  const activeIndex = createMemo(() => {
    const list = items();
    if (list.length === 0) {
      return 0;
    }
    return Math.min(index(), list.length - 1);
  });
  const open = createMemo(() => !dismissed() && items().length > 0);

  let lastText = options.text();
  createEffect(() => {
    const text = options.text();
    if (text !== lastText) {
      lastText = text;
      setIndex(0);
      setDismissed(false);
    }
  });

  const run = (item: SlashCommandItem): void => {
    setDismissed(true);
    options.onRun(item);
  };

  const insert = (item: SlashCommandItem): void => {
    setDismissed(true);
    options.onInsert(item);
  };

  const hover = (next: number): void => {
    setIndex(next);
  };

  const dismiss = (): void => {
    setDismissed(true);
  };

  const handleKeyDown = (event: KeyboardEvent): boolean => {
    if (!open() || event.isComposing) {
      return false;
    }
    const list = items();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((current) => (current + 1) % list.length);
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((current) => (current - 1 + list.length) % list.length);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return true;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const item = list[activeIndex()];
      if (item !== undefined) {
        insert(item);
      }
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const item = list[activeIndex()];
      if (item !== undefined) {
        run(item);
      }
      return true;
    }
    return false;
  };

  return { open, items, activeIndex, handleKeyDown, run, insert, hover, dismiss };
}
