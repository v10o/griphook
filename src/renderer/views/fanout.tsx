import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type {
  Fanout,
  FanoutInboxItem,
  FanoutLane,
  FanoutPlan,
  FanoutPreflight,
  FanoutQuestion,
  FanoutRun,
  FanoutTask,
  FanoutTaskAutonomy,
} from "../../shared/fanout-types";
import { canRunConcurrently, scopeOverlaps } from "../../shared/fanout-plan";
import { cleanHandoffText, fanoutQaHandoverMarkdown } from "../../shared/fanout-summary";
import {
  dependencyBlockers,
  laneCounts,
  laneShortState,
  laneStateLabel,
} from "../../shared/fanout-run";
import {
  addTask,
  answerQuestion,
  clonePlan,
  mergeTasks,
  moveTask,
  planStats,
  planValidation,
  removeTask,
  removeTaskAndDependants,
  splitTask,
  updateTask,
} from "../fanout-plan";
import type { FanoutTaskPatch } from "../fanout-plan";
import { directoryName } from "../format";
import { MessageRow } from "../components/message-row";
import { assistantTurnInfo } from "../message-turns";
import type { AppStore } from "../store/app-store";
import { formatTokens } from "../usage";

export interface FanoutViewProps {
  readonly store: AppStore;
}

const AUTONOMY_OPTIONS: readonly FanoutTaskAutonomy[] = ["low", "medium", "high"];

/** Let Escape dismiss whichever fanout dialog is open. */
function useEscapeClose(open: () => boolean, close: () => void): void {
  createEffect(() => {
    if (!open()) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });
}

/** Editor fields are local until Done, so per-keystroke updates cannot remount the card. */
interface TaskDraft {
  readonly title: string;
  readonly description: string;
  readonly brief: string;
  readonly scopeText: string;
  readonly model: string;
  readonly autonomy: FanoutTaskAutonomy;
  readonly dependsOn: readonly string[];
  readonly estimate: string;
  readonly doneWhen: string;
}

function sameDependencies(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length && left.every((dependency) => right.includes(dependency))
  );
}

function elapsedLabel(startedAt: number | null, finishedAt: number | null, now: number): string {
  if (startedAt === null) {
    return "";
  }
  const total = Math.max(0, Math.round(((finishedAt ?? now) - startedAt) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${String(minutes)}m ${String(seconds)}s` : `${String(seconds)}s`;
}

function feedTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function laneStatusClass(lane: FanoutLane): string {
  return `fanout-lane is-${lane.state}`;
}

function fanoutStatusText(status: Fanout["status"]): string {
  switch (status) {
    case "planning":
      return "Planning";
    case "running":
      return "Running";
    case "paused":
      return "Paused";
    case "integrating":
      return "Integrating";
    case "merged":
      return "Merged";
    case "done":
      return "Done";
    case "failed":
      return "Failed";
    default:
      return "Stopped";
  }
}


function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function firstOverlapGlob(left: readonly string[], right: readonly string[]): string | null {
  for (const a of left) {
    for (const b of right) {
      if (scopeOverlaps([a], [b])) {
        return a;
      }
    }
  }
  return null;
}

function questionOptionClass(question: FanoutQuestion, label: string): string {
  const classes = ["fanout-option"];
  if (question.answer === label) {
    classes.push("is-answered");
  } else if (question.answer === null && question.defaultAnswer === label) {
    classes.push("is-default");
  }
  return classes.join(" ");
}

export function FanoutView(props: FanoutViewProps): JSX.Element {
  const store = props.store;
  const [plan, setPlan] = createSignal<FanoutPlan | null>(null);
  const [undoStack, setUndoStack] = createSignal<readonly FanoutPlan[]>([]);
  const [previousDraft, setPreviousDraft] = createSignal<FanoutPlan | null>(null);
  const [compare, setCompare] = createSignal(false);
  const [answerNotice, setAnswerNotice] = createSignal(false);
  const [tab, setTab] = createSignal<"plan" | "run" | "integrate" | "summary">("plan");
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editorDraft, setEditorDraft] = createSignal<TaskDraft | null>(null);
  const [selected, setSelected] = createSignal<readonly string[]>([]);
  const [customAnswers, setCustomAnswers] = createSignal<Record<string, string>>({});
  const [removeTarget, setRemoveTarget] = createSignal<FanoutTask | null>(null);
  const [preflightOpen, setPreflightOpen] = createSignal(false);
  const [preflight, setPreflight] = createSignal<FanoutPreflight | null>(null);
  const [preflightBusy, setPreflightBusy] = createSignal(false);
  const [preflightError, setPreflightError] = createSignal<string | null>(null);
  const [ackWarnings, setAckWarnings] = createSignal(false);
  const [approving, setApproving] = createSignal(false);
  const [branchDraft, setBranchDraft] = createSignal("");
  const [localError, setLocalError] = createSignal<string | null>(null);

  useEscapeClose(() => removeTarget() !== null, () => setRemoveTarget(null));
  useEscapeClose(
    () => preflightOpen() && !approving(),
    () => setPreflightOpen(false),
  );

  let syncedId: string | null = null;
  let previousStatus: Fanout["status"] | null = null;
  let saveTimer: number | undefined;
  let saveVersion = 0;
  let dragTaskId: string | null = null;

  const editable = (): boolean => store.fanout()?.status === "planning";
  const openNeedsCount = (): number =>
    (store.fanout()?.run.inbox ?? []).filter((item) => item.status === "open").length;

  function showNeedsInbox(): void {
    setTab("run");
    queueMicrotask(() => {
      document.querySelector(".fanout-inbox")?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  }

  const planningActive = (): boolean => {
    const current = store.fanout();
    if (current === null || current.plan.tasks.length > 0) {
      return false;
    }
    return (
      current.status === "planning" ||
      (current.status === "failed" && current.planning?.phase === "failed")
    );
  };
  const stats = createMemo(() => (plan() === null ? null : planStats(plan() as FanoutPlan)));
  const validation = createMemo(() =>
    plan() === null ? { errors: [], warnings: [] } : planValidation(plan() as FanoutPlan),
  );

  createEffect(() => {
    const current = store.fanout();
    if (current === null) {
      syncedId = null;
      setPlan(null);
      return;
    }
    if (
      syncedId !== current.id ||
      previousStatus !== current.status ||
      (current.plan.tasks.length > 0 && (plan()?.tasks.length ?? 0) === 0)
    ) {
      syncedId = current.id;
      previousStatus = current.status;
      setPlan(clonePlan(current.plan));
      setBranchDraft(current.plan.targetBranch);
      setUndoStack([]);
      setSelected([]);
      setEditingId(null);
      setEditorDraft(null);
      setCustomAnswers({});
      setCompare(false);
      setPreviousDraft(null);
      setAnswerNotice(false);
      setTab(
        current.status === "planning"
          ? "plan"
          : current.status === "integrating" || current.status === "merged"
            ? "integrate"
            : "run",
      );
    }
  });

  // A rail agent row can ask for a task detail while the Plan or Integrate tab
  // is showing, so switch to Run here where the board is not mounted yet. The
  // board consumes and clears the focus once it renders.
  createEffect(() => {
    if (store.fanoutFocusTaskId() !== null) {
      setTab("run");
    }
  });

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "z") {
        return;
      }
      if (isTextInput(event.target) || !editable()) {
        return;
      }
      event.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

  onCleanup(() => {
    commitEditor();
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    // Switching away mid-edit must not drop the last debounced change.
    const pending = plan();
    if (pending !== null && syncedId !== null && previousStatus === "planning") {
      void store.saveFanoutPlan(pending, syncedId).catch(() => undefined);
    }
  });

  function queueSave(next: FanoutPlan): void {
    if (!editable()) {
      return;
    }
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
    }
    const version = ++saveVersion;
    saveTimer = window.setTimeout(() => {
      if (version !== saveVersion) {
        return;
      }
      void store.saveFanoutPlan(next).catch(() => undefined);
    }, 350);
  }

  /** Apply a plan edit, keeping one undo step and scheduling persistence. */
  function apply(next: FanoutPlan): void {
    if (!editable()) {
      return;
    }
    const current = plan();
    if (current !== null) {
      if (next.draft > current.draft) {
        setPreviousDraft(clonePlan(current));
      }
      setUndoStack((stack) => [...stack.slice(-49), current]);
    }
    setPlan(next);
    setLocalError(null);
    queueSave(next);
  }

  function undo(): void {
    if (editingId() !== null) {
      commitEditor();
    }
    const stack = undoStack();
    const previous = stack[stack.length - 1];
    if (previous === undefined || !editable()) {
      return;
    }
    setUndoStack(stack.slice(0, -1));
    setPlan(previous);
    setLocalError(null);
    queueSave(previous);
  }

  function beginEdit(task: FanoutTask): void {
    if (editingId() !== null && editingId() !== task.id) {
      commitEditor();
    }
    const fresh = plan()?.tasks.find((entry) => entry.id === task.id) ?? task;
    setEditorDraft({
      title: fresh.title,
      description: fresh.description,
      brief: fresh.brief,
      scopeText: fresh.scope.join("\n"),
      model: fresh.model ?? "",
      autonomy: fresh.autonomy,
      dependsOn: [...fresh.dependsOn],
      estimate: fresh.estimate,
      doneWhen: fresh.doneWhen,
    });
    setEditingId(fresh.id);
  }

  function closeEditor(): void {
    setEditingId(null);
    setEditorDraft(null);
  }

  /** Commit the editor as one plan edit. Unchanged fields do not mark the task edited. */
  function commitEditor(): void {
    const current = plan();
    const id = editingId();
    const draft = editorDraft();
    if (current === null || id === null || draft === null) {
      closeEditor();
      return;
    }
    const original = current.tasks.find((task) => task.id === id);
    if (original === undefined) {
      closeEditor();
      return;
    }
    const scope = draft.scopeText
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const model = draft.model.trim().length === 0 ? null : draft.model.trim();
    const title = draft.title.trim().length === 0 ? "Untitled task" : draft.title.trim();
    const estimate =
      draft.estimate.trim().length === 0 ? "est. unknown" : draft.estimate.trim();
    const unchanged =
      original.title === title &&
      original.description === draft.description &&
      original.brief === draft.brief &&
      original.scope.join("\n") === scope.join("\n") &&
      original.model === model &&
      original.autonomy === draft.autonomy &&
      sameDependencies(original.dependsOn, draft.dependsOn) &&
      original.estimate === estimate &&
      original.doneWhen === draft.doneWhen;
    if (!unchanged) {
      const patch: FanoutTaskPatch = {
        title,
        description: draft.description,
        brief: draft.brief,
        scope,
        model,
        autonomy: draft.autonomy,
        dependsOn: draft.dependsOn,
        estimate,
        doneWhen: draft.doneWhen,
      };
      apply(updateTask(current, id, patch));
    }
    closeEditor();
  }

  function toggleEditor(task: FanoutTask): void {
    if (editingId() === task.id) {
      commitEditor();
      return;
    }
    beginEdit(task);
  }

  function toggleSelected(id: string): void {
    setSelected((current) => {
      if (current.includes(id)) {
        return current.filter((entry) => entry !== id);
      }
      return current.length >= 2 ? current : [...current, id];
    });
  }

  function addTaskToPlan(): void {
    if (editingId() !== null) {
      commitEditor();
    }
    const current = plan();
    if (current === null) {
      return;
    }
    const next = addTask(current);
    apply(next);
    const added = next.tasks.filter((task) => !task.lead).slice(-1)[0];
    if (added !== undefined) {
      beginEdit(added);
      setTab("plan");
    }
  }

  function mergeSelected(): void {
    if (editingId() !== null) {
      commitEditor();
    }
    const current = plan();
    const ids = selected();
    if (current === null || ids.length !== 2) {
      return;
    }
    const first = ids[0];
    const second = ids[1];
    if (first === undefined || second === undefined) {
      return;
    }
    apply(mergeTasks(current, first, second));
    setSelected([]);
  }

  function requestRemove(task: FanoutTask): void {
    if (editingId() !== null) {
      commitEditor();
    }
    const current = plan();
    if (current === null || task.lead) {
      return;
    }
    const dependants = current.tasks.filter(
      (entry) => !entry.lead && entry.dependsOn.includes(task.id),
    );
    if (dependants.length > 0) {
      setRemoveTarget(task);
      return;
    }
    apply(removeTask(current, task.id));
  }

  function confirmRemove(removeDependants: boolean): void {
    const current = plan();
    const target = removeTarget();
    if (current === null || target === null) {
      return;
    }
    apply(
      removeDependants
        ? removeTaskAndDependants(current, target.id)
        : removeTask(current, target.id),
    );
    setRemoveTarget(null);
    setSelected((ids) => ids.filter((id) => id !== target.id));
  }

  function reorderTask(id: string, targetId: string): void {
    if (editingId() !== null) {
      commitEditor();
    }
    const current = plan();
    if (current === null) {
      return;
    }
    const workers = current.tasks.filter((task) => !task.lead);
    const from = workers.findIndex((task) => task.id === id);
    const to = workers.findIndex((task) => task.id === targetId);
    if (from < 0 || to < 0 || from === to) {
      return;
    }
    const delta = to - from;
    let next = current;
    const step = delta > 0 ? 1 : -1;
    for (let index = 0; index < Math.abs(delta); index += 1) {
      next = moveTask(next, id, step);
    }
    apply(next);
  }

  function answerQuestionWith(questionId: string, answer: string): void {
    const current = plan();
    if (current === null || answer.trim().length === 0) {
      return;
    }
    setAnswerNotice(true);
    apply(answerQuestion(current, questionId, answer));
  }

  function setCustomAnswer(questionId: string, value: string): void {
    setCustomAnswers((current) => ({ ...current, [questionId]: value }));
  }

  function commitBranch(): void {
    const current = plan();
    if (current === null) {
      return;
    }
    const next = branchDraft().trim();
    if (next.length === 0 || next === current.targetBranch) {
      setBranchDraft(current.targetBranch);
      return;
    }
    apply({ ...current, targetBranch: next });
  }

  function setParallel(value: number): void {
    const current = plan();
    if (current === null || !Number.isInteger(value) || value < 1 || value > 8) {
      return;
    }
    apply({ ...current, maxParallel: value });
  }

  function setBudget(value: string): void {
    const current = plan();
    if (current === null) {
      return;
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      apply({ ...current, budgetTokens: null });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return;
    }
    apply({ ...current, budgetTokens: Math.round(parsed) });
  }

  function dependencyLabel(task: FanoutTask): string {
    const current = plan();
    if (current === null || task.dependsOn.length === 0) {
      return "Starts first";
    }
    const roles = task.dependsOn
      .map((id) => current.tasks.find((entry) => entry.id === id)?.role)
      .filter((role): role is string => role !== undefined);
    return roles.length === 0 ? "Starts first" : `After ${roles.join(", ")}`;
  }

  function overlapNote(task: FanoutTask): string | null {
    const current = plan();
    if (current === null || task.lead || task.scope.length === 0) {
      return null;
    }
    const notes: string[] = [];
    for (const other of current.tasks) {
      if (other.id === task.id || other.lead || other.scope.length === 0) {
        continue;
      }
      if (!canRunConcurrently(current, task, other)) {
        continue;
      }
      const glob = firstOverlapGlob(task.scope, other.scope);
      if (glob !== null) {
        notes.push(`Overlaps ${other.role} on ${glob}`);
      }
    }
    return notes.length === 0
      ? null
      : `${notes.join(" · ")}. Make one depend on the other or narrow the scope.`;
  }

  function modelName(reference: string | null): string {
    if (reference === null) {
      return "Engine default";
    }
    return (
      store.models().find((entry) => `${entry.providerID}/${entry.id}` === reference)?.name ??
      reference
    );
  }

  function modelWarning(task: FanoutTask): string | null {
    if (task.model === null) {
      return null;
    }
    const model = store
      .models()
      .find((entry) => `${entry.providerID}/${entry.id}` === task.model);
    return model === undefined || !model.enabled ? "Key expired or model unavailable" : null;
  }

  const comparison = createMemo(() => {
    const before = previousDraft();
    const current = plan();
    if (before === null || current === null) {
      return null;
    }
    const beforeById = new Map(before.tasks.map((task) => [task.id, task]));
    const currentById = new Map(current.tasks.map((task) => [task.id, task]));
    const added = current.tasks.filter((task) => !beforeById.has(task.id));
    const removed = before.tasks.filter((task) => !currentById.has(task.id));
    const changed = current.tasks.filter((task) => {
      const old = beforeById.get(task.id);
      return old !== undefined && JSON.stringify(old) !== JSON.stringify(task);
    });
    return { added, removed, changed };
  });

  async function openPreflight(): Promise<void> {
    if (editingId() !== null) {
      commitEditor();
    }
    const current = plan();
    if (current === null) {
      return;
    }
    setPreflightOpen(true);
    setPreflight(null);
    setPreflightError(null);
    setAckWarnings(false);
    setPreflightBusy(true);
    try {
      const result = await store.runFanoutPreflight(
        current,
        branchDraft().trim() || current.targetBranch,
        current.maxParallel,
      );
      setPreflight(result);
    } catch (cause) {
      setPreflightError(errorText(cause));
    } finally {
      setPreflightBusy(false);
    }
  }

  async function startFanout(): Promise<void> {
    const current = plan();
    const checks = preflight();
    if (current === null || checks === null || !checks.canStart) {
      return;
    }
    setApproving(true);
    setPreflightError(null);
    try {
      await store.approveFanout(
        current,
        branchDraft().trim() || current.targetBranch,
        current.maxParallel,
      );
      setPreflightOpen(false);
      setTab("run");
    } catch (cause) {
      setPreflightError(errorText(cause));
    } finally {
      setApproving(false);
    }
  }

  const hasWarnings = (): boolean =>
    preflight()?.checks.some((check) => check.status === "warning") ?? false;

  const startBlockedReason = (): string | null => {
    if (approving()) {
      return "Creating worktrees and starting agents…";
    }
    if (preflightError() !== null) {
      return preflightError();
    }
    if (preflightBusy()) {
      return "Running preflight checks…";
    }
    if (preflight() === null) {
      return "Preflight checks have not finished.";
    }
    if (!preflight()?.canStart) {
      return "A blocked check must be fixed before starting.";
    }
    if (hasWarnings() && !ackWarnings()) {
      return "Acknowledge the warnings to enable Start.";
    }
    return null;
  };

  const unanswered = (): readonly FanoutQuestion[] =>
    plan()?.questions.filter((question) => question.answer === null) ?? [];

  const modelsUsed = (): readonly string[] => {
    const current = plan();
    if (current === null) {
      return [];
    }
    const names = new Set<string>();
    for (const task of current.tasks) {
      if (!task.lead) {
        names.add(modelName(task.model));
      }
    }
    return [...names];
  };

  return (
    <div class="fanout-view">
      <Show
        when={store.fanout()}
        fallback={
          <div class="fanout-missing">
            <p>This fanout is no longer available.</p>
            <button class="button button-small" type="button" onClick={() => store.closeFanout()}>
              Back to home
            </button>
          </div>
        }
      >
        {(fanout) => (
          <>
            <header class="fanout-top">
              <div class="fanout-crumb">
                <span class="crumb-fold" aria-hidden="true" />
                <span class="crumb-project">
                  {store.currentProject()?.name ?? directoryName(fanout().directory)}
                </span>
                <span class="crumb-sep">/</span>
                <span class="fanout-goal" title={fanout().goal}>
                  {fanout().goal}
                </span>
              </div>
              <span class={`fanout-status is-${fanout().status}`}>
                {fanoutStatusText(fanout().status)}
              </span>
              <span class="fanout-branch mono" title={plan()?.targetBranch ?? ""}>
                {plan()?.targetBranch ?? fanout().plan.targetBranch}
              </span>
              <span class="fanout-lead-meta">
                Lead · {modelName(fanout().leadModel)}
                <Show when={fanout().leadReadCount > 0}>
                  <span class="fanout-read-count">
                    {" "}
                    · read {fanout().leadReadCount} file{fanout().leadReadCount === 1 ? "" : "s"}
                  </span>
                </Show>
              </span>
              <span class="spacer" />
              <Show when={openNeedsCount() > 0}>
                <button
                  class="fanout-needs-chip"
                  type="button"
                  aria-live="polite"
                  aria-label={`${String(openNeedsCount())} ${openNeedsCount() === 1 ? "item needs" : "items need"} you`}
                  onClick={() => showNeedsInbox()}
                >
                  <span class="fanout-needs-dot" aria-hidden="true" />
                  Needs you · {openNeedsCount()}
                </button>
              </Show>
              <Show when={!planningActive()}>
              <nav class="session-tabs" role="tablist" aria-label="Fanout views">
                <button
                  class={`session-tab ${tab() === "plan" ? "session-tab-active" : ""}`}
                  type="button"
                  role="tab"
                  aria-selected={tab() === "plan"}
                  onClick={() => setTab("plan")}
                >
                  Plan
                </button>
                <button
                  class={`session-tab ${tab() === "run" ? "session-tab-active" : ""}`}
                  type="button"
                  role="tab"
                  aria-selected={tab() === "run"}
                  disabled={fanout().status === "planning"}
                  title={
                    fanout().status === "planning"
                      ? "Approve the plan to open the run board"
                      : "Run board"
                  }
                  onClick={() => setTab("run")}
                >
                  Run
                </button>
                <button
                  class={`session-tab ${tab() === "integrate" ? "session-tab-active" : ""}`}
                  type="button"
                  role="tab"
                  aria-selected={tab() === "integrate"}
                  disabled={store.fanout()?.run.integration.state === "pending"}
                  title={
                    store.fanout()?.run.integration.state === "pending"
                      ? "Integration starts when every task finishes"
                      : "Integration and verification"
                  }
                  onClick={() => setTab("integrate")}
                >
                  Integrate
                </button>
                <button
                  class={`session-tab ${tab() === "summary" ? "session-tab-active" : ""}`}
                  type="button"
                  role="tab"
                  aria-selected={tab() === "summary"}
                  title="What was implemented and what QA should test"
                  onClick={() => setTab("summary")}
                >
                  Summary
                </button>
              </nav>
              </Show>
              <button
                class="icon-button"
                type="button"
                aria-label="Close fanout"
                title="Close fanout"
                onClick={() => {
                  if (editingId() !== null) {
                    commitEditor();
                  }
                  store.closeFanout();
                }}
              >
                <span aria-hidden="true">×</span>
              </button>
            </header>

            <Show when={localError() ?? store.error()}>
              {(message) => (
                <div class="notice notice-error fanout-notice" role="alert">
                  <p>{message()}</p>
                  <button
                    class="button button-small button-quiet"
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      store.dismissError();
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </Show>

            <Show
              when={planningActive()}
              fallback={
                <Show
                  when={tab() === "summary"}
                  fallback={
                    <Show
                      when={tab() === "integrate"}
                      fallback={
                        <Show when={tab() === "run"} fallback={<PlanLayout />}>
                          <RunBoard />
                        </Show>
                      }
                    >
                      <IntegrateView />
                    </Show>
                  }
                >
                  <SummaryView />
                </Show>
              }
            >
              <PlanningView />
            </Show>

            <Show when={removeTarget()}>
              {(task) => (
                <div
                  class="modal-scrim"
                  role="presentation"
                  onClick={(event) => {
                    if (event.target === event.currentTarget) {
                      setRemoveTarget(null);
                    }
                  }}
                >
                  <div
                    class="permission-modal fanout-remove-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="fanout-remove-title"
                  >
                    <div class="permission-modal-head">
                      <span class="permission-eyebrow">Remove {task().role}</span>
                      <h2 id="fanout-remove-title">{task().title}</h2>
                      <p>
                        Other tasks depend on {task().role}. Remove them too, or keep them and let
                        them start without this task.
                      </p>
                    </div>
                    <div class="permission-modal-foot">
                      <button
                        class="button button-small"
                        type="button"
                        onClick={() => setRemoveTarget(null)}
                      >
                        Cancel
                      </button>
                      <span class="spacer" />
                      <button
                        class="button button-small button-quiet"
                        type="button"
                        onClick={() => confirmRemove(false)}
                      >
                        Remove and re-plan dependants
                      </button>
                      <button
                        class="button button-small button-danger"
                        type="button"
                        onClick={() => confirmRemove(true)}
                      >
                        Remove dependants too
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </Show>

            <Show when={preflightOpen()}>
              <div
                class="modal-scrim"
                role="presentation"
                onClick={(event) => {
                  if (event.target === event.currentTarget && !approving()) {
                    setPreflightOpen(false);
                  }
                }}
              >
                <div
                  class="permission-modal fanout-preflight-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="fanout-preflight-title"
                >
                  <div class="permission-modal-head">
                    <span class="permission-eyebrow">Preflight</span>
                    <h2 id="fanout-preflight-title">Approve and fan out</h2>
                    <p>
                      Nothing has run yet. These checks are read-only and will not create
                      worktrees.
                    </p>
                  </div>
                  <div class="permission-modal-body fanout-preflight-body">
                    <Show when={preflightBusy()}>
                      <p class="muted">Running checks…</p>
                    </Show>
                    <Show when={preflightError()}>
                      {(message) => <p class="fanout-error">{message()}</p>}
                    </Show>
                    <Show when={preflight()}>
                      {(checks) => (
                        <>
                          <div class="fanout-preflight-summary">
                            <span>
                              <strong>{stats()?.subAgents ?? 0}</strong> sub-agents
                            </span>
                            <span>
                              <strong>{stats()?.tasks ?? 0}</strong> tasks
                            </span>
                            <span>
                              max <strong>{plan()?.maxParallel ?? 1}</strong> parallel
                            </span>
                            <span>{stats()?.estimate ?? "est. unknown"}</span>
                            <span>
                              target <span class="mono">{branchDraft()}</span>
                            </span>
                            <span>
                              models <span class="mono">{modelsUsed().join(", ") || "none"}</span>
                            </span>
                            <span>
                              budget{" "}
                              <span class="mono">
                                {plan()?.budgetTokens === null
                                  ? "unlimited"
                                  : `${String(plan()?.budgetTokens ?? 0)} tokens`}
                              </span>
                            </span>
                          </div>
                          <ul class="fanout-checks">
                            <For each={checks().checks}>
                              {(check) => (
                                <li class={`fanout-check is-${check.status}`}>
                                  <span class="fanout-check-dot" aria-hidden="true" />
                                  <span class="fanout-check-body">
                                    <span class="fanout-check-label">{check.label}</span>
                                    <span class="fanout-check-detail">{check.detail}</span>
                                  </span>
                                </li>
                              )}
                            </For>
                          </ul>
                          <Show when={unanswered().length > 0}>
                            <div class="fanout-preflight-section">
                              <p class="fanout-preflight-head">
                                Unanswered questions · the lead's default applies
                              </p>
                              <ul class="fanout-defaults">
                                <For each={unanswered()}>
                                  {(question) => (
                                    <li>
                                      <span>{question.question}</span>
                                      <span class="fanout-default mono">
                                        {question.defaultAnswer ?? "No default — the lead decides"}
                                      </span>
                                    </li>
                                  )}
                                </For>
                              </ul>
                            </div>
                          </Show>
                          <Show when={validation().warnings.length > 0}>
                            <div class="fanout-preflight-section">
                              <p class="fanout-preflight-head">Scope warnings</p>
                              <ul class="fanout-defaults">
                                <For each={validation().warnings}>
                                  {(warning) => <li class="fanout-warning">{warning}</li>}
                                </For>
                              </ul>
                            </div>
                          </Show>
                        </>
                      )}
                    </Show>
                  </div>
                  <div class="permission-modal-foot fanout-preflight-foot">
                    <button
                      class="button button-small"
                      type="button"
                      disabled={approving()}
                      onClick={() => setPreflightOpen(false)}
                    >
                      Cancel
                    </button>
                    <Show when={hasWarnings()}>
                      <label class="fanout-ack fanout-ack-foot">
                        <input
                          type="checkbox"
                          checked={ackWarnings()}
                          onChange={(event) => setAckWarnings(event.currentTarget.checked)}
                        />
                        I understand the warnings
                      </label>
                    </Show>
                    <Show when={startBlockedReason()}>
                      {(reason) => (
                        <span
                          class="fanout-start-reason"
                          classList={{ "is-error": preflightError() !== null }}
                        >
                          {reason()}
                        </span>
                      )}
                    </Show>
                    <span class="spacer" />
                    <button
                      class="button button-small button-primary"
                      type="button"
                      title={startBlockedReason() ?? "Create worktrees and start the fanout"}
                      disabled={startBlockedReason() !== null}
                      onClick={() => void startFanout()}
                    >
                      {approving() ? "Starting…" : "Start fanout"}
                    </button>
                  </div>
                </div>
              </div>
            </Show>
          </>
        )}
      </Show>
    </div>
  );

  function PlanLayout(): JSX.Element {
    return (
      <div class="fanout-layout">
        <section class="fanout-chat" aria-label="Lead investigation">
          <div class="fanout-lead-card">
            <div class="fanout-lead-head">
              <span class="fanout-lead-title">Lead investigation</span>
              <span class="fanout-read-chip mono">
                read {store.fanout()?.leadReadCount ?? 0} file
                {(store.fanout()?.leadReadCount ?? 0) === 1 ? "" : "s"}
              </span>
            </div>
            <p class="fanout-lead-model muted">
              {modelName(store.fanout()?.leadModel ?? null)}
            </p>
            <p class="fanout-lead-summary">
              {plan()?.summary ?? store.fanout()?.leadSummary ?? "The lead is drafting a plan."}
            </p>
            <Show when={store.fanout()?.warning}>
              {(warning) => <p class="fanout-warning">{warning()}</p>}
            </Show>
            <details class="fanout-timeline">
              <summary>What the lead did</summary>
              <p>
                The lead investigated the repository with read-only tools before returning this
                plan. Live tool events are shown for chats, not for the planning turn yet.
              </p>
            </details>
          </div>

          <Show
            when={(plan()?.questions.length ?? 0) > 0}
            fallback={
              <div class="fanout-no-questions">
                <p>No clarifying questions. The plan is ready for review.</p>
              </div>
            }
          >
            <div class="fanout-questions-head">
              <h2>Clarifying questions</h2>
              <span class="fanout-question-count mono">
                {plan()?.questions.length ?? 0}
              </span>
            </div>
            <For each={plan()?.questions ?? []}>
              {(question, index) => (
                <article class="fanout-question" aria-label={`Question ${index() + 1}`}>
                  <div class="fanout-question-number mono">{index() + 1}</div>
                  <p class="fanout-question-text">{question.question}</p>
                  <div class="fanout-options" role="group" aria-label="Suggested answers">
                    <For each={question.options}>
                      {(option) => (
                        <button
                          class={questionOptionClass(question, option.label)}
                          type="button"
                          disabled={!editable()}
                          onClick={() => answerQuestionWith(question.id, option.label)}
                        >
                          <span>{option.label}</span>
                          <Show when={option.recommended || question.defaultAnswer === option.label}>
                            <span class="fanout-option-tag">Recommended</span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                  <div class="fanout-question-custom">
                    <input
                      class="fanout-input"
                      type="text"
                      placeholder="Type a custom answer"
                      value={customAnswers()[question.id] ?? ""}
                      disabled={!editable()}
                      onInput={(event) =>
                        setCustomAnswer(question.id, event.currentTarget.value)
                      }
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          answerQuestionWith(
                            question.id,
                            customAnswers()[question.id] ?? "",
                          );
                        }
                      }}
                    />
                    <button
                      class="button button-small"
                      type="button"
                      disabled={
                        !editable() ||
                        (customAnswers()[question.id] ?? "").trim().length === 0
                      }
                      onClick={() =>
                        answerQuestionWith(question.id, customAnswers()[question.id] ?? "")
                      }
                    >
                      Answer
                    </button>
                  </div>
                  <div class="fanout-question-foot">
                    <Show when={question.answer !== null}>
                      <span class="fanout-answered">Answer: {question.answer}</span>
                    </Show>
                    <Show when={question.answer === null && question.defaultAnswer !== null}>
                      <span class="muted">
                        Default if unanswered: {question.defaultAnswer}
                      </span>
                    </Show>
                    <span class="spacer" />
                  </div>
                </article>
              )}
            </For>
          </Show>

          <div class="fanout-composer-label">
            <span class="fanout-composer-lock" aria-hidden="true">
              ✦
            </span>
            <span>Plans only, no edits</span>
            <span class="spacer" />
            <span class="muted">The lead cannot write files during planning</span>
          </div>
        </section>

        <aside class="fanout-plan-pane" aria-label="Draft plan">
          <div class="fanout-plan-head">
            <div class="fanout-plan-title-line">
              <h2>Plan · draft {plan()?.draft ?? 1}</h2>
              <Show when={answerNotice() && editable()}>
                <span class="fanout-updated">Plan updated from your answer</span>
              </Show>
              <Show when={!editable()}>
                <span class="fanout-updated">Approved · read-only</span>
              </Show>
            </div>
            <Show when={stats()}>
              {(summary) => (
                <div class="fanout-stats">
                  <span class="fanout-stat">
                    <strong>{summary().subAgents}</strong> sub-agents
                  </span>
                  <span class="fanout-stat">
                    <strong>{summary().tasks}</strong> tasks
                  </span>
                  <label class="fanout-stat fanout-parallel">
                    max
                    <select
                      class="fanout-select fanout-select-inline"
                      aria-label="Maximum parallel sub-agents"
                      value={summary().maxParallel}
                      disabled={!editable()}
                      onChange={(event) => setParallel(Number(event.currentTarget.value))}
                    >
                      <For each={[1, 2, 3, 4, 5, 6, 7, 8]}>
                        {(value) => <option value={value}>{value}</option>}
                      </For>
                    </select>
                    parallel
                  </label>
                  <span class="fanout-stat">{summary().estimate}</span>
                  <Show when={summary().unanswered > 0}>
                    <span class="fanout-stat fanout-stat-warn">
                      {summary().unanswered} unanswered
                    </span>
                  </Show>
                </div>
              )}
            </Show>
            <Show when={(stats()?.subAgents ?? 0) > 8}>
              <p class="fanout-warning">
                Over 8 sub-agents is costly to coordinate. Consider merging tasks.
              </p>
            </Show>
            <div class="fanout-plan-controls">
              <label class="fanout-field fanout-branch-field">
                <span>Target branch</span>
                <input
                  class="fanout-input mono"
                  type="text"
                  value={branchDraft()}
                  disabled={!editable()}
                  onChange={(event) => setBranchDraft(event.currentTarget.value)}
                  onBlur={() => commitBranch()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                />
              </label>
              <label class="fanout-field fanout-budget-field">
                <span>Token budget</span>
                <input
                  class="fanout-input mono"
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={plan()?.budgetTokens ?? ""}
                  disabled={!editable()}
                  onChange={(event) => setBudget(event.currentTarget.value)}
                />
              </label>
              <Show when={comparison()}>
                <button
                  class="button button-small button-quiet"
                  type="button"
                  onClick={() => setCompare((open) => !open)}
                >
                  {compare() ? "Hide comparison" : `Compare with draft ${String((plan()?.draft ?? 1) - 1)}`}
                </button>
              </Show>
            </div>
            <Show when={compare() && comparison()}>
              {(diff) => (
                <div class="fanout-compare">
                  <Show when={diff().added.length > 0}>
                    <p>
                      <span class="fanout-compare-add">Added</span>{" "}
                      {diff().added.map((task) => task.role).join(", ")}
                    </p>
                  </Show>
                  <Show when={diff().removed.length > 0}>
                    <p>
                      <span class="fanout-compare-del">Removed</span>{" "}
                      {diff().removed.map((task) => task.role).join(", ")}
                    </p>
                  </Show>
                  <Show when={diff().changed.length > 0}>
                    <p>
                      <span class="fanout-compare-change">Changed</span>{" "}
                      {diff().changed.map((task) => task.role).join(", ")}
                    </p>
                  </Show>
                  <Show
                    when={
                      diff().added.length === 0 &&
                      diff().removed.length === 0 &&
                      diff().changed.length === 0
                    }
                  >
                    <p class="muted">No task-level changes between these drafts.</p>
                  </Show>
                </div>
              )}
            </Show>
          </div>

          <div class="fanout-plan-scroll">
            <div class="fanout-task-tools">
              <button
                class="button button-small"
                type="button"
                disabled={!editable()}
                onClick={addTaskToPlan}
              >
                Add task
              </button>
              <button
                class="button button-small"
                type="button"
                disabled={!editable() || selected().length !== 2}
                title="Select two task cards to combine them"
                onClick={mergeSelected}
              >
                Merge selected
              </button>
              <span class="spacer" />
              <button
                class="button button-small button-quiet"
                type="button"
                disabled={!editable() || undoStack().length === 0}
                title="Undo the last plan edit (Ctrl+Z)"
                onClick={undo}
              >
                Undo
              </button>
            </div>

            <For each={plan()?.tasks ?? []}>
              {(task) => (
                <article
                  class="fanout-task"
                  classList={{
                    "is-editing": editingId() === task.id,
                    "is-selected": selected().includes(task.id),
                    "is-lead": task.lead,
                  }}
                  draggable={editable() && !task.lead && editingId() !== task.id}
                  onDragStart={(event) => {
                    dragTaskId = task.id;
                    event.dataTransfer?.setData("text/plain", task.id);
                    if (event.dataTransfer !== null) {
                      event.dataTransfer.effectAllowed = "move";
                    }
                  }}
                  onDragOver={(event) => {
                    if (dragTaskId === null || dragTaskId === task.id) {
                      return;
                    }
                    event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragTaskId !== null) {
                      reorderTask(dragTaskId, task.id);
                    }
                    dragTaskId = null;
                  }}
                  onDragEnd={() => {
                    dragTaskId = null;
                  }}
                  onClick={(event) => {
                    const target = event.target;
                    if (
                      target instanceof Element &&
                      target.closest("button, input, select, textarea, label") !== null
                    ) {
                      return;
                    }
                    toggleEditor(task);
                  }}
                >
                  <div class="fanout-task-head">
                    <Show when={!task.lead}>
                      <input
                        class="fanout-task-select"
                        type="checkbox"
                        aria-label={`Select ${task.role} for merging`}
                        checked={selected().includes(task.id)}
                        disabled={!editable()}
                        onChange={() => toggleSelected(task.id)}
                      />
                    </Show>
                    <span class={`fanout-role ${task.lead ? "is-lead" : ""}`}>{task.role}</span>
                    <span class="fanout-task-title">{task.title}</span>
                    <span class="fanout-estimate">{task.estimate}</span>
                  </div>
                  <div class="fanout-task-badges">
                    <Show when={task.edited}>
                      <span class="fanout-badge">Edited by you</span>
                    </Show>
                    <Show when={task.changed}>
                      <span class="fanout-badge is-changed">Changed</span>
                    </Show>
                    <Show when={modelWarning(task)}>
                      {(warning) => <span class="fanout-badge is-warn">{warning()}</span>}
                    </Show>
                  </div>
                  <p class="fanout-task-desc">{task.description || "No description yet."}</p>
                  <div class="fanout-task-meta">
                    <span class="fanout-dep">{dependencyLabel(task)}</span>
                    <span class="fanout-task-model">{modelName(task.model)}</span>
                  </div>
                  <div class="fanout-task-scope mono">
                    {task.scope.length === 0 ? "No file scope" : task.scope.join(" · ")}
                  </div>
                  <Show when={overlapNote(task)}>
                    {(note) => <p class="fanout-warning">{note()}</p>}
                  </Show>

                  <Show when={editingId() === task.id ? editorDraft() : null}>
                    {(draft) => (
                      <div class="fanout-editor">
                        <label class="fanout-field">
                          <span>Title</span>
                          <input
                            class="fanout-input"
                            type="text"
                            value={draft().title}
                            disabled={!editable()}
                            onInput={(event) =>
                              setEditorDraft({ ...draft(), title: event.currentTarget.value })
                            }
                          />
                        </label>
                        <label class="fanout-field">
                          <span>Description</span>
                          <input
                            class="fanout-input"
                            type="text"
                            value={draft().description}
                            disabled={!editable()}
                            onInput={(event) =>
                              setEditorDraft({
                                ...draft(),
                                description: event.currentTarget.value,
                              })
                            }
                          />
                        </label>
                        <label class="fanout-field">
                          <span>Brief for the sub-agent</span>
                          <textarea
                            class="fanout-input fanout-textarea"
                            rows={3}
                            value={draft().brief}
                            disabled={!editable()}
                            onInput={(event) =>
                              setEditorDraft({ ...draft(), brief: event.currentTarget.value })
                            }
                          />
                        </label>
                        <label class="fanout-field">
                          <span>File scope · one glob per line</span>
                          <textarea
                            class="fanout-input fanout-textarea mono"
                            rows={3}
                            value={draft().scopeText}
                            disabled={!editable()}
                            onInput={(event) =>
                              setEditorDraft({
                                ...draft(),
                                scopeText: event.currentTarget.value,
                              })
                            }
                          />
                        </label>
                        <div class="fanout-field-row">
                          <label class="fanout-field">
                            <span>Model</span>
                            <select
                              class="fanout-select"
                              value={draft().model}
                              disabled={!editable()}
                              onChange={(event) =>
                                setEditorDraft({ ...draft(), model: event.currentTarget.value })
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
                                    {model.enabled ? "" : " (unavailable)"}
                                  </option>
                                )}
                              </For>
                              <Show
                                when={
                                  draft().model.length > 0 &&
                                  !store
                                    .models()
                                    .some(
                                      (model) =>
                                        `${model.providerID}/${model.id}` === draft().model,
                                    )
                                }
                              >
                                <option value={draft().model}>{draft().model} (not connected)</option>
                              </Show>
                            </select>
                          </label>
                          <label class="fanout-field">
                            <span>Autonomy</span>
                            <select
                              class="fanout-select"
                              value={draft().autonomy}
                              disabled={!editable()}
                              onChange={(event) =>
                                setEditorDraft({
                                  ...draft(),
                                  autonomy: event.currentTarget.value as FanoutTaskAutonomy,
                                })
                              }
                            >
                              <For each={AUTONOMY_OPTIONS}>
                                {(level) => <option value={level}>{level}</option>}
                              </For>
                            </select>
                          </label>
                          <label class="fanout-field">
                            <span>Estimate</span>
                            <input
                              class="fanout-input"
                              type="text"
                              value={draft().estimate}
                              disabled={!editable()}
                              onInput={(event) =>
                                setEditorDraft({
                                  ...draft(),
                                  estimate: event.currentTarget.value,
                                })
                              }
                            />
                          </label>
                        </div>
                        <label class="fanout-field">
                          <span>Definition of done</span>
                          <input
                            class="fanout-input"
                            type="text"
                            value={draft().doneWhen}
                            disabled={!editable()}
                            onInput={(event) =>
                              setEditorDraft({ ...draft(), doneWhen: event.currentTarget.value })
                            }
                          />
                        </label>
                        <Show
                          when={!task.lead}
                          fallback={
                            <p class="muted">
                              The lead integrates every task and cannot be removed.
                            </p>
                          }
                        >
                          <fieldset class="fanout-deps">
                            <legend>Depends on</legend>
                            <For
                              each={(plan()?.tasks ?? []).filter(
                                (entry) => !entry.lead && entry.id !== task.id,
                              )}
                            >
                              {(other) => (
                                <label class="fanout-dep-option">
                                  <input
                                    type="checkbox"
                                    checked={draft().dependsOn.includes(other.id)}
                                    disabled={!editable()}
                                    onChange={(event) => {
                                      const dependsOn = event.currentTarget.checked
                                        ? [...draft().dependsOn, other.id]
                                        : draft().dependsOn.filter((id) => id !== other.id);
                                      setEditorDraft({ ...draft(), dependsOn });
                                    }}
                                  />
                                  {other.role} · {other.title}
                                </label>
                              )}
                            </For>
                          </fieldset>
                        </Show>
                        <div class="fanout-editor-actions">
                          <span class="fanout-editor-note">Changes apply when you click Done.</span>
                          <span class="spacer" />
                          <button
                            class="button button-small"
                            type="button"
                            onClick={() => commitEditor()}
                          >
                            Done
                          </button>
                        </div>
                      </div>
                    )}
                  </Show>

                  <div class="fanout-task-actions">
                    <Show when={!task.lead}>
                      <button
                        class="fanout-icon-button"
                        type="button"
                        title="Move earlier"
                        aria-label={`Move ${task.role} earlier`}
                        disabled={!editable() || moveTaskDisabled(task, -1)}
                        onClick={() => editPlan((current) => moveTask(current, task.id, -1))}
                      >
                        ↑
                      </button>
                      <button
                        class="fanout-icon-button"
                        type="button"
                        title="Move later"
                        aria-label={`Move ${task.role} later`}
                        disabled={!editable() || moveTaskDisabled(task, 1)}
                        onClick={() => editPlan((current) => moveTask(current, task.id, 1))}
                      >
                        ↓
                      </button>
                      <button
                        class="fanout-icon-button"
                        type="button"
                        title="Split into two tasks"
                        aria-label={`Split ${task.role}`}
                        disabled={!editable()}
                        onClick={() => editPlan((current) => splitTask(current, task.id))}
                      >
                        Split
                      </button>
                      <button
                        class="fanout-icon-button is-danger"
                        type="button"
                        title="Remove this task"
                        aria-label={`Remove ${task.role}`}
                        disabled={!editable()}
                        onClick={() => requestRemove(task)}
                      >
                        Remove
                      </button>
                    </Show>
                  </div>
                </article>
              )}
            </For>

            <Show when={validation().errors.length > 0}>
              <div class="fanout-validation">
                <For each={validation().errors}>
                  {(error) => <p class="fanout-error">{error}</p>}
                </For>
              </div>
            </Show>
          </div>

          <div class="fanout-plan-foot">
            <Show
              when={editable()}
              fallback={
                <>
                  <span class="fanout-foot-note muted">Approved plan v1 · read-only</span>
                  <span class="spacer" />
                  <button
                    class="button button-small"
                    type="button"
                    onClick={() => setTab("run")}
                  >
                    Open run board
                  </button>
                </>
              }
            >
              <span class="fanout-foot-note muted">Nothing runs until you approve.</span>
              <span class="spacer" />
              <button
                class="button button-small button-primary"
                type="button"
                disabled={
                  plan() === null ||
                  validation().errors.length > 0 ||
                  (stats()?.subAgents ?? 0) === 0
                }
                onClick={() => void openPreflight()}
              >
                Approve and fan out
              </button>
            </Show>
          </div>
        </aside>
      </div>
    );
  }

  /** Run a card action against the freshest plan, committing any open editor first. */
  function editPlan(transform: (current: FanoutPlan) => FanoutPlan): void {
    if (editingId() !== null) {
      commitEditor();
    }
    const current = plan();
    if (current !== null) {
      apply(transform(current));
    }
  }

  function moveTaskDisabled(task: FanoutTask, delta: number): boolean {
    const current = plan();
    if (current === null || task.lead) {
      return true;
    }
    const workers = current.tasks.filter((entry) => !entry.lead);
    const index = workers.findIndex((entry) => entry.id === task.id);
    const target = index + delta;
    return index < 0 || target < 0 || target >= workers.length;
  }

  function RunBoard(): JSX.Element {
    const [clock, setClock] = createSignal(Date.now());
    const [answeringId, setAnsweringId] = createSignal<string | null>(null);
    const [customAnswer, setCustomAnswer] = createSignal("");
    const [reviewItem, setReviewItem] = createSignal<FanoutInboxItem | null>(null);
    const [detailTaskId, setDetailTaskId] = createSignal<string | null>(null);
    const [startEarlyTask, setStartEarlyTask] = createSignal<FanoutTask | null>(null);
    const [highlightedTask, setHighlightedTask] = createSignal<string | null>(null);
    const [detailMessage, setDetailMessage] = createSignal("");
    const [detailNotes, setDetailNotes] = createSignal("");
    const [detailModel, setDetailModel] = createSignal("");
    const [detailAutonomy, setDetailAutonomy] = createSignal<FanoutTaskAutonomy>("medium");
    const [stopFanoutConfirm, setStopFanoutConfirm] = createSignal(false);

    useEscapeClose(() => detailTaskId() !== null, () => setDetailTaskId(null));
    useEscapeClose(() => reviewItem() !== null, () => setReviewItem(null));
    useEscapeClose(() => startEarlyTask() !== null, () => setStartEarlyTask(null));
    useEscapeClose(() => stopFanoutConfirm(), () => setStopFanoutConfirm(false));

    const run = (): FanoutRun | null => store.fanout()?.run ?? null;
    const lanes = (): readonly FanoutLane[] => run()?.lanes ?? [];
    const laneFor = (taskId: string): FanoutLane | undefined =>
      lanes().find((lane) => lane.taskId === taskId);
    const taskFor = (taskId: string): FanoutTask | undefined =>
      plan()?.tasks.find((task) => task.id === taskId);
    const openInbox = createMemo(
      () => (run()?.inbox ?? []).filter((item) => item.status === "open"),
    );
    const counts = createMemo(() => (run() === null ? null : laneCounts(run() as FanoutRun)));
    const workerLanes = createMemo(() =>
      lanes().filter((lane) => taskFor(lane.taskId)?.lead !== true),
    );
    const totalTokens = createMemo(() =>
      lanes().reduce((total, lane) => total + lane.tokens, 0),
    );
    const workerDone = createMemo(
      () => workerLanes().filter((lane) => lane.state === "done").length,
    );
    const workerRunning = createMemo(
      () => workerLanes().filter((lane) => lane.state === "running").length,
    );
    const workerNeedsYou = createMemo(
      () => workerLanes().filter((lane) => lane.state === "needs-you").length,
    );
    const workerFailed = createMemo(
      () =>
        workerLanes().filter(
          (lane) => lane.state === "failed" || lane.state === "blocked",
        ).length,
    );
    const workerStopped = createMemo(
      () => workerLanes().filter((lane) => lane.state === "stopped").length,
    );
    const runActive = (): boolean => run()?.active === true;

    onMount(() => {
      const timer = window.setInterval(() => setClock(Date.now()), 1000);
      onCleanup(() => window.clearInterval(timer));
    });

    function focusLane(taskId: string): void {
      setHighlightedTask(taskId);
      document
        .getElementById(`fanout-lane-${taskId}`)
        ?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      window.setTimeout(() => setHighlightedTask(null), 1800);
    }

    function laneStateClass(lane: FanoutLane | undefined): string {
      if (lane === undefined) {
        return "is-queued";
      }
      switch (lane.state) {
        case "done":
          return "is-done";
        case "running":
          return "is-running";
        case "needs-you":
          return "is-needs-you";
        case "paused":
          return "is-paused";
        case "failed":
        case "blocked":
          return "is-failed";
        case "stopped":
        case "skipped":
          return "is-stopped";
        default:
          return "is-queued";
      }
    }

    function laneDot(state: FanoutLane["state"]): string {
      switch (state) {
        case "done":
          return "dot-ok";
        case "running":
          return "dot-running";
        case "needs-you":
        case "paused":
          return "dot-warn";
        case "failed":
        case "blocked":
          return "dot-error";
        case "stopped":
        case "skipped":
          return "dot-cancelled";
        default:
          return "dot-idle";
      }
    }

    const map = createMemo(() => {
      const currentPlan = plan();
      const currentRun = run();
      if (currentPlan === null || currentRun === null) {
        return null;
      }
      const depth = new Map<string, number>();
      const depthOf = (taskId: string, stack: Set<string>): number => {
        const cached = depth.get(taskId);
        if (cached !== undefined) {
          return cached;
        }
        if (stack.has(taskId)) {
          return 0;
        }
        stack.add(taskId);
        const task = currentPlan.tasks.find((entry) => entry.id === taskId);
        const value =
          task === undefined || task.dependsOn.length === 0
            ? 0
            : 1 + Math.max(...task.dependsOn.map((dependency) => depthOf(dependency, stack)));
        stack.delete(taskId);
        depth.set(taskId, value);
        return value;
      };
      for (const task of currentPlan.tasks) {
        depthOf(task.id, new Set());
      }
      const groups = new Map<number, FanoutTask[]>();
      for (const task of currentPlan.tasks) {
        const level = depth.get(task.id) ?? 0;
        groups.set(level, [...(groups.get(level) ?? []), task]);
      }
      const compact = currentPlan.tasks.length > 8;
      const positions = new Map<string, { x: number; y: number }>();
      let maxLevel = 0;
      let maxRows = 1;
      for (const [level, tasks] of [...groups.entries()].sort((left, right) => left[0] - right[0])) {
        maxLevel = Math.max(maxLevel, level);
        maxRows = Math.max(maxRows, tasks.length);
        for (const [index, task] of tasks.entries()) {
          positions.set(task.id, { x: 8 + level * 176, y: 8 + index * 54 });
        }
      }
      const nodes = currentPlan.tasks.map((task) => {
        const lane = currentRun.lanes.find((entry) => entry.taskId === task.id);
        const position = positions.get(task.id) ?? { x: 8, y: 8 };
        return {
          task,
          lane,
          x: position.x,
          y: position.y,
          label: compact ? task.role : `${task.role} ${lane ? laneShortState(lane) : "Wait"}`,
          title: `${task.role} · ${task.title} · ${lane ? laneStateLabel(lane) : "Queued"}`,
        };
      });
      const edges: {
        id: string;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
        solid: boolean;
      }[] = [];
      for (const task of currentPlan.tasks) {
        const target = positions.get(task.id);
        if (target === undefined) {
          continue;
        }
        for (const dependency of task.dependsOn) {
          const source = positions.get(dependency);
          const sourceLane = currentRun.lanes.find((entry) => entry.taskId === dependency);
          const targetLane = currentRun.lanes.find((entry) => entry.taskId === task.id);
          const sourceTask = currentPlan.tasks.find((entry) => entry.id === dependency);
          if (source === undefined || sourceTask === undefined) {
            continue;
          }
          edges.push({
            id: `${dependency}-${task.id}`,
            x1: source.x + 146,
            y1: source.y + 20,
            x2: target.x,
            y2: target.y + 20,
            solid: sourceLane?.state === "done" && targetLane?.state !== "queued",
          });
        }
      }
      return {
        nodes,
        edges,
        compact,
        width: Math.max(280, 8 + maxLevel * 176 + 156),
        height: Math.max(80, 8 + maxRows * 54),
      };
    });

    const parallelSummary = (): string => {
      if (store.fanout()?.status === "done") {
        return "Every task finished";
      }
      if (store.fanout()?.status === "paused") {
        return "Fanout paused";
      }
      if (store.fanout()?.status === "failed") {
        return "Run failed";
      }
      if (store.fanout()?.status === "stopped") {
        return "Run stopped";
      }
      const needing = workerLanes().filter((lane) => lane.state === "needs-you");
      if (needing.length > 0) {
        return `${needing.map((lane) => lane.role).join(" and ")} ${needing.length === 1 ? "needs" : "need"} you`;
      }
      const running = workerLanes().filter((lane) => lane.state === "running");
      if (running.length >= 2) {
        return `${running.map((lane) => lane.role).join(" and ")} run in parallel`;
      }
      if (running.length === 1) {
        return `${running[0]?.role ?? "One task"} is running`;
      }
      if (workerDone() === workerLanes().length && workerLanes().length > 0) {
        return "Every task finished";
      }
      return "Waiting for the next task";
    };

    const mapDescription = (): string => {
      const current = map();
      if (current === null) {
        return "The dependency map is not available.";
      }
      const nodes = current.nodes
        .map((node) => `${node.task.role} ${node.lane ? laneStateLabel(node.lane) : "Queued"}`)
        .join(", ");
      return `Dependency map in plan order: ${nodes}. ${parallelSummary()}.`;
    };

    async function answerItem(item: FanoutInboxItem, answer: string): Promise<void> {
      const value = answer.trim();
      if (value.length === 0) {
        return;
      }
      await store.answerFanoutItem(item.id, value);
      setAnsweringId(null);
      setCustomAnswer("");
      setReviewItem(null);
    }

    const detailTask = createMemo(() => {
      const id = detailTaskId();
      return id === null ? null : (taskFor(id) ?? null);
    });
    const detailLane = createMemo(() => {
      const id = detailTaskId();
      return id === null ? null : (laneFor(id) ?? null);
    });
    const detailSession = (): string | null => detailLane()?.sessionId ?? null;
    const detailMessageIds = (): readonly string[] =>
      store.laneMessageIds(detailSession());
    const detailMessages = () => store.laneMessages(detailSession());
    const detailTurns = createMemo(() => assistantTurnInfo(detailMessages()));

    // Keep the newest part of the transcript in view. Follow new messages and
    // streaming text only while the reader is already near the bottom, and
    // always jump to the end the first time a lane's history lands.
    let transcriptElement: HTMLDivElement | undefined;
    let transcriptSession: string | null = null;
    let transcriptCount = 0;
    let transcriptHeight = 0;
    let transcriptTimer: number | undefined;
    const scrollTranscript = (): void => {
      const toBottom = (): void => {
        transcriptTimer = undefined;
        if (transcriptElement !== undefined) {
          transcriptElement.scrollTop = transcriptElement.scrollHeight;
        }
      };
      // Message bodies settle over the next frame (markdown, fonts, tool
      // panels), so scroll once now and once after layout instead of trusting
      // the first height read.
      toBottom();
      if (transcriptTimer !== undefined) {
        window.clearTimeout(transcriptTimer);
      }
      transcriptTimer = window.setTimeout(toBottom, 80);
    };
    createEffect(() => {
      const session = detailSession();
      const count = detailMessageIds().length;
      const element = transcriptElement;
      const height = element?.scrollHeight ?? 0;
      if (session !== transcriptSession) {
        transcriptSession = session;
        transcriptCount = count;
        transcriptHeight = height;
        if (count > 0) {
          scrollTranscript();
        }
        return;
      }
      const grew = height > transcriptHeight || count > transcriptCount;
      const nearBottom =
        element === undefined ||
        transcriptHeight - element.scrollTop - element.clientHeight < 96;
      transcriptCount = count;
      transcriptHeight = height;
      if (grew && nearBottom) {
        scrollTranscript();
      }
    });

    createEffect(() => {
      const focus = store.fanoutFocusTaskId();
      if (focus === null) {
        return;
      }
      // Consume every request, including a repeat of the task whose detail was
      // just closed: the store clears the signal in between, so a stale
      // "already focused" guard would swallow the second click from the rail.
      setTab("run");
      setDetailTaskId(focus);
      store.setFanoutFocusTaskId(null);
    });

    let seededDetail: string | null = null;
    createEffect(() => {
      const id = detailTaskId();
      if (id === seededDetail) {
        return;
      }
      seededDetail = id;
      if (id === null) {
        return;
      }
      const current = laneFor(id);
      setDetailMessage("");
      setDetailNotes("");
      setDetailModel(current?.model ?? "");
      setDetailAutonomy(current?.autonomy ?? "medium");
      if (current?.sessionId !== null && current?.sessionId !== undefined) {
        void store.loadFanoutLaneHistory(current.sessionId);
      }
    });

    function Lane(props: { readonly taskId: string }): JSX.Element {
      const lane = (): FanoutLane | undefined => laneFor(props.taskId);
      const task = (): FanoutTask | undefined => taskFor(props.taskId);
      const blockers = () => {
        const currentPlan = plan();
        const currentRun = run();
        const currentTask = task();
        if (currentPlan === null || currentRun === null || currentTask === undefined) {
          return null;
        }
        return dependencyBlockers(currentPlan, currentRun, currentTask);
      };
      const action = (): "open" | "answer" | "early" | "retry" => {
        const current = lane();
        if (current === undefined) {
          return "open";
        }
        // A stopped or failed lane can be retried even after the run itself
        // stopped making progress; only an explicitly stopped run stays put.
        if (
          (current.state === "failed" || current.state === "stopped") &&
          store.fanout()?.status !== "stopped" &&
          store.fanout()?.status !== "done"
        ) {
          return "retry";
        }
        if (current.state === "needs-you") {
          return "answer";
        }
        if (!runActive() || store.fanout()?.status !== "running") {
          return "open";
        }
        if (current.state === "queued" && task()?.lead !== true) {
          const blocking = blockers();
          if (
            blocking !== null &&
            (blocking.waitingOn.length > 0 || blocking.active.length > 0)
          ) {
            return "early";
          }
        }
        return "open";
      };
      const actionLabel = (): string => {
        switch (action()) {
          case "answer":
            return "Answer";
          case "early":
            return "Start early";
          case "retry":
            return "Retry";
          default:
            return "Open";
        }
      };
      let stepsElement: HTMLDivElement | undefined;
      let lastCurrent = -2;
      createEffect(() => {
        const current = lane();
        if (current === undefined) {
          return;
        }
        const index = current.steps.findIndex((step) => step.status === "current");
        if (index === lastCurrent) {
          return;
        }
        lastCurrent = index;
        if (index < 0) {
          return;
        }
        queueMicrotask(() => {
          const node = stepsElement?.querySelector(`[data-step="${String(index)}"]`);
          if (node instanceof HTMLElement) {
            node.scrollIntoView({ block: "nearest" });
          }
        });
      });

      return (
        <Show when={lane()}>
          {(current) => (
            <article
              id={`fanout-lane-${props.taskId}`}
              class={laneStatusClass(current())}
              classList={{
                "is-highlighted": highlightedTask() === props.taskId,
                "is-lead": task()?.lead === true,
              }}
              title="Open the sub-agent detail"
              onClick={(event) => {
                const target = event.target;
                if (
                  target instanceof Element &&
                  target.closest("button, input, select, textarea, a") !== null
                ) {
                  return;
                }
                setDetailTaskId(props.taskId);
              }}
            >
              <header class="fanout-lane-head">
                <span class={`fanout-role ${task()?.lead ? "is-lead" : ""}`}>
                  {current().role}
                </span>
                <span class="fanout-lane-title" title={current().title}>
                  {current().title}
                </span>
                <span class="fanout-lane-branch mono" title={current().branch}>
                  {current().branch || "No worktree"}
                </span>
                <span class="fanout-lane-diff mono">
                  +{current().additions} −{current().deletions}
                </span>
              </header>
              <div class="fanout-lane-status">
                <span class={`dot ${laneDot(current().state)}`} aria-hidden="true" />
                <span>{laneStateLabel(current())}</span>
                <span class="spacer" />
                <span class="fanout-lane-elapsed mono">
                  {elapsedLabel(current().startedAt, current().finishedAt, clock())}
                </span>
              </div>
              <div
                class="fanout-lane-steps"
                ref={(element) => {
                  stepsElement = element;
                }}
              >
                <Show
                  when={current().steps.length > 0}
                  fallback={<p class="muted fanout-lane-empty">No step plan yet.</p>}
                >
                  <For each={current().steps}>
                    {(step, index) => (
                      <div
                        class={`fanout-step is-${step.status}`}
                        data-step={index()}
                        classList={{ "is-changed": step.changed }}
                      >
                        <span class="fanout-step-mark" aria-hidden="true">
                          {step.status === "done" ? "✓" : step.status === "current" ? "▪" : "○"}
                        </span>
                        <span class="fanout-step-text">{step.content}</span>
                        <Show when={step.changed && current().state !== "done"}>
                          <span class="fanout-step-changed">Changed</span>
                        </Show>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
              <div class="fanout-lane-now">
                <span class="fanout-now-label">NOW</span>
                <span class="fanout-now-value mono">
                  {current().state === "needs-you"
                    ? (current().question ?? "Waiting for you")
                    : current().now !== null
                      ? `${current().now?.tool ?? ""} ${current().now?.target ?? ""}`.trim()
                      : current().state === "queued"
                        ? (current().reason ?? "Queued")
                        : current().state === "done"
                          ? "Handoff ready"
                          : current().state === "failed"
                            ? (current().error ?? "Failed")
                            : current().state === "stopped"
                            ? "Stopped"
                            : current().state === "paused"
                            ? "Paused"
                            : current().state === "skipped"
                              ? "Skipped by you"
                              : current().state === "running"
                                ? (current().activity ?? "—")
                                : "—"}
                </span>
              </div>
              <Show when={current().state === "running" && current().activity}>
                {(activity) => (
                  <p class="fanout-activity-line mono" title={activity()}>
                    {activity()}
                  </p>
                )}
              </Show>
              <Show when={current().handoff}>
                {(handoff) => (
                  <div class="fanout-handoff">
                    <p>{handoff()}</p>
                  </div>
                )}
              </Show>
              <Show
                when={
                  current().error !== null &&
                  (current().state === "failed" || current().state === "stopped")
                }
              >
                <p class="fanout-error fanout-lane-error">{current().error}</p>
              </Show>
              <footer class="fanout-lane-foot">
                <span class="fanout-lane-model">{modelName(current().model)}</span>
                <span class="fanout-lane-tokens mono">
                  {formatTokens(current().tokens)} tokens
                </span>
                <span class="spacer" />
                <button
                  class="button button-small"
                  type="button"
                  onClick={() => {
                    const value = action();
                    if (value === "answer") {
                      document
                        .querySelector(".fanout-inbox")
                        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                      return;
                    }
                    if (value === "retry") {
                      void store.retryFanoutTask(current().taskId);
                      return;
                    }
                    if (value === "early") {
                      setStartEarlyTask(task() ?? null);
                      return;
                    }
                    setDetailTaskId(current().taskId);
                  }}
                >
                  {actionLabel()}
                </button>
              </footer>
            </article>
          )}
        </Show>
      );
    }

    return (
      <div class="fanout-run fanout-run-live">
        <div class="fanout-run-head">
          <div>
            <h2>Run board</h2>
            <p class="muted">
              The lead coordinates handoffs, scope conflicts and escalations. Integration into
              the target branch is not automated in this slice.
            </p>
          </div>
          <div class="fanout-run-controls">
            <Show when={store.fanout()?.status === "running"}>
              <button
                class="button button-small"
                type="button"
                onClick={() => void store.pauseFanout()}
              >
                Pause
              </button>
            </Show>
            <Show when={store.fanout()?.status === "paused"}>
              <button
                class="button button-small button-primary"
                type="button"
                onClick={() => void store.resumeFanout()}
              >
                Resume
              </button>
            </Show>
            <Show
              when={
                store.fanout()?.status === "running" ||
                store.fanout()?.status === "paused"
              }
            >
              <button
                class="button button-small button-danger"
                type="button"
                onClick={() => setStopFanoutConfirm(true)}
              >
                Stop fanout
              </button>
            </Show>
            <button
              class="button button-small button-quiet"
              type="button"
              title="Opens the session that produced the plan. It is not connected to the running agents."
              onClick={() => void store.openFanoutLead()}
            >
              Planner chat
            </button>
          </div>
          <span class="fanout-run-branch mono">
            {store.fanout()?.plan.targetBranch ?? ""}
          </span>
        </div>

        <Show
          when={
            run() !== null &&
            run()?.active !== true &&
            store.fanout()?.status !== "done"
          }
        >
          <div class="fanout-run-inactive">
            <p>
              {store.fanout()?.status === "paused"
                ? "Griphook closed during this run. Resume to continue; interrupted turns restart from their last saved state."
                : "This run stopped before it finished. Recover it to keep verified handoffs and retry the unfinished lanes, or start a new fanout."}
            </p>
            <Show when={store.fanout()?.status === "failed"}>
              <button
                class="button button-small"
                type="button"
                onClick={() => void store.recoverFanoutRun()}
              >
                Recover run
              </button>
            </Show>
          </div>
        </Show>

        <div class="fanout-run-top">
          <section class="fanout-map-wrap" aria-label="Dependency map">
            <div class="fanout-map-head">
              <div>
                <h3>Dependency map</h3>
                <p class="muted">{parallelSummary()}</p>
              </div>
              <span class="fanout-map-count mono">
                {workerDone()} / {workerLanes().length} done
              </span>
            </div>
            <p class="visually-hidden">{mapDescription()}</p>
            <Show when={map()} fallback={<p class="muted">No plan tasks yet.</p>}>
              {(current) => (
                <div class="fanout-map-scroll">
                  <div
                    class="fanout-map-canvas"
                    style={{
                      width: `${String(current().width)}px`,
                      height: `${String(current().height)}px`,
                    }}
                  >
                    <svg
                      class="fanout-map-edges"
                      width={current().width}
                      height={current().height}
                      aria-hidden="true"
                    >
                      <For each={current().edges}>
                        {(edge) => (
                          <line
                            x1={edge.x1}
                            y1={edge.y1}
                            x2={edge.x2}
                            y2={edge.y2}
                            class={edge.solid ? "is-solid" : "is-dashed"}
                          />
                        )}
                      </For>
                    </svg>
                    <For each={current().nodes}>
                      {(node) => (
                        <button
                          class={`fanout-map-node ${laneStateClass(node.lane)} ${current().compact ? "is-compact" : ""}`}
                          type="button"
                          style={{
                            left: `${String(node.x)}px`,
                            top: `${String(node.y)}px`,
                          }}
                          title={node.title}
                          onClick={() => focusLane(node.task.id)}
                        >
                          <span class="fanout-map-role">{node.task.role}</span>
                          <Show when={!current().compact}>
                            <span class="fanout-map-state">
                              {node.lane ? laneShortState(node.lane) : "Wait"}
                            </span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </Show>
          </section>

          <section
            class="fanout-inbox"
            classList={{ "has-items": openInbox().length > 0 }}
            aria-label="Needs you"
          >
            <div class="fanout-inbox-head">
              <h3 aria-live="polite">
                <Show when={openInbox().length > 0}>
                  <span class="fanout-needs-dot" aria-hidden="true" />
                </Show>
                Needs you · {openInbox().length}
              </h3>
              <Show when={openInbox().length === 0}>
                <span class="fanout-inbox-ok mono">clear</span>
              </Show>
            </div>
            <Show
              when={openInbox().length > 0}
              fallback={
                <p class="muted fanout-inbox-empty">
                  Nothing needs you. The lead is handling questions.
                </p>
              }
            >
              <For each={openInbox()}>
                {(item) => (
                  <div class="fanout-inbox-item">
                    <div class="fanout-inbox-line">
                      <span
                        class={`fanout-role ${item.kind === "approval" || item.kind === "recovery" ? "is-warn" : ""}`}
                      >
                        {item.role}
                      </span>
                      <span class="fanout-inbox-kind">
                        {item.kind === "approval"
                          ? "Approval"
                          : item.kind === "recovery"
                            ? "Recovery"
                            : "Question"}
                      </span>
                      <span class="spacer" />
                      <button
                        class="button button-small"
                        type="button"
                        onClick={(event) => {
                          if (item.kind === "approval") {
                            setReviewItem(item);
                          } else {
                            const open = answeringId() !== item.id;
                            const card = event.currentTarget.closest(".fanout-inbox-item");
                            setAnsweringId(open ? item.id : null);
                            setCustomAnswer("");
                            if (open) {
                              // The panel renders below the card, past the
                              // inbox scroll edge; bring it into view.
                              requestAnimationFrame(() => {
                                card
                                  ?.querySelector(".fanout-answer-panel")
                                  ?.scrollIntoView({ block: "nearest" });
                                card?.querySelector("input")?.focus();
                              });
                            }
                          }
                        }}
                      >
                        {item.kind === "approval" ? "Review" : "Answer"}
                      </button>
                    </div>
                    <p class="fanout-inbox-text">{item.text}</p>
                    <Show when={item.files !== undefined && item.files.length > 0}>
                      <div class="fanout-inbox-files">
                        <span>Outside scope:</span>
                        <For each={item.files}>
                          {(file) => <span class="fanout-inbox-file mono">{file}</span>}
                        </For>
                      </div>
                    </Show>
                    <p class="fanout-inbox-reason muted">{item.reason}</p>
                    <Show when={answeringId() === item.id && item.kind !== "approval"}>
                      <div class="fanout-answer-panel">
                        <Show when={item.options.length > 0}>
                          <div class="fanout-answer-options">
                            <For each={item.options}>
                              {(option) => (
                                <button
                                  class="fanout-option"
                                  type="button"
                                  onClick={() => void answerItem(item, option)}
                                >
                                  {option}
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                        <div class="fanout-question-custom">
                          <input
                            class="fanout-input"
                            type="text"
                            placeholder={
                              item.kind === "recovery"
                                ? item.files !== undefined && item.files.length > 0
                                  ? `e.g. “Use ${item.files[0] ?? "this file"} too; it is required for this task”`
                                  : "Optional note — e.g. “keep the flagged file if it is required”"
                                : "Type an answer"
                            }
                            value={customAnswer()}
                            onInput={(event) => setCustomAnswer(event.currentTarget.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void answerItem(item, customAnswer());
                              }
                            }}
                          />
                          <button
                            class="button button-small"
                            type="button"
                            disabled={customAnswer().trim().length === 0}
                            onClick={() => void answerItem(item, customAnswer())}
                          >
                            Send
                          </button>
                        </div>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </section>
        </div>

        <div class="fanout-run-body">
          <div class="fanout-lanes-scroll">
            <div class="fanout-lanes">
              <For each={lanes().map((lane) => lane.taskId)}>
                {(taskId) => <Lane taskId={taskId} />}
              </For>
            </div>
          </div>

          <aside class="fanout-run-side" aria-label="Overall and lead activity">
            <section class="fanout-overall">
              <h3>Overall</h3>
              <div
                class="fanout-overall-bar"
                role="progressbar"
                aria-label="Tasks finished"
                aria-valuemin={0}
                aria-valuemax={Math.max(1, workerLanes().length)}
                aria-valuenow={workerDone()}
              >
                <span
                  class="fanout-overall-fill"
                  style={{
                    width: `${String(
                      Math.round((workerDone() / Math.max(1, workerLanes().length)) * 100),
                    )}%`,
                  }}
                />
              </div>
              <p class="fanout-overall-line">
                <strong>{workerDone()}</strong> of {workerLanes().length} done ·{" "}
                <strong>{workerRunning()}</strong> running ·{" "}
                <strong>{workerNeedsYou()}</strong> need you
                <Show when={workerStopped() > 0}>
                  {" "}
                  · <span class="fanout-warning">{workerStopped()} stopped</span>
                </Show>
                <Show when={workerFailed() > 0}>
                  {" "}
                  · <span class="fanout-warning">{workerFailed()} failed</span>
                </Show>
              </p>
              <div class="fanout-overall-meta">
                <span>{plan() === null ? "est. unknown" : planStats(plan() as FanoutPlan).estimate}</span>
                <span class="mono">
                  {formatTokens(totalTokens())}
                  {plan()?.budgetTokens === null || plan()?.budgetTokens === undefined
                    ? ""
                    : ` / ${formatTokens(plan()?.budgetTokens ?? 0)}`}{" "}
                  tokens
                </span>
                <span class="mono">{counts()?.total ?? 0} lanes</span>
              </div>
              <Show when={plan()?.budgetTokens !== null && plan()?.budgetTokens !== undefined}>
                <div
                  class="fanout-budget-bar"
                  role="meter"
                  aria-label="Fanout token budget"
                  aria-valuemin={0}
                  aria-valuemax={plan()?.budgetTokens ?? 0}
                  aria-valuenow={totalTokens()}
                >
                  <span
                    class="fanout-budget-fill"
                    classList={{
                      "is-warn": totalTokens() >= (plan()?.budgetTokens ?? 0) * 0.8,
                      "is-over": totalTokens() >= (plan()?.budgetTokens ?? 0),
                    }}
                    style={{
                      width: `${String(
                        Math.min(
                          100,
                          Math.round(
                            (totalTokens() / Math.max(1, plan()?.budgetTokens ?? 1)) * 100,
                          ),
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </Show>
            </section>

            <section class="fanout-feed">
              <h3>Lead activity</h3>
              <div class="fanout-feed-list">
                <Show
                  when={(run()?.feed ?? []).length > 0}
                  fallback={<p class="muted">The lead has not logged anything yet.</p>}
                >
                  <For each={(run()?.feed ?? []).slice(0, 80)}>
                    {(entry) => (
                      <div class="fanout-feed-entry">
                        <div class="fanout-feed-line">
                          <span class="fanout-feed-tag">LEAD</span>
                          <span class="fanout-feed-time mono">{feedTime(entry.at)}</span>
                          <Show when={entry.role}>
                            <span class="fanout-feed-role mono">{entry.role}</span>
                          </Show>
                        </div>
                        <p class="fanout-feed-text">{entry.text}</p>
                        <Show when={entry.paths.length > 0}>
                          <div class="fanout-feed-paths">
                            <For each={entry.paths}>
                              {(path) => {
                                const lane = entry.taskId === null
                                  ? undefined
                                  : laneFor(entry.taskId);
                                return (
                                  <button
                                    class="fanout-path mono"
                                    type="button"
                                    title={path}
                                    onClick={() =>
                                      void store.openFanoutFile(
                                        lane?.directory ?? store.fanout()?.directory ?? "",
                                        path,
                                      )
                                    }
                                  >
                                    {path}
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                        </Show>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </section>
          </aside>
        </div>

        <Show when={reviewItem()}>
          {(item) => {
            const runtimeLane = () => laneFor(item().taskId);
            return (
              <div
                class="modal-scrim"
                role="presentation"
                onClick={(event) => {
                  if (event.target === event.currentTarget) {
                    setReviewItem(null);
                  }
                }}
              >
                <div
                  class="permission-modal fanout-review-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="fanout-review-title"
                >
                  <div class="permission-modal-head">
                    <span class="permission-eyebrow">
                      {item().role} · approval required
                    </span>
                    <h2 id="fanout-review-title">{item().text}</h2>
                    <p>{item().reason}</p>
                  </div>
                  <div class="permission-modal-body fanout-review-body">
                    <Show when={runtimeLane()}>
                      {(lane) => (
                        <p class="muted">
                          Worktree <span class="mono">{lane().directory}</span> ·{" "}
                          <span class="mono">{lane().branch}</span>
                        </p>
                      )}
                    </Show>
                    <Show when={item().details}>
                      {(details) => <pre class="fanout-review-details mono">{details()}</pre>}
                    </Show>
                  </div>
                  <div class="permission-modal-foot">
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => setReviewItem(null)}
                    >
                      Cancel
                    </button>
                    <span class="spacer" />
                    <button
                      class="button button-small button-danger"
                      type="button"
                      onClick={() => void answerItem(item(), "reject")}
                    >
                      Reject
                    </button>
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => void answerItem(item(), "always")}
                    >
                      Always allow
                    </button>
                    <button
                      class="button button-small button-primary"
                      type="button"
                      onClick={() => void answerItem(item(), "once")}
                    >
                      Allow once
                    </button>
                  </div>
                </div>
              </div>
            );
          }}
        </Show>

        <Show when={startEarlyTask()}>
          {(task) => (
            <div
              class="modal-scrim"
              role="presentation"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setStartEarlyTask(null);
                }
              }}
            >
              <div
                class="permission-modal fanout-review-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="fanout-early-title"
              >
                <div class="permission-modal-head">
                  <span class="permission-eyebrow">Start early</span>
                  <h2 id="fanout-early-title">
                    Start {task().role} before its dependencies finish?
                  </h2>
                  <p>
                    It will build against the current state of{" "}
                    {task().dependsOn.length === 0
                      ? "the worktree"
                      : "its dependency branches"}
                    . It may need rework when they finish.
                  </p>
                </div>
                <div class="permission-modal-foot">
                  <button
                    class="button button-small"
                    type="button"
                    onClick={() => setStartEarlyTask(null)}
                  >
                    Cancel
                  </button>
                  <span class="spacer" />
                  <button
                    class="button button-small button-primary"
                    type="button"
                    onClick={() => {
                      const target = task();
                      setStartEarlyTask(null);
                      void store.startFanoutEarly(target.id);
                    }}
                  >
                    Start early
                  </button>
                </div>
              </div>
            </div>
          )}
        </Show>

        <Show when={detailTask()}>
          {(task) => {
            const lane = () => detailLane();
            const canMessage = (): boolean => {
              const current = lane();
              return (
                current !== null &&
                current.sessionId !== null &&
                (current.state === "running" ||
                  current.state === "needs-you" ||
                  current.state === "asking-lead" ||
                  current.state === "paused")
              );
            };
            return (
              <div
                class="modal-scrim"
                role="presentation"
                onClick={(event) => {
                  if (event.target === event.currentTarget) {
                    setDetailTaskId(null);
                  }
                }}
              >
                <div
                  class="permission-modal fanout-review-modal fanout-lane-detail-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="fanout-detail-title"
                >
                  <div class="permission-modal-head">
                    <span class="permission-eyebrow">
                      {task().role} · {lane()?.state ?? "queued"}
                      <Show when={(lane()?.attempts ?? 1) > 1}>
                        {" "}· attempt {lane()?.attempts}
                      </Show>
                    </span>
                    <h2 id="fanout-detail-title">{task().title}</h2>
                    <p>{task().description || "No description."}</p>
                    <p class="fanout-detail-lineage muted">
                      Assigned by the lead · reports back to the lead, not your branch
                    </p>
                  </div>
                  <div class="permission-modal-body fanout-review-body">
                    <Show when={lane()}>
                      {(current) => (
                        <div class="fanout-detail-meta">
                          <span class="mono">{current().branch}</span>
                          <span class="mono">{current().directory}</span>
                          <span class="mono">
                            +{current().additions} −{current().deletions} ·{" "}
                            {formatTokens(current().tokens)} tokens ·{" "}
                            {elapsedLabel(current().startedAt, current().finishedAt, clock())}
                          </span>
                        </div>
                      )}
                    </Show>
                    <Show when={task().brief}>
                      <p class="fanout-detail-label">Brief</p>
                      <p class="fanout-detail-text">{task().brief}</p>
                    </Show>
                    <div class="fanout-detail-facts">
                      <Show when={task().scope.length > 0}>
                        <p class="fanout-detail-label">File scope</p>
                        <p class="fanout-detail-text mono">{task().scope.join(" · ")}</p>
                      </Show>
                      <Show when={task().doneWhen}>
                        <p class="fanout-detail-label">Done when</p>
                        <p class="fanout-detail-text">{task().doneWhen}</p>
                      </Show>
                    </div>
                    <Show when={lane()?.handoff}>
                      {(handoff) => (
                        <>
                          <p class="fanout-detail-label">Handoff</p>
                          <p class="fanout-detail-text fanout-detail-handoff">{handoff()}</p>
                        </>
                      )}
                    </Show>
                    <Show when={lane()?.handoffData}>
                      {(handoff) => (
                        <div class="fanout-handoff-data">
                          <Show when={handoff().files.length > 0}>
                            <p class="fanout-detail-label">Files changed</p>
                            <p class="fanout-detail-text mono">{handoff().files.join(" · ")}</p>
                          </Show>
                          <Show when={handoff().interfaces.length > 0}>
                            <p class="fanout-detail-label">Interfaces</p>
                            <p class="fanout-detail-text mono">
                              {handoff().interfaces.join(" · ")}
                            </p>
                          </Show>
                          <Show when={handoff().tests.length > 0}>
                            <p class="fanout-detail-label">Tests</p>
                            <p class="fanout-detail-text">{handoff().tests.join(" · ")}</p>
                          </Show>
                          <Show when={handoff().issues.length > 0}>
                            <p class="fanout-detail-label">Known issues</p>
                            <p class="fanout-detail-text">{handoff().issues.join(" · ")}</p>
                          </Show>
                          <Show when={handoff().followUps.length > 0}>
                            <p class="fanout-detail-label">Follow-ups</p>
                            <p class="fanout-detail-text">{handoff().followUps.join(" · ")}</p>
                          </Show>
                        </div>
                      )}
                    </Show>

                    <Show when={lane()?.activity}>
                      {(activity) => (
                        <div class="fanout-live-activity">
                          <p class="fanout-detail-label">Live activity</p>
                          <p class="fanout-activity mono">{activity()}</p>
                          <p class="fanout-activity-age muted">
                            {lane()?.lastEventAt === null || lane()?.lastEventAt === undefined
                              ? ""
                              : `Last event ${elapsedLabel(lane()?.lastEventAt ?? null, null, clock())} ago`}
                          </p>
                          <Show
                            when={
                              lane()?.state === "running" &&
                              lane()?.lastEventAt !== null &&
                              lane()?.lastEventAt !== undefined &&
                              clock() - (lane()?.lastEventAt ?? 0) > 120_000
                            }
                          >
                            <div class="fanout-stall">
                              <p class="fanout-warning">
                                No events for over two minutes. The agent may be stalled.
                              </p>
                              <button
                                class="button button-small"
                                type="button"
                                onClick={() => void store.recoverFanoutTask(task().id)}
                              >
                                Recover lane
                              </button>
                            </div>
                          </Show>
                        </div>
                      )}
                    </Show>
                    <p class="fanout-detail-label">Conversation</p>
                    <div
                      class="fanout-detail-transcript"
                      ref={(element) => {
                        transcriptElement = element;
                      }}
                    >
                      <Show
                        when={detailMessageIds().length > 0}
                        fallback={
                          <p class="muted">
                            No conversation yet. The sub-agent's transcript appears here once it
                            starts.
                          </p>
                        }
                      >
                        <For each={detailMessageIds()}>
                          {(messageId) => (
                            <MessageRow
                              message={() =>
                                detailMessages().find((message) => message.id === messageId)
                              }
                              streaming={() =>
                                store.laneStreamingId(detailSession()) === messageId
                              }
                              root={lane()?.directory ?? null}
                              busy={
                                lane()?.state === "running" ||
                                lane()?.state === "needs-you" ||
                                lane()?.state === "asking-lead"
                              }
                              canDuplicate={false}
                              showWho={detailTurns().headings.get(messageId) ?? true}
                              reasoning={detailTurns().reasoning.get(messageId)}
                              showReasoning={!detailTurns().hideReasoning.has(messageId)}
                              tools={detailTurns().tools.get(messageId)}
                              showTools={!detailTurns().hideTools.has(messageId)}
                              onDuplicate={() => undefined}
                              onOpenFile={(file) => {
                                const directory = lane()?.directory;
                                if (directory !== undefined && directory.length > 0) {
                                  void store.openFanoutFile(directory, file);
                                }
                              }}
                            />
                          )}
                        </For>
                      </Show>
                    </div>

                    <div class="fanout-detail-actions">
                      <Show when={lane()}>
                        {(current) => (
                          <>
                            <label class="fanout-field fanout-detail-control">
                              <span>Model</span>
                              <select
                                class="fanout-select"
                                value={detailModel()}
                                onChange={(event) =>
                                  setDetailModel(event.currentTarget.value)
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
                                      {model.enabled ? "" : " (unavailable)"}
                                    </option>
                                  )}
                                </For>
                                <Show
                                  when={
                                    detailModel().length > 0 &&
                                    !store
                                      .models()
                                      .some(
                                        (model) =>
                                          `${model.providerID}/${model.id}` ===
                                          detailModel(),
                                      )
                                  }
                                >
                                  <option value={detailModel()}>
                                    {detailModel()} (not connected)
                                  </option>
                                </Show>
                              </select>
                            </label>
                            <button
                              class="button button-small"
                              type="button"
                              disabled={detailModel().trim().length === 0}
                              onClick={() =>
                                void store.setFanoutTaskModel(task().id, detailModel())
                              }
                            >
                              Apply model
                            </button>
                            <label class="fanout-field fanout-detail-control">
                              <span>Autonomy</span>
                              <select
                                class="fanout-select"
                                value={detailAutonomy()}
                                onChange={(event) => {
                                  const autonomy = event.currentTarget
                                    .value as FanoutTaskAutonomy;
                                  setDetailAutonomy(autonomy);
                                  void store.setFanoutTaskAutonomy(task().id, autonomy);
                                }}
                              >
                                <For each={AUTONOMY_OPTIONS}>
                                  {(level) => <option value={level}>{level}</option>}
                                </For>
                              </select>
                            </label>
                            <Show
                              when={
                                current().state !== "done" &&
                                current().state !== "skipped" &&
                                !task().lead &&
                                (store.fanout()?.status === "running" ||
                                  store.fanout()?.status === "paused")
                              }
                            >
                              <button
                                class="button button-small button-danger"
                                type="button"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Skip ${task().role}? Its dependants will run against the current state.`,
                                    )
                                  ) {
                                    void store.skipFanoutTask(task().id);
                                  }
                                }}
                              >
                                Skip
                              </button>
                            </Show>
                            <Show
                              when={
                                current().state === "running" ||
                                current().state === "needs-you" ||
                                current().state === "asking-lead" ||
                                current().state === "paused"
                              }
                            >
                              <button
                                class="button button-small"
                                type="button"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `Stop ${task().role}? Its worktree and changes are kept.`,
                                    )
                                  ) {
                                    void store.stopFanoutTask(task().id);
                                  }
                                }}
                              >
                                Stop task
                              </button>
                            </Show>
                            <Show
                              when={
                                current().state === "failed" ||
                                current().state === "stopped"
                              }
                            >
                              <input
                                class="fanout-input fanout-detail-notes"
                                type="text"
                                placeholder="Notes for the retry"
                                value={detailNotes()}
                                onInput={(event) =>
                                  setDetailNotes(event.currentTarget.value)
                                }
                              />
                              <button
                                class="button button-small"
                                type="button"
                                onClick={() =>
                                  void store.retryFanoutTask(task().id, detailNotes())
                                }
                              >
                                Retry with notes
                              </button>
                            </Show>
                          </>
                        )}
                      </Show>
                    </div>
                  </div>
                  <div class="fanout-detail-composer">
                    <input
                      class="fanout-input"
                      type="text"
                      placeholder={`Message ${task().role} — the lead sees this too`}
                      value={detailMessage()}
                      disabled={!canMessage()}
                      onInput={(event) => setDetailMessage(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && canMessage()) {
                          event.preventDefault();
                          const text = detailMessage().trim();
                          if (text.length > 0) {
                            void store.messageFanoutTask(task().id, text);
                            setDetailMessage("");
                          }
                        }
                      }}
                    />
                    <button
                      class="button button-small"
                      type="button"
                      disabled={!canMessage() || detailMessage().trim().length === 0}
                      onClick={() => {
                        const text = detailMessage().trim();
                        if (text.length > 0) {
                          void store.messageFanoutTask(task().id, text);
                          setDetailMessage("");
                        }
                      }}
                    >
                      Send
                    </button>
                  </div>
                  <div class="permission-modal-foot">
                    <span class="muted">
                      Reassign is not built yet. Attempt history is kept as a counter.
                    </span>
                    <span class="spacer" />
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => setDetailTaskId(null)}
                    >
                      Back to board
                    </button>
                  </div>
                </div>
              </div>
            );
          }}
        </Show>

        <Show when={stopFanoutConfirm()}>
          <div
            class="modal-scrim"
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setStopFanoutConfirm(false);
              }
            }}
          >
            <div
              class="permission-modal fanout-review-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="fanout-stop-title"
            >
              <div class="permission-modal-head">
                <span class="permission-eyebrow">Stop fanout</span>
                <h2 id="fanout-stop-title">Stop every agent?</h2>
                <p>
                  Running turns are cancelled. Worktrees and changes are kept, but this run cannot
                  be resumed.
                </p>
              </div>
              <div class="permission-modal-foot">
                <button
                  class="button button-small"
                  type="button"
                  onClick={() => setStopFanoutConfirm(false)}
                >
                  Cancel
                </button>
                <span class="spacer" />
                <button
                  class="button button-small button-danger"
                  type="button"
                  onClick={() => {
                    setStopFanoutConfirm(false);
                    void store.stopFanout();
                  }}
                >
                  Stop fanout
                </button>
              </div>
            </div>
          </div>
        </Show>
      </div>
    );
  }
  function PlanningView(): JSX.Element {
    const [clock, setClock] = createSignal(Date.now());
    onMount(() => {
      const timer = window.setInterval(() => setClock(Date.now()), 1000);
      onCleanup(() => window.clearInterval(timer));
    });
    const planning = () => store.fanout()?.planning;
    const phase = () => planning()?.phase ?? "starting";
    const failed = (): boolean => phase() === "failed";
    const steps = [
      { key: "starting", label: "Start the lead" },
      { key: "reading", label: "Read the repository" },
      { key: "drafting", label: "Draft the task breakdown" },
      { key: "ready", label: "Finalize the plan" },
    ] as const;
    const stepState = (index: number): "done" | "current" | "pending" => {
      if (failed()) {
        return "pending";
      }
      const order = ["starting", "reading", "drafting", "repairing", "ready"];
      const currentIndex = Math.max(0, order.indexOf(phase()));
      const stepIndex = ["starting", "reading", "drafting", "ready"].indexOf(steps[index]?.key ?? "");
      const repairedIndex = phase() === "repairing" ? 2 : currentIndex;
      if (repairedIndex > stepIndex) {
        return "done";
      }
      if (repairedIndex === stepIndex || (phase() === "repairing" && stepIndex === 2)) {
        return "current";
      }
      return "pending";
    };
    const percent = (): number => {
      switch (phase()) {
        case "starting":
          return 8;
        case "reading":
          return 42;
        case "drafting":
          return 72;
        case "repairing":
          return 82;
        default:
          return 100;
      }
    };
    const elapsed = (): string => {
      const started = planning()?.startedAt;
      if (started === undefined) {
        return "";
      }
      const seconds = Math.max(0, Math.round((clock() - started) / 1000));
      return seconds < 60 ? `${String(seconds)}s` : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
    };

    return (
      <div class="fanout-planning">
        <div class="fanout-planning-card">
          <div class="fanout-planning-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <span class="fanout-planning-eyebrow">
            {failed() ? "Planning failed" : "Planning with the lead"}
          </span>
          <h2>{store.fanout()?.goal ?? "New fanout"}</h2>
          <p class="fanout-planning-message">
            {planning()?.message ?? "Starting the lead…"}
          </p>
          <Show when={!failed()}>
            <div
              class="fanout-planning-bar"
              role="progressbar"
              aria-label="Lead planning progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent()}
            >
              <span style={{ width: `${String(percent())}%` }} />
            </div>
          </Show>
          <Show when={!failed()}>
            <ol class="fanout-planning-steps">
              <For each={steps}>
                {(step, index) => (
                  <li class={`fanout-planning-step is-${stepState(index())}`}>
                    <span class="fanout-planning-dot" aria-hidden="true">
                      {stepState(index()) === "done" ? "✓" : stepState(index()) === "current" ? "•" : "○"}
                    </span>
                    <span>{step.label}</span>
                  </li>
                )}
              </For>
            </ol>
          </Show>
          <div class="fanout-planning-meta">
            <span>{modelName(store.fanout()?.leadModel ?? null)}</span>
            <Show when={planning()?.readCount}>
              {(count) => <span class="mono">read {count()} files</span>}
            </Show>
            <span class="mono">{elapsed()}</span>
            <Show when={planning()?.currentTool}>
              {(tool) => <span class="fanout-planning-tool mono">{tool()}</span>}
            </Show>
          </div>
          <Show
            when={failed()}
            fallback={
              <p class="fanout-planning-note">
                The plan pane opens as soon as the lead is done. You can close this view and the
                lead will keep planning.
              </p>
            }
          >
            <div class="fanout-planning-failed">
              <p>{planning()?.message ?? "The lead could not finish planning."}</p>
              <div class="fanout-planning-actions">
                <button
                  class="button button-small"
                  type="button"
                  onClick={() => store.closeFanout()}
                >
                  Back to home
                </button>
                <button
                  class="button button-small button-primary"
                  type="button"
                  onClick={() => {
                    store.closeFanout();
                    store.beginFanout();
                  }}
                >
                  Start over
                </button>
              </div>
            </div>
          </Show>
        </div>
      </div>
    );
  }

  function IntegrateView(): JSX.Element {
    const [rejectNotes, setRejectNotes] = createSignal<Record<string, string>>({});
    const integration = () => store.fanout()?.run.integration;
    const state = (): string => integration()?.state ?? "pending";
    const checks = () => integration()?.checks ?? [];
    const merges = () => integration()?.merges ?? [];
    const overlaps = () => integration()?.overlaps ?? [];
    const target = (): string => store.fanout()?.plan.targetBranch ?? "";
    const canMerge = (): boolean =>
      state() === "ready" &&
      checks().every((check) => check.status !== "failed") &&
      overlaps().every((overlap) => overlap.status === "accepted");

    function noteFor(overlapId: string): string {
      return rejectNotes()[overlapId] ?? "";
    }

    function setNote(overlapId: string, value: string): void {
      setRejectNotes((current) => ({ ...current, [overlapId]: value }));
    }

    const stateMessage = (): string => {
      switch (state()) {
        case "pending":
          return "Integration starts when every task finishes.";
        case "merging":
          return "The lead is merging task branches into fo/integration.";
        case "checks":
          return "The lead is running verification on fo/integration.";
        case "overlaps":
          return "Overlaps need your review before the final merge.";
        case "ready":
          return "Integration is ready. Review the checks and merge when you are satisfied.";
        case "failed":
          return "Verification failed. Merge is blocked until the checks pass.";
        case "merged":
          return `Merged into ${target()}.`;
        default:
          return "Integration could not run in this environment.";
      }
    };

    return (
      <div class="fanout-integrate">
        <div class="fanout-integrate-head">
          <div>
            <h2>Integration</h2>
            <p class="muted">{stateMessage()}</p>
          </div>
          <div class="fanout-integrate-branch">
            <span class="mono">fo/integration</span>
            <span class="mono">→ {target()}</span>
          </div>
        </div>

        <Show when={integration()}>
          {(current) => (
            <>
              <Show when={current().report.length > 0}>
                <p class="fanout-integration-report">{current().report}</p>
              </Show>

              <div class="fanout-integrate-summary">
                <span>{merges().length} branches</span>
                <span class="mono">
                  +{merges().reduce((total, row) => total + row.additions, 0)}/−
                  {merges().reduce((total, row) => total + row.deletions, 0)}
                </span>
                <span class="mono">
                  {formatTokens(
                    (store.fanout()?.run.lanes ?? []).reduce(
                      (total, lane) => total + lane.tokens,
                      0,
                    ),
                  )}{" "}
                  tokens
                </span>
                <span>
                  {(store.fanout()?.run.lanes ?? []).filter((lane) => lane.role !== "LEAD").length}{" "}
                  agents
                </span>
                <Show when={plan()?.budgetTokens !== null && plan()?.budgetTokens !== undefined}>
                  <span class="mono">
                    budget {formatTokens(plan()?.budgetTokens ?? 0)}
                  </span>
                </Show>
              </div>

              <section class="fanout-integrate-section" aria-label="Merge table">
                <div class="fanout-integrate-section-head">
                  <h3>Merged branches</h3>
                  <span class="fanout-map-count mono">
                    {merges().filter((row) => row.result !== "skipped").length} / {merges().length}
                  </span>
                </div>
                <Show
                  when={merges().length > 0}
                  fallback={<p class="muted">No branches have been merged yet.</p>}
                >
                  <div class="fanout-merge-table" role="table" aria-label="Integration merges">
                    <div class="fanout-merge-row is-head" role="row">
                      <span role="columnheader">Role</span>
                      <span role="columnheader">Branch</span>
                      <span role="columnheader">Result</span>
                      <span role="columnheader">+/−</span>
                    </div>
                    <For each={merges()}>
                      {(row) => (
                        <div class="fanout-merge-row" role="row">
                          <span class="mono" role="cell">{row.role}</span>
                          <span class="mono fanout-merge-branch" role="cell" title={row.branch}>
                            {row.branch}
                          </span>
                          <span class={`fanout-merge-result is-${row.result}`} role="cell">
                            {row.result}
                            <Show when={row.error}>
                              {(error) => <span class="fanout-merge-error">{error()}</span>}
                            </Show>
                          </span>
                          <span class="mono" role="cell">
                            +{row.additions} −{row.deletions}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </section>

              <Show when={overlaps().length > 0}>
                <section class="fanout-integrate-section" aria-label="Overlaps">
                  <div class="fanout-integrate-section-head">
                    <h3>Overlaps</h3>
                    <span class="fanout-map-count mono">{overlaps().length}</span>
                  </div>
                  <For each={overlaps()}>
                    {(overlap) => (
                      <article class="fanout-overlap-card">
                        <div class="fanout-overlap-head">
                          <span class="mono">{overlap.file}</span>
                          <span class={`fanout-overlap-state is-${overlap.status}`}>
                            {overlap.status === "needs-you"
                              ? "Needs you"
                              : overlap.status === "accepted"
                                ? "Accepted"
                                : "Rejected"}
                          </span>
                        </div>
                        <p>{overlap.summary}</p>
                        <p class="muted">
                          {overlap.roles.join(" / ")}
                          {overlap.kept.length === 0 ? "" : ` · kept ${overlap.kept}`}
                        </p>
                        <Show when={overlap.status === "needs-you"}>
                          <div class="fanout-overlap-actions">
                            <button
                              class="button button-small button-primary"
                              type="button"
                              onClick={() => void store.acceptFanoutOverlap(overlap.id)}
                            >
                              Accept resolution
                            </button>
                            <input
                              class="fanout-input"
                              type="text"
                              placeholder="Why reject this resolution?"
                              value={noteFor(overlap.id)}
                              onInput={(event) =>
                                setNote(overlap.id, event.currentTarget.value)
                              }
                            />
                            <button
                              class="button button-small button-danger"
                              type="button"
                              disabled={noteFor(overlap.id).trim().length === 0}
                              onClick={() =>
                                void store.rejectFanoutOverlap(
                                  overlap.id,
                                  noteFor(overlap.id),
                                )
                              }
                            >
                              Reject
                            </button>
                          </div>
                        </Show>
                      </article>
                    )}
                  </For>
                </section>
              </Show>

              <section class="fanout-integrate-section" aria-label="Verification checks">
                <div class="fanout-integrate-section-head">
                  <h3>Verification</h3>
                  <button
                    class="button button-small button-quiet"
                    type="button"
                    disabled={
                      state() === "pending" ||
                      state() === "merging" ||
                      state() === "unavailable" ||
                      state() === "merged"
                    }
                    onClick={() => void store.rerunFanoutChecks()}
                  >
                    Re-run failed checks
                  </button>
                </div>
                <Show
                  when={checks().length > 0}
                  fallback={<p class="muted">No checks have run yet.</p>}
                >
                  <For each={checks()}>
                    {(check) => (
                      <div class={`fanout-check-row is-${check.status}`}>
                        <span class="fanout-check-mark mono" aria-hidden="true">
                          {check.status === "ok"
                            ? "✓"
                            : check.status === "failed"
                              ? "!"
                              : check.status === "warning"
                                ? "!"
                                : check.status === "skipped"
                                  ? "–"
                                  : "…"}
                        </span>
                        <div class="fanout-check-copy">
                          <div class="fanout-check-title">
                            <span>{check.name}</span>
                            <span class="fanout-check-summary">{check.summary}</span>
                          </div>
                          <Show when={check.output.length > 0}>
                            <details class="fanout-check-output">
                              <summary>Output</summary>
                              <pre class="mono">{check.output}</pre>
                            </details>
                          </Show>
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </section>

              <Show when={current().diffStat.length > 0 || current().diffPatch.length > 0}>
                <details class="fanout-integrate-section fanout-combined-diff">
                  <summary>
                    <span>Combined diff</span>
                    <span class="muted">fo/integration vs {target()}</span>
                  </summary>
                  <pre class="fanout-diff-stat mono">{current().diffStat}</pre>
                  <pre class="fanout-diff-patch mono">{current().diffPatch}</pre>
                </details>
              </Show>

              <div class="fanout-integrate-actions">
                <button
                  class="button button-small"
                  type="button"
                  onClick={() => void store.exportFanoutReport()}
                >
                  Export report
                </button>
                <button
                  class="button button-small"
                  type="button"
                  onClick={() => void store.reuseFanout()}
                >
                  Reuse plan
                </button>
                <span class="spacer" />
                <button
                  class="button button-small"
                  type="button"
                  disabled
                  title="The connected code provider is not available (L-702)."
                >
                  Open pull request
                </button>
                <button
                  class="button button-small button-primary"
                  type="button"
                  disabled={!canMerge()}
                  title={
                    canMerge()
                      ? `Merge fo/integration into ${target()}`
                      : "Every check must pass and every overlap must be accepted."
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        `Merge fo/integration into ${target()}? This writes the target branch and removes task worktrees.`,
                      )
                    ) {
                      void store.finalizeFanout();
                    }
                  }}
                >
                  {state() === "merged" ? "Merged" : `Merge into ${target()}`}
                </button>
              </div>
            </>
          )}
        </Show>
      </div>
    );
  }

  function SummaryView(): JSX.Element {
    const current = (): Fanout | null => store.fanout();
    const workers = (): readonly FanoutTask[] =>
      (current()?.plan.tasks ?? []).filter((task) => !task.lead);
    const laneFor = (taskId: string): FanoutLane | undefined =>
      current()?.run.lanes.find((lane) => lane.taskId === taskId);
    const doneCount = (): number =>
      workers().filter((task) => laneFor(task.id)?.state === "done").length;
    const tokens = (): number =>
      (current()?.run.lanes ?? []).reduce((total, lane) => total + lane.tokens, 0);
    const [copied, setCopied] = createSignal(false);
    const [copyError, setCopyError] = createSignal<string | null>(null);
    const copy = async (): Promise<void> => {
      const fanout = current();
      if (fanout === null) {
        return;
      }
      try {
        await navigator.clipboard.writeText(fanoutQaHandoverMarkdown(fanout));
        setCopied(true);
        setCopyError(null);
        window.setTimeout(() => setCopied(false), 1800);
      } catch (cause) {
        setCopyError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    const fileSet = (): readonly string[] => [
      ...new Set(workers().flatMap((task) => laneFor(task.id)?.handoffData?.files ?? [])),
    ];
    const testItems = (): readonly string[] => [
      ...new Set([
        ...workers()
          .filter((task) => task.doneWhen.trim().length > 0)
          .map((task) => `${task.role}: ${task.doneWhen.trim()}`),
        ...workers().flatMap((task) =>
          (laneFor(task.id)?.handoffData?.tests ?? []).map(
            (test) => `${task.role} ran: ${test}`,
          ),
        ),
      ]),
    ];
    const issues = (): readonly string[] => [
      ...new Set(
        (current()?.run.lanes ?? []).flatMap((lane) => [
          ...(lane.handoffData?.issues ?? []),
          ...(lane.handoffData?.followUps ?? []),
        ]),
      ),
    ];
    const checks = () => current()?.run.integration.checks ?? [];
    const merges = () => current()?.run.integration.merges ?? [];
    const overlaps = () => current()?.run.integration.overlaps ?? [];
    const allDone = (): boolean =>
      workers().length > 0 &&
      workers().every((task) => laneFor(task.id)?.state === "done" || task.lead);

    return (
      <div class="fanout-summary">
        <div class="fanout-summary-head">
          <div>
            <h2>Session summary</h2>
            <p class="muted">{current()?.goal}</p>
          </div>
          <div class="fanout-summary-actions">
            <button class="button button-small" type="button" onClick={() => void copy()}>
              {copied() ? "Copied" : "Copy QA handover"}
            </button>
            <button
              class="button button-small"
              type="button"
              onClick={() => void store.exportFanoutReport()}
            >
              Export full report
            </button>
            <button
              class="button button-small button-quiet"
              type="button"
              onClick={() => void store.reuseFanout()}
            >
              Reuse plan
            </button>
          </div>
        </div>

        <Show when={copyError()}>
          {(message) => <p class="fanout-warning">{message()}</p>}
        </Show>
        <Show when={!allDone()}>
          <p class="fanout-summary-note">
            This summary is provisional. It fills in as each agent submits its handoff.
          </p>
        </Show>

        <div class="fanout-summary-facts">
          <div>
            <span>Status</span>
            <strong>{current()?.status ?? "—"}</strong>
          </div>
          <div>
            <span>Target branch</span>
            <strong class="mono">{current()?.plan.targetBranch ?? "—"}</strong>
          </div>
          <div>
            <span>Agents</span>
            <strong>
              {doneCount()} / {workers().length} done
            </strong>
          </div>
          <div>
            <span>Tokens</span>
            <strong class="mono">{formatTokens(tokens())}</strong>
          </div>
        </div>

        <section class="fanout-summary-section">
          <h3>What was implemented</h3>
          <Show
            when={workers().length > 0}
            fallback={<p class="muted">No worker tasks in this plan.</p>}
          >
            <div class="fanout-summary-cards">
              <For each={workers()}>
                {(task) => {
                  const lane = (): FanoutLane | undefined => laneFor(task.id);
                  return (
                    <article class="fanout-summary-card">
                      <header class="fanout-summary-card-head">
                        <span class="fanout-role">{task.role}</span>
                        <strong>{task.title}</strong>
                        <span
                          class={`fanout-summary-state is-${lane()?.state ?? "queued"}`}
                        >
                          {lane()?.state ?? "queued"}
                        </span>
                      </header>
                      <p class="fanout-summary-copy">
                        {cleanHandoffText(lane()?.handoffData?.summary ?? "") ||
                          cleanHandoffText(lane()?.handoff ?? "") ||
                          "No handoff summary yet."}
                      </p>
                      <Show when={(lane()?.handoffData?.files.length ?? 0) > 0}>
                        <p class="fanout-summary-line">
                          <span class="muted">Files</span>
                          <span class="mono">{lane()?.handoffData?.files.join(" · ")}</span>
                        </p>
                      </Show>
                      <Show when={(lane()?.handoffData?.tests.length ?? 0) > 0}>
                        <p class="fanout-summary-line">
                          <span class="muted">Tests</span>
                          <span>{lane()?.handoffData?.tests.join(" · ")}</span>
                        </p>
                      </Show>
                      <Show when={(lane()?.handoffData?.issues.length ?? 0) > 0}>
                        <p class="fanout-summary-line is-warn">
                          <span class="muted">Issues</span>
                          <span>{lane()?.handoffData?.issues.join(" · ")}</span>
                        </p>
                      </Show>
                      <Show when={lane()?.branch}>
                        {(branch) => <p class="fanout-summary-branch mono">{branch()}</p>}
                      </Show>
                    </article>
                  );
                }}
              </For>
            </div>
          </Show>
        </section>

        <section class="fanout-summary-section">
          <h3>QA handover</h3>
          <h4>What to test</h4>
          <Show
            when={testItems().length > 0}
            fallback={
              <p class="muted">No done-when criteria or test notes were recorded.</p>
            }
          >
            <ul class="fanout-summary-list">
              <For each={testItems()}>{(item) => <li>{item}</li>}</For>
            </ul>
          </Show>
          <Show when={checks().length > 0}>
            <h4>Verification already run</h4>
            <ul class="fanout-summary-list">
              <For each={checks()}>
                {(check) => (
                  <li>
                    <strong>{check.name}</strong>{" "}
                    <span class="mono">{check.command}</span>{" "}
                    <span class="muted">
                      — {check.status}: {check.summary}
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={fileSet().length > 0}>
            <h4>Files to review</h4>
            <div class="fanout-summary-files">
              <For each={fileSet()}>
                {(file) => <span class="fanout-inbox-file mono">{file}</span>}
              </For>
            </div>
          </Show>
          <Show when={issues().length > 0}>
            <h4>Known issues and follow-ups</h4>
            <ul class="fanout-summary-list">
              <For each={issues()}>{(issue) => <li>{issue}</li>}</For>
            </ul>
          </Show>
        </section>

        <Show when={current()?.run.integration.state !== "pending"}>
          <section class="fanout-summary-section">
            <h3>Integration</h3>
            <p class="fanout-summary-copy">
              {current()?.run.integration.report || "No integration report yet."}
            </p>
            <Show when={merges().length > 0}>
              <div class="fanout-summary-merges">
                <For each={merges()}>
                  {(row) => (
                    <div class="fanout-summary-merge">
                      <span class="mono">{row.role}</span>
                      <span class="mono muted">{row.branch}</span>
                      <span class={`fanout-summary-merge-result is-${row.result}`}>
                        {row.result}
                      </span>
                      <span class="mono">
                        +{row.additions} −{row.deletions}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Show when={overlaps().length > 0}>
              <h4>Overlaps</h4>
              <ul class="fanout-summary-list">
                <For each={overlaps()}>
                  {(overlap) => (
                    <li>
                      <span class="mono">{overlap.file}</span> — {overlap.status}:{" "}
                      {overlap.summary}
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        </Show>
      </div>
    );
  }
}
