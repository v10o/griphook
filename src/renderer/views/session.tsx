import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import { Composer } from "../components/composer";
import { MessageRow } from "../components/message-row";
import { PlanCard } from "../components/plan-card";
import { QueueStrip } from "../components/queue-strip";
import { RunControls } from "../components/run-controls";
import { SessionControls } from "../components/session-controls";
import { StatusChip } from "../components/status-chip";
import { directoryName } from "../format";
import type { AppStore } from "../store/app-store";
import { ChangesView } from "./changes";
import { HomeView } from "./home";
import { assistantTurnInfo } from "../message-turns";
import { turnReasoning } from "../queue";

export interface SessionViewProps {
  readonly store: AppStore;
}

export function SessionView(props: SessionViewProps): JSX.Element {
  const store = props.store;
  const [actionsOpen, setActionsOpen] = createSignal(false);
  const [exporting, setExporting] = createSignal(false);

  createEffect(() => {
    if (!actionsOpen()) {
      return;
    }
    const close = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest(".chat-actions") === null) {
        setActionsOpen(false);
      }
    };
    document.addEventListener("click", close);
    onCleanup(() => document.removeEventListener("click", close));
  });

  async function exportChat(): Promise<void> {
    setExporting(true);
    try {
      await store.exportChat();
    } finally {
      setExporting(false);
    }
  }

  const firstUserMessageId = (): string | undefined =>
    store.messages().find((message) => message.role === "user")?.id;

  const assistantTurns = createMemo(() => assistantTurnInfo(store.messages()));
  // Every reasoning block of the running turn, shown above the composer.
  const workingReasoning = createMemo(() => turnReasoning(store.messages()));

  const controls = (): JSX.Element => (
    <SessionControls
      autonomy={store.autonomy()}
      modelLabel={store.currentModelLabel()}
      currentModel={store.currentModel()}
      models={store.models()}
      modelsLoading={store.modelsLoading()}
      modelsError={store.modelsError()}
      onModelsOpen={() => void store.refreshModels()}
      onAutonomy={(level) => void store.setAutonomy(level)}
      onModel={(reference) => void store.selectModel(reference)}
      autoLight={store.autoLight()}
      autoStrong={store.autoStrong()}
      autoLastTurn={store.autoLastTurn()}
      onAutoModel={(role, reference) => store.setAutoModel(role, reference)}
      onAddKey={() => store.openSettings("keys")}
      onReviewPermissions={() => store.reviewProjectPermissions()}
      modelMenuNonce={store.modelMenuNonce()}
    />
  );

  const runControls = (): JSX.Element => (
    <RunControls
      project={store.currentProject()}
      projects={store.recentProjects()}
      choice={store.runChoice()}
      branches={store.runBranches()}
      branchesLoading={store.runBranchesLoading()}
      branchesError={store.runBranchesError()}
      onSelectProject={(project) => void store.selectFanoutProject(project)}
      onBranchesOpen={() => void store.loadRunBranches()}
      onBranch={(branch) => store.selectRunBranch(branch)}
      onCreateBranch={(name) => store.createRunBranch(name)}
      onWorktree={(worktree) => store.setRunWorktree(worktree)}
    />
  );

  return (
    <Show
      when={store.session()}
      fallback={
        <HomeView
          project={store.currentProject()}
          draft={store.homeDraft()}
          busy={store.sessionBusy() || store.fanoutStarting()}
          fanoutMode={store.homeFanoutMode()}
          fanoutStarting={store.fanoutStarting()}
          onFanoutMode={(on) => store.setHomeFanoutMode(on)}
          modelMissing={store.modelMissing()}
          testCommand={store.homeTestCommand()}
          automationHintDismissed={store.automationHintDismissed()}
          onDismissAutomationHint={() => store.dismissAutomationHint()}
          controls={controls()}
          runControls={runControls()}
          attachments={store.attachedFiles()}
          onPasteImage={(file) => void store.attachPastedImage(file)}
          onRemoveAttachment={(file) => store.removeAttachment(file)}
          onInput={(value) => store.setHomeDraft(value)}
          onSend={(text) => void store.startChatWithPrompt(text)}
          slash={{
            commands: store.slashCommands,
            onRun: (name) => store.runSlashCommand(name),
          }}
        />
      }
    >
      {(activeSession) => (
        <>
          <header class="session-header">
            <div class="crumb">
              <span class="crumb-fold" aria-hidden="true" />
              <span class="crumb-project">
                {store.currentProject()?.name ?? directoryName(activeSession().directory)}
              </span>
              <span class="crumb-sep">/</span>
              <Show
                when={store.renamingId() === activeSession().id}
                fallback={
                  <button
                    class="crumb-title crumb-title-button"
                    type="button"
                    title="Rename chat"
                    onClick={() => store.beginRename(activeSession())}
                  >
                    {store.sessionTitle(activeSession())}
                  </button>
                }
              >
                <input
                  class="crumb-title-input"
                  aria-label="Chat title"
                  value={store.renameDraft()}
                  ref={(element) => {
                    element.focus();
                    element.select();
                  }}
                  onInput={(event) => {
                    store.setRenameDraft(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void store.commitRename(activeSession());
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      store.setRenamingId(null);
                    }
                  }}
                  onBlur={() => {
                    void store.commitRename(activeSession());
                  }}
                />
              </Show>
            </div>
            <Show when={store.statusChip()}>
              {(chip) => (
                <StatusChip label={chip().label} dot={chip().dot} tone={chip().tone} />
              )}
            </Show>
            <For each={store.activeSkillsForCurrent()}>
              {(skill) => (
                <span
                  class="session-skill"
                  title={`Activated skill: ${skill.name}. It applies to subsequent turns.`}
                >
                  <span class="session-skill-label">Skill</span>
                  <span class="mono">{skill.name}</span>
                </span>
              )}
            </For>
            <span class="spacer" />
            <nav class="session-tabs" role="tablist" aria-label="Chat views">
              <button
                class={`session-tab ${store.sessionTab() === "conversation" ? "session-tab-active" : ""}`}
                type="button"
                role="tab"
                aria-selected={store.sessionTab() === "conversation"}
                onClick={() => store.switchSessionTab("conversation")}
              >
                Conversation
              </button>
              <button
                class={`session-tab ${store.sessionTab() === "changes" ? "session-tab-active" : ""}`}
                type="button"
                role="tab"
                aria-selected={store.sessionTab() === "changes"}
                onClick={() => store.switchSessionTab("changes")}
              >
                Changes <span class="tab-count">{store.diffs().length}</span>
              </button>
            </nav>
            <div class="chat-actions">
              <button
                class="icon-button"
                type="button"
                aria-haspopup="menu"
                aria-expanded={actionsOpen()}
                aria-label="Chat actions"
                title="Chat actions"
                onClick={(event) => {
                  event.stopPropagation();
                  setActionsOpen((open) => !open);
                }}
              >
                <span aria-hidden="true">⋯</span>
              </button>
              <Show when={actionsOpen()}>
                <div class="control-menu chat-actions-menu" role="menu" aria-label="Chat actions">
                  <button
                    class="control-option"
                    type="button"
                    role="menuitem"
                    disabled={exporting()}
                    onClick={() => {
                      setActionsOpen(false);
                      void exportChat();
                    }}
                  >
                    <span class="control-option-body">
                      <span class="control-option-label">
                        {exporting() ? "Exporting…" : "Export as Markdown…"}
                      </span>
                      <span class="control-option-note">
                        Writes this chat to a file you choose.
                      </span>
                    </span>
                  </button>
                  <button
                    class="control-option"
                    type="button"
                    role="menuitem"
                    disabled={
                      store.running() ||
                      store.stopping() ||
                      store.sessionBusy() ||
                      store.currentProject()?.branch === null
                    }
                    title={
                      store.currentProject()?.branch === null
                        ? "Fanout needs a git repository for worktrees"
                        : store.running() || store.stopping()
                          ? "Stop the turn before starting a fanout"
                          : "The lead plans from this conversation; nothing runs until you approve"
                    }
                    onClick={() => {
                      setActionsOpen(false);
                      void store.startFanoutFromSession();
                    }}
                  >
                    <span class="control-option-body">
                      <span class="control-option-label">Continue as fanout</span>
                      <span class="control-option-note">
                        The lead receives this conversation and proposes a plan.
                      </span>
                    </span>
                  </button>
                  <button
                    class="control-option"
                    type="button"
                    role="menuitem"
                    disabled={store.running() || store.stopping() || store.sessionBusy()}
                    title={
                      store.running() || store.stopping()
                        ? "Stop the turn before archiving"
                        : ""
                    }
                    onClick={() => {
                      setActionsOpen(false);
                      void store.archiveSession();
                    }}
                  >
                    <span class="control-option-body">
                      <span class="control-option-label">Archive chat</span>
                      <span class="control-option-note">
                        Hides it from the rail; restore it from Archived.
                      </span>
                    </span>
                  </button>
                </div>
              </Show>
            </div>
          </header>

          <Show
            when={
              store.fanout() !== null &&
              store.fanout()?.leadSessionID === activeSession().id
            }
          >
            <div class="fanout-lead-banner" role="note">
              <div class="fanout-lead-banner-text">
                <strong>Fanout planning session</strong>
                <span>
                  This chat produced the plan, but it does not control the run. Retry, steer
                  and stop tasks from the run board so their work stays in the worktrees.
                </span>
              </div>
              <button
                class="button button-small"
                type="button"
                onClick={() => {
                  const current = store.fanout();
                  if (current !== null) {
                    void store.openFanout(current.id);
                  }
                }}
              >
                Back to fanout
              </button>
            </div>
          </Show>

          <Show when={store.sessionTab() === "conversation" ? store.plan() : null}>
            {(plan) => (
              <PlanCard
                plan={plan()}
                changed={store.planChanged()}
                updated={store.planUpdated()}
                collapsed={store.planCollapsed()}
                onToggle={() => store.togglePlan()}
              />
            )}
          </Show>

          <Show
            when={store.sessionTab() === "conversation"}
            fallback={
              <ChangesView
                diffs={store.diffs()}
                generated={store.generatedFiles()}
                loading={store.diffsLoading()}
                error={store.diffsError()}
                selected={store.selectedDiff()}
                view={store.diffView()}
                reverting={store.reverting()}
                onSelect={(file) => store.setSelectedDiffFile(file)}
                onMove={(delta) => store.moveDiff(delta)}
                onView={(view) => store.setDiffView(view)}
                onRefresh={() => void store.loadDiff()}
                onOpenInEditor={() => void store.openSelectedInEditor()}
                onPreview={() => void store.previewSelectedInBrowser()}
                onRevert={(files) => void store.revertChanges(files)}
                onCommit={() => store.openCommit()}
              />
            }
          >
            <div
              class="conversation"
              ref={store.conversationRef}
              onScroll={() => store.handleConversationScroll()}
            >
              <Show
                when={store.messages().length > 0}
                fallback={
                  <p class="conversation-empty">Send a prompt to start the conversation.</p>
                }
              >
                <div class="conversation-inner">
                  <For each={store.messageIds()}>
                    {(id) => (
                      <MessageRow
                        message={() => store.messages().find((entry) => entry.id === id)}
                        streaming={() => store.streamingFor(id)}
                        root={activeSession().directory}
                        busy={store.sessionBusy()}
                        canDuplicate={id !== firstUserMessageId()}
                        showWho={assistantTurns().headings.get(id) ?? true}
                        reasoning={assistantTurns().reasoning.get(id)}
                        showReasoning={!assistantTurns().hideReasoning.has(id)}
                        tools={assistantTurns().tools.get(id)}
                        showTools={!assistantTurns().hideTools.has(id)}
                        onDuplicate={(messageId) => void store.duplicateSession(messageId)}
                        onOpenFile={(file) => void store.openFileInEditor(file)}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </div>

            <Show when={store.showJump()}>
              <button class="jump-latest" type="button" onClick={() => store.jumpToLatest()}>
                Jump to latest ↓
              </button>
            </Show>

            <Composer
              draft={store.draft()}
              running={store.running()}
              stopping={store.stopping()}
              busy={store.sessionBusy()}
              modelMissing={store.modelMissing()}
              attachments={store.attachedFiles()}
              controls={controls()}
              status={
                <QueueStrip
                  running={store.running()}
                  stopping={store.stopping()}
                  plan={store.plan()}
                  entries={store.queue()}
                  error={store.inboxError()}
                  reasoning={workingReasoning()}
                  onEdit={(itemId, text) => store.editInboxItem(itemId, text)}
                  onRemove={(itemId) => store.removeInboxItem(itemId)}
                />
              }
              onInput={(value) => store.setDraft(value)}
              onSend={(delivery) => void store.sendPrompt(delivery)}
              onStop={() => void store.stopPrompt()}
              onPickAttachments={() => void store.pickAttachments()}
              onPasteImage={(file) => void store.attachPastedImage(file)}
              onRemoveAttachment={(file) => store.removeAttachment(file)}
              slash={{
                commands: store.slashCommands,
                onRun: (name) => store.runSlashCommand(name),
              }}
            />
          </Show>

          <Show when={store.exportNotice()}>
            {(notice) => (
              <div class="toast" role="status">
                <span class="toast-path" title={notice()}>
                  {notice()}
                </span>
              </div>
            )}
          </Show>
        </>
      )}
    </Show>
  );
}
