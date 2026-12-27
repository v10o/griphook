# Griphook v2 — implementation plan for the Lathe UI stories

> **Source:** [stories-v2.md](stories-v2.md) (Lathe Desktop UI: User Stories, Dec 10 2026), copied from the author's `new_stories.md`.
> **Design reference:** [approved-v2.md](../design/approved-v2.md). The UI is branded **Griphook**; "Lathe" is the design's name only.
> **Engine:** pinned `opencode` 2.5.1 (`engine.lock.json`, channel `latest`) with `@opencode/client@2.5.1`.
> **Status convention:** `[ ]` open · `[~]` in progress · `[x]` done. Update in place as work lands.
> **Fanout expansion (59 stories):** Epic 8 has its own plan at [fanout-implementation-plan.md](fanout-implementation-plan.md), stories at [stories-fanout.md](stories-fanout.md), and a live per-story board at [tracking-board.html](tracking-board.html).

## Locked decisions

| Decision | Choice | Consequence |
|---|---|---|
| Scope | Checkpoints, then full MVP | Ship a walking skeleton first, then approvals, then changes/panel, then the remaining P0 |
| Plan data | Derive from `todowrite` | `OPENCODE_FLAGS=todo` at spawn; parse the last completed call's `input.todos` |
| Theme | Dark only | L-705 loses the light option; "light must pass AA" becomes a written non-goal |
| Window chrome | Frameless + custom controls and menus | App menu, drag regions, in-window history; update chip deferred until an app updater exists |
| Product name | Griphook | Story text says Lathe; treat it as the design name |

## What backs each story

Verified against the pinned client's generated types and the engine binary, not assumed.

**Engine-backed.** Sessions (`create`, `list` with `directory`/`search`/`archived`/`cursor`, `update` for title/metadata/permissions/archived, `fork`, `export`, `compact`, `switchModel`, `move`), inbox queue (`inbox.list/cancel/update` plus `session.inbox.*`), context usage (`experimental.session.contextUsage`), usage budgets (`experimental.usage.limits`), worktrees (`worktree.list/create/remove/refresh`), VCS (`vcs.status/branch.list/diff/base`), permissions (`permission.request.list`, `permission.saved.list/update/remove`, `permission.reply`), providers and OAuth (`provider.list`, `integration.oauth.*`, `credential.*`), file search (`file.find`), models (`model.list/default`).

**Derivable from existing events.** The plan card and every "step n of N" count. The engine's own TUI takes the last completed `todowrite` tool call and reads `input.todos` as `{content, status: pending|in_progress|completed|cancelled}`. Our adapter already forwards tool input (`src/shared/engine-types.ts:102-113`), so only the spawn flag is new. `todowrite` is disabled by default and gated behind `experimental.todo` / `OPENCODE_FLAGS=todo`.

**App-side work (no engine API).** Custom window chrome and menus, OS notifications and badge, search index across sessions/projects/settings, daily usage accounting, git commit and per-path revert, generated-file classification, syntax highlighting.

**Engine question tool.** When the agent needs a decision it calls its `question` tool. That tool asserts the `question` permission, then creates a session form (`session.form.create`: one field per question, key `q0…qn`, `string` with options for a single choice, `multiselect` for several) and blocks until the form is replied or cancelled. A client that ignores forms leaves the turn "Working" forever, which is what the app did before this change. The app now subscribes to `form.created`/`form.replied`/`form.cancelled`, fetches `session.form.list` for a session when it opens (so a form created while the app was closed still appears), renders the fields in a modal, and answers through `session.form.reply` or `session.form.cancel`. The probe covers `session.form.create/list/get/reply/cancel` against 2.5.1.

**Not backed — deferred or rescoped.**

| Story expectation | Gap | Resolution |
|---|---|---|
| Per-file revert (L-603) | Revert is message-snapshot based (`session.revert.stage` with `files?: boolean`) | Shell out to `git` for per-path revert; keep snapshot revert for "Revert all" when a message is known |
| Push and PR (L-604) | `vcs` has no push or pull-request API | `git commit` runs in main; push and PR creation wait for a code provider (L-702) |
| "Update ready" chip (L-101) | `installation.update-available` is the engine updater; no app updater | Chip omitted until `electron-updater` is added |
| OS keychain (L-704) | Credentials live in the engine's store | Use the engine credential store; story wording adjusted |
| Code providers (L-702) | Engine 2.5.1 exposes model-provider integrations, not source-control connectors; no repo/PR API | Blocked until the engine or a product-owned connector layer supports GitHub/GitLab/Bitbucket/Azure |
| Account/org, app permissions (L-703) | No identity or org layer | Deferred (P1) with a written non-goal |
| Cloud environments, secrets (L-706) | No cloud runtime backend | Deferred (P2); L-202 runtime pill shows "Local machine" only until then |
| "Copies a link when cloud sync is on" (L-307) | No cloud sync | Share exports Markdown to a file the reader picks, via `experimental.session.export` |
| Autonomy levels (L-203, L-404) | No engine concept | Three permission presets written through `SessionCreateInput.permissions` and `session.update` |
| "Reasoning: Low/Medium/High" (L-203) | No reasoning-effort API | Show model variant when present; otherwise omit the label |
| Hunk enclosing symbol (L-602) | `FileDiffInfo` is `{file, patch, additions, deletions, status, more?}` | Parse hunk-header context text; omit the symbol when the patch has none |

## M0 — Foundation (≈18 dev-days, no user-visible feature)

**1. Widen the engine seam.** `src/shared/engine-types.ts`, `src/main/engine/engine.ts`, `src/main/engine/opencode/opencode-engine.ts`, `InMemoryEngine`, `SessionController`, `src/main/session/ipc.ts`, preload.

- Methods: `listModels`, `setSessionModel`, `updateSession` (title, archived, permissions), `forkSession`, `exportSession`, `compactSession`, `contextUsage`, `usageLimits`, `listInbox`, `cancelInbox`, `updateInbox`, `listWorktrees`, `createWorktree`, `removeWorktree`, `vcsStatus`, `listBranches`, `listPendingPermissions`, `listSavedPermissions(projectId?)`, `updateSavedPermission`, `searchFiles`, `pendingForms`, `replyForm`, `cancelForm`.
- Events: `usage-updated`, `model-selected`, `session-updated` (title/archived), `inbox-changed`, `permission-resolved`, `tool-progress` (`session.tool.progress` for live shell output), `compaction-*`, `retry-scheduled`.
- Keep `src/shared` free of upstream types (boundary guard). Mirror every addition in `InMemoryEngine` with a scripted scenario so UI work never needs the daemon.

**2. Renderer structure.** `App.tsx` is ~2,700 lines and cannot absorb 34 stories. Extract `views/` (Shell, Home, Session, Changes, Settings) and `components/` (Composer, PlanCard, ToolTimeline, PermissionDialog, DiffView, Rail, SearchPalette, StatusChip, UsageFooter), with a store layer over `session-stream.ts` and a single action module wrapping `window.griphook`. Route handlers through actions so tests can drive them without IPC.

**3. Main-process services.** App menu and shortcuts (including Help > Keyboard shortcuts), `will-navigate` / `setWindowOpenHandler` guard, in-window navigation history, OS notifications plus `app.setBadgeCount`, git commit/revert helper, search index over sessions/projects/settings, spawn flag `OPENCODE_FLAGS=todo`.

**4. Fix the review bugs that gate story acceptance.**

- [x] Resumed sessions reject prompts (`src/main/engine/opencode/opencode-engine.ts:233`) — gates L-301, L-306, resilience. Fixed by `ensureSession` in `history`/`listSessions` plus a `SessionController` subscription on resume.
- [x] `mergeHistory` drops in-flight deltas (`src/renderer/session-stream.ts:89`) — gates L-304. Flushes buffers, keeps live messages the snapshot lacks, and reattaches a running assistant. Covered by the "keeps deltas that arrived while history was in flight" test.
- [x] `listSessions(directory)` ignores its filter (`src/main/session/session-controller.ts:66`) — gates L-103, L-104. Options now pass through to the engine.
- [x] `<For each={messages()}>` recreates streaming nodes — gates L-303, L-304. Message rows are keyed by id and read their message through a memo; tool rows are keyed by `toolCallId`. A delta, tool update, or step end now updates text in place instead of rebuilding the article, the reasoning `<details>`, and the tool panels.
- [x] No `will-navigate` guard and IPC sender validation — gates L-101 history, security. The window denies `window.open` (http(s) links go to the OS browser) and blocks navigation outside the app URL; every `ipcMain.handle` registration now goes through `handleIpc` in `src/main/ipc-guard.ts`, which rejects calls from frames that are not the app renderer.
- [x] Concurrent project opens corrupt recents and hit `ENOENT` (`src/main/project/project-service.ts:140-168`) — gates L-103. Recents mutations go through a promise queue, and temp file names include a per-write sequence so two writes cannot share a temp path. Two overlapping opens now keep both projects; the regression test failed without the queue (one project was dropped).
- [x] Health probe resurrects a stopped daemon (`src/main/service/service.ts`) — gates L-306. `stop()` sets a stop flag that `verify()`/`recover()` honour, `verify()` works from the endpoint it probed instead of re-reading a cleared one, and a restart that starts after `stop()` is stopped again instead of being adopted. The regression test fails without the guards (`ensureImpl` called twice).
- [x] Permission dialog has no focus trap or restore — gates L-501, L-502, cross-cutting a11y. The modal focuses "Allow once" when it opens, Tab and Shift+Tab wrap between the three actions, and closing restores the pre-dialog focus or falls back to the composer when that element is gone (as it is when the first prompt starts a chat).
- [x] Failed send keeps a fake transcript and loses the prompt — gates L-201, resilience. A rejected `sendPrompt` now removes the optimistic message, drops the optimistic rail title, and puts the text and attachments back into the composer. The fake engine has `GRIPHOOK_FAKE_FAIL_PROMPT=1` so the path is testable without the daemon.
- [x] Event stream never reconnects after a clean iterator end, and aborts pass the signal as a second argument instead of `options.signal` — gates L-306, L-503. Signal fixed (`event.subscribe({ signal })`); reconnect is still open.
- [x] `loadDiff` has no stale-session guard — gates L-601. Every request bumps a counter; responses are applied only if they are the latest and still belong to the open session, and loading state only clears for the latest request.
- [x] `CreateSessionOptions.model` is parsed but unused (`opencode-engine.ts:190`) — gates L-203. Fixed: a `"providerID/modelID"` reference is split at the first slash (model ids may contain more) and sent as `SessionCreateInput.model` when the session is created; a malformed reference rejects before the engine is called. Covered by the "passes a session model through" test. Choosing a model still needs `listModels`/`setSessionModel` and a credential, so the probe's `session.switchModel` remains skipped.

Shipped in the first vertical slice:

- `EngineSession` now carries `updatedAt`, `archived`, `busySince` and `outcome`, mapped from `session.list`/`session.get`. `runningSessions()` reads `session.active` and `pendingPermissions()` reads `permission.request.list`, so the rail can show activity for sessions that are not open.
- `renameSession` writes through `session.update` and re-reads the session. The session header title is an inline editor (Enter commits, Escape cancels, blur commits), with an optimistic rail update and rollback on failure.
- Rail and header status words are engine-backed: `Needs approval` (pending request), `Running` (`session.active` or stream state), then `Done` / `Stopped` / `Failed` from the persisted `outcome` (also updated locally on `step-end`), else `Idle`.
- Verified in the built app under Xvfb with the fake engine: `Needs approval` → approve → `Done`; reject → `Stopped`; rename shown in header and rail; renderer reload keeps the renamed title and `Done`; a resumed session accepts a new prompt after reload.
- Streaming rows are stable: after a tool update and step end, the assistant `<article>`, its reasoning `<details>`, and the tool panel are the same DOM nodes, and an expanded reasoning block stays expanded. `window.open` returns null, and `location.href` to an external origin leaves the app page in place.
- Recents survive overlapping opens, and a health probe that finishes after `stop()` no longer restarts the daemon. Both have unit regressions that fail on the pre-fix logic.
- Dialog and send resilience checked in the same app run: the permission dialog opens with "Allow once" focused, Tab wraps to "Reject" and Shift+Tab back, Escape closes it and returns focus to the composer. With `GRIPHOOK_FAKE_FAIL_PROMPT=1`, a failed send leaves no message bubbles, shows a clean error, and restores the prompt and title; the normal send/approve path still ends `Done` with two messages.
- Engine questions work end to end. `EngineForm`/`EngineFormField` and `form-request`/`form-resolved` events cross the seam; `pendingForms`/`replyForm`/`cancelForm` are exposed through the controller, IPC, and preload. The question modal renders single-select options, multi-select checkboxes, and free-text fields, focuses the first control, traps Tab, and restores focus.
- Verified in the built app with `GRIPHOOK_FAKE_ENGINE=1 GRIPHOOK_FAKE_QUESTION=1`: approve → question modal with both fields → pick options → "Send answer" → modal closes, rail `Done`; reloading the renderer with the form still pending re-opens the modal from `session.form.list`; Escape skips the question, the turn ends `Stopped`, and focus returns to the composer.
- Probe run against 2.5.1: **45 ok, 0 failed, 1 skipped**, including `form.create` (2 fields), `form.list`, `form.get` (`pending`), `form.reply` (`answered`), and `form.cancel` (`cancelled`).
- Inter is bundled (`src/renderer/fonts/Inter-Variable.woff2`, OFL) and loaded through `@font-face`. Before this, `--sans` named `Inter`, which is not installed, and the fallback reached `system-ui`; on a machine whose GTK interface font is `Monospace 10` that rendered the whole UI in Noto Sans Mono while the mock rendered Noto Sans. `system-ui` is out of the stack; the mock loads the same local face so both render Inter Variable (confirmed through `CSS.getPlatformFontsForNode`, `isCustomFont: true`).

Widened engine seam (M0 §1, no UI yet):

- Every method listed in §1 is on `Engine` and implemented in both engines: `listModels`, `setSessionModel`, `updateSession`, `forkSession`, `exportSession`, `compactSession`, `contextUsage`, `usageLimits`, `listInbox`, `cancelInbox`, `updateInbox`, `listWorktrees`, `createWorktree`, `removeWorktree`, `vcsStatus`, `listBranches`, `searchFiles`, `updateSavedPermission`, plus the existing `pendingPermissions`, `listSavedPermissions`, `pendingForms`, `replyForm`, `cancelForm`.
- Each one is reachable from the renderer through a `sessions:*` / `worktrees:*` / `vcs:*` / `files:*` channel and `window.griphook.sessions`. IPC validates every payload before it touches the engine: permission effects must be `allow`/`deny`/`ask`, `delivery` must be `steer`/`queue`, limits must be finite numbers, and a worktree `force` flag must be boolean.
- `EngineSession.model` and `.agent` now come from `session.list`/`session.get`. `updateSession` re-reads the session after `session.update` (the write returns nothing), and `exportSession` reuses the history mapper so exported and resumed transcripts agree.
- The plan's `compaction-*` events shipped as one `compaction` event carrying `state: "started" | "ended" | "failed"`. Alongside it: `usage-updated`, `model-selected`, `session-updated`, `inbox-changed`, `permission-resolved`, `tool-progress`, `retry-scheduled`. `permission-resolved` also clears the adapter's pending request, so a reply from another client cannot leave a stale dialog.
- The transcript reducer ignores all eight bookkeeping events; a test asserts that applying every one leaves the message array identity, assistant id, running flag, and error untouched.
- `InMemoryEngine` mirrors all of it with scripted data (two models with variants, an inbox that queues steer/queue follow-ups, a saved rule that can be edited, forked/exported history, context buckets, worktrees under `/tmp/griphook-fake-worktrees`, VCS files, and a `searchFiles` over a fixed file list), so UI work can proceed without the daemon.
- Adapter mapping is covered by a test that exercises all of the above against a mocked 2.5.1 client, including the `null` usage-limits case and the split-at-first-slash model reference. Probe coverage for these calls already exists (45 ok), so no probe re-run was needed for the wiring.
- Gates: `pnpm typecheck`, `pnpm lint` (boundary check included), **87 tests**, `pnpm build` all green.
- Not done yet: the context meter uses `contextUsage` and `compactSession`, and the remaining methods still have no renderer surface; `createWorktree` is not exercised in the built app. Choosing a model in the UI still needs provider credentials, so live `session.switchModel` remains unverified against a real provider.

Renderer structure (M0 §2):

- `App.tsx` is now 13 lines: build the action seam, create the store, render `AppShell`.
- `src/renderer/actions.ts` is the only module that touches `window.griphook`. `createActions(bridge)` is injectable, reports `available`, and forwards `subscribeToSessionEvents`; a missing bridge yields per-domain errors and a no-op subscription.
- `src/renderer/store/app-store.ts` owns the signals, handlers, effects, and the mount/cleanup lifecycle. `createAppStore({ actions, storage })` returns one object of accessors and handlers, so views never call IPC and a test can drive the same store over a fake bridge.
- `src/renderer/stream-store.ts` owns the per-session stream map and the delta flush timers; the reducer in `session-stream.ts` stays pure.
- Extracted views: `views/shell.tsx`, `rail.tsx`, `home.tsx`, `session.tsx`, `changes.tsx`, `settings.tsx`, `onboarding.tsx`. Extracted components: `header`, `composer`, `message-row` (with the tool panel), `permission-dialog`, `question-dialog`, `status-chip`, `environment-panel`. Helpers moved to `format.ts`, `focus.ts`, and `settings-meta.ts`.
- Verified by replaying scripted UI flows before and after the move under Xvfb with the fake engine: home, new session, send, permission dialog and focus, completed turn, changes tab, rename edit and cancel, all six settings sections, the question modal with skip, and onboarding. Every snapshot matched after normalizing relative timestamps (14 + 5 + 1 snapshots; DOM text, element counts, and focused element).
- Gates: typecheck, lint (boundary included), **90 tests**, build all green.
- Not done: the store is still one module, and the story components the design names (PlanCard, SearchPalette, UsageFooter) are later work. `store/app-store.ts` at ~1,480 lines is the next split candidate.

Shell services (M0 §3):

- Application menu (`src/main/menu-template.ts`, installed by `src/main/menu.ts`): File (New Session, Open Codebase…, Settings…), Edit roles, View (Back, Forward, Toggle Environment Panel, reload/devtools/zoom), Window, Help (Keyboard Shortcuts). Commands cross `system:command` → `window.griphook.system.onCommand` → `handleCommand` in the store; accelerators are Ctrl/Cmd+N, +O, +, Alt+Left/Right, +Shift+E, and Ctrl/Cmd+/.
- The menu stays native and the window keeps `autoHideMenuBar: true`, so Linux/Windows show it on Alt and the chrome is unchanged.
- Help > Keyboard Shortcuts opens an in-window dialog listing nine shortcuts, with the usual focus trap, Escape to close, and focus restore.
- In-window history is a pure `createNavigationHistory` (50 entries, duplicate suppression, forward entries dropped on a new push). Session creation, session selection, and Home record entries; Back/Forward replay through `selectSession(..., { record: false })`.
- Notifications: `AttentionTracker` keeps a per-session set of pending permission requests and clears it on `permission-resolved` or turn end. The main process mirrors it to `app.setBadgeCount` and raises an OS notification for a permission request while the window is unfocused. The notification names the project folder, the chat and the requested action, is skipped for projects muted in Settings → Notifications, and clicking it sends `system:open-session` so the window opens that chat, where the approval dialog is waiting.
- `will-navigate` / `setWindowOpenHandler` and `OPENCODE_FLAGS=todo` were already shipped in the earlier M0 work.
- Verified: menu-template tests assert the five menus, every accelerator, and the command each item sends; history and tracker tests cover the edge cases. Live under Xvfb, with no window manager available, commands were injected through the main-process inspector: the installed menu reports all five menus, the shortcuts dialog renders nine rows and closes on Escape, New Session creates a session, Toggle Environment Panel flips `has-panel`, Back/Forward walk home → session 1 → home → session 2, Settings opens, and the badge reads 1 with a pending request and 0 after approval. Notification delivery itself is not observable under Xvfb; `Notification.isSupported()` is true and `.show()` ran without error.
- Deferred with reason: the git commit/revert helper and the cross-source search index have no consumer in M1–M2, the design lists commit/revert and Ctrl K search as deliberately not built, and the engine offers no git write API (a helper would have to spawn `git`). They should land with L-603/L-604 and L-102 rather than as unused main-process surface.
- Gates: typecheck, lint (boundary included), **99 tests**, build all green.

Fixed after M0 §3: New session no longer wipes the rail. `loadSessions` used to re-list chats with the new session's directory, so opening a session in the configured default codebase replaced the rail with that one codebase's chats. The rail now lists every chat (`listSessions({})`), and activity queries pending permissions across all projects. Verified live: with Alpha in `griphook-v2` and the default set to `/tmp/griphook-default-ws`, New session shows `New chat` and `Alpha session` together, and clicking Alpha returns to `griphook-v2` with its history.


**5. Capability probe.** `pnpm probe:engine` starts the pinned binary on a scratch git repository with isolated state, data, config and cache, calls every API the stories need, and writes `docs/engine/probe-<version>.md` plus a JSON sample. First run against 2.5.1: **40 of 41 probes passed, 1 skipped** (model switching, because the isolated probe has no credentials). See [probe-2.5.1.md](../engine/probe-2.5.1.md).

What the first run established:

- `session.list` honours `directory` and `search`, returns cursors, and the probe session did not leak into another directory. L-102, L-103 and L-104 can query the engine directly.
- `session.update` changes title, archive state and permission presets; `session.create` accepts a preset too. Autonomy levels map onto these without new engine surface.
- `todowrite` is enabled by `OPENCODE_FLAGS=todo` at spawn, no user config edit needed. `experimental.flag.get` reports the flag as disabled either way, so it must not be used as the gate; the probe verifies the tool through `experimental.session.contextRaw`.
- `worktree.create` places worktrees under the engine data directory (`<data>/opencode/worktree/<project>/<name>`), not beside the repo. The panel must show that path.
- `vcs.status` returns per-file additions and deletions, so L-402 does not need to parse patches. `vcs.base` and `vcs.branch.list` work, but `vcs.get` returned an empty branch on a fresh location: read branches from `branch.list` and `base`.
- `session.fork` rejects an empty session ("needs at least one message"), so duplicate is only available after a turn.
- `usage.limits` is `null` for a local-only account, so the L-105 meter accounts locally: the daily limit is an app setting, and today's tokens come from the cumulative totals the engine reports in `session.usage.updated`.
- `agent.list` returns seven built-in agents with no config, which is enough for L-203's agent surface.
- `event.subscribe` works with `{ signal }` in options, confirming the adapter bug where the signal is passed as a second argument.

Still unproven without a model credential: real turn events, `session.tool.progress` for live shell output, `permission.asked` payloads, reject-with-reason, interrupt latency, queue delivery, usage events and snapshot revert. The probe lists them so they are checked before the stories that depend on them.

**Exit:** probe report written, contract and fake in parity, `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build` green.

## Milestones

Story sizes are the document's own (S≈1.5, M≈4, L≈7.5 dev-days); M0 and the extra items are additional.

### M1 — Walking skeleton (≈50 dev-days total, ~10 weeks)

M0 + L-101 (chrome, menus, history; no updater) + L-104 (groups, status words, approval-first sort, filter) + L-201 (composer) + L-203 (model, autonomy presets) + L-301 (header, rename, timer, panel memory) + L-303 (tool timeline, the largest single story) + L-304 (streaming, caret, Jump to latest) + L-306 (Stop).

Exit: a real session against the real engine can be created, watched, steered with a follow-up and stopped; tool rows expand without collapsing; timer and status words are correct; timeline holds 50 fps with 1,000 rows in the fake-engine harness.

Shipped so far (L-101 chrome):
- Native File/Edit/View/Window/Help menu, history stack, and shortcuts list (M0 §3).
- Titlebar controls next to the wordmark: Back and Forward with live enabled state, and a sidebar toggle that collapses the rail and lets the conversation take the full width. `View > Toggle Sidebar` (`Ctrl/Cmd+B`) routes through the same command channel; the shortcuts dialog lists it.
- L-104 rail list: chats group into Today, Last 3 days, Last 30 days and Older (empty groups hidden); rows show the status in words with a colour dot, the branch in mono (read for any directory through `projects:branch`), and the relative time; a row that needs approval moves to the top of its group; the filter button narrows by status and by project. Sorting and filters are pure functions in `src/renderer/session-list.ts` with unit tests.
- Deferred: the `Running · step n/N` suffix needs a plan count, which the engine only exposes through the `todowrite` tool. The row says `Running` until L-302 lands the plan derivation, then the suffix is added there.
- L-203 composer controls: the home and session composers share one control cluster. Autonomy is a three-bar Low/Medium/High control whose description is identical in the composer menu and the environment panel; each level writes a `{shell, read, glob, grep, edit}` permission preset through `session.update` on new and open sessions. The engine asks when no rule matches, so the edit and search rules are part of the preset rather than left to the engine default; Medium and High allow edits, Low asks. The model chip lists `model.list` for the open codebase, marks the current model, creates new sessions with the chosen `provider/model`, switches open sessions through `session.setModel`, and turns models without a key into `Add key` links to Settings → Providers & keys. Discovery refreshes when the model menu opens, retries a failed or empty result with backoff, and exposes Retry in the menu instead of caching the first empty answer forever. A chat opened without a stored autonomy choice realigns its engine permissions to the current preset, so sessions created before the edit and search rules were added get them too. The home composer resolves the configured default codebase on launch so the subtitle and model list are populated before the first send.
- Not built: the model chip has no `Reasoning` part. The engine exposes model variants but the session model reference has no variant slot, so the label would be decorative.
- L-301 header: the status chip now runs a live `Working · 1m 12s` timer driven by the turn start, then settles on `Done in 4m 03s`, `Stopped` or `Failed` from the session outcome; turns under a second just say `Done`. The environment panel toggle is remembered across launches in `griphook.panelOpen`. Durations are pure `formatDuration` with tests. The fake engine gained `GRIPHOOK_FAKE_TURN_MS` so the timer can be exercised without a real model.
- L-303 tool timeline: rows carry a READ / LIST / EDIT / SHELL / FETCH tag, the target with the project-root prefix dimmed, a duration or line / `+n −n` detail, and a Running / Done / Failed / Cancelled word. A running row opens itself, a completed row collapses again unless the user opened it, and a failed row stays open. SHELL output keeps the last 200 lines with Show all, EDIT output renders as an inline unified diff, a READ row shows the requested range, and `tool-progress` previews output while in flight. Pure helpers live in `src/renderer/tool-activity.ts` with tests. The fake engine only emits a shell tool, so the edit and read renderings are unit-tested but not exercised against the live engine.
- L-304 streaming: markdown (including inline code) re-renders as text flushes, the accent caret shows while streaming and disappears at turn end, auto-scroll follows until the reader scrolls up and Jump to latest returns to the bottom, and `LiveRegion` announces the reply in two-second polite chunks. The fake engine gained `GRIPHOOK_FAKE_STREAM_MS` to spread its summary into deltas so the caret and announcement path can be exercised.
- L-306 Stop: the composer's Stop button swaps to Stopping…, calls `session.interrupt` through `sessions:cancelPrompt`, and the turn ends on the `step-end` the engine emits. A 5-second fallback clears the Stopping state if the engine never answers, and a failed call restores the running state with an error. The rail row and the chip settle on Stopped / `interrupted`, the composer returns to Send, and a follow-up prompt starts a new turn; changes recorded before the stop stay under Changes and the panel. The fake engine stopped cancelling once the permission was answered (it cleared the active turn), so its cancel now also ends an approved turn, bails out of delayed completion, and records its diff at tool end so a stopped turn retains changes; `GRIPHOOK_FAKE_TURN_MS` leaves the window open. Live: 11 ms from click to Stopped, `Changes 1` with the patch intact, and a second prompt reached its permission gate.
- Not verified: that Stop kills child processes the agent started. The app's only lever is `session.interrupt`; process cleanup belongs to the engine's tool runner, which needs a real provider to exercise and none is configured on this machine. The fake engine runs no children.
- L-302 plan card: the latest `todowrite` tool run in the transcript becomes a card above the conversation. Each step gets a box (empty pending, accent in progress, checked and struck through when done), a segment per step, and a label like `2 of 5 in progress` that doubles as the progressbar's accessible name. A revised plan flashes the changed rows once and notes `Plan updated` for four seconds; collapse is stored per chat in `griphook.planCollapsed`. Parsing, progress and revision diffing are pure in `src/renderer/plan.ts` with tests. The fake engine writes a five-step plan and revises it after the approval, so both the first render and the update path are exercised live.
- L-501 approval dialog: the eyebrow reads `Waiting for you · step 2 of 5` from the plan, the paused action sits in monospace behind an amber rule, and rows show Directory, Reads, Network and Why. The Network row uses metadata first and falls back to a command heuristic; a plain risk note appears for deletes, writes outside the project folder, network reach, long-running processes and elevation. While the dialog is open the chip and the rail row both say `Needs approval`. The fact extraction is pure in `src/renderer/permission-context.ts` with tests; the fake's `GRIPHOOK_FAKE_PERMISSION` overrides its command so the risk path can be exercised live (a `git fetch` run showed `Network: Yes` and "It reaches the network.").
- L-502 decisions: Allow once stays the focused default, the line above the buttons states the exact patterns Always will save (`Always allow saves git fetch origin in this project`), and Reject opens an optional reason that is sent through `permission.reply` and recorded in the transcript; Enter in the reason field sends it, Esc and Reject without reason still reject immediately. Every successful decision is appended to a per-session log (time, choice, saved pattern or reason) persisted in `griphook.permissionDecisions` and shown in the environment panel's Decisions section. The engine seam grew the optional message parameter (`SessionsApi.replyPermission`, fake, adapter, IPC validates and caps it at 2,000 characters).
- L-504 rules: Settings → Permissions lists each rule as pattern (`action` plus resource in mono), scope (project name from the loaded sessions), source and granted date, with per-row Revoke and a confirmed Revoke all. The environment panel links to the same list filtered to the current project; `This project only` toggles the filter. The engine's saved-rule payload has no provenance field, so `Granted in Griphook` marks rules whose creation this app observed (persisted in `griphook.grantedRules`) and the rest read `From OpenCode config`.
- Not verified: revocation taking effect on the next tool call, and rule provenance beyond the local marker. Both are engine behaviour; the fake engine does not enforce saved rules, and no real provider is configured to produce a rule.
- Deferred: the rail's `Running · step n/N` suffix still needs a plan for chats whose stream is not loaded, so it stays `Running`; the plan card has the count for the open chat. Frameless window and custom window controls (the design keeps the native frame), and the Update ready chip (no app updater) remain deferred.

### M2 — Approvals (≈60 dev-days cumulative, ~12 weeks)

L-501 (directory/reads/network/why, risk note, step n of N from the plan) + L-502 (reject reason, exact always-allow pattern, decision log) + L-504 (rules list with revoke and revoke-all) + plan card L-302 moved in, since approvals display step counts.

Exit: a permission-gated shell command pauses the session, the dialog opens with focus on "Allow once", Esc rejects with an optional reason that reaches the agent, "Always allow" saves the stated pattern, and the rule appears in settings and revokes immediately.

Shipped so far (M3):
- L-601 grouped file list: the Changes tab splits files into Source and Generated using the same lockfile / build-output / `.min.*` rules as the panel plus paths git marks `linguist-generated`, with a count on each group. Rows carry the status letter, the path with the directory dimmed, and `+n −n`; the current row is highlighted. The list is focusable, Up/Down move through source files first and then generated ones, and the first Source file opens by default. Generated files start collapsed with a note saying so, and open automatically when there are no Source files. Grouping, default selection and movement are pure in `src/renderer/changes.ts` with tests.
- L-602 readable diff: unified is the default and the Split toggle is remembered in `griphook.diffView`. Both views use old and new gutters, a `+`/`−` sign column and muted add/delete backgrounds, so changes never rely on colour alone. Hunk headers show the range and the enclosing label (or the file name when the engine gives none). Unchanged runs longer than seven lines fold to three on each side behind `n more lines · Expand`, and a new file over 40 lines keeps its first 40. Hand-rolled line-local highlighting covers TypeScript, JavaScript, Python, Go, Java, Markdown, YAML and JSON with tokens from the palette, so no highlighter dependency was added. Patches over 1 MB, binaries and empty patches show a summary instead of a table.
- L-401 environment rows and warning: the panel always shows Branch (mono, or `Not a repository`), Worktree (`Off`, or the session directory when it is outside the project root) and Runs on. A warning row counts uncommitted files from `git status -z` that are not in the session's diff, so edits made outside the chat are visible without being attributed to it.
- L-402 panel summary: up to eight files show status, dimmed directory, and counts, followed by `and n more`; generated files are dimmed and counted separately in `3 files · 1 generated`, and the totals row keeps `+n −n` with Review opening the Changes tab. Generated means lockfiles, build output and minified files, or any path `.gitattributes` marks `linguist-generated` (read through `git check-attr` in the main process). Diffs and the working-tree check now refresh 400 ms after each tool end while the panel or Changes tab is open, instead of only at step end.
- L-603 revert: Revert file and Revert all open an inline confirmation that states how many lines will be discarded. The engine seam grew `revertChanges(sessionId, directory, files?)` and `undoRevert(sessionId)`: the real adapter reverse-applies the session's own unified patches through `git apply -R`, so files the session never touched are left alone, and a mismatch fails with git's message instead of overwriting. A reverted patch is hidden from `diff()` until the agent changes that file again. The fake engine removes the file from its diff list and restores it on undo, covered by a unit test. After a revert the app shows a toast with the file and line count and an Undo action for ten seconds; undoing re-applies the patches and reloads the list.
- Not verified: reverse-applying a real engine patch against a provider-produced turn, because no model provider is configured here. The exact patch shape from `session.diff` is assumed to be `git apply`-compatible; a malformed or truncated patch surfaces git's error and changes nothing. The adapter also suppresses a reverted file only for its lifetime, so a reverted file may reappear after an engine restart if the engine still counts it in the session snapshot.
- Deferred: the branch-switch guard while running arrives with the branch picker in L-202 (there is no switch control yet); the Worktree row reports the session directory but creating and removing worktrees is also L-202.

### M3 — Changes and panel (≈80 dev-days cumulative, ~16 weeks)

L-601 (Source/Generated groups, arrow navigation) + L-602 (unified default, split toggle, sign column, hunk context, collapse, highlighting, size/binary) + L-603 (revert with confirm and Undo) + L-401 (rows, branch guard, external-change warning) + L-402 (per-file list, generated classification, totals, sub-second refresh).

Exit: a multi-file edit shows real diffs with gutters; reverting a file restores it and the Undo toast restores the revert within 10 s; the panel totals match the Changes tab.

### M4 — Remaining MVP (≈115 dev-days cumulative, ~22-23 weeks)

L-102 (Ctrl K search) + L-103 (Fanout multi-project) + L-202 (branch, worktree, remembered choices) + L-305 (queue strip, steer vs queue) + L-701 (grouped nav with search) + L-704 (keys with test and remove). L-702 is blocked by the engine contract recorded above.

Exit: 23 of the 24 P0 stories pass their acceptance criteria, including the cross-cutting checks below. L-702 stays blocked until a source-control connector layer exists; it is not faked in the UI.

Shipped so far (M4):
- L-701 settings navigation and search: the left nav uses Personal (General, Connectors, Limits and usage, Appearance, Session history), Models (Your API keys, Agent profiles) and Workspace (Cloud environments, Secrets, Worktrees, Permissions, Billing), with About in the footer. The search field filters sections and returns every matching setting row across groups, highlights the query in labels, descriptions and section names, and opens the target section with a brief row flash. Back to app already closes settings over the screen it was opened from. Sections whose stories are not built yet show their current state instead of fake controls.
- L-702 is blocked by the pinned engine. `integration.list` returns an empty list on both an isolated 2.5.1 service and the running install; `provider.list` returns only OpenCode and Ollama. The engine integration API is model-provider authentication (`key`, `oauth`, `command`, `env`), with no GitHub/GitLab/Bitbucket/Azure DevOps connector, repository or pull-request API, base-URL handling, or token-expiry state. Settings → Connectors stays informational.
- L-704 API keys: Settings → Your API keys lists the engine's saved credentials with a provider monogram, label, last-four redaction, active state and source (`Added in Griphook` or `From OpenCode config`). Adding a key selects a provider, stores it through `credential.create` with a `griphook` metadata marker, runs a real `experimental.generate.text` call against the provider's first chat model, and keeps the key only when that call succeeds; the result reads `Verified` or the provider's error such as `Rejected (401)`. Removing a key asks to confirm and names the chats whose selected model belongs to that provider. Keys stay in the engine's credential store, not the OS keychain.
- Not verified for L-704: a real provider key against a configured model catalog. Both the isolated probe and this install expose zero models, so the real gateway returns `No models are available for this provider yet.` and rolls the key back. The fake gateway covered success, rejection and rollback, and the removal confirmation was exercised with one fake chat.
- L-305 queue strip: while a turn runs, the strip above the composer shows the active plan step and `n / N`, plus a numbered list of waiting prompts tagged `Steers next` or `Queued`. Enter steers, Ctrl/Cmd+Enter queues, and the existing Steer / Queue buttons still work. Edit cancels the old inbox item and resends the rewritten text with the same delivery; Remove cancels it. Queued text stays out of the transcript until the engine's `session.inbox.delivered` event, which adds it once using the inbox message id. The fake engine no longer writes queued prompts to history at enqueue time, emits `inbox-changed` kinds (`enqueued`, `delivered`, `cancelled`, `updated`), and promotes the oldest prompt into a fresh turn when a turn completes.
- Not verified for L-305: queue delivery against the real engine. The adapter forwards `delivery`, `inbox.list/cancel/update` and the `session.inbox.*` events, and the probe covers `session.inbox.list`; only the fake engine was driven through enqueue, edit, remove and delivery.
- L-202 run controls: the home composer has Local machine, Project, Branch and Run in a worktree. Project lists Fanout; Branch loads `vcs.branch.list`, filters case-insensitively with prefix matches first, and offers Create branch…, which runs `git branch` in the main process from the selected branch. Choosing a branch other than the checked-out one turns on Run in a worktree. The branch and worktree choices are stored per project in `griphook.runChoices` and restored on relaunch. Sending with worktree on creates an engine worktree named from the first prompt, moves the new session there, and the Environment panel shows the worktree path. A repository with no commits refuses branch creation with a plain message.
- Not verified for L-202: a real engine worktree from the app. Worktree creation was exercised through the fake engine; the probe covers `worktree.create` against 2.5.1 in isolation. Branch listing and creation were exercised against real git.
- L-103 Fanout: the rail lists stored open projects in their persisted order, with the project name, branch and live activity from chats in that directory (`1 running`, `1 needs approval`, or both). `+` opens the folder picker; a folder without a repository is still added and its row reads `No git repository`. Right-click opens Reveal in file manager, Rename and Remove from Fanout; Rename changes only the label, Remove never touches files, and dragging a row persists the new order. The registry stores the caller's order instead of sorting by `lastOpenedAt`; reopening or relinking a project keeps its position, and a renamed project keeps its label when reopened. The branch reader now uses `git branch --show-current` after checking `rev-parse --is-inside-work-tree`, so a fresh repository with no commits shows its branch instead of looking like a non-repository.
- L-102 search: Ctrl/Cmd+K (also File → Search… and the shortcuts list) opens a palette above the current screen, including over a streaming turn or a waiting permission. Results group into Projects, Sessions, Files in current project and Settings with at most five each; matching is case-insensitive, every query token must match the label or detail, and exact/prefix/word-start matches rank first with caller order breaking ties. Sessions and settings filter locally in one linear pass, measured under the 100 ms budget for 5,000 sessions in a unit test; file hits come from `file.find` after a 60 ms debounce. Up/Down move with the active row scrolled into view, Enter opens the result, Esc or a scrim click closes, and focus returns to the control that had it unless a result was opened. Opening a project shows the start screen with that codebase selected; opening a file goes through the system editor bridge. The ranking lives in `src/renderer/search.ts` with tests.
- Not verified: opening a file result against every desktop's editor handler, and `file.find` hit quality on a large real repository.
- Not automated for Fanout: the native folder picker behind `+`, because Xvfb has no window manager. Adding was verified through the project-service tests and a pre-seeded non-git project; Rename, Remove, drag order, context menu, and running/approval activity were exercised in the built app.
- L-702 is blocked, not deferred: it needs a source-control connector layer the engine does not provide. L-704 is shipped.

Shipped so far (P1):

- L-105 usage footer and collapse: the sidebar footer shows `Usage today`, the token count and a 3px meter against the daily limit set in Settings → Limits. The limit is stored with the other app settings (positive whole number, or none); the count comes from the cumulative per-session totals in `session.usage.updated`, keeping the first total seen for each session today as its baseline, counting input + output + reasoning (cached tokens are excluded because providers report them separately), and starting over at the user's midnight. At 80% the meter and the label turn amber, and the label states the share in words (`93% of daily limit · near limit`, `100% of daily limit · limit reached`, and `Over daily limit · 172%` once the limit is passed). The ledger is kept in `griphook.usageToday` so a restart inside the same day keeps counting, and `Ctrl/Cmd+B` or the header toggle collapses the rail to nothing with the choice remembered in `griphook.railOpen`. Parsing, the ledger and the meter are pure in `src/renderer/usage.ts` with tests.
- Not backed by the engine for L-105: account budgets. `usage.limits` returns `null` for local-only accounts, so Settings → Limits says `Account budgets: Not available` instead of showing a spending limit. The footer also has no account row, because there is no identity layer (L-703).
- Not verified for L-105: real provider token events. This install exposes zero models, so the ledger and meter were driven through the fake engine, whose turns now emit cumulative `usage-updated` events. Day rollover and corrupt storage are unit-tested and the rollover was exercised by rewriting the stored day and reloading.
- Sidebar footer scope: usage, Settings and the version. The story's "and my account" row is deferred with L-703.
- L-307 session actions: the session header has a Chat actions menu with Export as Markdown… and Archive chat, and every user message except the first carries `Duplicate from here`. Export asks for a path through the system save dialog and writes the engine's own export payload: `# title`, a `_directory · exported <time>_` line, then a `## You · time` or `## Griphook · time` section per message with its text, reasoning folded into a details block, and tool runs as tag, summary and state. The default file name is the chat title slugged to 60 characters, or `chat-<id>.md`, and the toast names the saved path. Archive hides the chat from the rail list and the Fanout activity counts, files it under a collapsed `Archived` section whose rows carry Restore, and returns to the start screen; Restore puts the chat back with its title and position. Duplicate loads the chat's export, matches the chosen message to the engine's user messages by id or, for a prompt sent from this window, by text and turn, and forks before it into a new chat that opens straight away. The first prompt has no duplicate action because the conversation before it is empty.
- Not verified for L-307: a real engine fork. The adapter forwards `fork` and `session.update({ archived })`, and the probe covers the 2.5.1 surface, but duplicating and archiving were exercised through the fake engine, and the save dialog was stubbed to a fixed path in the verification run, so the native picker itself is unexercised.
- Share scope: the story's "copies a link when cloud sync is on" is not built. There is no cloud sync until L-706, so Share writes a file rather than pretending to publish a link.
- L-403 context usage: the Environment panel has a Context section with a ten-segment bar, the count and the share (`31k of 128k`, `24%`), read from `experimental.session.contextUsage` when a chat opens, after each turn ends, and when a compaction event ends. The figure prefers the provider-measured tokens for the last turn and falls back to the engine's estimate for the next one. From 80% of the window the bar and its legend turn amber and `Compact conversation` appears, which calls `session.compact` and then re-reads the figure. The formatting and threshold are pure in `src/renderer/context.ts` with tests.
- Not verified for L-403: the amber state and Compact against a real model. This install exposes zero models, so `contextUsage` reports a zero window; the run used the fake engine with `GRIPHOOK_FAKE_CONTEXT_LIMIT=12000`, where four turns reached `11k of 12k · 90%` in amber and Compact dropped the panel to `3k of 12k · 25%`. Against the real engine the section reads `31k tokens · window unknown` and draws no bar, which is the designed fallback.
- L-404 autonomy explained: each level carries one sentence that names what it allows and what it still asks about (`Allows nothing yet: asks before commands, edits and reads.`, `Allows reading and editing files; asks before commands.`, `Allows commands, reading and edits without asking.`). The sentence appears against every level in the composer's autonomy menu, in the Environment panel beside the `Autonomy` row, and as the chip's tooltip. Picking a level updates the chip and the panel text immediately while the change goes through `session.update`. The menu ends with `Saved rules for this project`, which opens Settings → Permissions filtered to the open codebase, matching the Environment panel's link. `tests/unit/autonomy.test.ts` checks each sentence against that level's `ask` and `allow` rules so the words and the permissions cannot drift apart.
- L-503 notifications and badge: while the window is unfocused, a permission request raises an OS notification titled `Approval needed · <project folder>` whose body names the chat and the requested action (`Add a health-check route`, `Run pnpm test`). Clicking it focuses the window and opens that chat through a new `system:open-session` event, so the approval dialog is already on screen. The app badge keeps counting every session waiting for approval, muted or not. Settings → Notifications lists the Fanout projects with a switch each; muting one writes its path to `mutedProjectPaths` in `settings.json`, and the notification service skips those directories. The wording, folder label and mute matching are pure in `src/main/system/notification-content.ts` with tests.
- Not verified for L-503: a visible OS notification. Xvfb has no notification daemon, so the run stubbed nothing and observed only that the window-side half works: with a chat waiting for approval, sending `system:open-session` from the main process after leaving the chat reopened it with the dialog showing. The notification body is unit-tested, and the muted path was confirmed by toggling a project in Settings and reading `settings.json`.
- L-604 commit from the app: Commit… in the Changes file list opens a sheet that names the branch and folder and lists the changed files as checkboxes in Source and Generated groups, all ticked. The message starts as the chat title, followed by the file list when several files change, and is editable. Commit stages and commits only the ticked paths through `git add` and `git commit -- <paths>` in the session's own directory, so a worktree commits on its branch and unrelated work in the same tree is untouched. A failing hook or git error keeps the sheet open with git's output verbatim and its own one-line explanation, and nothing retries; success closes the sheet and shows `Committed <hash> · n files`. The draft wording is pure in `src/renderer/commit.ts` and the git runner in `src/main/project/commit.ts`, both with tests, including a real temporary repository for the success, hook-failure and path-escape cases.
- Deferred with reason for L-604: `Push and open pull request` needs a source-control connector (L-702, blocked), so the sheet has no push action. Commit messages are plain text; there is no message lint or template hook beyond what the repository's own hooks enforce.
- Fixed while verifying L-604: `session-updated` titles now reach the open session, so the commit draft, export file name and rename field see the chat's current title instead of a stale one.

### Next and Later

P1 (≈20 dev-days): L-105 (shipped), L-307 (shipped), L-403 (shipped), L-404 (shipped), L-503 (shipped), L-604 (shipped), L-703 (deferred: no backend), L-705 (shipped: dark-only appearance controls for density, code font size and texture).

P2 (≈8 dev-days): L-204 (shipped: repo-aware starters, dismissible automations hint, texture respects reduced transparency and motion), L-706 (deferred: no cloud runtime).

## Story ledger

Phases: **M0** foundation · **M1** skeleton · **M2** approvals · **M3** changes/panel · **M4** MVP tail · **P1/P2** later.

| Story | Pri | Backing | Work | Phase |
|---|---|---|---|---|
| L-101 | P0 | App-side | Frameless window, controls, drag regions, File/Edit/View/Window/Help menus, history stack, shortcuts list; no update chip | M1 |
| L-102 | P0 | `session.list(search)` + `file.find` | Main-process index, ranked groups of five, focus restoration, 100 ms budget | M4 |
| L-103 | P0 | Project registry (new) | Open-project list with live activity, add/reveal/rename/remove, drag order persisted; fixes recents race | M4 |
| L-104 | P0 | `SessionInfo` + turn state | Groups, status words, approval-first sort, status/project filter, branch column | M1 |
| L-105 | P1 | `session.usage.updated` + local limit setting | Today's tokens and meter, amber at 80%, Ctrl B collapse persisted | P1 shipped |
| L-201 | P0 | Existing adapter | Focus on load, disabled-until-text, chips, measured <300 ms create-and-open | M1 |
| L-202 | P0 | `vcs.branch.list`, `worktree.*` | Project/branch pills with search and create; worktree session; remembered per project; runtime is Local only | M4 |
| L-203 | P0 | `model.list`, `SessionCreateInput.permissions` | Three-bar autonomy as permission presets, model chip, unkeyed models link to settings, reused in session composer | M1 |
| L-204 | P2 | Local detection | Repo-aware starters, dismissible automation hint, texture off under reduced transparency/motion; Automations link shown disabled because no surface exists | P2 shipped |
| L-301 | P0 | `session.update`, turn timers | Breadcrumb, inline rename, live status chip, tabs with count, remembered panel | M1 |
| L-302 | P0 | `todowrite` derivation | Checklist, segmented progress, one-time highlight on revision, collapse remembered per session | M2 |
| L-303 | P0 | Tool events + `tool.progress` | Tag mapping, dimmed prefix, per-tool detail, shell tail with Show all, inline edit diff, read range, auto-expand rules, sticky failures | M1 |
| L-304 | P0 | Existing deltas | Caret, stick-to-bottom, Jump to latest, SR chunking; fix history merge | M1 |
| L-305 | P0 | `inbox.*` | Strip with current step and n/N, Enter steer vs Ctrl+Enter queue, editable queue | M4 |
| L-306 | P0 | `interrupt`, `session.update` | Stop button, sub-second end, child-process kill check, Stopped state, mid-session model/autonomy | M1 |
| L-307 | P1 | `fork`, `export`, `update(archived)` | Markdown export, archive/restore, duplicate from message; no link sharing | P1 shipped |
| L-401 | P0 | `vcs.*`, `worktree.*` | Runs on/Branch/Worktree rows, branch switch guard while running, external-change warning | M3 |
| L-402 | P0 | `session.diff` + gitattributes | Per-file list, generated classification, totals, refresh on edit tool end | M3 |
| L-403 | P1 | `contextUsage`, `compact` | Ten-segment bar, amber at 80%, Compact action | P1 shipped |
| L-404 | P1 | Permission presets | Plain-language level description, links to filtered rules | P1 shipped |
| L-501 | P0 | `permission.request.list`, plan count | Dialog fields, risk note, "step n of N", status flips to Needs approval | M2 |
| L-502 | P0 | `permission.reply` | Three ranked actions, exact saved pattern line, reject reason, decision log | M2 |
| L-503 | P1 | Electron main | Notification content and click-through, badge, per-project off switch | P1 shipped |
| L-504 | P0 | `permission.saved.*` | Rules with pattern/scope/source, revoke, confirmed revoke-all, filtered link | M2 |
| L-601 | P0 | `session.diff` + gitattributes | Source/Generated groups, arrow navigation, generated collapsed | M3 |
| L-602 | P0 | `session.diff(context)` | Unified and split, sign column, hunk context, collapse, highlighter dependency, 1 MB/binary summary | M3 |
| L-603 | P0 | `git` in main | Confirm with line counts, per-file and all, Undo toast, session-only scope | M3 |
| L-604 | P1 | `git` in main | Commit sheet with checkboxes and drafted message, hook output surfaced; PR deferred | P1 shipped |
| L-701 | P0 | Local | Personal/Models/Workspace groups, search with match highlight, Back to app | M4 |
| L-702 | P0 | None — engine has no source-control connector API | Provider rows, OAuth in system browser, base URLs, expiry warning | Blocked |
| L-703 | P1 | None | Deferred: no identity or org layer | — |
| L-704 | P0 | `credential.*` | Redacted keys, add with test call, remove with session impact, adopt OpenCode config | M4 shipped |
| L-705 | P1 | Local | Dark-only; density, code font size, reduce texture; no theme switch | P1 shipped |
| L-706 | P2 | None | Deferred: no cloud runtime backend | — |

## Cross-cutting criteria

- **Accessibility:** every dialog traps and restores focus; status always in words; accessible names on icon buttons; AA contrast checked on the token pairs in use, including the running tool row and the dot field.
- **Keyboard:** all actions reachable, 1px accent focus outline, shortcut list under Help (shipped with M1).
- **Theming:** dark only by decision; every colour from a token. Light theme is a recorded non-goal, not an omission.
- **Performance:** harness in the fake engine for 1,000 tool rows (50 fps), composer typing under 16 ms while streaming, cold start under 2 s including engine start; measured over CDP rather than asserted.
- **Local-first:** sessions, plans and logs stay on disk; no telemetry.
- **Resilience:** quit mid-run reopens as Stopped with log and changes intact; event stream self-heals after clean end and after error storms.

## Verification

1. Unit tests for the reducer, plan derivation (including plan revision), diff parsing and grouping, autonomy presets, search ranking, and generated-file classification.
2. Fake-engine scenarios per story, including failure paths: rejected permission, failed tool, stopped turn, resumed session, stale diff.
3. Live-engine smoke script from M0, rerun when the engine pin moves.
4. CDP pass over the built app for geometry, focus order, contrast and the performance gates.
5. `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build` on every phase boundary.

## Risks

| Risk | Mitigation |
|---|---|
| Experimental engine APIs drift within 2.5.x | Adapter isolates them; probe script pins observed behaviour; engine version is locked |
| `todowrite` remains off by default or changes shape | Verified on 2.5.1: `OPENCODE_FLAGS=todo` at spawn enables it; parser tolerates missing todos and the card hides when absent |
| Timeline performance with long sessions | Virtualize rows and memoize per tool call; fix identity keying first |
| Fanout multiplies project state bugs | Land the recents/ENOENT fix in M0 before L-103 |
| Git operations vary by repo state | All git work in main with explicit exit-code handling and hook output surfacing |
| Highlighter adds bundle weight | Pick one small highlighter, lazy-load by language, cap file size before highlighting |
| Contrast regressions from new components | Token-only colours plus a checked contrast table in the design doc |

## Remaining questions

- ~~Daily usage limit source for L-105~~ Resolved: a local setting with local token accounting from `session.usage.updated`. `usage.limits` returns `null` for local-only accounts, so account budgets stay `Not available` rather than being invented.
- Branch per session for L-104/L-201 subtitles: store in session `metadata` at create, or resolve from project branch. Current plan: metadata, falling back to the project's current branch.
- Highlighter choice for L-602. Prism is small and static; Shiki is accurate and heavier.
- Generated-file detection: `.gitattributes` `linguist-generated` plus the explicit filename rules in L-402.
