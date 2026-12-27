import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import type { EngineModel } from "../../shared/engine-types";
import { AUTONOMY_LEVELS, AUTONOMY_PRESETS, autonomyPreset } from "../autonomy";
import type { AutonomyLevel } from "../autonomy";
import { AUTOMATIC_MODEL } from "../auto-model";
import type { ModelRole } from "../auto-model";

export interface SessionControlsProps {
  readonly autonomy: AutonomyLevel;
  readonly modelLabel: string;
  readonly currentModel: string | null;
  readonly models: readonly EngineModel[];
  readonly modelsLoading: boolean;
  readonly modelsError: string | null;
  readonly onModelsOpen: () => void;
  readonly onAutonomy: (level: AutonomyLevel) => void;
  readonly onModel: (reference: string) => void;
  /** The models automatic mode uses for light and for strong work. */
  readonly autoLight: string | null;
  readonly autoStrong: string | null;
  /** Workload and model of the chat's last automatic turn, when it had one. */
  readonly autoLastTurn: string | null;
  readonly onAutoModel: (role: ModelRole, reference: string) => void;
  readonly onAddKey: () => void;
  readonly onReviewPermissions?: () => void;
  /** Monotonically increasing request from /models or /model. */
  readonly modelMenuNonce?: number;
}

interface AutoModelSelectProps {
  readonly role: ModelRole;
  readonly hint: string;
  readonly selected: string | null;
  readonly models: readonly EngineModel[];
  readonly onPick: (role: ModelRole, reference: string) => void;
}

/** One of the two model slots automatic mode switches between. */
function AutoModelSelect(props: AutoModelSelectProps): JSX.Element {
  return (
    <label class="control-auto-slot">
      <span class="control-auto-label">
        {props.role === "light" ? "Light" : "Strong"} <span>{props.hint}</span>
      </span>
      <select
        class="control-auto-select"
        value={props.selected ?? ""}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value.length > 0) {
            props.onPick(props.role, value);
          }
        }}
      >
        <option value="">{props.selected === null ? "Not set" : "Model no longer available"}</option>
        <For each={props.models.filter((model) => model.enabled)}>
          {(model) => (
            <option value={`${model.providerID}/${model.id}`}>{model.name}</option>
          )}
        </For>
      </select>
    </label>
  );
}

/**
 * Autonomy and model pickers shared by the home composer and the session
 * composer. Autonomy is a permission preset because the engine has no level of
 * its own; the model list comes from `model.list` for the open codebase.
 */
export function SessionControls(props: SessionControlsProps): JSX.Element {
  const [autonomyOpen, setAutonomyOpen] = createSignal(false);
  const [modelOpen, setModelOpen] = createSignal(false);
  let root: HTMLDivElement | undefined;

  // A pointer outside the pickers dismisses whichever menu is open.
  createEffect(() => {
    if (!autonomyOpen() && !modelOpen()) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (root !== undefined && target instanceof Node && root.contains(target)) {
        return;
      }
      setAutonomyOpen(false);
      setModelOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    });
  });

  let lastModelMenuNonce = props.modelMenuNonce ?? 0;
  createEffect(() => {
    const nonce = props.modelMenuNonce ?? 0;
    if (nonce > lastModelMenuNonce) {
      lastModelMenuNonce = nonce;
      setAutonomyOpen(false);
      setModelOpen(true);
    }
  });

  const levelIndex = (): number => AUTONOMY_LEVELS.indexOf(props.autonomy);

  const bars = (level: AutonomyLevel): JSX.Element => (
    <span class="autonomy-bars" aria-hidden="true">
      <For each={AUTONOMY_LEVELS}>
        {(_entry, index) => (
          <span
            class="autonomy-bar"
            classList={{ "is-on": index() <= AUTONOMY_LEVELS.indexOf(level) }}
          />
        )}
      </For>
    </span>
  );

  const close = (): void => {
    setAutonomyOpen(false);
    setModelOpen(false);
  };

  return (
    <div
      class="session-controls"
      ref={(element) => {
        root = element;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <Show when={autonomyOpen() || modelOpen()}>
        <div class="control-scrim" aria-hidden="true" onClick={close} />
      </Show>

      <div class="control">
        <button
          class="control-chip"
          type="button"
          aria-haspopup="true"
          aria-expanded={autonomyOpen()}
          title={autonomyPreset(props.autonomy).description}
          onClick={() => {
            setModelOpen(false);
            setAutonomyOpen((open) => !open);
          }}
        >
          {bars(props.autonomy)}
          <span>Autonomy: {autonomyPreset(props.autonomy).label}</span>
        </button>
        <Show when={autonomyOpen()}>
          <div class="control-menu" role="group" aria-label="Autonomy">
            <For each={AUTONOMY_LEVELS}>
              {(level) => (
                <button
                  class="control-option"
                  classList={{ "is-on": levelIndex() === AUTONOMY_LEVELS.indexOf(level) }}
                  type="button"
                  aria-pressed={props.autonomy === level}
                  onClick={() => {
                    props.onAutonomy(level);
                    setAutonomyOpen(false);
                  }}
                >
                  {bars(level)}
                  <span class="control-option-body">
                    <span class="control-option-label">{AUTONOMY_PRESETS[level].label}</span>
                    <span class="control-option-note">{AUTONOMY_PRESETS[level].description}</span>
                  </span>
                </button>
              )}
            </For>
            <Show when={props.onReviewPermissions}>
              <button
                class="control-link"
                type="button"
                onClick={() => {
                  props.onReviewPermissions?.();
                  setAutonomyOpen(false);
                }}
              >
                Saved rules for this project
              </button>
            </Show>
          </div>
        </Show>
      </div>

      <div class="control">
        <button
          class="control-chip"
          type="button"
          aria-haspopup="true"
          aria-expanded={modelOpen()}
          title="Model for this session"
          onClick={() => {
            setAutonomyOpen(false);
            if (!modelOpen()) {
              props.onModelsOpen();
            }
            setModelOpen((open) => !open);
          }}
        >
          <span class="control-chip-label">{props.modelLabel}</span>
          <span class="control-caret" aria-hidden="true">
            ▾
          </span>
        </button>
        <Show when={modelOpen()}>
          <div class="control-menu control-menu-wide" role="group" aria-label="Model">
            <Show when={!props.modelsLoading} fallback={<p class="control-empty">Loading models…</p>}>
              <Show
                when={props.modelsError === null}
                fallback={
                  <div class="control-empty">
                    <p>{props.modelsError ?? "Models could not be loaded."}</p>
                    <button
                      class="control-link"
                      type="button"
                      onClick={() => {
                        props.onModelsOpen();
                      }}
                    >
                      Retry
                    </button>
                  </div>
                }
              >
                <Show
                  when={props.models.length > 0}
                  fallback={
                    <div class="control-empty">
                      <p>No connected providers.</p>
                      <button
                        class="control-link"
                        type="button"
                        onClick={() => {
                          props.onAddKey();
                        }}
                      >
                        Connect a provider
                      </button>
                    </div>
                  }
                >
                  <button
                    class="control-option"
                    classList={{ "is-on": props.currentModel === AUTOMATIC_MODEL }}
                    type="button"
                    aria-pressed={props.currentModel === AUTOMATIC_MODEL}
                    onClick={() => {
                      props.onModel(AUTOMATIC_MODEL);
                      setModelOpen(false);
                    }}
                  >
                    <span class="control-option-body">
                      <span class="control-option-label">Automatic</span>
                      <span class="control-option-note">
                        Switches by the task between a light and a strong model.
                      </span>
                    </span>
                    <span class="control-option-tail">
                      {props.currentModel === AUTOMATIC_MODEL ? "Current" : ""}
                    </span>
                  </button>
                  <Show when={props.currentModel === AUTOMATIC_MODEL}>
                    <div class="control-auto">
                      <AutoModelSelect
                        role="light"
                        hint="for questions, reviews and plans"
                        selected={props.autoLight}
                        models={props.models}
                        onPick={props.onAutoModel}
                      />
                      <AutoModelSelect
                        role="strong"
                        hint="for changes, long briefs and attached files"
                        selected={props.autoStrong}
                        models={props.models}
                        onPick={props.onAutoModel}
                      />
                      <Show when={props.autoLastTurn}>
                        {(note) => <p class="control-auto-note">Last turn: {note()}</p>}
                      </Show>
                    </div>
                  </Show>
                  <For each={props.models}>
                    {(model) => {
                      const reference = `${model.providerID}/${model.id}`;
                      return (
                        <button
                          class="control-option"
                          classList={{ "is-on": props.currentModel === reference }}
                          type="button"
                          aria-pressed={props.currentModel === reference}
                          onClick={() => {
                            if (!model.enabled) {
                              props.onAddKey();
                            } else {
                              props.onModel(reference);
                            }
                            setModelOpen(false);
                          }}
                        >
                          <span class="control-option-body">
                            <span class="control-option-label">{model.name}</span>
                            <span class="control-option-note mono">{model.providerID}</span>
                          </span>
                          <span class="control-option-tail">
                            {model.enabled
                              ? props.currentModel === reference
                                ? "Current"
                                : ""
                              : "Add key"}
                          </span>
                        </button>
                      );
                    }}
                  </For>
                </Show>
              </Show>
              <button
                class="control-link"
                type="button"
                onClick={() => {
                  props.onAddKey();
                  setModelOpen(false);
                }}
              >
                Providers &amp; keys
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}
