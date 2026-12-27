import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js";
import type { JSX } from "solid-js";
import type { EngineSkill } from "../../shared/engine-types";
import { matchesDisabled, trapTabKey } from "../focus";
import { filterSkills, skillScope, skillScopeLabel } from "../skills";
import type { SkillScope } from "../skills";

type ScopeFilter = "all" | SkillScope;

const SCOPES: readonly { readonly id: ScopeFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "builtin", label: "Built-in" },
  { id: "global", label: "Global" },
  { id: "project", label: "Project" },
];

export interface SkillsDialogProps {
  readonly skills: readonly EngineSkill[];
  /** Project directory, used to label a skill as project-local. */
  readonly root: string | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onPick: (skill: EngineSkill) => void;
  readonly onClose: () => void;
  readonly onRetry: () => void;
}

export function SkillsDialog(props: SkillsDialogProps): JSX.Element {
  const [query, setQuery] = createSignal("");
  const [scope, setScope] = createSignal<ScopeFilter>("all");
  const [activeIndex, setActiveIndex] = createSignal(0);

  const counts = createMemo(() => {
    const result: Record<ScopeFilter, number> = {
      all: props.skills.length,
      builtin: 0,
      global: 0,
      project: 0,
    };
    for (const skill of props.skills) {
      result[skillScope(skill, props.root)] += 1;
    }
    return result;
  });

  const scoped = createMemo(() =>
    props.skills.filter(
      (skill) => scope() === "all" || skillScope(skill, props.root) === scope(),
    ),
  );
  const filtered = createMemo(() => filterSkills(scoped(), query()));
  const activeRow = createMemo(() =>
    Math.min(activeIndex(), Math.max(0, filtered().length - 1)),
  );
  const activeSkill = createMemo<EngineSkill | null>(() => {
    const list = filtered();
    return list[activeRow()] ?? null;
  });

  let panel: HTMLDivElement | undefined;
  let search: HTMLInputElement | undefined;
  let restoreTarget: HTMLElement | null = null;

  onMount(() => {
    restoreTarget =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    search?.focus();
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

  // A new query or scope restarts at the first result.
  createEffect(() => {
    query();
    scope();
    setActiveIndex(0);
  });

  // Keep the highlighted row in view while arrowing through a long list.
  createEffect(() => {
    const index = activeRow();
    if (filtered().length === 0) {
      return;
    }
    queueMicrotask(() => {
      document
        .getElementById(`skill-option-${String(index)}`)
        ?.scrollIntoView({ block: "nearest" });
    });
  });

  function moveSelection(delta: number): void {
    const count = filtered().length;
    if (count === 0) {
      return;
    }
    setActiveIndex((current) => (current + delta + count) % count);
  }

  function cycleScope(delta: number): void {
    const current = SCOPES.findIndex((item) => item.id === scope());
    const next = SCOPES[(current + delta + SCOPES.length) % SCOPES.length];
    if (next !== undefined) {
      setScope(next.id);
      search?.focus();
    }
  }

  /** Arrow and Enter handling shared by every focus position. */
  function navigate(event: KeyboardEvent): boolean {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveSelection(1);
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(-1);
      return true;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      // Before typing, left/right switch the scope tabs. While a query is
      // present they stay ordinary text-caret keys.
      if (query().length === 0) {
        event.preventDefault();
        cycleScope(event.key === "ArrowRight" ? 1 : -1);
        return true;
      }
      return false;
    }
    if (event.key === "Enter") {
      const skill = activeSkill();
      if (skill !== null) {
        event.preventDefault();
        props.onPick(skill);
        return true;
      }
    }
    return false;
  }

  function onDialogKeyDown(event: KeyboardEvent): void {
    const target = event.target;

    if (event.key === "Tab") {
      trapTabKey(event, panel);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
      return;
    }
    if (target === search) {
      navigate(event);
      return;
    }

    const control =
      target instanceof HTMLElement && target.closest("button, input") !== null;
    if (control && (event.key === "Enter" || event.key === " ")) {
      return;
    }

    // Type anywhere: focus the filter and append the character.
    if (
      event.key.length === 1 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      setQuery((current) => current + event.key);
      search?.focus();
      return;
    }
    if (event.key === "Backspace") {
      event.preventDefault();
      setQuery((current) => current.slice(0, -1));
      search?.focus();
      return;
    }
    if (navigate(event)) {
      search?.focus();
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      // Let the caret work on the next keystroke.
      search?.focus();
    }
  }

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
        class="permission-modal skills-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="skills-title"
        ref={(element) => {
          panel = element;
        }}
        onKeyDown={onDialogKeyDown}
      >
        <div class="permission-modal-head">
          <div class="permission-eyebrow">
            <span class="dot dot-ok" aria-hidden="true" />
            Engine skills
          </div>
          <h2 id="skills-title">Choose a skill</h2>
          <p>
            Global, built-in and project skills. The chosen skill applies to your next
            turn.
          </p>
        </div>

        <div class="skills-search-wrap">
          <svg
            class="skills-search-icon"
            viewBox="0 0 16 16"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M10.4 10.4 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
          <input
            class="skills-search"
            type="search"
            value={query()}
            placeholder="Search skills by name, description or path…"
            aria-label="Search skills"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="skills-listbox"
            aria-activedescendant={
              activeSkill() === null
                ? undefined
                : `skill-option-${String(activeRow())}`
            }
            autocomplete="off"
            spellcheck={false}
            ref={(element) => {
              search = element;
            }}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
          <Show when={query().length > 0}>
            <button
              class="skills-search-clear"
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setQuery("");
                search?.focus();
              }}
            >
              ×
            </button>
          </Show>
        </div>

        <div class="skills-scopes" role="group" aria-label="Skill scope">
          <For each={SCOPES}>
            {(item) => (
              <button
                class="skills-scope-filter"
                classList={{ "is-active": scope() === item.id }}
                type="button"
                aria-pressed={scope() === item.id}
                onClick={() => {
                  setScope(item.id);
                  search?.focus();
                }}
              >
                {item.label}
                <b>{counts()[item.id]}</b>
              </button>
            )}
          </For>
          <span class="skills-result">
            {filtered().length} of {props.skills.length}
          </span>
        </div>

        <div class="skills-body">
          <Show when={props.loading}>
            <div class="skills-loading">
              <span class="skills-spinner" aria-hidden="true" />
              Loading skills…
            </div>
          </Show>
          <Show when={props.error}>
            {(message) => (
              <div class="skills-error" role="alert">
                <p>{message()}</p>
                <button
                  class="button button-small button-quiet"
                  type="button"
                  onClick={() => props.onRetry()}
                >
                  Retry
                </button>
              </div>
            )}
          </Show>
          <Show when={!props.loading && props.error === null}>
            <Show
              when={filtered().length > 0}
              fallback={
                <div class="skills-empty">
                  <p>
                    {query().trim().length > 0
                      ? `No skills match “${query().trim()}”.`
                      : scope() === "all"
                        ? "No skills available for this project."
                        : "No skills in this scope."}
                  </p>
                  <Show when={query().trim().length > 0}>
                    <button
                      class="button button-small button-quiet"
                      type="button"
                      onClick={() => {
                        setQuery("");
                        search?.focus();
                      }}
                    >
                      Clear search
                    </button>
                  </Show>
                  <Show when={query().trim().length === 0 && scope() !== "all"}>
                    <button
                      class="button button-small button-quiet"
                      type="button"
                      onClick={() => {
                        setScope("all");
                        search?.focus();
                      }}
                    >
                      Show all skills
                    </button>
                  </Show>
                </div>
              }
            >
              <div class="skills-list" id="skills-listbox" role="listbox" aria-label="Skills">
                <For each={filtered()}>
                  {(skill, index) => {
                    const current = (): boolean => index() === activeRow();
                    const scopedSkill = skillScope(skill, props.root);
                    return (
                      <button
                        id={`skill-option-${String(index())}`}
                        class="skill-row"
                        classList={{ "is-active": current() }}
                        type="button"
                        role="option"
                        aria-selected={current()}
                        tabIndex={-1}
                        onPointerEnter={() => setActiveIndex(index())}
                        onClick={() => props.onPick(skill)}
                      >
                        <span class="skill-row-name">{skill.name}</span>
                        <span class="skill-row-badges">
                          <Show when={skill.autoinvoke}>
                            <span class="skill-scope is-auto">Auto</span>
                          </Show>
                          <span class={`skill-scope is-${scopedSkill}`}>
                            {skillScopeLabel(scopedSkill)}
                          </span>
                          <Show when={current()}>
                            <span class="skill-row-enter" aria-hidden="true">
                              ↵
                            </span>
                          </Show>
                        </span>
                        <Show when={skill.description}>
                          {(description) => (
                            <span class="skill-row-description" title={description()}>
                              {description()}
                            </span>
                          )}
                        </Show>
                        <span class="skill-row-path mono" title={skill.path}>
                          {skill.path}
                        </span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </div>

        <div class="permission-modal-foot skills-foot">
          <span class="skills-hints">
            <span class="kbd">↑↓</span> select
            <span class="kbd">←→</span> {query().length === 0 ? "scope" : "edit"}
            <span class="kbd">Enter</span> activate
            <span class="kbd">Esc</span> close
          </span>
          <span class="spacer" />
          <button
            class="button button-small button-primary"
            type="button"
            onClick={() => props.onClose()}
          >
            Close <span class="kbd">Esc</span>
          </button>
        </div>
      </div>
    </div>
  );
}
