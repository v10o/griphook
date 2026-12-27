import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { AppStore } from "../store/app-store";
import { HookMark } from "./hook-mark";

type MenuId = "file" | "edit" | "view" | "window" | "help";

interface MenuItemEntry {
  readonly kind: "item";
  readonly label: string;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly run: () => void;
}

interface MenuSeparatorEntry {
  readonly kind: "separator";
}

type MenuEntry = MenuItemEntry | MenuSeparatorEntry;

interface MenuDefinition {
  readonly id: MenuId;
  readonly label: string;
  readonly items: readonly MenuEntry[];
}

export interface HeaderProps {
  readonly store: AppStore;
}

function triggerFor(id: MenuId): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(
    `.menu-bar-item[data-menu="${id}"] .menu-trigger`,
  );
}

/**
 * The custom titlebar: history arrows, the environment-panel toggle, the
 * Update ready placeholder, the in-window application menu and window
 * controls. The header itself is a drag region; every control opts out.
 */
export function Header(props: HeaderProps): JSX.Element {
  const store = props.store;
  const [openMenu, setOpenMenu] = createSignal<MenuId | null>(null);

  const isMac = (): boolean => store.systemInfo()?.platform === "darwin";
  const modifier = (): string => (isMac() ? "⌘" : "Ctrl");

  function closeMenu(): void {
    const current = openMenu();
    setOpenMenu(null);
    if (current !== null) {
      triggerFor(current)?.focus();
    }
  }

  function open(id: MenuId): void {
    setOpenMenu(id);
    queueMicrotask(() => {
      const dropdown = document.querySelector<HTMLElement>(
        `.menu-bar-item[data-menu="${id}"] .menu-dropdown`,
      );
      dropdown?.querySelector<HTMLButtonElement>(".menu-item:not(:disabled)")?.focus();
    });
  }

  function runItem(entry: MenuItemEntry): void {
    setOpenMenu(null);
    entry.run();
  }

  function menus(): readonly MenuDefinition[] {
    const key = modifier();
    return [
      {
        id: "file",
        label: "File",
        items: [
          {
            kind: "item",
            label: "Search…",
            shortcut: `${key} K`,
            run: () => store.runCommand("search"),
          },
          {
            kind: "item",
            label: "New Session",
            shortcut: `${key} N`,
            run: () => store.runCommand("new-session"),
          },
          {
            kind: "item",
            label: "Open Codebase…",
            shortcut: `${key} O`,
            run: () => store.runCommand("open-codebase"),
          },
          { kind: "separator" },
          {
            kind: "item",
            label: "Settings…",
            shortcut: `${key} ,`,
            run: () => store.runCommand("open-settings"),
          },
          { kind: "separator" },
          {
            kind: "item",
            label: "Quit",
            shortcut: `${key} Q`,
            run: () => store.quitApp(),
          },
        ],
      },
      {
        id: "edit",
        label: "Edit",
        items: [
          {
            kind: "item",
            label: "Undo",
            shortcut: `${key} Z`,
            run: () => store.edit("undo"),
          },
          {
            kind: "item",
            label: "Redo",
            shortcut: `${key} Shift Z`,
            run: () => store.edit("redo"),
          },
          { kind: "separator" },
          {
            kind: "item",
            label: "Cut",
            shortcut: `${key} X`,
            run: () => store.edit("cut"),
          },
          {
            kind: "item",
            label: "Copy",
            shortcut: `${key} C`,
            run: () => store.edit("copy"),
          },
          {
            kind: "item",
            label: "Paste",
            shortcut: `${key} V`,
            run: () => store.edit("paste"),
          },
          {
            kind: "item",
            label: "Select All",
            shortcut: `${key} A`,
            run: () => store.edit("select-all"),
          },
        ],
      },
      {
        id: "view",
        label: "View",
        items: [
          {
            kind: "item",
            label: "Back",
            shortcut: "Alt ←",
            disabled: !store.canGoBack(),
            run: () => store.runCommand("back"),
          },
          {
            kind: "item",
            label: "Forward",
            shortcut: "Alt →",
            disabled: !store.canGoForward(),
            run: () => store.runCommand("forward"),
          },
          { kind: "separator" },
          {
            kind: "item",
            label: "Home",
            run: () => store.goHome(),
          },
          {
            kind: "item",
            label: "Toggle Sidebar",
            shortcut: `${key} B`,
            run: () => store.runCommand("toggle-rail"),
          },
          {
            kind: "item",
            label: store.panelOpen()
              ? "Hide Environment Panel"
              : "Show Environment Panel",
            shortcut: `${key} Shift E`,
            run: () => store.runCommand("toggle-panel"),
          },
          { kind: "separator" },
          {
            kind: "item",
            label: "Keyboard Shortcuts",
            shortcut: `${key} /`,
            run: () => store.runCommand("show-shortcuts"),
          },
        ],
      },
      {
        id: "window",
        label: "Window",
        items: [
          {
            kind: "item",
            label: "Minimize",
            run: () => store.minimizeWindow(),
          },
          {
            kind: "item",
            label: "Close",
            run: () => store.closeWindow(),
          },
        ],
      },
      {
        id: "help",
        label: "Help",
        items: [
          {
            kind: "item",
            label: "Keyboard Shortcuts",
            shortcut: `${key} /`,
            run: () => store.runCommand("show-shortcuts"),
          },
          { kind: "separator" },
          {
            kind: "item",
            label: "About Griphook",
            run: () => store.openSettings("about"),
          },
        ],
      },
    ];
  }

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && openMenu() !== null) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (openMenu() === null) {
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest(".menu-bar") !== null) {
        return;
      }
      setOpenMenu(null);
    };
    const onBlur = (): void => {
      setOpenMenu(null);
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    onCleanup(() => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    });
  });

  return (
    <header class={`app-header ${isMac() ? "is-mac" : ""}`}>
      <div class="header-brand" aria-label="Griphook">
        <HookMark size={18} />
        <span class="header-brand-word">Griphook</span>
      </div>

      <div class="header-nav" role="group" aria-label="Navigation">
        <button
          class="icon-button"
          type="button"
          title="Back"
          aria-label="Back"
          disabled={!store.canGoBack()}
          onClick={() => store.runCommand("back")}
        >
          ←
        </button>
        <button
          class="icon-button"
          type="button"
          title="Forward"
          aria-label="Forward"
          disabled={!store.canGoForward()}
          onClick={() => store.runCommand("forward")}
        >
          →
        </button>
        <button
          class="icon-button"
          type="button"
          title={store.railOpen() ? "Hide sidebar" : "Show sidebar"}
          aria-label="Toggle sidebar"
          aria-pressed={store.railOpen()}
          classList={{ "is-on": store.railOpen() }}
          onClick={() => store.runCommand("toggle-rail")}
        >
          <span class="icon-rail" aria-hidden="true" />
        </button>
      </div>

      <div class="menu-bar" role="menubar" aria-label="Application menu">
        <For each={menus()}>
          {(menu) => (
            <div
              class="menu-bar-item"
              data-menu={menu.id}
              onPointerEnter={() => {
                if (openMenu() !== null) {
                  setOpenMenu(menu.id);
                }
              }}
            >
              <button
                class={`menu-trigger ${openMenu() === menu.id ? "is-open" : ""}`}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openMenu() === menu.id}
                onClick={() => {
                  if (openMenu() === menu.id) {
                    setOpenMenu(null);
                  } else {
                    open(menu.id);
                  }
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "ArrowDown" ||
                    event.key === "Enter" ||
                    event.key === " "
                  ) {
                    event.preventDefault();
                    open(menu.id);
                  }
                }}
              >
                {menu.label}
              </button>
              <Show when={openMenu() === menu.id}>
                <div class="menu-dropdown" role="menu" aria-label={menu.label}>
                  <For each={menu.items}>
                    {(entry) =>
                      entry.kind === "separator" ? (
                        <div class="menu-separator" role="separator" />
                      ) : (
                        <button
                          class="menu-item"
                          type="button"
                          role="menuitem"
                          disabled={entry.disabled === true}
                          onClick={() => runItem(entry)}
                          onKeyDown={(event) => {
                            if (
                              event.key !== "ArrowDown" &&
                              event.key !== "ArrowUp"
                            ) {
                              return;
                            }
                            event.preventDefault();
                            const dropdown = event.currentTarget.closest(
                              ".menu-dropdown",
                            );
                            if (dropdown === null) {
                              return;
                            }
                            const items = [
                              ...dropdown.querySelectorAll<HTMLButtonElement>(
                                ".menu-item:not(:disabled)",
                              ),
                            ];
                            const index = items.indexOf(event.currentTarget);
                            const delta = event.key === "ArrowDown" ? 1 : -1;
                            items[(index + delta + items.length) % items.length]?.focus();
                          }}
                        >
                          <span class="menu-item-label">{entry.label}</span>
                          <Show when={entry.shortcut}>
                            {(shortcut) => (
                              <span class="menu-item-shortcut">{shortcut()}</span>
                            )}
                          </Show>
                        </button>
                      )
                    }
                  </For>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>

      <Show when={store.showSettings()}>
        <button
          class="button button-small button-quiet settings-back"
          type="button"
          onClick={() => store.setShowSettings(false)}
        >
          ← Back to app
        </button>
      </Show>

      <span class="spacer" />

      <Show when={!isMac()}>
        <div class="window-controls">
          <button
            class="window-control"
            type="button"
            title="Minimize"
            aria-label="Minimize"
            onClick={() => store.minimizeWindow()}
          >
            −
          </button>
          <button
            class="window-control window-close"
            type="button"
            title="Close"
            aria-label="Close"
            onClick={() => store.closeWindow()}
          >
            ×
          </button>
        </div>
      </Show>
    </header>
  );
}
