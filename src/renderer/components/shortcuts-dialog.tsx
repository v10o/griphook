import { For, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import { matchesDisabled, trapTabKey } from "../focus";
import type { SlashCommandItem } from "../slash";

export interface ShortcutsDialogProps {
  readonly onClose: () => void;
  readonly commands: readonly SlashCommandItem[];
}

const SHORTCUTS: readonly { readonly keys: string; readonly action: string }[] = [
  { keys: "Enter", action: "Send a prompt, or steer while a turn is running" },
  { keys: "Shift+Enter", action: "Insert a newline" },
  { keys: "Escape", action: "Reject the permission dialog or skip a question" },
  { keys: "Ctrl/Cmd+K", action: "Search projects, chats, files and settings" },
  { keys: "Ctrl/Cmd+N", action: "New session" },
  { keys: "Ctrl/Cmd+O", action: "Open a codebase" },
  { keys: "Ctrl/Cmd+,", action: "Open settings" },
  { keys: "Ctrl/Cmd+B", action: "Toggle the sidebar" },
  { keys: "Ctrl/Cmd+Shift+E", action: "Toggle the environment panel" },
  { keys: "Alt+Left / Alt+Right", action: "Back / forward through screens and sessions" },
  { keys: "Ctrl/Cmd+/", action: "Keyboard shortcuts" },
];

export function ShortcutsDialog(props: ShortcutsDialogProps): JSX.Element {
  let panel: HTMLDivElement | undefined;
  let closeButton: HTMLButtonElement | undefined;
  let restoreTarget: HTMLElement | null = null;

  onMount(() => {
    restoreTarget =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton?.focus();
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
    }
  });

  return (
    <div
      class="modal-scrim"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          props.onClose();
        }
      }}
    >
      <div
        class="permission-modal shortcuts-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        ref={(element) => {
          panel = element;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onClose();
            return;
          }
          if (event.key === "Tab") {
            trapTabKey(event, panel);
          }
        }}
      >
        <div class="permission-modal-head">
          <div class="permission-eyebrow">
            <span class="dot dot-ok" aria-hidden="true" />
            Reference
          </div>
          <h2 id="shortcuts-title">Keyboard shortcuts &amp; commands</h2>
          <p>Every action also lives in the app menu. Type / in a composer for commands.</p>
        </div>
        <div class="shortcuts-scroll">
          <table class="shortcut-table">
            <tbody>
              <For each={SHORTCUTS}>
                {(shortcut) => (
                  <tr>
                    <td>
                      <span class="kbd">{shortcut.keys}</span>
                    </td>
                    <td>{shortcut.action}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
          <h2 class="shortcuts-subtitle">Slash commands</h2>
          <p class="shortcuts-note">
            Enter runs the highlighted command; Tab inserts it; Esc closes the menu.
          </p>
          <table class="shortcut-table">
            <tbody>
              <For each={props.commands}>
                {(command) => (
                  <tr>
                    <td>
                      <span class="kbd">/{command.name}</span>
                    </td>
                    <td>
                      {command.description}
                      <span class="slash-source">
                        {command.source === "engine" ? "Project" : "App"}
                      </span>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
        <div class="permission-modal-foot">
          <span class="spacer" />
          <button
            class="button button-small button-primary"
            type="button"
            ref={(element) => {
              closeButton = element;
            }}
            onClick={() => props.onClose()}
          >
            Close <span class="kbd">Esc</span>
          </button>
        </div>
      </div>
    </div>
  );
}
