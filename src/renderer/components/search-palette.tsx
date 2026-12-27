import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from "solid-js";
import type { JSX } from "solid-js";
import { matchesDisabled, trapTabKey } from "../focus";
import { directoryName } from "../format";
import { fileSearchEntry, rankSearchEntries } from "../search";
import type { SearchEntry, SearchGroup, SearchGroupKey } from "../search";
import { SETTINGS_LEDE, SETTINGS_SECTIONS } from "../settings-meta";
import type { SettingsSection } from "../settings-meta";
import type { AppStore } from "../store/app-store";

export interface SearchPaletteProps {
  readonly store: AppStore;
}

interface IndexedItem {
  readonly entry: SearchEntry;
  readonly index: number;
}

interface IndexedGroup {
  readonly key: SearchGroupKey;
  readonly label: string;
  readonly items: readonly IndexedItem[];
}

interface FlatRow {
  readonly key: SearchGroupKey;
  readonly entry: SearchEntry;
  readonly index: number;
}

export function SearchPalette(props: SearchPaletteProps): JSX.Element {
  const store = props.store;
  const [query, setQuery] = createSignal("");
  const [files, setFiles] = createSignal<readonly string[]>([]);
  const [active, setActive] = createSignal(0);
  let panel: HTMLDivElement | undefined;
  let input: HTMLInputElement | undefined;
  let restoreTarget: HTMLElement | null = null;
  let restoreFocus = true;
  let disposed = false;
  let fileTimer: number | undefined;
  let fileRequest = 0;

  onMount(() => {
    restoreTarget =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input?.focus();
  });

  onCleanup(() => {
    disposed = true;
    if (fileTimer !== undefined) {
      window.clearTimeout(fileTimer);
    }
    const target = restoreTarget;
    restoreTarget = null;
    if (
      restoreFocus &&
      target !== null &&
      target !== document.body &&
      target.isConnected &&
      !matchesDisabled(target)
    ) {
      target.focus();
    }
  });

  // Show local groups immediately; file results arrive from the engine shortly
  // after, so typing never waits on the index.
  createEffect(
    on(query, (value) => {
      if (fileTimer !== undefined) {
        window.clearTimeout(fileTimer);
        fileTimer = undefined;
      }
      const request = ++fileRequest;
      if (value.trim().length === 0) {
        setFiles([]);
        return;
      }
      fileTimer = window.setTimeout(() => {
        fileTimer = undefined;
        void store.searchProjectFiles(value).then((paths) => {
          if (!disposed && request === fileRequest) {
            setFiles(paths);
          }
        });
      }, 60);
    }),
  );

  const projectEntries = (): readonly SearchEntry[] =>
    store.recentProjects().map((project) => ({
      id: project.path,
      label: project.name,
      detail: project.path,
    }));

  const sessionEntries = (): readonly SearchEntry[] =>
    store.sessionList().map((item) => ({
      id: item.id,
      label: store.sessionTitle(item),
      detail: directoryName(item.directory),
    }));

  const settingEntries = (): readonly SearchEntry[] =>
    SETTINGS_SECTIONS.map((section) => ({
      id: section.id,
      label: section.label,
      detail: SETTINGS_LEDE[section.id],
    }));

  const groups = createMemo<readonly SearchGroup[]>(() => {
    const search = query();
    const all: readonly SearchGroup[] = [
      {
        key: "projects",
        label: "Projects",
        entries: rankSearchEntries(projectEntries(), search),
      },
      {
        key: "sessions",
        label: "Sessions",
        entries: rankSearchEntries(sessionEntries(), search),
      },
      {
        key: "files",
        label: "Files in current project",
        entries: rankSearchEntries(files().map(fileSearchEntry), search),
      },
      {
        key: "settings",
        label: "Settings",
        entries: rankSearchEntries(settingEntries(), search),
      },
    ];
    return all.filter((group) => group.entries.length > 0);
  });

  const indexedGroups = createMemo<readonly IndexedGroup[]>(() => {
    let index = 0;
    return groups().map((group) => ({
      key: group.key,
      label: group.label,
      items: group.entries.map((entry) => {
        const item = { entry, index };
        index += 1;
        return item;
      }),
    }));
  });

  const rows = createMemo<readonly FlatRow[]>(() =>
    indexedGroups().flatMap((group) =>
      group.items.map((item) => ({ key: group.key, entry: item.entry, index: item.index })),
    ),
  );

  // A new result set always starts at the top, even if the old index was valid.
  createEffect(
    on(
      rows,
      () => {
        setActive(0);
      },
      { defer: true },
    ),
  );

  const activeRowId = (): string | undefined =>
    rows()[active()] === undefined ? undefined : `search-option-${String(active())}`;

  // Keep the keyboard selection visible when a group has more rows than fit.
  createEffect(() => {
    const id = activeRowId();
    if (id !== undefined) {
      document.getElementById(id)?.scrollIntoView({ block: "nearest" });
    }
  });

  const select = (index: number): void => {
    const row = rows()[index];
    if (row === undefined) {
      return;
    }
    restoreFocus = false;
    store.closeSearch();
    switch (row.key) {
      case "projects":
        void store.openSearchProject(row.entry.id);
        return;
      case "sessions": {
        const item = store.sessionList().find((session) => session.id === row.entry.id);
        if (item !== undefined) {
          void store.selectSession(item);
        }
        return;
      }
      case "files":
        void store.openFileInEditor(row.entry.id);
        return;
      case "settings":
        store.openSettings(row.entry.id as SettingsSection);
        return;
    }
  };

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      store.closeSearch();
      return;
    }
    if (event.key === "Tab") {
      trapTabKey(event, panel);
      return;
    }
    if (rows().length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(rows().length - 1, index + 1));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      select(active());
    }
  };

  return (
    <div
      class="modal-scrim search-scrim"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          store.closeSearch();
        }
      }}
    >
      <div
        class="search-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        ref={(element) => {
          panel = element;
        }}
        onKeyDown={handleKeyDown}
      >
        <div class="search-field">
          <span class="search-mark" aria-hidden="true">
            ⌕
          </span>
          <input
            class="search-input"
            type="text"
            placeholder="Search projects, chats, files and settings"
            aria-label="Search projects, chats, files and settings"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-results"
            aria-activedescendant={activeRowId()}
            spellcheck={false}
            ref={(element) => {
              input = element;
            }}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
          <span class="kbd">Esc</span>
        </div>
        <div
          class="search-results"
          id="search-results"
          role="listbox"
          aria-label="Search results"
        >
          <Show
            when={rows().length > 0}
            fallback={
              <p class="search-empty">
                {query().trim().length === 0
                  ? "Start typing to search."
                  : `No matches for “${query().trim()}”.`}
              </p>
            }
          >
            <For each={indexedGroups()}>
              {(group) => (
                <div class="search-group" role="group" aria-label={group.label}>
                  <div class="search-group-head">{group.label}</div>
                  <For each={group.items}>
                    {(item) => (
                      <button
                        id={`search-option-${String(item.index)}`}
                        class={`search-option ${active() === item.index ? "is-active" : ""}`}
                        type="button"
                        role="option"
                        aria-selected={active() === item.index}
                        onMouseEnter={() => setActive(item.index)}
                        onClick={() => select(item.index)}
                      >
                        <span class="search-option-label">{item.entry.label}</span>
                        <Show when={item.entry.detail.length > 0}>
                          <span class="search-option-detail">{item.entry.detail}</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </div>
        <div class="search-foot">
          <span>↑↓ move · Enter open · Esc close</span>
          <span class="mono">{rows().length}</span>
        </div>
      </div>
    </div>
  );
}
