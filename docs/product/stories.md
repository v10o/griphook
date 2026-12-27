# Griphook — Product Stories & Sprint 1 Tracker

> **Source:** product/story JSON pasted by the user on 2026-12-09. This file is the Markdown working copy for tracking; keep IDs stable.
> **Status convention:** `[ ]` open · `[x]` done. Update in place as work lands.
> **Placeholders:** the product name is **Griphook**; `{{org}}` / `{{app}}` remain bundle-ID placeholders pending confirmation. The approved design is branded Griphook.
> **Design reference:** [approved-v1.md](../design/approved-v1.md).

**Current-repo note:** the baseline scaffold exists, so `s0-scaffold` is marked done below. The repo currently uses Electron + SolidJS, a proprietary license, `oxlint` plus the custom AST boundary guard, and `engine.lock.json`. The source still lists stack/license as pending and calls the lock file `lock.json`; those source values are preserved, with the repo reality noted in the relevant items.

---

## Product

**Name:** `Griphook`
**One-liner:** A local-first desktop app where developers open a code repository, work with an AI coding agent, watch it run tools, approve its actions, and review its file changes.

### Architecture

| Area | Decision |
|---|---|
| **Engine** | Official released `opencode` CLI binary, pinned + sha256-verified, bundled outside `app.asar`, run as `opencode serve --service` |
| **Engine source** | `https://opencode.ai/update/api/{channel}/cli/opencode/` (JSON manifest: version + file URLs + sha256 per target) |
| **UI** | 100% our code; consumes the engine via `@opencode/client` (typed HTTP/SSE) but only behind our adapter |
| **Boundary rule** | UI depends ONLY on `src/main/engine/engine.ts`. Renderer may never import `@opencode/*` or reach into `src/main/engine/opencode/` (CI-enforced via `check-boundaries`) |
| **OpenCode source in repo** | `false` |
| **Engine binary distribution** | `opencode` binary is MIT; carry LICENSE alongside in `resources/licenses/` |

### Stack

| Option | Detail |
|---|---|
| **Recommended** | Electron + electron-vite + SolidJS + TypeScript strict + vitest (matches `@opencode/client/solid`) |
| **Alternative** | Tauri + React (uses `@opencode/client` promise entry) |
| **State** | **DECIDED (2026-12-09): Electron + SolidJS**; Tauri + React was not chosen. The current scaffold matches the recommendation. |

### Pending decisions

- [x] Product name: **Griphook** (confirmed 2026-12-09).
- [ ] Org and bundle ID: `com.{{org}}.{{app}}`; the scaffold currently uses `com.griphook.app` pending org confirmation.
- [x] Shell stack: **Electron + SolidJS** (decided 2026-12-09); Tauri + React was not chosen.
- [ ] License for OUR code: proprietary vs MIT; the engine binary ships under its own MIT notice. Current repo is proprietary.

### Non-goals

- No edits to opencode core/schema/protocol/server; no protocol re-generation or client codegen forking.
- No vendoring of upstream UI (`packages/app`) — reference patterns only (MIT).
- Product services (accounts, sync, licensing) stay in our own backend stack, a separate service next to the engine daemon — never inside opencode.
- No AI/UI libraries in the baseline scaffold.
- No network calls from the renderer except through the engine adapter boundary.
- Never commit the engine binary (`resources/bin/` is gitignored; fetched by CI).

### MVP cut line

**Epics 1–5 complete + US-6.1 and US-6.2 = shippable daily-driver v1.**

---

## Epics

### E1 — Brand & Packaging Foundation · P0

**Goal:** The product presents 100% as `Griphook` and installs through normal distro flows.

- [x] **US-1.1 — Ship as our brand**
  - **Story:** As a user, I install and launch an app named `Griphook` with its own identity, icons, and window title, so it never feels like someone else's tool.
  - **Acceptance:**
    - App name, bundle ID (`com.{{org}}.{{app}}`), icons, and titles show `Griphook` everywhere user-visible.
    - Internal `opencode` binary name, `OPENCODE_*` env vars, and config paths remain unchanged (invisible).
    - Remaining “OpenCode” occurrences classified internal-only via grep audit.
  - **Status:** complete. `productName: Griphook`, `appId: com.griphook.app`, `executableName: griphook`, window title from `APP_NAME`, `<title>Griphook</title>`, and bundled `resources/icon.png`/`icon.svg`. The binary stays `opencode` and the env vars and config paths are untouched. The remaining user-visible "OpenCode" strings describe the bundled engine and its config file, which is the attribution US-1.3 requires, not branding leakage.

- [x] **US-1.2 — Pin the backend**
  - **Story:** As a user, I get a working agent on first launch that never downloads or breaks mid-session.
  - **Acceptance:**
    - App bundles the pinned `opencode` CLI inside resources (outside `app.asar`; packaging fails if missing).
    - Prod-download path disabled; binary enters the repo only via lockfile + sha256-verified CI fetch.
    - Engine core version shown in About (“Agent core vX.Y.Z”).
  - **Status:** complete. `resources/bin/opencode` ships through `extraResources` and is absent from `app.asar` (verified by extracting the built AppImage); `scripts/verify-engine-assets.ts` fails the build when the binary is missing or not executable. The binary is only obtained by `pnpm fetch-engine`, which verifies the sha256 in `engine.lock.json`; there is no runtime download path. About reports the locked engine version over `system:info`.

- [x] **US-1.3 — Honest attribution & license**
  - **Story:** As a maintainer, upstream license and attribution are carried correctly.
  - **Acceptance:**
    - Upstream MIT LICENSE + notice shipped with the bundled binary in `resources/licenses/`.
    - “Built on OpenCode (MIT)” line in About.
    - Our additions carry our license; zero upstream core edits.
  - **Status:** complete. `resources/licenses/opencode-LICENSE` ships next to the binary and the packaging preflight rejects an empty or missing copy; About shows "OpenCode core <version> · Built on OpenCode (MIT)"; the tree carries `LICENSE` and `NOTICE`, and the engine is only ever consumed as a pinned binary, never patched.

- [ ] **US-1.4 — Installers for user platforms**
  - **Story:** As a user, I install from my distro's normal flow.
  - **Acceptance:**
    - Linux: AppImage (+ `.deb`/`.rpm`) build green.
    - AUR PKGBUILD (`{{app}}-bin`) for Arch.
    - DMG/NSIS when the platform matrix expands.
  - **Status:** AppImage x64 and `.deb` are green and inspected (`dist/Griphook-0.0.1-x86_64.AppImage`, `dist/Griphook-0.0.1-amd64.deb`); the deb control has a proper synopsis, a `griphook` package name, and the engine outside the asar. The `.rpm` target is configured but unbuilt here because electron-builder's fpm needs `rpmbuild`, which this machine lacks; `pnpm dist:all` builds it where the toolchain exists. The AUR `-bin` PKGBUILD still needs a published release URL. `homepage` in `electron-builder.yml` is placeholder metadata and must be replaced before a public release.

### E2 — First-Run & Daemon Lifecycle · P0

**Goal:** Onboarding takes minutes; the engine daemon is invisible, healthy, and self-healing.

- [x] **US-2.1 — Welcome provider setup**
  - **Story:** As a new user, I pick a provider and paste a key (or use OAuth), so nothing dead-ends.
  - **Acceptance:**
    - Wizard: provider picker → key entry/OAuth → connection-test passed state.
    - Detects existing `~/.config/opencode` and offers to adopt it (explicit consent).
    - Skippable for bring-your-own-config users.

- [x] **US-2.2 — Branded defaults seeded once (additively)**
  - **Story:** As a maintainer, our personality ships by default without touching engine internals.
  - **Acceptance:**
    - First run seeds `opencode.jsonc` (`default_agent: {{app}}`) + branded agent Markdown system prompt.
    - Re-running setup never stomps user-modified files (additive/merge only).

- [x] **US-2.3 — Daemon is boring**
  - **Story:** As a user, the agent just runs.
  - **Acceptance:**
    - Main process spawns/ensures local daemon in `serve --service` mode; secret held ONLY in main process.
    - Health check gates “ready”; supervised restart on crash (bounded retries, then visible error state).
    - Deterministic stale-daemon/port-conflict recovery; clean shutdown on quit (child never outlives app).
  - **Status:** complete. `OpencodeServiceManager` spawns `[<pinned binary>, "serve", "--service"]` through `Service.ensure`/`Service.stop` from the pinned client, keeps the basic-auth password out of `ServiceStatus`, and creates the engine client only in main. A health call gates `ready`; the supervisor restarts on failure up to the bounded budget and then enters a visible `error` state; `before-quit` disposes the session controller and stops the service before quitting. Stale-daemon and port-conflict recovery are delegated to the upstream `ensure` rather than re-implemented, and were demonstrated against a real 2.5.1 daemon: start → ready → `kill -9` → supervised restart with a new PID → authenticated `server.info()` → stop with the replacement PID gone. The quit path is covered by code, not by a live window.

### E3 — Project (Directory-First) Management · P0

**Goal:** A repo is the workspace unit; sessions, history, and config are per-project.

- [x] **US-3.1 — Open a codebase**
  - **Story:** As a developer, I open a folder/repo and instantly get a `Griphook` workspace for it.
  - **Acceptance:**
    - Native folder picker; path validated (exists) BEFORE any engine call — engine 404s on missing dirs.
    - Project header shows repo name and git branch (read locally).
    - Missing/renamed path → friendly relink prompt, never a dangling session.

- [x] **US-3.2 — Recent projects**
  - **Story:** As a returning user, my repos are one click away.
  - **Acceptance:**
    - Recents list with path, last-opened time, last session summary.

- [x] **US-3.3 — Sessions belong to their project**
  - **Story:** As a developer, my history never cross-contaminates between repos.
  - **Acceptance:**
    - Session list filtered by open directory; every new session carries the directory.
    - Moving a session to another directory preserves its history (supported engine op).
  - **Status:** both acceptance items hold. `moveSession` wraps `client.session.move` from the pinned client, validates the target directory before the engine call, and rejects blank, missing, or non-directory targets. The session header's "Move…" action switches the open project, updates the session's directory, and refreshes the list; the id is unchanged, so history, subscription, drafts, and stream state carry over. Covered by fake-client engine tests plus in-memory move/preserve-history tests; not exercised against a live daemon or GUI.

### E4 — Session Core · P0

**Goal:** The conversation IS the product: streaming, tool visibility, interrupt, resilience.

- [ ] **US-4.1 — New session with right defaults**
  - **Story:** As a developer, one click starts a session with our default agent + my last model.
  - **Acceptance:**
    - Created under the open project directory; default persona = `Griphook` agent.
  - **Status:** session creation under the project directory is implemented; the “last model” preference is not persisted yet.

- [x] **US-4.2 — Streaming conversation**
  - **Story:** As a user, I see the assistant thinking and typing as it happens.
  - **Acceptance:**
    - SSE-driven text/reasoning/tool-call deltas render live (batched ~10ms, no per-token thrash).
    - End-of-turn is an explicit event (composer re-enables deterministically).

- [x] **US-4.3 — Tool activity timeline**
  - **Story:** As a user, I can see exactly what the agent did: files read, edits, commands.
  - **Acceptance:**
    - Collapsible per-step rows (tool name, args summary, status).
    - Failures visible inline, not swallowed; no color-only coding.

- [x] **US-4.4 — Interrupt & steer**
  - **Story:** As a user, I interrupt wrong turns or add info mid-run without losing state.
  - **Acceptance:**
    - Stop = fast ack, cleanup finalized asynchronously.
    - Steered/queued messages delivered at safe turn boundaries (no prefix corruption).

- [x] **US-4.5 — History survives everything**
  - **Story:** As a user, sessions persist across app/daemon restarts.
  - **Acceptance:**
    - Sessions resumable after app relaunch AND after daemon `kill -9` (event-sourced state).
  - **Status:** complete. Durable history survives a daemon `kill -9` (S5), and a relaunch now reopens the chat the app was in: the selected session id is stored in `localStorage`, and `restoreLastSession()` runs after the session list loads. Stale ids, corrupt values, and missing codebase folders clear the key and land on the home list without a notice; first run still lands home. The storage and selection helpers are unit-tested; the relaunch itself was not exercised in a live window.

- [x] **US-4.6 — Rich, safe assistant responses**
  - **Story:** As a user, I read agent responses as formatted Markdown instead of raw headings, backticks, and list syntax.
  - **Acceptance:**
    - Render headings, paragraphs, lists, blockquotes, inline code, and fenced code blocks with a language label/copy affordance.
    - Streaming-safe: incomplete fences/lists do not break the layout; long/code-heavy responses scroll and remain selectable.
    - Raw HTML is escaped; links use a safe open handler; remote images do not load without explicit consent.
  - **Status:** implemented with a dependency-free, streaming-safe parser and Solid renderer. Headings, paragraphs, lists, blockquotes, inline code, fenced code blocks with language labels/copy, safe HTTP(S) links, and image placeholders are rendered; raw HTML remains escaped text and images are not fetched.

- [x] **US-4.7 — Session-owned codebase context**
  - **Story:** As a developer, I start a session against a codebase and attach files/context to that session, independently of other sessions.
  - **Acceptance:**
    - Creating a session chooses or confirms its working directory; the session rail shows that codebase.
    - Per-session attachments (files, references, commands/skills) are sent through the engine prompt.
    - Switching sessions does not stop a running session; each keeps its own history, draft, status, pending permission, and changes.
    - Multiple sessions can run concurrently and update in the background; the rail reflects their state.
  - **Implementation:** Sessions are presented as chats. Home is a chat list, not a project list; engine-backed chats across directories; New/Open codebase flow; non-blocking switching; per-chat running/permission/draft/attachment state; native file attachment picker; prompt files passed through the adapter. The chat window has no Project/Agent/Model workspace panels; codebase is compact header/rail metadata. Inactive chats continue running and their durable history is reloaded when selected; live background message rendering and native dialog automation remain follow-ups.

### E5 — Permissions & Safety · P0

**Goal:** Every risky action asks in OUR UI; granted rules are visible and revocable.

- [x] **US-5.1 — Approval prompts in our UI**
  - **Story:** As a user, every risky action asks me in-app, in the flow of work.
  - **Acceptance:**
    - `permission.asked` → overlay with action, command/path/resource context.
    - `once` / `always` / `reject`; “always” persists saved rules; reject declines pending set.

- [x] **US-5.2 — Manage granted permissions**
  - **Story:** As a security-minded user, I can view and revoke saved allow-rules.
  - **Acceptance:**
    - Settings screen lists rules; revoke applies to the next call.

- [x] **US-5.3 — Safe-by-default presets**
  - **Story:** As a maintainer, our default persona's permissions are opinionated.
  - **Acceptance:**
    - Seeded config: `.env` reads ask; broad shell = ask; tunable per project.

### E6 — See the Code Changes · P0.5

**Goal:** The agent's work is reviewable, not a black box.

- [x] **US-6.1 — Files changed per session**
  - **Story:** As a reviewer, I see exactly which files changed because of the agent.
  - **Acceptance:**
    - “Changes” tab: per-session file-change events → diff view (monospace, +/−, muted colors).
    - Open-file-in-editor helper (VS Code / `$EDITOR`).

- [x] **US-6.2 — Shell/terminal output viewer**
  - **Story:** As a reviewer, command output is inspectable, not a black box.
  - **Acceptance:**
    - Full stdout/stderr per shell call, copyable.

### E7 — Agents & Models · P1

**Goal:** API-driven pickers, not hardcoded lists; users configure agents/models like owners.

- [ ] **US-7.1 — Agent picker is API-driven**
  - **Story:** As a user, I pick agents from what the project actually defines (ours + repo's own `.opencode/agents`).
  - **Acceptance:**
    - Agent list endpoint → picker; project-defined agents labeled “from repo”.

- [ ] **US-7.2 — Model picker & mid-session switch**
  - **Story:** As a price-conscious user, I switch models without losing the conversation.
  - **Acceptance:**
    - Model list (provider-aware), variant support (`#high`); session keeps its model separately from the default.

- [ ] **US-7.3 — Author project agents from the UI**
  - **Story:** As a power user, I create/edit `.opencode/agents/*.md` with a guided form rather than hand-editing.
  - **Acceptance:**
    - Form persists to project files; validation errors surfaced.

- [ ] **US-7.4 — Slash commands & skills visible**
  - **Story:** As a user, commands/skills defined by project configs appear in autocomplete.
  - **Acceptance:**
    - Autocomplete fed by engine command/skill discovery.

### E8 — Git Workflow · P1

**Goal:** Agent-driven git work passes through human review.

- [ ] **US-8.1 — Branch & dirty-state awareness**
  - **Story:** As a user, I always know what state my repo is in.
  - **Acceptance:**
    - Header shows branch + dirty file count.

- [ ] **US-8.2 — Review-before-commit flow**
  - **Story:** As a reviewer, agent commits go through our diff review screen.
  - **Acceptance:**
    - Git operations run under shell permissions we approve; diff reviewed before commit lands.

- [ ] **US-8.3 — Worktree isolation for parallel work**
  - **Story:** As a power user, I run N agents on N worktrees from one project.
  - **Acceptance:**
    - Per-session isolated worktrees; ownership visible in UI.

- [ ] **US-8.4 — PR delivery**
  - **Story:** As a user, I open/review PRs from the app.
  - **Acceptance:**
    - `gh`-based flow post-review.

### E9 — Parallel Sessions & Background Work · P2

**Product correction (2026-12-09):** the user requires multiple concurrent sessions with independent codebase/context as a core workflow, not a later IDE-style extra. US-4.7 now implements the core session-first flow; E9's window/tab and notification work remains.

**Goal:** Multiple agents, one machine, no confusion about ownership.

- [ ] **US-9.1 — Tabs/windows for concurrent sessions**
  - **Story:** As a user, background sessions keep running when a tab is inactive.
  - **Acceptance:**
    - Concurrent sessions; daemon executes in parallel per session.

- [ ] **US-9.2 — Completion notifications**
  - **Story:** As a user, I get notified when long sessions finish or error.
  - **Acceptance:**
    - OS notification on idle/error states.

- [ ] **US-9.3 — Subagent visualization**
  - **Story:** As a reviewer, child subagent sessions render nested under parent steps.
  - **Acceptance:**
    - Subagent tool events linked to child sessions in the timeline.

### E10 — Settings & Ops · P1/P2

**Goal:** Keys, updates, diagnostics, and money visibility under user control.

- [ ] **US-10.1 — Provider key manager**
  - **Story:** As a user, I add/remove provider keys safely.
  - **Acceptance:**
    - Keys never logged; redacted in diagnostics.

- [ ] **US-10.2 — Update policy**
  - **Story:** As a maintainer, updates are disabled by default or our own channel — never OpenCode's plumbing.
  - **Acceptance:**
    - No upstream updater active in our build.

- [ ] **US-10.3 — Diagnostics export**
  - **Story:** As a user, bug reports carry versions and logs safely.
  - **Acceptance:**
    - Logs + versions export, secrets redacted.

- [ ] **US-10.4 — Cost visibility**
  - **Story:** As a budget-aware user, I see tokens/cost per session.
  - **Acceptance:**
    - Per-session token/cost display from engine data.

### E11 — Hosted/Remote Flavor · P3

**Goal:** Later: our k3s + Cloudflare Tunnel superpower; repo lives server-side.

- [ ] **US-11.1 — Remote daemon mode**
  - **Story:** As a user, I pair my desktop to a hosted engine; my repo exists on the server side.
  - **Acceptance:**
    - Daemon on k3s behind Cloudflare Tunnel; pairing/token auth; directory resolved server-side.

- [ ] **US-11.2 — Open from URL/repo**
  - **Story:** As a user, I clone a target into the server workspace from the UI.
  - **Acceptance:**
    - Clone flow into managed server workspace.

- [ ] **US-11.3 — Multi-user control plane**
  - **Story:** As a business, accounts/sync/licensing run in OUR backend beside the agent — never inside it.
  - **Acceptance:**
    - Separate service owns users, sharing, billing.

---

## Sprint 1 — `Griphook` core build (brand-new repo, bundled engine)

**Companion note:** Implementation level; maps to product epics E1–E6.

### Folder layout

```
src/main/engine/engine.ts            <- THE BOUNDARY (interface only)
src/main/engine/opencode/            <- implementation (client.ts, service.ts, engine.lock.json)
src/main/service/, src/main/lifecycle, src/main/packaging
src/renderer/                        <- 100% our UI
resources/bin/opencode               <- CI-fetched, sha256-verified (gitignored)
```

### Engine interface

```ts
startEngine(dir: string): Promise<EngineHandle>
stopEngine(handle: EngineHandle): Promise<void>
createSession(dir: string, opts?: SessionOpts): Promise<Session>
sendPrompt(sessionId: string, input: PromptInput): void
events$(sessionId: string): Observable<EngineEvent>
replyPermission(requestId: string, reply: "once" | "always" | "reject"): Promise<void>
cancelPrompt(sessionId: string): Promise<void>
```

**Event union:** `text-delta`, `reasoning-delta`, `tool-start`, `tool-end`, `permission-request`, `step-end`, `error`

**Boundary note:** UI may import the interface ONLY. Implementations live in `src/main/engine/*`.

**Repo note:** `EngineHandle` is now implemented; `startEngine` returns it and `stopEngine` consumes it. `sendPrompt` deliberately retains `Promise<void>` (the source says `void`) so adapter failures can propagate; events remain the output channel. `events$` uses `EngineEventStream` with `subscribe` rather than `Observable`.

### Sprint stories

#### [x] S0 — Scaffold & boundary rule

**Related:** US-1.1 · **Task IDs:** `s0-scaffold`, `s0-stack`

- Electron + electron-vite + SolidJS + TS strict + vitest + oxlint (or eslint flat).
- ESLint `no-restricted-imports`: `renderer/**` cannot import `@opencode/*` or reach into `src/main/**`.
- Stub files created (engine interface, `opencode-engine` stub throwing “not implemented”, lock schema, placeholder App).

**Repo note:** baseline scaffold exists. Boundary enforcement is implemented with `oxlint` + the TypeScript-AST `check-boundaries` script rather than an ESLint flat rule; the intent is met. `s0-stack` is resolved (Electron + SolidJS) below.

#### [x] S1 — Engine adapter interface

**Related:** E3, E4, E5 · **Task ID:** `s1-engine`

- No leaked upstream types in public surface (own event taxonomy).
- Story “done” = a fake in-memory engine drives a storybook render.

**Implementation note:** `EngineHandle` is in the shared contract; `startEngine` returns it and `stopEngine` consumes it. `InMemoryEngine` lives at `src/main/engine/fake/in-memory-engine.ts` and emits a deterministic reasoning → text → tool → permission → tool-end → text → step-end turn. Five Vitest cases cover approval, rejection, cancellation, lifecycle, and unknown sessions. Storybook is not in the baseline, so the Vitest fake-engine harness is the current implementation; a UI storybook can be added once the renderer shell exists.

#### [x] S2 — `service.ts` daemon lifecycle

**Related:** US-2.3 · **Task ID:** `s2-service`

- Spawn pinned binary: `resources/bin/opencode` → `serve --service`.
- Port + secret obtained via the CLI's registry/`ServerConnection` mechanism (same as official desktop); secret ONLY in main process.
- Health check (engine client call) gates UI “ready” state.
- Crash → supervised restart (bounded retries, then visible error).
- `kill -9` test: stale daemon found + claimed or cleaned on next launch.
- App quit → graceful stop; child never outlives app (process group).

**Implementation note:** `OpencodeServiceManager` uses `@opencode/client@2.5.1` (`Service.ensure` / `Service.stop`) and bundles it into the CJS main output because the client is ESM-only. The manager requires basic-auth from the registry, keeps the endpoint password private, and exposes only URL/version/state in `ServiceStatus`; `createClient()` is main-process-only. The main process starts it when the bundled binary exists and stops it from `before-quit`. Integration-tested against the official 2.5.1 binary with an isolated temporary `XDG_STATE_HOME` and port 0: start → health ready → `kill -9` daemon → supervised restart with a new PID → authenticated `server.info()` → stop with the replacement PID gone. The developer's default registry was untouched. Unit tests inject ensure/stop/health so CI needs no binary.

#### [ ] S3 — Binary pinning CI

**Related:** US-1.2 · **Task ID:** `s3-binary-ci`

- `engine/opencode/lock.json` = `{channel: "latest", version, sha256 per target}`.
- Fetch script: query opencode.ai update API manifest → resolve target file + sha256 → verify → extract into `resources/bin/`.
- Build FAILS on version/checksum drift; script is the ONLY path a binary enters the repo.
- Ship engine LICENSE alongside binary (MIT redistribution duty).

**Repo note:** the current file is `src/main/engine/opencode/engine.lock.json`; treat that as canonical unless the source name is changed.

**Status note:** the lock and fetch path now track upstream **latest 2.5.1**. All six target hashes came from the live update manifest; `pnpm fetch-engine --dry-run` resolves the real URL/checksum, and a full linux-x64 fetch verified the 128 MiB archive, installed `opencode v2.5.1`, and copied the MIT license. CI fetch wiring/caching remains the open part of S3.

#### [x] S4 — Open-project flow

**Related:** US-3.1, US-3.2, US-3.3 · **Task ID:** `s4-project`

- Folder dialog → `fs.existsSync` validation BEFORE engine calls (daemon 404s on missing paths — friendly relink prompt, not a dead error).
- Header: repo name, git branch (read locally, not via daemon).
- Recents (path, last used, last session snippet) persisted app-side.
- New session always carries the directory; session list filtered per project.

**Implementation note:** `ProjectService` validates a directory with `stat` + `realpath`, reads the branch locally with `git -C <dir> rev-parse --abbrev-ref HEAD`, and persists up to 20 recents atomically at `app.getPath("userData")/recent-projects.json` (mode 600), preserving `lastSessionSummary`. A typed `window.griphook.projects` preload bridge exposes list/open-folder/open-recent/relink/remove. The renderer has the approved light-theme Home (recent table, empty state, missing-folder relink banner) and a project workspace header. The native picker itself is covered by injected service tests; the built app was verified with a seeded recents file and CDP (project row → header with `feature/ui` branch; missing row → relink banner; valid row → workspace). **US-3.3/session carry/filter landed in S5, and moving a session between directories followed.**

#### [x] S5 — Session vertical slice

**Related:** US-4.1, US-4.2, US-4.3, US-4.5 · **Task ID:** `s5-session`

- Create → send prompt → SSE deltas render (batch ~10ms, no per-token thrash).
- Tool timeline rows: name, args summary, status; failures visible inline.
- End-of-turn is an explicit event → composer re-enables.
- Resume: after daemon restart, sessions resumable (event-sourced) — verified in DoD demo.

**Implementation note:** `OpencodeEngine` now uses `@opencode/client@2.5.1` and maps upstream `session.text.delta`, reasoning, tool lifecycle, `permission.asked`, execution failure/interruption, and `session.idle` into the public taxonomy. `SessionController` owns engine start, per-session event subscriptions, history, prompt, cancel, and permission replies; typed IPC/preload bridges expose it. The renderer session pane batches text/reasoning at 10ms, renders streaming messages, tool rows with inline failures, an explicit end-of-turn state, the permission modal, Stop, and Reload for history. The real model was not invoked; event/history mapping is unit-tested with a fake client, and the full UI flow was driven end-to-end with `GRIPHOOK_FAKE_ENGINE=1` (create → send → permission → approve → tool done → idle → reload history). A real 2.5.1 daemon was also started through the service manager; a session was created, its history loaded, the daemon was `kill -9`ed, the service recovered, and history still loaded. App-relaunch session selection landed with US-4.5 (the stored session id is restored after the list loads); a real-model prompt e2e remains open. US-4.6 now renders assistant Markdown safely.

#### [x] S6 — Interrupt & steer

**Related:** US-4.4 · **Task ID:** `s6-steer`

- Stop: fast ack, finalization async after.
- Steered/queued input delivered at safe boundaries (no prefix corruption).

**Implementation note:** `PromptInput.delivery` is passed through the engine adapter to `session.prompt`; the adapter does not reset the active turn for steer/queue deliveries. The composer exposes **Steer** and **Queue** while running, Enter steers, Ctrl/Cmd+Enter queues, and a queue strip above the composer lists waiting prompts with edit and remove controls. Queued text stays in the strip until `session.inbox.delivered`, then enters the transcript once with the inbox message id. **Stop** immediately changes the UI to Stopping…, clears the pending permission modal, and lets cleanup finalize asynchronously; a cancelled tool is finalized from the late `tool-end` event. If a queued message starts a later turn, the first delta/tool event re-enters Running. Fake-engine runs verified steer, queue edit/remove, queue delivery, fast stop, Cancelled tool state, and Enter-to-steer while running; upstream owns the safe-boundary delivery and prefix integrity.

#### [x] S7 — Permission overlay

**Related:** US-5.1, US-5.2, US-5.3 · **Task ID:** `s7-permissions`

- `permission.asked` → modal: action, command/path/resource context.
- `once` / `always` / `reject`; “always” persists saved rule (daemon-side).
- Settings: list saved rules, revoke (applies to next call).
- Seeded defaults from onboarding: `.env` → ask; broad shell → ask.

**Implementation note:** the inline bar is replaced by an overlay modal showing action, description, and resources, with **Reject** focused by default, Escape/scrim rejecting, and Once/Always/Reject wired through the engine. `Always` persists daemon-side. A project Settings → Permissions view lists saved rules with project/age and a Revoke action; the engine adapter maps `permission.saved.list/remove` into our own rule type and the in-memory engine simulates persistence for tests. Fake-engine e2e verified modal focus, Always, settings listing, and revoke-to-empty. US-5.3 seeded defaults are now implemented by S9 onboarding.

#### [x] S8 — Changes tab

**Related:** US-6.1, US-6.2 · **Task ID:** `s8-changes`

- File-change events per session → sidebar list → diff viewer (monospace, +/−).
- Shell call stdout/stderr, copyable.
- Open-in-editor helper (VS Code / `$EDITOR`).

**Implementation note:** the session view now has Conversation/Changes tabs. Changes loads `session.diff` through the engine boundary (mapped to our own `EngineFileDiff`), shows file status/counts, and renders unified patches with add/delete/hunk styling. Refresh re-fetches; the diff reloads when a turn ends while the tab is open. Shell tool output has a Copy action. Open in editor resolves the file under the project directory, validates containment/existence, and launches `$VISUAL`/`$EDITOR` or falls back to `code -g`. Unit tests map real client diffs; fake-engine e2e verified the file list, diff add line, and copy affordance. The editor launch itself was not invoked in the automated run to avoid spawning an external editor.

#### [x] S9 — Onboarding wizard

**Related:** US-2.1, US-2.2 · **Task ID:** `s9-onboarding`

- Provider picker → key entry → connection test → success state.
- Detect existing `~/.config/opencode` → offer adopt (explicit consent).
- Seed our branded defaults ADDITIVELY: `default_agent: {{app}}`, branded agent `.md`; re-run never overwrites user-modified files.

**Implementation note:** first-run gating is backed by `OnboardingService` and a real provider gateway over the pinned engine (`provider.list` + `credential.create` + `model.list`), with a fake gateway for UI tests. The wizard offers provider/key setup, a connection test, explicit adoption of a detected `opencode.jsonc/json`, and skip. Completion seeds `opencode.jsonc` (`default_agent: griphook`, `.env` reads ask, broad shell ask) and `agents/griphook.md` only when absent; existing files are never overwritten. State is written to `app.getPath("userData")/onboarding.json`. Fake-gateway e2e completed onboarding, seeded both files, opened a project/session, and verified the new left rail, full Settings navigation, and dark theme. OAuth and live-provider credential validation remain future work; the real gateway was typechecked/built but not exercised against a live provider.

#### [x] S10 — Packaging

**Related:** US-1.1, US-1.3, US-1.4 · **Task ID:** `s10-packaging`

- App identity: name `Griphook`, bundle ID `com.{{org}}.{{app}}`, icons, titles.
- CLI as extra binary/resources OUTSIDE `app.asar` (packaging fails without it — same invariant upstream enforces).
- About: version, engine core version, “Built on OpenCode” + license notice.
- AppImage green on Linux; installer targets per release matrix.

**Implementation note:** `electron-builder.yml` sets `appId: com.griphook.app`, product name `Griphook`, AppImage/deb/rpm targets, and `artifactName ${productName}-${version}-${arch}.${ext}`. `resources/bin` → `bin` and `resources/licenses` → `licenses` ship through `extraResources`, while `files` excludes `resources/bin` and `node_modules`, so `app.asar` carries only `out/**`, `package.json`, and the icons. `scripts/verify-engine-assets.ts` refuses to package when the engine binary is missing or not executable, or the upstream MIT license is missing or empty. About reports `app.getVersion()`, the locked engine version, Electron version, and platform over a new `system:info` IPC; the hardcoded `v0.0.1` strings are gone. `pnpm dist` produced `dist/Griphook-0.0.1-x86_64.AppImage` (250 MiB) and `dist/Griphook-0.0.1-amd64.deb` (206 MiB); extracting both showed `resources/bin/opencode` executable outside the asar. `linux.synopsis` supplies the Debian synopsis, and `desktopName`/`syncDesktopName` make both packages emit `StartupWMClass=griphook`. Remaining for US-1.4: an `.rpm` build on a machine with `rpmbuild`, and the AUR `-bin` PKGBUILD, which needs a published release URL. `homepage` is placeholder metadata.

#### [ ] S11 — DoD demo (resilience + walkthrough)

**Related:** E1, E2, E3, E4, E5, E6 · **Task ID:** `s11-dod`

1. `bun run build && bun run pack` → launch app.
2. Onboard (provider key) → open real SaaS repo → header shows branch.
3. Prompt: “add an endpoint to <module>” → stream renders → permission modal approves shell command → watch timeline → Changes tab shows diff.
4. `kill -9 <daemon>` mid-run → app recovers → session resumes; history intact.
5. Quit / relaunch → all sessions present.

**Repo note:** the current scaffold uses pnpm and has no build/pack script yet; treat `bun run build && bun run pack` as target behavior, not current commands.

---

## Sprint 1 task board

- [x] **`s0-scaffold`** — Scaffold `Griphook` repo: TypeScript, chosen shell stack, lint + typecheck CI, boundary guard. *Baseline exists in this repo; stack decision is resolved above.*
- [x] **`s0-stack`** — Decide shell stack: **Electron + SolidJS** (decided 2026-12-09; current repo matches).
- [x] **`s1-engine`** — Implement `src/main/engine/engine.ts` adapter interface — UI touches only this. *`EngineHandle` + `InMemoryEngine` fake + Vitest harness; Storybook not in baseline.*
- [x] **`s2-service`** — Implement `service.ts` — spawn pinned `opencode serve --service`, port+secret via CLI registry, health check, restart-on-crash, clean shutdown, stale-daemon cleanup. *`OpencodeServiceManager` + `@opencode/client@2.5.1`; real 2.5.1 daemon integration-tested with kill -9 recovery.*
- [ ] **`s3-binary-ci`** — CI binary fetch — read `engine.lock.json`, pull artifact via opencode.ai update API manifest, sha256-verify, stage into `resources/bin`; fail build on mismatch. *Lock/fetch aligned to latest 2.5.1 and full fetch verified; CI job remains commented.*
- [x] **`s4-project`** — Open-project flow — folder dialog, path validation BEFORE any API call, project header (repo name + git branch), recents, 404 → relink prompt. *ProjectService + preload IPC + approved Home/workspace UI; session carry/filter in S5.*
- [x] **`s5-session`** — Session vertical slice — create session (directory), send prompt, SSE render, tool activity timeline, explicit end-of-turn, resume after daemon restart. *Real client adapter + session IPC/UI; fake-engine e2e passed; real-model prompt and app-relaunch selection remain open.*
- [x] **`s6-steer`** — Interrupt & steer — cancel with clean finalization; steer/queued input delivered at safe boundaries. *Prompt delivery wired to engine; fast Stop + Steer/Queue UI; fake-engine e2e passed.*
- [x] **`s7-permissions`** — Permission overlay — `permission.asked` → modal → once/always/reject; saved-rules viewer in settings. *Full modal + permission-saved list/revoke; fake-engine e2e passed; seeded defaults remain S9.*
- [x] **`s8-changes`** — Changes tab — file-change events per session → list + diff view, copy/output viewer for shell calls. *`session.diff` adapter + Changes UI + Copy + open-in-editor.*
- [x] **`s9-onboarding`** — Onboarding wizard — provider/API-key setup, adopt existing config, seed branded defaults additively. *Real provider gateway + first-run UI + additive seeds; fake-gateway e2e passed.*
- [x] **`s10-packaging`** — Packaging — our name/ID/icons, CLI bundled outside `app.asar`, About panel with attribution + MIT notice, AppImage build green. *AppImage x64 built and inspected; engine verified outside the asar; About reads real versions over `system:info`; `.deb`/`.rpm` and AUR remain open.*
- [ ] **`s11-dod`** — DoD demo — `kill -9` daemon mid-session → restart → session resumes; full vertical walkthrough recorded.

---

## Traceability quick reference

| Epic | Stories | Sprint coverage |
|---|---|---|
| E1 Brand & Packaging | US-1.1–US-1.4 | S0, S3, S10 |
| E2 First-Run & Daemon | US-2.1–US-2.3 | S2, S9 |
| E3 Project Management | US-3.1–US-3.3 | S4 |
| E4 Session Core | US-4.1–US-4.7 | S5, S6, session-first slice |
| E5 Permissions | US-5.1–US-5.3 | S7 |
| E6 Code Changes | US-6.1–US-6.2 | S8 |
| E7 Agents & Models | US-7.1–US-7.4 | post-Sprint 1 |
| E8 Git Workflow | US-8.1–US-8.4 | post-Sprint 1 |
| E9 Parallel Sessions | US-9.1–US-9.3 | post-Sprint 1 |
| E10 Settings & Ops | US-10.1–US-10.4 | partly S7/S9; rest post-Sprint 1 |
| E11 Hosted/Remote | US-11.1–US-11.3 | later |
