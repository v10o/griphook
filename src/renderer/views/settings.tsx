import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import { formatWhen } from "../format";
import { filterSettingsEntries, highlightMatches } from "../settings-search";
import {
  SETTINGS_ABOUT,
  SETTINGS_ENTRIES,
  SETTINGS_GROUPS,
  SETTINGS_LEDE,
  SETTINGS_SECTIONS,
  settingsSectionLabel,
} from "../settings-meta";
import type { SettingsEntry, SettingsSection } from "../settings-meta";
import type { AppStore } from "../store/app-store";

export interface SettingsViewProps {
  readonly store: AppStore;
}

function Highlighted(props: { readonly text: string; readonly query: string }): JSX.Element {
  return (
    <For each={highlightMatches(props.text, props.query)}>
      {(part) => (
        <Show when={part.match} fallback={part.text}>
          <mark class="settings-mark">{part.text}</mark>
        </Show>
      )}
    </For>
  );
}

function StatusSetting(props: {
  readonly settingId: string;
  readonly name: string;
  readonly description: string;
  readonly state: string;
  readonly flash: string;
}): JSX.Element {
  return (
    <section class="settings-section" data-setting-id={props.settingId}>
      <div class={`settings-card${props.flash}`}>
        <div class="settings-row">
          <div class="settings-row-main">
            <span class="settings-row-name">{props.name}</span>
            <p class="settings-row-desc">{props.description}</p>
          </div>
          <span class="settings-state">{props.state}</span>
        </div>
      </div>
    </section>
  );
}

export function SettingsView(props: SettingsViewProps): JSX.Element {
  const store = props.store;
  const [search, setSearch] = createSignal("");
  const [highlightId, setHighlightId] = createSignal<string | null>(null);
  let limitInput: HTMLInputElement | undefined;
  let codeSizeInput: HTMLInputElement | undefined;
  let highlightTimer: number | undefined;

  onCleanup(() => {
    if (highlightTimer !== undefined) {
      window.clearTimeout(highlightTimer);
    }
  });

  const activeSection = (): (typeof SETTINGS_SECTIONS)[number] | undefined =>
    SETTINGS_SECTIONS.find((item) => item.id === store.settingsSection());
  const fanoutDefaults = () => store.appSettings()?.fanout;
  const searching = (): boolean => search().trim().length > 0;
  const results = createMemo<readonly SettingsEntry[]>(() =>
    filterSettingsEntries(SETTINGS_ENTRIES, search()),
  );
  const matchedSections = createMemo(
    () => new Set(results().map((entry) => entry.section)),
  );
  const filteredGroups = createMemo(() => {
    if (!searching()) {
      return SETTINGS_GROUPS;
    }
    const matched = matchedSections();
    return SETTINGS_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => matched.has(item.id)),
    })).filter((group) => group.items.length > 0);
  });
  const flash = (id: string): string => (highlightId() === id ? " settings-flash" : "");

  function clearSearch(): void {
    setSearch("");
  }

  function selectSection(section: SettingsSection): void {
    setSearch("");
    store.selectSettingsSection(section);
  }

  function openEntry(entry: SettingsEntry): void {
    setSearch("");
    store.selectSettingsSection(entry.section);
    setHighlightId(entry.id);
    if (highlightTimer !== undefined) {
      window.clearTimeout(highlightTimer);
    }
    window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(`[data-setting-id="${entry.id}"]`)
        ?.scrollIntoView({ block: "center" });
    }, 0);
    highlightTimer = window.setTimeout(() => {
      setHighlightId(null);
      highlightTimer = undefined;
    }, 1_800);
  }

  return (
    <main class="settings-page">
      <nav class="settings-nav" aria-label="Settings sections">
        <div class="settings-search">
          <input
            class="settings-search-input"
            type="search"
            placeholder="Search settings"
            aria-label="Search settings"
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                clearSearch();
              }
            }}
          />
        </div>
        <For each={filteredGroups()}>
          {(group) => (
            <div class="settings-group">
              <div class="settings-group-head">{group.label}</div>
              <For each={group.items}>
                {(section) => (
                  <button
                    class={`settings-nav-item ${store.settingsSection() === section.id ? "settings-nav-active" : ""}`}
                    type="button"
                    aria-current={store.settingsSection() === section.id ? "page" : undefined}
                    onClick={() => selectSection(section.id)}
                  >
                    <span class="settings-nav-label">
                      <Highlighted text={section.label} query={search()} />
                    </span>
                  </button>
                )}
              </For>
            </div>
          )}
        </For>
        <Show when={!searching() || matchedSections().has(SETTINGS_ABOUT.id)}>
          <div class="settings-group settings-group-footer">
            <button
              class={`settings-nav-item ${store.settingsSection() === SETTINGS_ABOUT.id ? "settings-nav-active" : ""}`}
              type="button"
              aria-current={
                store.settingsSection() === SETTINGS_ABOUT.id ? "page" : undefined
              }
              onClick={() => selectSection(SETTINGS_ABOUT.id)}
            >
              <span class="settings-nav-label">
                <Highlighted text={SETTINGS_ABOUT.label} query={search()} />
              </span>
            </button>
          </div>
        </Show>
        <Show when={searching() && filteredGroups().length === 0 && !matchedSections().has("about")}>
          <p class="settings-nav-empty">No matching sections</p>
        </Show>
      </nav>

      <div class="settings-scroll">
        <div class="settings-content">
          <h1 class="settings-title">
            {searching() ? "Search settings" : (activeSection()?.label ?? "Settings")}
          </h1>

          <Show when={searching()}>
            <p class="settings-lede">
              {results().length === 1
                ? "1 setting matches"
                : `${String(results().length)} settings match`}{" "}
              “{search().trim()}”.
            </p>
            <Show
              when={results().length > 0}
              fallback={
                <div class="settings-empty">
                  <div class="empty-mark" aria-hidden="true" />
                  <h3>No settings match</h3>
                  <p>Try a section name, a provider, a shortcut or a permission rule.</p>
                </div>
              }
            >
              <div class="settings-results">
                <For each={results()}>
                  {(entry) => (
                    <button
                      class="settings-result"
                      type="button"
                      onClick={() => openEntry(entry)}
                    >
                      <span class="settings-result-main">
                        <span class="settings-result-name">
                          <Highlighted text={entry.label} query={search()} />
                        </span>
                        <span class="settings-result-detail">
                          <Highlighted text={entry.detail} query={search()} />
                        </span>
                      </span>
                      <span class="settings-result-section">
                        <Highlighted
                          text={settingsSectionLabel(entry.section)}
                          query={search()}
                        />
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          <Show when={!searching()}>
            <p class="settings-lede">{SETTINGS_LEDE[store.settingsSection()]}</p>

            <Show when={store.settingsSection() === "general"}>
              <Show when={store.settingsError()}>
                {(message) => (
                  <div class="notice notice-error" role="alert">
                    <p>{message()}</p>
                  </div>
                )}
              </Show>
              <section class="settings-section" data-setting-id="general-default-codebase">
                <div class="settings-section-head">
                  <div>
                    <h2>Default codebase</h2>
                    <p>Opened automatically when a new chat starts outside a project.</p>
                  </div>
                </div>
                <div class={`settings-card${flash("general-default-codebase")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Folder</span>
                      <p class="settings-path mono">
                        {store.appSettings()?.defaultCodebasePath ?? "None"}
                      </p>
                    </div>
                    <button
                      class="button button-small"
                      type="button"
                      disabled={store.settingsBusy()}
                      onClick={() => {
                        void store.chooseDefaultCodebase();
                      }}
                    >
                      Choose folder…
                    </button>
                    <button
                      class="button button-small button-quiet"
                      type="button"
                      disabled={
                        store.settingsBusy() ||
                        (store.appSettings()?.defaultCodebasePath ?? null) === null
                      }
                      onClick={() => {
                        void store.applyDefaultCodebase(null);
                      }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              </section>

              <section class="settings-section" data-setting-id="general-keyboard">
                <div class="settings-section-head">
                  <div>
                    <h2>Keyboard</h2>
                    <p>How the composer and permission prompts respond.</p>
                  </div>
                </div>
                <div class={`settings-card${flash("general-keyboard")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Composer</span>
                      <p class="settings-row-desc">
                        Enter sends or steers. Ctrl/Cmd+Enter queues for after the current
                        step. Shift+Enter inserts a newline.
                      </p>
                    </div>
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Permissions</span>
                      <p class="settings-row-desc">
                        Escape rejects the focused permission dialog.
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "connectors"}>
              <StatusSetting
                settingId="connectors-code-providers"
                name="Code providers"
                description="Connect GitHub, GitLab, Bitbucket and Azure DevOps so agents can read repositories and open pull requests as you. Not available yet."
                state="Not connected"
                flash={flash("connectors-code-providers")}
              />
            </Show>

            <Show when={store.settingsSection() === "limits"}>
              <Show when={store.settingsError()}>
                {(message) => (
                  <div class="notice notice-error" role="alert">
                    <p>{message()}</p>
                  </div>
                )}
              </Show>
              <section class="settings-section" data-setting-id="limits-usage">
                <div class="settings-section-head">
                  <div>
                    <h2>Daily token limit</h2>
                    <p>
                      Sets the meter in the sidebar footer. Griphook counts the input, output
                      and reasoning tokens it sees in chats today.
                    </p>
                  </div>
                </div>
                <div class={`settings-card${flash("limits-usage")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Limit</span>
                      <p class="settings-row-desc">
                        Tokens per day. Clear the field for no limit.
                      </p>
                    </div>
                    <input
                      class="settings-number"
                      type="number"
                      min="1"
                      step="1000"
                      inputMode="numeric"
                      aria-label="Daily token limit"
                      placeholder="No limit"
                      value={store.appSettings()?.dailyTokenLimit ?? ""}
                      ref={(element) => {
                        limitInput = element;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void store.applyDailyTokenLimit(event.currentTarget.value);
                        }
                      }}
                    />
                    <button
                      class="button button-small"
                      type="button"
                      disabled={store.settingsBusy()}
                      onClick={() => {
                        if (limitInput !== undefined) {
                          void store.applyDailyTokenLimit(limitInput.value);
                        }
                      }}
                    >
                      Save
                    </button>
                    <button
                      class="button button-small button-quiet"
                      type="button"
                      disabled={store.settingsBusy()}
                      onClick={() => {
                        if (limitInput !== undefined) {
                          limitInput.value = "";
                        }
                        void store.applyDailyTokenLimit("");
                      }}
                    >
                      Clear
                    </button>
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Usage today</span>
                      <p class="settings-row-desc">{store.usage().detail}</p>
                    </div>
                    <span class="settings-state">{store.usage().label}</span>
                  </div>
                </div>
              </section>
              <section class="settings-section" data-setting-id="limits-account">
                <div class={`settings-card${flash("limits-account")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Account budgets</span>
                      <p class="settings-row-desc">
                        The engine reports no workspace budgets for local-only accounts, so
                        spending limits stay with each provider.
                      </p>
                    </div>
                    <span class="settings-state">Not available</span>
                  </div>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "notifications"}>
              <Show when={store.settingsError()}>
                {(message) => (
                  <div class="notice notice-error" role="alert">
                    <p>{message()}</p>
                  </div>
                )}
              </Show>
              <section class="settings-section" data-setting-id="notifications-projects">
                <div class="settings-section-head">
                  <div>
                    <h2>Project notifications</h2>
                    <p>
                      An OS notification names the project, chat and action when approval is
                      needed and the window is in the background. Clicking it opens that chat.
                      Muting a project only silences the notification; its waiting chats still
                      count in the app and on the badge.
                    </p>
                  </div>
                </div>
                <div class={`settings-card${flash("notifications-projects")}`}>
                  <Show
                    when={store.fanoutProjects().length > 0}
                    fallback={
                      <div class="settings-row">
                        <div class="settings-row-main">
                          <span class="settings-row-name">No open projects</span>
                          <p class="settings-row-desc">
                            Open a codebase to choose its notification state.
                          </p>
                        </div>
                      </div>
                    }
                  >
                    <For each={store.fanoutProjects()}>
                      {(entry) => {
                        const project = entry.project;
                        const muted = (): boolean =>
                          (store.appSettings()?.mutedProjectPaths ?? []).includes(project.path);
                        return (
                          <div class="settings-row">
                            <div class="settings-row-main">
                              <span class="settings-row-name">{project.name}</span>
                              <p class="settings-path mono">{project.path}</p>
                            </div>
                            <button
                              class="settings-switch"
                              classList={{ "is-on": !muted() }}
                              type="button"
                              role="switch"
                              aria-checked={!muted()}
                              aria-label={`Notifications for ${project.name}`}
                              disabled={store.settingsBusy()}
                              onClick={() => {
                                void store.setProjectNotifications(project.path, !muted());
                              }}
                            >
                              <span class="settings-switch-thumb" aria-hidden="true" />
                            </button>
                          </div>
                        );
                      }}
                    </For>
                  </Show>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "appearance"}>
              <Show when={store.settingsError()}>
                {(message) => (
                  <div class="notice notice-error" role="alert">
                    <p>{message()}</p>
                  </div>
                )}
              </Show>
              <section class="settings-section" data-setting-id="appearance-theme">
                <div class="settings-section-head">
                  <div>
                    <h2>Appearance</h2>
                    <p>Changes apply immediately and are remembered for the next launch.</p>
                  </div>
                </div>
                <div class={`settings-card${flash("appearance-theme")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Theme</span>
                      <p class="settings-row-desc">
                        Griphook ships one dark theme. A light or system theme is not built.
                      </p>
                    </div>
                    <span class="settings-state">Dark</span>
                  </div>
                  <div class="settings-row" data-setting-id="appearance-density">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Density</span>
                      <p class="settings-row-desc">Compact trims four pixels from each list row.</p>
                    </div>
                    <div class="settings-segment" role="group" aria-label="Density">
                      <For each={["comfortable", "compact"] as const}>
                        {(value) => {
                          const active = (): boolean =>
                            (store.appSettings()?.density ?? "comfortable") === value;
                          return (
                            <button
                              class="settings-segment-item"
                              classList={{ "is-active": active() }}
                              type="button"
                              aria-pressed={active()}
                              disabled={store.settingsBusy()}
                              onClick={() => {
                                void store.applyAppearance({ density: value });
                              }}
                            >
                              {value === "comfortable" ? "Comfortable" : "Compact"}
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                  <div class="settings-row" data-setting-id="appearance-code-size">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Code font size</span>
                      <p class="settings-row-desc">
                        Applies to code in chats, terminal output and diffs.
                      </p>
                    </div>
                    <input
                      class="settings-number"
                      type="number"
                      min="11"
                      max="16"
                      step="1"
                      inputMode="numeric"
                      aria-label="Code font size in pixels"
                      value={store.appSettings()?.codeFontSize ?? 13}
                      ref={(element) => {
                        codeSizeInput = element;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          const input = event.currentTarget;
                          void store
                            .applyAppearance({ codeFontSize: Number(input.value) })
                            .then(() => {
                              input.value = String(store.appSettings()?.codeFontSize ?? 13);
                            });
                        }
                      }}
                    />
                    <span class="settings-state">px</span>
                    <button
                      class="button button-small"
                      type="button"
                      disabled={store.settingsBusy()}
                      onClick={() => {
                        if (codeSizeInput !== undefined) {
                          const input = codeSizeInput;
                          void store
                            .applyAppearance({ codeFontSize: Number(input.value) })
                            .then(() => {
                              input.value = String(store.appSettings()?.codeFontSize ?? 13);
                            });
                        }
                      }}
                    >
                      Save
                    </button>
                  </div>
                  <div class="settings-row" data-setting-id="appearance-texture">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Reduce background texture</span>
                      <p class="settings-row-desc">Turns off the dot field behind the start screen.</p>
                    </div>
                    <button
                      class="settings-switch"
                      classList={{ "is-on": store.appSettings()?.reduceTexture === true }}
                      type="button"
                      role="switch"
                      aria-checked={store.appSettings()?.reduceTexture === true}
                      aria-label="Reduce background texture"
                      disabled={store.settingsBusy()}
                      onClick={() => {
                        void store.applyAppearance({
                          reduceTexture: store.appSettings()?.reduceTexture !== true,
                        });
                      }}
                    >
                      <span class="settings-switch-thumb" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "history"}>
              <StatusSetting
                settingId="history-last-chat"
                name="Last chat"
                description="The last open chat reopens on launch. Retention and cleanup controls are not built."
                state="Restored"
                flash={flash("history-last-chat")}
              />
            </Show>

            <Show when={store.settingsSection() === "keys"}>
              <section class="settings-section" data-setting-id="keys-provider-keys">
                <div class="settings-section-head">
                  <div>
                    <h2>Provider keys</h2>
                    <p>
                      Add a model provider key, test it with a real call, and remove it when
                      it is no longer needed.
                    </p>
                  </div>
                </div>

                <Show when={store.keysError()}>
                  {(message) => (
                    <div class="notice notice-error" role="alert">
                      <p>{message()}</p>
                    </div>
                  )}
                </Show>

                <Show when={!store.keysLoading()} fallback={<p class="settings-lede">Loading keys…</p>}>
                  <Show
                    when={store.providerKeys().length > 0}
                    fallback={
                      <div class="settings-empty">
                        <div class="empty-mark" aria-hidden="true" />
                        <h3>No provider keys</h3>
                        <p>Add a key below, or adopt the existing engine config.</p>
                      </div>
                    }
                  >
                    <div class="provider-key-list">
                      <For each={store.providerKeys()}>
                        {(key) => (
                          <div class="provider-key-item">
                            <div class="provider-key-row">
                              <div class="provider-key-monogram" aria-hidden="true">
                                {key.providerName.slice(0, 1).toUpperCase()}
                              </div>
                              <div class="provider-key-main">
                                <div class="provider-key-title">
                                  <span class="provider-key-name">{key.providerName}</span>
                                  <span class="settings-state">
                                    {key.source === "config"
                                      ? "From engine config"
                                      : "Added in Griphook"}
                                  </span>
                                </div>
                                <p class="provider-key-meta">
                                  {key.label} · <span class="mono">{key.maskedKey}</span>
                                </p>
                              </div>
                              <span class="provider-key-state">
                                <span
                                  class={`dot ${key.active ? "dot-ok" : "dot-idle"}`}
                                  aria-hidden="true"
                                />
                                {key.active ? "Active" : "Inactive"}
                              </span>
                              <button
                                class="button button-small button-danger"
                                type="button"
                                onClick={() => store.requestRemoveProviderKey(key.id)}
                              >
                                Remove
                              </button>
                            </div>
                            <Show when={store.confirmRemoveKey() === key.id}>
                              <div class="provider-key-confirm">
                                <p>
                                  Remove the {key.providerName} key?{" "}
                                  {store.keyImpact(key.providerID)}
                                </p>
                                <div class="provider-key-confirm-actions">
                                  <button
                                    class="button button-small button-danger"
                                    type="button"
                                    disabled={store.removingKeyID() !== null}
                                    onClick={() => {
                                      void store.removeProviderKey(key.id);
                                    }}
                                  >
                                    {store.removingKeyID() === key.id
                                      ? "Removing…"
                                      : "Remove key"}
                                  </button>
                                  <button
                                    class="button button-small"
                                    type="button"
                                    disabled={store.removingKeyID() !== null}
                                    onClick={() => store.cancelRemoveProviderKey()}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>

                <Show
                  when={store.keyProviders().length > 0}
                  fallback={
                    <p class="hint">
                      No provider accepts a key right now. Use Provider setup… to adopt an
                      existing engine config.
                    </p>
                  }
                >
                  <form
                    class="key-add"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void store.addProviderKey();
                    }}
                  >
                    <div class="key-add-fields">
                      <label class="key-add-label">
                        <span>Provider</span>
                        <select
                          class="key-add-select"
                          aria-label="Key provider"
                          value={store.keyProviderID()}
                          onChange={(event) =>
                            store.selectKeyProvider(event.currentTarget.value)
                          }
                        >
                          <For each={store.keyProviders()}>
                            {(provider) => (
                              <option value={provider.id}>{provider.name}</option>
                            )}
                          </For>
                        </select>
                      </label>
                      <label class="key-add-label key-add-key">
                        <span>API key</span>
                        <input
                          class="key-add-input"
                          type="password"
                          aria-label="API key"
                          autocomplete="off"
                          autocapitalize="off"
                          spellcheck={false}
                          placeholder="Paste key"
                          value={store.newKey()}
                          onInput={(event) => store.setNewKey(event.currentTarget.value)}
                        />
                      </label>
                      <button
                        class="button button-small"
                        type="submit"
                        disabled={
                          store.keyBusy() ||
                          store.newKey().trim().length === 0 ||
                          store.keyProviderID().length === 0
                        }
                      >
                        {store.keyBusy() ? "Testing…" : "Add and test"}
                      </button>
                    </div>
                    <Show when={store.keyResult()}>
                      {(result) => (
                        <p
                          class={`key-result ${result().ok ? "key-result-ok" : "key-result-error"}`}
                          role="status"
                        >
                          {result().detail}
                        </p>
                      )}
                    </Show>
                    <p class="hint">
                      The key goes to the local engine and is tested with a real model call.
                      It is never written to project files.
                    </p>
                  </form>
                </Show>
              </section>

              <section class="settings-section" data-setting-id="keys-opencode-config">
                <div class="settings-section-head">
                  <div>
                    <h2>Engine config</h2>
                    <p>Providers, agents and permission rules are read from this file.</p>
                  </div>
                </div>
                <div class={`settings-card${flash("keys-opencode-config")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Config path</span>
                      <p class="settings-path mono">
                        {store.configPath() ?? "No engine config detected"}
                      </p>
                    </div>
                    <button
                      class={`button button-small${flash("keys-provider-setup")}`}
                      type="button"
                      data-setting-id="keys-provider-setup"
                      onClick={() => {
                        void store.reopenOnboarding();
                      }}
                    >
                      Provider setup…
                    </button>
                  </div>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "profiles"}>
              <section class="settings-section" data-setting-id="profiles-engine-default">
                <div class={`settings-card${flash("profiles-engine-default")}`}>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Engine default</span>
                      <p class="settings-row-desc">
                        Agent and model pickers are populated from engine discovery. Sessions
                        currently use the engine default.
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "cloud"}>
              <StatusSetting
                settingId="cloud-environments"
                name="Cloud environments"
                description="Sessions run on this machine. Cloud runtimes are not available yet."
                state="Local machine"
                flash={flash("cloud-environments")}
              />
            </Show>

            <Show when={store.settingsSection() === "secrets"}>
              <StatusSetting
                settingId="secrets-shared"
                name="Shared secrets"
                description="Credentials for cloud environments. No secret store is connected."
                state="None"
                flash={flash("secrets-shared")}
              />
            </Show>

            <Show when={store.settingsSection() === "fanout"}>
              <Show when={store.settingsError()}>
                {(message) => (
                  <div class="notice notice-error" role="alert">
                    <p>{message()}</p>
                  </div>
                )}
              </Show>
              <section
                class={`settings-section${flash("fanout-defaults")}`}
                data-setting-id="fanout-defaults"
              >
                <div class="settings-section-head">
                  <div>
                    <h2>Fanout defaults</h2>
                    <p>Used when a new fanout is created. Running fanouts keep their settings.</p>
                  </div>
                </div>
                <div class="settings-card">
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Lead model</span>
                      <p class="settings-row-desc">Model for the planning lead. Engine default when unset.</p>
                    </div>
                    <select
                      class="fanout-select"
                      aria-label="Lead model"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.leadModel ?? ""}
                      onChange={(event) =>
                        void store.applyFanoutDefaults({
                          leadModel:
                            event.currentTarget.value.length === 0
                              ? null
                              : event.currentTarget.value,
                        })
                      }
                    >
                      <option value="">Engine default</option>
                      <For each={store.models()}>
                        {(model) => (
                          <option
                            value={`${model.providerID}/${model.id}`}
                            disabled={!model.enabled}
                          >
                            {model.name}
                          </option>
                        )}
                      </For>
                    </select>
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Sub-agent model</span>
                      <p class="settings-row-desc">Default for tasks that do not name a model.</p>
                    </div>
                    <select
                      class="fanout-select"
                      aria-label="Sub-agent model"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.subagentModel ?? ""}
                      onChange={(event) =>
                        void store.applyFanoutDefaults({
                          subagentModel:
                            event.currentTarget.value.length === 0
                              ? null
                              : event.currentTarget.value,
                        })
                      }
                    >
                      <option value="">Engine default</option>
                      <For each={store.models()}>
                        {(model) => (
                          <option
                            value={`${model.providerID}/${model.id}`}
                            disabled={!model.enabled}
                          >
                            {model.name}
                          </option>
                        )}
                      </For>
                    </select>
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Maximum parallel agents</span>
                      <p class="settings-row-desc">Between 1 and 8 sub-agents may run at once.</p>
                    </div>
                    <select
                      class="fanout-select"
                      aria-label="Maximum parallel agents"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.maxParallel ?? 3}
                      onChange={(event) =>
                        void store.applyFanoutDefaults({
                          maxParallel: Number(event.currentTarget.value),
                        })
                      }
                    >
                      <For each={[1, 2, 3, 4, 5, 6, 7, 8]}>
                        {(value) => <option value={value}>{value}</option>}
                      </For>
                    </select>
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Default sub-agent autonomy</span>
                      <p class="settings-row-desc">
                        Low asks for every edit; medium allows scoped edits; high allows edits in
                        the worktree. Shell approvals always come to you.
                      </p>
                    </div>
                    <select
                      class="fanout-select"
                      aria-label="Default sub-agent autonomy"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.autonomy ?? "medium"}
                      onChange={(event) =>
                        void store.applyFanoutDefaults({
                          autonomy: event.currentTarget.value as
                            | "low"
                            | "medium"
                            | "high",
                        })
                      }
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Token budget</span>
                      <p class="settings-row-desc">
                        Blank means unlimited. At 80% the lead warns; at 100% the fanout pauses.
                      </p>
                    </div>
                    <input
                      class="settings-number"
                      type="number"
                      min="1"
                      placeholder="Unlimited"
                      aria-label="Default token budget"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.budgetTokens ?? ""}
                      onChange={(event) =>
                        void store.applyFanoutDefaults({
                          budgetTokens:
                            event.currentTarget.value.trim().length === 0
                              ? null
                              : Number(event.currentTarget.value),
                        })
                      }
                    />
                  </div>
                  <div class="settings-row">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Worktree folder</span>
                      <p class="settings-row-desc">
                        Relative to the project. The engine still validates the path.
                      </p>
                    </div>
                    <input
                      class="settings-path-input mono"
                      type="text"
                      aria-label="Fanout worktree folder"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.worktreePath ?? ".lathe/wt"}
                      onChange={(event) => {
                        const value = event.currentTarget.value.trim();
                        if (value.length > 0) {
                          void store.applyFanoutDefaults({ worktreePath: value });
                        }
                      }}
                    />
                  </div>
                  <div class="settings-row" data-setting-id="fanout-integration">
                    <div class="settings-row-main">
                      <span class="settings-row-name">Integration retention</span>
                      <p class="settings-row-desc">
                        Days to keep fo/integration after a merge. Zero deletes it immediately.
                      </p>
                    </div>
                    <input
                      class="settings-number"
                      type="number"
                      min="0"
                      max="365"
                      aria-label="Integration retention days"
                      disabled={store.settingsBusy()}
                      value={fanoutDefaults()?.integrationRetentionDays ?? 7}
                      onChange={(event) =>
                        void store.applyFanoutDefaults({
                          integrationRetentionDays: Number(event.currentTarget.value),
                        })
                      }
                    />
                  </div>
                </div>
                <p class="settings-note">
                  Project overrides, the escalation list and .lathe/fanout.yml are not built yet.
                </p>
              </section>
            </Show>

            <Show when={store.settingsSection() === "worktrees"}>
              <StatusSetting
                settingId="worktrees-folders"
                name="Worktree folders"
                description="Create worktrees with Run in a worktree on the home composer. They appear in each chat's Environment panel; cleanup from Settings is not built."
                state="From composer"
                flash={flash("worktrees-folders")}
              />
            </Show>

            <Show when={store.settingsSection() === "permissions"}>
              <section
                class={`settings-section${flash("permissions-saved-rules")}`}
                data-setting-id="permissions-saved-rules"
              >
                <Show when={store.permissionsError()}>
                  {(message) => (
                    <div class="notice notice-error" role="alert">
                      <p>{message()}</p>
                    </div>
                  )}
                </Show>
                <Show
                  when={!store.permissionsLoading()}
                  fallback={<p class="settings-lede">Loading permissions…</p>}
                >
                  <Show
                    when={store.permissions().length > 0}
                    fallback={
                      <div class="settings-empty">
                        <div class="empty-mark" aria-hidden="true" />
                        <h3>No saved permissions</h3>
                        <p>Approve a request with Always to add a rule here.</p>
                      </div>
                    }
                  >
                    <Show
                      when={store.visiblePermissions().length > 0}
                      fallback={
                        <div class="settings-empty">
                          <div class="empty-mark" aria-hidden="true" />
                          <h3>No rules for this project</h3>
                          <p>The rules you saved elsewhere are hidden by the project filter.</p>
                        </div>
                      }
                    >
                      <div class="permission-list">
                        <div class="permission-list-head" aria-hidden="true">
                          <span>Pattern</span>
                          <span>Scope</span>
                          <span>Source</span>
                          <span>Granted</span>
                          <span />
                        </div>
                        <For each={store.visiblePermissions()}>
                          {(rule) => (
                            <div class="permission-row">
                              <div class="permission-rule">
                                <code>{rule.action}</code>
                                <span class="mono">{rule.resource}</span>
                              </div>
                              <span class="permission-project">
                                {store.permissionScope(rule)}
                              </span>
                              <span class="permission-source">
                                {store.permissionSource(rule)}
                              </span>
                              <span class="permission-time">
                                {formatWhen(rule.createdAt)}
                              </span>
                              <button
                                class="button button-small"
                                type="button"
                                disabled={store.revokingId() !== null || store.revokingAll()}
                                onClick={() => {
                                  void store.revokePermission(rule.id);
                                }}
                              >
                                {store.revokingId() === rule.id ? "Revoking…" : "Revoke"}
                              </button>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </Show>
                </Show>
                <div class="settings-actions">
                  <button
                    class={`button button-small button-quiet${flash("permissions-project-filter")}`}
                    type="button"
                    data-setting-id="permissions-project-filter"
                    aria-pressed={store.permissionsProjectOnly()}
                    disabled={store.permissionsLoading()}
                    onClick={() => store.togglePermissionsProjectFilter()}
                  >
                    This project only
                  </button>
                  <span class="spacer" />
                  <Show
                    when={store.confirmRevokeAll()}
                    fallback={
                      <button
                        class={`button button-small button-danger${flash("permissions-revoke-all")}`}
                        type="button"
                        data-setting-id="permissions-revoke-all"
                        disabled={
                          store.permissionsLoading() ||
                          store.visiblePermissions().length === 0 ||
                          store.revokingAll()
                        }
                        onClick={() => store.setConfirmRevokeAll(true)}
                      >
                        Revoke all
                      </button>
                    }
                  >
                    <span class="settings-confirm">
                      Revoke all {store.visiblePermissions().length} rule
                      {store.visiblePermissions().length === 1 ? "" : "s"}?
                    </span>
                    <button
                      class="button button-small button-quiet"
                      type="button"
                      onClick={() => store.setConfirmRevokeAll(false)}
                    >
                      Cancel
                    </button>
                    <button
                      class="button button-small button-danger"
                      type="button"
                      disabled={store.revokingAll()}
                      onClick={() => {
                        void store.revokeAllPermissions();
                      }}
                    >
                      {store.revokingAll() ? "Revoking…" : "Revoke all"}
                    </button>
                  </Show>
                  <button
                    class="button button-small button-quiet"
                    type="button"
                    disabled={store.permissionsLoading() || store.revokingAll()}
                    onClick={() => {
                      void store.loadSavedPermissions();
                    }}
                  >
                    Refresh
                  </button>
                </div>
              </section>
            </Show>

            <Show when={store.settingsSection() === "billing"}>
              <StatusSetting
                settingId="billing-invoices"
                name="Billing"
                description="Local builds use your own provider keys. Hosted billing is not applicable."
                state="Not applicable"
                flash={flash("billing-invoices")}
              />
            </Show>

            <Show when={store.settingsSection() === "about"}>
              <section class="settings-section">
                <div class="settings-card settings-about">
                  <div
                    class={`settings-row${flash("about-version")}`}
                    data-setting-id="about-version"
                  >
                    <div class="settings-row-main">
                      <span class="settings-row-name">Griphook</span>
                      <p class="settings-row-desc">
                        {store.systemInfo()?.appVersion ?? "unknown"}
                      </p>
                    </div>
                  </div>
                  <div
                    class={`settings-row${flash("about-engine")}`}
                    data-setting-id="about-engine"
                  >
                    <div class="settings-row-main">
                      <span class="settings-row-name">Engine</span>
                      <p class="settings-row-desc">
                        Engine core {store.systemInfo()?.engineVersion ?? "unknown"} · MIT-licensed
                        upstream
                      </p>
                    </div>
                  </div>
                  <div
                    class={`settings-row${flash("about-runtime")}`}
                    data-setting-id="about-runtime"
                  >
                    <div class="settings-row-main">
                      <span class="settings-row-name">Runtime</span>
                      <p class="settings-row-desc">
                        Electron {store.systemInfo()?.electronVersion ?? "unknown"} ·{" "}
                        {store.systemInfo()?.platform ?? "unknown"}
                      </p>
                    </div>
                  </div>
                  <div
                    class={`settings-row${flash("about-license")}`}
                    data-setting-id="about-license"
                  >
                    <div class="settings-row-main">
                      <span class="settings-row-name">License</span>
                      <p class="settings-row-desc">
                        Upstream MIT text ships in NOTICE and the licenses folder.
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            </Show>
          </Show>
        </div>
      </div>
    </main>
  );
}
