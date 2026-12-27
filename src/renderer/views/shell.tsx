import { Show } from "solid-js";
import type { JSX } from "solid-js";
import { EnvironmentPanel } from "../components/environment-panel";
import { Header } from "../components/header";
import { PermissionDialog } from "../components/permission-dialog";
import { CommitSheet } from "../components/commit-sheet";
import { PanelResizer } from "../components/panel-resizer";
import { QuestionDialog } from "../components/question-dialog";
import { SearchPalette } from "../components/search-palette";
import { ShortcutsDialog } from "../components/shortcuts-dialog";
import { SkillsDialog } from "../components/skills-dialog";
import type { AppStore } from "../store/app-store";
import { FanoutView } from "./fanout";
import { OnboardingView } from "./onboarding";
import { Rail } from "./rail";
import { SessionView } from "./session";
import { SettingsView } from "./settings";
import { SecurityView } from "./security";

export interface AppShellProps {
  readonly store: AppStore;
}

export function AppShell(props: AppShellProps): JSX.Element {
  const store = props.store;
  const fanoutOpen = (): boolean => store.fanout() !== null;
  const securityOpen = (): boolean => store.showSecurity();
  const panelAvailable = (): boolean =>
    !fanoutOpen() && !securityOpen() && store.session() !== null;
  const panelVisible = (): boolean => panelAvailable() && store.panelOpen();

  return (
    <Show
      when={!store.onboardingLoading()}
      fallback={
        <div class="app-shell onboarding-loading">
          <p class="muted">Loading Griphook…</p>
        </div>
      }
    >
      <Show
        when={store.showOnboarding()}
        fallback={
          <div class="app-shell">
            <Header store={store} />
            <Show
              when={store.showSettings()}
              fallback={
                <div
                  class={`app-grid ${panelVisible() ? "has-panel" : ""} ${store.railOpen() ? "" : "rail-hidden"}`}
                  style={`--panel-width: ${String(store.panelWidth())}px`}
                >
                  <Show when={!store.railOpen()}>
                    <button
                      class="rail-show"
                      type="button"
                      title="Show sidebar"
                      aria-label="Show sidebar"
                      onClick={() => store.toggleRail()}
                    >
                      <span aria-hidden="true">»</span>
                    </button>
                  </Show>
                  <Show when={store.railOpen()}>
                    <Rail
                      project={store.currentProject()}
                      projects={store.fanoutProjects()}
                      fanouts={store.fanouts()}
                      currentFanoutId={store.fanout()?.id}
                      fanoutOpen={store.fanout() !== null}
                      fanoutTokens={store.fanoutTokens()}
                      sessionsLoading={store.sessionsLoading()}
                      groups={store.sessionGroups()}
                      archived={store.archivedSessions()}
                      currentSessionId={store.session()?.id}
                      busy={store.sessionBusy()}
                      version={store.versionLabel()}
                      usage={store.usage()}
                      title={store.sessionTitle}
                      status={store.sessionStatus}
                      dot={store.sessionDot}
                      tone={store.sessionStateTone}
                      branch={store.sessionBranch}
                      filterStatus={store.sessionFilter().status}
                      filterDirectory={store.sessionFilter().directory}
                      filterActive={store.sessionFilterActive()}
                      filterSummary={store.sessionFilterSummary()}
                      projectOptions={store.sessionProjectOptions()}
                      securityOpen={store.showSecurity()}
                      securityFindings={store.securityFindings().length}
                      onOpenSecurity={() => void store.openSecurity()}
                      onNew={() => void store.newSession()}
                      onNewFanout={() => store.beginFanout()}
                      onOpenFanout={(id) => void store.openFanout(id)}
                      onOpenFanoutTask={(id, taskId) => void store.openFanout(id, taskId)}
                      onOpenCodebase={() => void store.openCodebase()}
                      onSelect={(item) => void store.selectSession(item)}
                      onRestore={(item) => void store.restoreSession(item.id)}
                      onSettings={() => store.openSettings("general")}
                      onStatusFilter={(status) => store.setSessionStatusFilter(status)}
                      onDirectoryFilter={(directory) => store.setSessionDirectoryFilter(directory)}
                      onClearFilter={() => store.clearSessionFilter()}
                      onAddProject={() => void store.addFanoutProject()}
                      onSelectProject={(project) => void store.selectFanoutProject(project)}
                      onRenameProject={(path, name) => void store.renameFanoutProject(path, name)}
                      onRemoveProject={(path) => void store.removeFanoutProject(path)}
                      onRevealProject={(path) => void store.revealFanoutProject(path)}
                      onReorderProjects={(paths) => void store.reorderFanoutProjects(paths)}
                    />
                  </Show>
                  <main class="main">
                    <Show when={store.sessionError() ?? store.error()}>
                      {(message) => (
                        <div class="notice notice-error" role="alert">
                          <p>{message()}</p>
                          <button
                            class="button button-small button-quiet"
                            type="button"
                            onClick={() => store.dismissError()}
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </Show>
                    <Show
                      when={securityOpen()}
                      fallback={
                        <Show when={fanoutOpen()} fallback={<SessionView store={store} />}>
                          <FanoutView store={store} />
                        </Show>
                      }
                    >
                      <SecurityView store={store} />
                    </Show>
                  </main>
                  <Show when={panelAvailable() && !store.panelOpen()}>
                    <button
                      class="panel-show"
                      type="button"
                      title="Show environment panel"
                      aria-label="Show environment panel"
                      onClick={() => store.setPanelOpen(true)}
                    >
                      <span aria-hidden="true">«</span>
                    </button>
                  </Show>
                  <Show when={panelVisible()}>
                    <PanelResizer
                      width={store.panelWidth()}
                      onChange={(width) => store.setPanelWidth(width)}
                      onCommit={() => store.commitPanelWidth()}
                      onResizeStart={() => store.setPanelResizing(true)}
                      onResizeEnd={() => store.setPanelResizing(false)}
                    />
                  </Show>
                  <EnvironmentPanel
                    session={panelVisible() ? store.session() : null}
                    project={store.currentProject()}
                    branch={store.activeSessionBranch()}
                    diffs={store.diffs()}
                    generated={store.generatedFiles()}
                    outsideChanges={store.outsideChanges()}
                    decisions={store.sessionDecisions()}
                    context={store.contextUsage()}
                    autonomy={store.autonomy()}
                    busy={store.sessionBusy()}
                    running={store.running()}
                    stopping={store.stopping()}
                    onMove={() => void store.moveSession()}
                    onReload={() => void store.reloadHistory()}
                    onReview={() => store.switchSessionTab("changes")}
                    onReviewPermissions={() => store.reviewProjectPermissions()}
                    onCompact={() => void store.compactConversation()}
                    onSelectFile={(file) => {
                      store.setSelectedDiffFile(file);
                      store.switchSessionTab("changes");
                    }}
                    panelTab={store.panelTab()}
                    onPanelTab={(tab) => store.setPanelTab(tab)}
                    browserTabOpen={store.browserTabOpen()}
                    onOpenBrowserTab={() => store.openBrowserTab()}
                    onCloseBrowserTab={() => store.closeBrowserTab()}
                    terminalTabOpen={store.terminalTabOpen()}
                    terminal={store.terminal}
                    onOpenTerminalTab={() => store.openTerminalTab()}
                    onCloseTerminalTab={() => store.closeTerminalTab()}
                    onHidePanel={() => store.setPanelOpen(false)}
                    onAddMenuOpen={(open) => store.setPanelAddOpen(open)}
                    browserState={store.browserState()}
                    browserObscured={store.browserObscured()}
                    onBrowserNavigate={(input) => void store.navigateBrowser(input)}
                    onBrowserBack={() => void store.browserBack()}
                    onBrowserForward={() => void store.browserForward()}
                    onBrowserReload={() => void store.browserReload()}
                    onBrowserStop={() => void store.browserStop()}
                    onBrowserOpenFile={() => void store.openBrowserFile()}
                    onBrowserBounds={(bounds) => store.setBrowserBounds(bounds)}
                  />
                </div>
              }
            >
              <SettingsView store={store} />
            </Show>
            <Show when={store.undoNotice()}>
              {(notice) => (
                <div class="toast" role="status" aria-live="polite">
                  <span>
                    Reverted {notice().files.length} file
                    {notice().files.length === 1 ? "" : "s"} · {notice().lines} line
                    {notice().lines === 1 ? "" : "s"}
                  </span>
                  <button
                    class="toast-action"
                    type="button"
                    disabled={store.reverting()}
                    onClick={() => void store.undoRevert()}
                  >
                    Undo
                  </button>
                </div>
              )}
            </Show>
            <Show when={store.commitNotice()}>
              {(notice) => (
                <div class="toast" role="status" aria-live="polite">
                  <span>
                    Committed {notice().hash} · {notice().files} file
                    {notice().files === 1 ? "" : "s"}
                  </span>
                </div>
              )}
            </Show>
            <Show when={store.commitOpen()}>
              <CommitSheet
                directory={store.session()?.directory ?? ""}
                branch={store.activeSessionBranch()}
                diffs={store.diffs()}
                generated={store.generatedFiles()}
                checked={store.commitChecked()}
                message={store.commitMessage()}
                busy={store.commitBusy()}
                failure={store.commitFailure()}
                onToggle={(file) => store.toggleCommitFile(file)}
                onMessage={(value) => store.updateCommitMessage(value)}
                onClose={() => store.closeCommit()}
                onSubmit={() => void store.submitCommit()}
              />
            </Show>
            <Show when={store.pendingPermission()}>
              {(permission) => (
                <PermissionDialog
                  permission={permission()}
                  directory={store.session()?.directory}
                  stepLabel={store.permissionStepLabel()}
                  onReply={(reply, message) => void store.answerPermission(reply, message)}
                />
              )}
            </Show>
            <Show when={store.pendingPermission() === null && store.pendingForm()}>
              {(form) => (
                <QuestionDialog
                  form={form()}
                  answers={store.formAnswers()}
                  error={store.formError()}
                  submitting={store.formSubmitting()}
                  onSetAnswer={(key, value) => store.setFormAnswer(key, value)}
                  onToggleOption={(field, value, checked) =>
                    store.toggleFormOption(field, value, checked)
                  }
                  onAnswer={() => void store.answerForm()}
                  onSkip={(message) => void store.skipForm(message)}
                />
              )}
            </Show>
            <Show when={store.showShortcuts()}>
              <ShortcutsDialog
                onClose={() => store.setShowShortcuts(false)}
                commands={store.slashCommands()}
              />
            </Show>
            <Show when={store.showSkills()}>
              <SkillsDialog
                skills={store.engineSkills()}
                root={store.session()?.directory ?? store.currentProject()?.path ?? null}
                loading={store.skillsLoading()}
                error={store.skillsError()}
                onPick={(skill) => void store.activateSkill(skill)}
                onClose={() => store.closeSkills()}
                onRetry={() => store.retrySkills()}
              />
            </Show>
            <Show when={store.showSearch()}>
              <SearchPalette store={store} />
            </Show>
          </div>
        }
      >
        <OnboardingView store={store} />
      </Show>
    </Show>
  );
}
