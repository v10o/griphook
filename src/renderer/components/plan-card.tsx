import { For, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { Plan } from "../plan";
import { planProgress } from "../plan";

export interface PlanCardProps {
  readonly plan: Plan;
  readonly changed: readonly number[];
  readonly updated: boolean;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
}

export function PlanCard(props: PlanCardProps): JSX.Element {
  const progress = (): ReturnType<typeof planProgress> => planProgress(props.plan.steps);

  return (
    <section class="plan-card" aria-labelledby="plan-title">
      <div class="plan-head">
        <h2 class="plan-title" id="plan-title">
          Plan
        </h2>
        <div
          class="plan-segments"
          role="progressbar"
          aria-label={progress().label}
          aria-valuemin={0}
          aria-valuemax={progress().total}
          aria-valuenow={progress().done}
        >
          <For each={props.plan.steps}>
            {(step) => (
              <span
                class={`plan-segment plan-segment-${step.status}`}
                aria-hidden="true"
              />
            )}
          </For>
        </div>
        <span class="plan-count">{progress().label}</span>
        <Show when={props.updated}>
          <span class="plan-updated">Plan updated</span>
        </Show>
        <button
          class="icon-button plan-toggle"
          type="button"
          aria-expanded={!props.collapsed}
          aria-controls="plan-steps"
          aria-label={props.collapsed ? "Expand plan" : "Collapse plan"}
          onClick={() => props.onToggle()}
        >
          <span class={props.collapsed ? "plan-chevron is-collapsed" : "plan-chevron"} aria-hidden="true" />
        </button>
      </div>
      <Show when={!props.collapsed}>
        <ol class="plan-steps" id="plan-steps">
          <For each={props.plan.steps}>
            {(step, index) => (
              <li
                class={`plan-step plan-step-${step.status} ${props.changed.includes(index()) ? "is-changed" : ""}`}
              >
                <span class="plan-box" aria-hidden="true">
                  {step.status === "completed" ? "✓" : ""}
                </span>
                <span class="plan-step-text">{step.content}</span>
                <Show when={step.status === "in_progress"}>
                  <span class="plan-step-state">In progress</span>
                </Show>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </section>
  );
}
