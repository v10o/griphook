# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Griphook is a local-first Electron + SolidJS desktop shell for an external AI coding engine (the `opencode` CLI). The engine is never vendored: it is fetched into the gitignored `resources/bin/` and pinned by `src/main/engine/opencode/engine.lock.json`. Our code is proprietary (`LICENSE`, `NOTICE`); the engine stays under its own MIT license, which must ship as `resources/licenses/opencode-LICENSE`.

Toolchain is pinned: Node 22.x (`.nvmrc` 22.20.0) and pnpm 12.16.1 (`packageManager`).

## Commands

```bash
pnpm install --frozen-lockfile

pnpm dev          # electron-vite dev
pnpm build        # electron-vite build (main, preload, renderer)
pnpm preview      # run the built output
pnpm typecheck    # tsc over tsconfig.json (main/preload/shared/scripts/tests) and tsconfig.web.json (renderer)
pnpm lint         # oxlint --deny-warnings, then the import boundary guard
pnpm test         # vitest run (all unit tests)
pnpm check:boundaries   # the boundary guard alone
```

Single test, or a filtered case:

```bash
pnpm exec vitest run tests/unit/session-stream.test.ts
pnpm exec vitest run tests/unit/session-stream.test.ts -t "case name"
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, test, build, and a boundary-guard self-test against `tests/fixtures/boundaries`. Engine fetching is disabled in CI.

### Engine binary

```bash
pnpm fetch-engine --target linux-x64   # also linux-arm64, darwin-x64/arm64, windows-x64/arm64; --dry-run supported
pnpm probe:engine                      # runs the pinned engine on a throwaway repo, writes docs/engine/probe-<version>.{md,json}
pnpm run pack | dist | dist:all | dist:appimage | dist:rpm   # packaging; all run verify-engine-assets first
```

Use `pnpm run pack`, not `pnpm pack`: the bare command is pnpm's built-in tarball packer, not this script. Files in `scripts/` are TypeScript executed directly by Node 22's type stripping, and `scripts/package.json` marks them ESM.

Without the binary, the real engine simply does not start. Every packaging script refuses to run until `resources/bin/opencode` is executable and the license file is present.

### Fake engine

`GRIPHOOK_FAKE_ENGINE=1 pnpm dev` swaps in `InMemoryEngine` and fake credential and onboarding gateways, so the UI runs without the daemon. The fake reads more scenario switches from the environment (`GRIPHOOK_FAKE_QUESTION`, `GRIPHOOK_FAKE_PERMISSION`, `GRIPHOOK_FAKE_FAIL_PROMPT`, `GRIPHOOK_FAKE_NO_MODELS`, `GRIPHOOK_FAKE_CONTEXT_LIMIT`, `GRIPHOOK_FAKE_TURN_MS`, `GRIPHOOK_FAKE_STREAM_MS`, `GRIPHOOK_FAKE_NO_PLAN`, `GRIPHOOK_FAKE_KEY_FAIL`); see `src/main/engine/fake/in-memory-engine.ts` and `src/main/credentials/gateway.ts`.

To drive the built app without a display of your own, run it under Xvfb with a throwaway profile:

```bash
GRIPHOOK_FAKE_ENGINE=1 ./node_modules/.bin/electron . --no-sandbox --ozone-platform=x11 --user-data-dir=/tmp/griphook-test
```

On a Wayland session Electron opens on the desktop unless `--ozone-platform=x11` is set and `WAYLAND_DISPLAY` is unset. A chat needs a project before the model menu lists anything. The fake engine emits one permission request per turn and never two at once.

## Architecture

### Layering and the boundary rule

```
src/shared      typed contracts only: IPC channel names, API shapes, event taxonomy. No dependencies.
src/main        Electron main process: window, IPC handlers, engine adapters, services
src/preload     contextBridge: exposes window.griphook as { projects, sessions, system, credentials, onboarding, settings, browser }
src/renderer    SolidJS UI; never imports Node or Electron
```

Code under `src/renderer` and `src/shared` may never import `src/main/**` or any specifier containing `opencode`. `scripts/check-boundaries.ts` enforces this; it runs inside `pnpm lint` and CI. Upstream types (`@opencode/client/*`) may appear only in `src/main` and `scripts`. When an engine capability is needed in the UI, add it to `src/shared/engine-types.ts` first, then implement it in `src/main`.

### Engine seam

- `src/main/engine/engine.ts` is the `Engine` interface. UI-facing code depends on it only. It also exposes `listCommands`/`runCommand` for project slash commands and `listSkills`/`activateSkill` for global, built-in and project skills; mirror all four in the fake. The persistent PTY seam (`ensureTerminal`/`writeTerminal`/`resizeTerminal`/`closeTerminal`/`onTerminalEvent`) powers the Terminal tab and is mirrored by the fake, which echoes a small shell.
- `src/main/engine/opencode/opencode-engine.ts` maps the upstream client into that contract. It is the one place upstream types are translated.
- `src/main/engine/fake/in-memory-engine.ts` is a second implementation used by tests and the fake-engine mode. Additions to the `Engine` interface must be mirrored here, or the fake build breaks.
- `src/main/service/service.ts` (`OpencodeServiceManager`) supervises the `opencode serve --service` daemon: start, health polling, restart up to a limit, stop. The service password stays in the main process and must never reach the renderer.
- `src/main/session/session-controller.ts` starts the engine once, subscribes to each session's event stream, and forwards events to the renderer.

To upgrade the engine, update `engine.lock.json` (version and per-target SHA-256 from the upstream update manifest), the `@opencode/client` version in `package.json`, and `tests/unit/engine-lock.test.ts`, which hard-codes the same version and checksums. Then run `pnpm probe:engine`: `docs/engine/probe-<version>.md` records what the pinned binary actually supports, so consult it before assuming an upstream capability exists.

### Build and packaging

`electron.vite.config.ts` builds the main process as CommonJS with `externalizeDeps: false`, because `@opencode/client` is ESM-only and a CommonJS main bundle cannot `require` it. Main-process dependencies are therefore bundled into `out/main`, and `electron-builder.yml` excludes `node_modules` from the asar; renderer and preload are separate bundles. A new main-process dependency ships by being bundled, unless it needs native binaries, which would have to go through `extraResources`. Packaging maps `resources/bin` to `bin/` and `resources/licenses` to `licenses/`; `src/main/service/runtime.ts` resolves the packaged binary from `process.resourcesPath/bin/opencode`.

### Main-process services and persistence

`src/main/index.ts` is the composition root: it wires project recents, settings, onboarding state, credentials, the session controller, notifications, and the application menu. State files live under `app.getPath("userData")` (`recent-projects.json`, `settings.json`, `onboarding.json`), and each is written through a temp file plus rename with mode `0600`, so a crash cannot leave a half-written file. Credentials are not in the OS keychain: `OpenCodeCredentialGateway` brokers them through the engine's credential store, and only masked summaries cross IPC. `GRIPHOOK_FAKE_ENGINE=1` swaps the engine and both credential and onboarding gateways together.

### IPC pattern

Each domain (`project`, `session`, `settings`, `system`, `credentials`, `onboarding`) has a `src/main/<domain>/ipc.ts` with a `register*Ipc` function, wired in `src/main/index.ts`. Channel names and payload types live in `src/shared/*-types.ts`. Every handler is registered through `handleIpc` from `src/main/ipc-guard.ts`, which rejects calls from any frame that is not the app renderer. Use `handleIpc`, never `ipcMain.handle` directly. Handlers validate their inputs by hand because renderer arguments arrive untyped.

Session events are pushed to every window on `SESSION_CHANNELS.event`; the `system` domain also carries menu commands and open-session requests. The window is `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; navigation away from the app URL is blocked, and external `http(s)` links open in the OS browser instead.

### Window chrome

The window is frameless on Linux/Windows and uses a hidden-inset titlebar on macOS. `src/renderer/components/header.tsx` draws the custom titlebar: history arrows, separate sidebar and environment-panel toggles, File/Edit/View/Window/Help menus, and minimize/close. The header background is a drag region; every control sets `-webkit-app-region: no-drag`. Menu and window actions go through the `system` IPC (`minimizeWindow`, `closeWindow`, `quitApp`, `edit`); the native application menu stays installed for keyboard accelerators but is not the visible menu.

### Embedded browser

The right panel has a permanent Environment tab and optional Browser and Terminal tabs. The **+** button opens a small add-tab menu (Browser, Terminal); each optional tab has its own close button, and both open states are persisted. The Terminal tab is an `xterm.js` view over an engine-hosted persistent PTY: `Engine.ensureTerminal/writeTerminal/resizeTerminal/closeTerminal` plus `onTerminalEvent`, bridged by `src/main/terminal/ipc.ts`; the real adapter connects the engine's PTY WebSocket and decodes raw binary output, while `InMemoryEngine` echoes a tiny fake shell. Hiding the panel or switching tabs does not kill the PTY; the tab reattaches with the main-process replay buffer. A **»** control hides the whole panel; while hidden, a slim **«** handle at the right edge reopens it, and the titlebar panel toggle and View menu do the same. The left rail is a separate panel with its own toggle (View → Toggle Sidebar, Ctrl/Cmd+B) and its own **»** edge handle when hidden; hiding one never hides the other. The panel width is drag-resizable (`panel-resizer.tsx`, clamped by `panel-width.ts` and persisted), and the browser slot's bounds follow because they are measured from the DOM. The Browser tab is a native `WebContentsView` (`src/main/browser/browser-controller.ts`), not an iframe: the renderer reports its `.browser-slot` rectangle over `browser:set-bounds`, and the controller positions or hides the view — including whenever a modal scrim covers the shell, the panel is being resized, or the add-tab menu is open, because native views always paint above the renderer and can swallow pointer events. The reported rectangle is in CSS pixels, so `bounds.ts` multiplies it by the host renderer's `webContents.getZoomFactor()` before `View.setBounds`; without that conversion a zoomed app leaves the page offset left and undersized. The view uses the persistent `persist:griphook-browser` partition, has no preload, runs sandboxed, and denies every permission. Address-bar input is resolved by `src/main/browser/navigation.ts`: http(s) and loopback dev URLs are allowed, while `file:` targets and paths must stay under the open project root. Never expose the view's webContents to the renderer or replace this with a `<webview>` tag. The Changes tab's **Preview** button opens previewable files (HTML, images, PDF, text) in this tab.

### Security scanner

The Security screen (rail shield, `/security`) is a front end for the separately installed `ai-sast` tool; its Python code is never vendored. `src/main/security/service.ts` supervises one `ai-sast rpc` child (NDJSON over stdio), forwards progress/token/finding events to every window, and kills it on quit. The binary is resolved from `AI_SAST_BIN`, then `resources/bin/ai-sast`, then PATH; the screen shows a setup card when it is missing, and Windows is reported as unsupported. Scans run in the child, never in Electron.

`src/shared/security-policy.ts` is the single consent rule: `isCloudModel`, `isLocalServer`, and `securityConsentRequired`. Main re-validates config on every request and the renderer uses the same functions to show the consent checkbox and disable Scan. A localhost Ollama is not enough by itself — a `:cloud` model reaches the internet through it, so both the model and the server must be local, or the user must tick `allow_remote`. The Model field autocompletes from the configured server (`/api/tags` for Ollama, `/models` for OpenAI-compatible servers) through `security:models`; only local servers are queried without consent.

Contracts and channels live in `src/shared/security-types.ts`; `src/main/security/ipc.ts` registers the `security` domain through `handleIpc`, and `src/preload/index.ts` exposes `window.griphook.security`. The chosen config persists under `griphook.securityConfig`, defaulting to the chat's model when it is Ollama and to a local code model otherwise. Reports and history are written with mode `0600` under `<userData>/security/` (history capped at 50 entries). "Full report" calls ai-sast's `serve-report` and renders the returned localhost URL in a full-height iframe inside the Security screen (the renderer CSP's `frame-src` allows only localhost, and the right panel is unavailable on this screen). "Fix in chat" closes Security and starts a normal chat carrying the finding, data flow, and suggested fix. A **Changed in commits since** field passes `diff_base` so only lines added since a git ref are reported; ai-sast compares the ref against `HEAD`, so uncommitted edits are not included. An **Only scan** field passes `scope`, a project-relative file or directory: main resolves it inside the project (rejecting `..` and symlink escapes), rewrites ai-sast's scan-root-relative finding paths back to project-relative ones, and for a file scans its parent folder then keeps only that file's findings (stats report one file). Scoped scans pass the project's rules file explicitly, because ai-sast only auto-detects it at the scan root.

Project rules live in `<project>/ai-sast-rules.md`; the Security screen creates, edits, saves, and compiles them (`security:rules-read/write/init/compile`). Main only accepts an absolute path whose basename is exactly `ai-sast-rules.md`, so the IPC cannot write arbitrary files. Scans pick the file up automatically (ai-sast auto-detects it in the scan root) and recompile changed rules when Semgrep is available; compiling from the editor needs the model server and Semgrep. `status()` also probes `semgrep --version`, and the rules card disables Compile and shows the install command when it is missing. `rules-compile` returns `{ rules, error }` instead of rejecting, because a missing Semgrep or offline model is expected: the message belongs in the UI, not in an Electron handler-error stack. The Last scan card lists every file from `stats.scanned` with its finding count, so a short directory scan can be checked against what ai-sast actually discovered. A finding's **Rescan** action re-scans only that file (it sets the scope to the file and clears the diff ref), then compares the result by `rule_id` and file: it reports either the new line or "no longer reported"; a deleted file also counts as resolved. The header button reads **Scan scope** whenever a scope is set.

### Slash commands

A draft that starts with `/name` is a command, not ordinary text. Project commands come from the engine's `command.list` (`Engine.listCommands`) and run through `session.command` (`Engine.runCommand`); the composer never sends a typed `/name` as a prompt. `src/renderer/slash.ts` supplies the app-side built-ins (`/help`, `/init` and `/initialize`, `/compact`, `/new`, `/sessions`, `/skills` and `/skill`, `/models` and `/model`, `/auto`, `/context`, `/export`, `/archive`, `/permissions`, `/settings`, `/security`, `/connect`). Global, built-in and project skills come from `skill.list` (`Engine.listSkills`) and activate through `experimental.session.skill` (`Engine.activateSkill`); `/skills` and `/skill` open the picker, `/skill <name>` activates directly, and the skill path decides Built-in/Project/Global scope (`src/renderer/skills.ts`). The composer menu filters by prefix, runs on Enter, inserts on Tab (`/name `), and closes on Escape; `/help` opens the shortcuts dialog with the full command list. `runSlashCommandText` in the store routes built-ins, project commands and skills, creates a session when a home-screen action needs one, and reports unknown names without sending them. App built-ins win over a project command with the same name; add new built-ins to `slash.ts` and the store switch together.

### Fanout planning

Fanout is app-side orchestration; the engine has no multi-agent concept. The lead is an ordinary engine session, and the plan is owned by the app:

- `src/shared/fanout-types.ts` and `src/shared/fanout-plan.ts` are the contracts and pure validation (`validateFanoutPlan` rejects cycles, a missing or non-final LEAD, and invalid parallelism; concurrent scope overlaps are warnings). The plan is a strict JSON block from the lead, marked with `FANOUT_PLAN_MARKER` so `InMemoryEngine` can answer deterministically.
- `src/main/fanout/planner.ts` narrows the lead session to read/list/glob/grep, sends the planning prompt, auto-rejects permissions and forms, reports live phase/read/tool progress, does one JSON repair round, then falls back to a local plan. Reopening that planner chat from the run board re-applies `READ_ONLY_PERMISSIONS` and shows a banner: the lead plans the run but does not execute it, so worker work must go through the run board and its worktrees. `FanoutService.create` returns a stored Planning fanout immediately and finishes the plan in the background, so the renderer opens the Planning screen instead of blocking on the home composer. `src/main/fanout/service.ts` owns persistence (`fanouts.json` via `FanoutStore`), preflight, and approval; `approve` creates `fo/integration` and one `fo/<role>-<slug>` worktree per task and rolls all of them back on failure. It then starts the run.
- `src/main/fanout/runtime.ts` is the executor. Each worker is an ordinary engine session in its worktree, archived so it stays out of the chat rail. It subscribes to the engine stream, derives lane state and todowrite checklists, sends permission and form escalations to the developer inbox, stores answered questions as decisions (reused for the same question), schedules by dependency, serialises concurrent tasks with overlapping scopes, respects the 1–8 parallel limit, best-effort rebases real worktrees, blocks dependants after a failure, and persists the live run/feed with the fanout. Before accepting a handoff it checks the git-status files against the task scope and runs the detected Test script; the first failure is returned to the same session automatically, and a second one raises a recovery inbox item (Retry, Allow files & retry when the failure named out-of-scope files, Skip, Stop). A manual recovery retry is a new attempt with a fresh automatic return and accepts the files the card listed. Safe shell commands and in-scope edits auto-approve; secrets, deletion, push/publish, and out-of-scope edits still reach the inbox. `src/shared/fanout-run.ts` holds the pure step/dependency/scope/count helpers. Runs live in the runtime, and plan/lanes/feed/inbox/decisions are persisted after meaningful events. On a finished lane the runtime commits the worktree to its worker branch (agents do not commit themselves) and integration merges those branches. On relaunch, a persisted `running` fanout opens **paused**; Resume adopts the stored run, reattaches sessions the engine still knows, sends continue prompts and queues the rest. A persisted `failed` run keeps a **Recover run** action: it verifies and commits saved handoffs, requeues every other unfinished lane in its worktree, then integrates normally. Pause cancels active turns (best effort), and Stop/Stop task/Skip close the lane inbox and keep worktrees. The detail view steers messages, retries with notes, changes the model or autonomy, and loads sub-agent history into the existing message renderer; scope is signalled through scoped edit permission rules and an out-of-scope approval reason, not hard enforcement yet.
- After every worker is done or skipped, the runtime moves to `integrating`: it rebases `fo/integration` onto the target, merges task branches in plan order, auto-keeps the incoming branch on a conflict and records an overlap card, then detects npm/pnpm/yarn checks and runs them in the integration worktree. `src/main/fanout/command.ts` runs checks with a timeout. Overlaps must be accepted and checks must pass before the final local merge, which validates a clean working tree, merges with a task-list commit message, removes task worktrees/branches, keeps `fo/integration`, and sets `merged`. PRs stay disabled without L-702.
- Token budgets are stored on the plan; the runtime warns at 80%, pauses at 100% and flags an agent at 40%. Settings > Fanout supplies new-fanout defaults (models, parallel cap, autonomy, budget, worktree folder, retention); `src/shared/fanout-report.ts` builds the Markdown report and `src/shared/fanout-summary.ts` the QA handover, and reuse clones a plan into Planning. `src/main/fanout/service.ts` reconciles persisted runs and adopts them for resume.
- `src/renderer/views/fanout.tsx` is screen F1 plus the F2 run board: lead/questions and the plan pane, inline task editing, preflight, then a dependency map, inbox, keyed lane board, Overall panel and persisted lead feed. A **Summary** tab gives the per-session implementation recap and QA handover; `src/shared/fanout-summary.ts` builds the copyable Markdown (handoff prose, files, what to test, verification commands, issues), and `fanout-report.ts` remains the full report export. `src/renderer/fanout-plan.ts` holds the clone/edit helpers (`addTask`, `splitTask`, `mergeTasks`, `removeTask`, `answerQuestion`, `planStats`) and is unit-tested. The rail's old project group is labelled **Projects**; **Fanout** is the multi-agent group with its own `+`, and the home composer has a Session/Fanout switch. Opening a fanout hides the environment panel and its edge handle.

### Renderer

- `src/renderer/store/app-store.ts` (`createAppStore`) holds nearly all application state and handlers in one Solid store. Views in `src/renderer/views/` and `src/renderer/components/` receive it as a prop. `App.tsx` reads `window.griphook` once and injects `actions` plus `storage`, so tests can pass a fake bridge and a fake `Storage`.
- `src/renderer/actions.ts` (`createActions`) is the single wrapper over the preload bridge; app code calls the injected `AppActions` rather than `window.griphook`. The one direct call left is `Markdown.tsx`'s link handler, which sanitizes a URL then calls `window.griphook.system.openExternal`.
- `src/renderer/session-stream.ts` is a pure reducer (no Solid, DOM, or Electron) that folds engine events into one `SessionStreamState` per session. Other pure modules (`usage.ts`, `plan.ts`, `queue.ts`, `changes.ts`, `permission-context.ts`, `auto-model.ts`, and similar) are testable the same way and have matching tests in `tests/unit/`. The Changes tab and the environment panel read `Engine.workingDiff(directory)` (`vcs.diff` with `mode: "working"` and untracked files), so they mirror the whole git working tree rather than only files this chat touched; revert and commit act on those paths.
- Renderer preferences and per-chat choices live in `localStorage` under `griphook.*` keys, each with a guarded read and a best-effort write: `runChoices`, `autonomy`, `autoModel`, `lastSessionId`, `planCollapsed`, `panelOpen`, `panelTab`, `panelWidth`, `browserTabOpen`, `terminalTabOpen`, `railOpen`, `diffView`, `grantedRules`, `permissionDecisions`, `usageToday`, `securityConfig`, and `automationHintDismissed`. A choice that changes what the engine may do (autonomy) must persist, because losing it silently loosens the chat's permissions after a relaunch.
- Composer attachments are absolute file paths passed as `PromptInput.files`. Pasting an image into either composer sends the bytes over `system.savePastedImage`, which accepts PNG/JPEG/GIF/WebP/BMP up to 20 MB and writes a `0600` file under `<userData>/pasted`; the returned path joins `attachedFiles` and is shown as an attachment chip.

### Behaviour these fixes rely on

Keep each of these when changing the code involved. Each one closed a real failure.

- **Permission requests queue.** The engine can ask several permissions in one step. `SessionStreamState` shows one (`pendingPermission`) and keeps the rest in `queuedPermissions`; `queuePermission`, `releasePermission`, `restorePermission`, and `clearPermission` move requests between them. Turn end, an error that ends the turn, and Stop clear both. Do not replace the queue with a single slot.
- **Resumed sessions subscribe when opened.** `SessionController.history()` and `forkSession()` call `subscribe(sessionId)`; a session restored after a relaunch receives events only because of that. `listSessions()` and the other read paths lazily start the engine, falling back to `homedir()` when no directory is known.
- **The engine's pending list is complete, the event stream is not.** `refreshActivity` in the store folds every request from `pendingPermissions()` back into its session's stream, so a request the app never received as an event still gets a dialog. That only works if `OpencodeEngine.pendingPermissions()` carries the same payload as a `permission-request` event and records each request for `replyPermission`, which otherwise rejects a request it has not seen.
- **Errors say whether they end the turn.** An `error` event with `endsTurn: false` keeps the turn running and keeps the pending permission. The adapter sets it for a refused steer or queue message and for a dropped event stream.
- **A turn's state survives switching chats.** `mergeHistory` keeps live messages the snapshot lacks, takes the fuller copy of a message both hold, and drops the renderer's own copy of a prompt (`LOCAL_MESSAGE_PREFIX`) once the engine stores that text. The Stop fallback timer is one per session; a timer for one chat must not be cleared by another.
- **Assistant steps fold into one turn.** The engine reports one assistant message per tool step. `src/renderer/message-turns.ts` gives the first message in a consecutive run the single header — a static `HookMark` beside the combined Reasoning block — and gathers every tool call into one "Tool activity · N calls" card; later steps hide their own reasoning and tool rows. The session and fanout transcripts both use it. Keep this when changing message rendering so a tool-heavy turn does not turn into a stack of separate bubbles. The only spinning `HookMark` during a chat turn is the working row above the composer (`queue-strip.tsx`); transcript marks stay still and the session-header status chip uses a dot. The working row shows the current plan step; its whole row is an expandable "Reasoning" disclosure with the full live reasoning of every step in the turn (`turnReasoning` in `queue.ts`), open by default until a plan step exists. The row exists only while the turn runs (or stops); once idle, the strip keeps only queued prompts and errors, and the plan stays in the Plan panel.
- **Questions can be answered with a note.** `cancelForm(formId, message)` sends the user's words to the agent while skipping the questions. The engine supports the message on `session.form.cancel`.
- **Automatic model mode.** `AUTOMATIC_MODEL` (`"auto"`) is a renderer-only placeholder; it must never reach the engine. `creationModel` strips it when a chat is created, and `dispatchPrompt` calls `setSessionModel` with a real model before a new turn starts, chosen by `classifyWorkload` and `pickAutoModel` in `src/renderer/auto-model.ts`. The workload comes from word rules on the prompt, not from a model. Changing a rule means updating `tests/unit/auto-model.test.ts`.

### Tests

Unit tests live in `tests/unit/*.test.ts`, one per module, and run in a Node environment. Renderer logic is tested through pure modules and a fake bridge; engine adapters are tested against a fake client or the `InMemoryEngine`. `tests/fixtures/boundaries` is deliberately illegal and is excluded from lint and typecheck; only CI's boundary-guard job scans it, expecting exit code 1 (the guard otherwise exits 0 clean, 2 on usage or configuration errors).

## Design and product context

- `docs/design/approved-v2.md` describes the approved design (revision 3). `src/renderer/styles.css` is the source of truth for tokens and wins where the two disagree. The app is dark-only, with no theme switch.
- "Lathe" is the design's name; the product and all UI copy are **Griphook**.
- `docs/product/stories.md` and `docs/product/stories-v2.md` hold the user stories (`US-*`, `L-*` ids); `docs/product/stories-fanout.md` adds Epic 8 (Fanout) for the 59-story set. `docs/product/v2-implementation-plan.md` tracks Epics 1–7 and records which stories the engine does not back yet. `docs/product/fanout-implementation-plan.md` is the Fanout delivery plan, `docs/product/tracking-board.html` is the per-story status board that must be updated as stories land, and `docs/product/work-tracker.html` is the completed-work delivery log (verified vs built, plus open gaps). The F1–F4 mockup is preserved at `docs/design/griphook-fanout.html`.
