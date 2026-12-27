import { For, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { OnboardingProvider } from "../../shared/onboarding-types";
import { Header } from "../components/header";
import type { AppStore } from "../store/app-store";

export interface OnboardingViewProps {
  readonly store: AppStore;
}

export function OnboardingView(props: OnboardingViewProps): JSX.Element {
  const store = props.store;
  const provider = (): OnboardingProvider | null => store.selectedProvider();
  const keyDisabled = (): boolean => store.adoptedConfig() || provider()?.integrationID === null;

  return (
    <div class="app-shell onboarding-shell">
      <Header store={store} />
      <main class="onboarding">
        <section class="onboarding-card" aria-labelledby="onboarding-title">
          <p class="eyebrow">First run</p>
          <h1 id="onboarding-title">Welcome to Griphook.</h1>
          <p class="lede">
            A quiet place to work on code with an agent. Everything stays on this machine;
            only the context you send goes to the model provider you choose.
          </p>

          <ol class="onboarding-steps" aria-label="Setup progress">
            <li aria-current="step">
              <span class="step-number">1</span>Provider
            </li>
            <li>
              <span class="step-number">2</span>Open a codebase
            </li>
          </ol>

          <Show when={store.onboardingError()}>
            {(message) => (
              <div class="notice notice-error onboarding-notice" role="alert">
                <p>{message()}</p>
              </div>
            )}
          </Show>

          <div class="onboarding-form">
            <div class="field">
              <label class="label" for="onboarding-provider">
                Model provider
              </label>
              <select
                id="onboarding-provider"
                class="onboarding-select"
                value={store.providerID()}
                onChange={(event) => {
                  store.setProviderID(event.currentTarget.value);
                }}
              >
                <For each={store.providers()}>
                  {(item) => <option value={item.id}>{item.name}</option>}
                </For>
              </select>
            </div>

            <Show when={store.configPath()}>
              {(path) => (
                <div class="adopt-callout">
                  <div>
                    <strong>Existing engine config found</strong>
                    <p class="mono">{path()}</p>
                    <p>
                      Adopt its providers, agents, and permission rules as they are. Nothing in
                      the file is changed.
                    </p>
                  </div>
                  <button
                    class="button button-small"
                    type="button"
                    disabled={store.adoptedConfig()}
                    onClick={() => store.adoptConfig()}
                  >
                    {store.adoptedConfig() ? "Adopted" : "Adopt config"}
                  </button>
                </div>
              )}
            </Show>

            <div class="field">
              <label class="label" for="onboarding-key">
                API key
              </label>
              <input
                id="onboarding-key"
                class="onboarding-input mono"
                type="password"
                autocapitalize="off"
                autocomplete="off"
                spellcheck={false}
                value={store.apiKey()}
                disabled={keyDisabled()}
                placeholder={
                  provider()?.integrationID === null ? "No key required" : "Paste key"
                }
                onInput={(event) => {
                  store.setApiKey(event.currentTarget.value);
                }}
              />
              <span class="hint">
                {store.adoptedConfig()
                  ? "Using the existing engine config."
                  : "Stored by the engine; never written to project files."}
              </span>
            </div>

            <div class="onboarding-test">
              <button
                class="button"
                type="button"
                disabled={
                  store.onboardingBusy() || store.adoptedConfig() || provider() === null
                }
                onClick={() => {
                  void store.testOnboardingConnection();
                }}
              >
                {store.connectionState() === "testing" ? "Testing…" : "Test connection"}
              </button>
              <Show when={store.connectionState() === "ok"}>
                <p class="onboarding-status onboarding-status-ok" role="status">
                  <span class="dot dot-ok" aria-hidden="true" />
                  <b>Connected.</b> {store.connectionDetail()}
                </p>
              </Show>
              <Show when={store.connectionState() === "error"}>
                <p class="onboarding-status onboarding-status-error" role="status">
                  <span class="dot dot-error" aria-hidden="true" />
                  {store.connectionDetail() || "Connection failed."}
                </p>
              </Show>
            </div>
          </div>

          <div class="onboarding-foot">
            <button
              class="button button-quiet"
              type="button"
              disabled={store.onboardingBusy()}
              onClick={() => {
                void store.skipOnboarding();
              }}
            >
              Skip for now
            </button>
            <button
              class="button button-primary"
              type="button"
              disabled={
                store.onboardingBusy() ||
                (!store.adoptedConfig() && store.connectionState() !== "ok")
              }
              onClick={() => {
                void store.completeOnboarding();
              }}
            >
              Continue
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
