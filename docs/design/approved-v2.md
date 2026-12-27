# Approved design — Griphook (revision 3, dark workshop)

- **Status:** revision 3, approved by the user on 2026-12-10. It supersedes revision 2's colour, type, and layout for every screen.
- **Source of truth:** colour, spacing, and type come from `src/renderer/styles.css`. [approved_design_v2.html](../../approved_design_v2.html) is the approved mockup this revision implements. Where this document and the CSS disagree on a token or metric, the CSS wins.
- **Product name:** **Griphook**. The mockup is titled "Lathe"; that is the design's name, not the product's. Window title, app id, and UI copy stay Griphook.
- **Theme:** the app is **dark-only**. The previous Light / Dark / Match-system setting and its Appearance section are removed.
- **Scope:** the shipped renderer, session-first, with the start screen, session, permission, changes, settings, and onboarding screens.

## Revision history

| Revision | Date | Summary |
|---|---|---|
| v1 | 2026-12-09 | Ink-blue workbench. Superseded. |
| v2 | 2026-12-09 | Factory direction: tungsten surfaces, mica orange, Geist / Geist Mono, light + dark. Superseded. |
| v3 | 2026-12-10 | Dark workshop: near-black warm surfaces, mica-orange accent, Inter / system mono, project rail + session header + environment panel. Shipped in `src/renderer/styles.css`. |

## 1. Design intent

A quiet desktop workshop for working alongside a coding agent, readable at a glance and calm at rest.

- Warm near-black surfaces (`#0E0E0D` canvas, `#121211` chrome and rail, `#181817` surface, `#1F1F1D` raised) instead of neutral grey or blue-black.
- One mica-orange accent (`#E07A45`) for live state: running dot, streaming caret, send button, focus ring. Primary actions use solid ink so orange never becomes a second fill.
- Status is always text plus colour, never colour alone: the rail row says `Running`, `Needs approval`, or `Idle` next to its dot, while the session header chip reads `Working · 1m 12s` with a live timer, `Waiting for you`, then `Done in 4m 03s`, `Stopped` or `Failed`.
- Structure is a project rail, a 52px session header, a 760px conversation column, and an optional 288px environment panel.
- Type is Inter with a system fallback and a system mono stack; Inter is bundled (`src/renderer/fonts/Inter-Variable.woff2`, OFL) so the UI renders the same on every machine.
- Radii: 4px controls and tags, 6px buttons and rows, 8px cards and prompts, 10px composer and permission modal.

## 2. Tokens

### Surfaces and lines

| Token | Value | Used for |
|---|---|---|
| `--bg` | `#0E0E0D` | App canvas, primary-button text |
| `--chrome`, `--rail` | `#121211` | Titlebar, rail, settings nav, environment panel |
| `--surface` | `#181817` | Cards, composer, tab strip, diff table |
| `--raised` | `#1F1F1D` | Permission modal, user prompt, active rail row, inline code |
| `--hover` | `#232321` | Row and button hover |
| `--active` | `#2A2A27` | Selected tab, progress track, avatar |
| `--line` | `#262624` | Hairlines and card borders |
| `--line-2` | `#34332F` | Input borders, active outlines, scrollbar thumb |
| `--term-bg` | `#0A0A09` | Terminal output, command block, code block |
| `--scrim` | `rgb(5 5 5 / 72%)` | Modal scrim |

### Ink

| Token | Value | Contrast on `--bg` | Used for |
|---|---|---|---|
| `--ink` | `#EDEBE6` | 16.2 | Primary text, active tab, primary button fill |
| `--ink-2` | `#B8B5AD` | 9.4 | Body copy, secondary labels, buttons |
| `--ink-3` | `#8A877F` | 5.4 | Meta text, hints, rail group heads, labels |
| `--ink-4` | `#6B6862` | 3.5 | Line numbers, decorative captions only |

`--ink-4` is reserved for non-essential text (diff gutters, settings group captions). Anything a user must read to act uses `--ink-3` or brighter.

### Syntax

Line-local diff highlighting uses four extra hues on top of the ink scale. Comments reuse `--ink-3`; the rest stay muted enough to read on both the `--surface` table and the add/delete washes.

| Token | Value | Used for |
|---|---|---|
| `--syn-keyword` | `#C9A6E0` | Keywords and Markdown headings |
| `--syn-string` | `#A9CFA2` | Strings, inline code |
| `--syn-number` | `#D9A75A` | Numeric literals |
| `--syn-type` | `#9ECBE0` | Type-like names, bold Markdown |

### Accent and status

| Token | Value | Notes |
|---|---|---|
| `--accent` | `#E07A45` | Running dot, caret, send button, focus ring |
| `--accent-ink` | `#140B05` | Text on accent fill (6.5:1) |
| `--accent-dim` | `#3A2216` | Run chip background |
| `--accent-soft` | `#F2B08C` | Run chip text (8.0:1 on `--accent-dim`) |
| `--ok` | `#86B07E` | Done tool state, connected |
| `--warn` | `#D9A75A` | Waiting for approval, permission eyebrow |
| `--err` | `#E0877A` | Failed tool state, error notices, reject action |

### Diffs

| Token | Value |
|---|---|
| `--add-bg` / `--add-ink` / `--add-gutter` | `#16221A` / `#A9CFA2` / `#1B2A1F` |
| `--del-bg` / `--del-ink` / `--del-gutter` | `#2A1715` / `#EBB2A8` / `#331B18` |

### Type and shape

| Item | Value |
|---|---|
| UI font | `Inter` (bundled variable woff2, 100–900), system fallback |
| Mono font | `ui-monospace, SFMono-Regular, Menlo, Consolas, …` |
| Base size | 14px / 1.5 |
| Controls | 28px small, 32px default |
| Titlebar | 40px |
| Session header | 52px |
| Rail | 264px |
| Conversation column | 760px max, 24px gutter |
| Environment panel | 288px |

## 3. Layout

```
┌ titlebar 40 ─────────────────────────────────────────────┐
│ mark  Griphook  v0.0.1                        [Back]     │
├ rail 264 ─┬ main ──────────────────────────┬ panel 288 ──┤
│ + New     │ session header 52              │ Environment │
│ ⌂ Open    │  crumb · chip · tabs · toggle  │ Changes     │
│ Fanout +  │ conversation 760               │             │
│ sessions  │ composer 760                   │             │
│ Settings  │                                │             │
└───────────┴────────────────────────────────┴─────────────┘
```

- **Start screen:** centered ring mark, "What should we work on?", one-line context (`<project> on <branch> · local machine`), and the composer. Submitting starts a chat and sends the prompt.
- **Rail:** New session, Open codebase, a Fanout list of open projects with an add control, chats grouped by Today / Yesterday / Last 7 days / Older, a collapsed Archived section once chats are archived, and a footer with Usage today, its meter, Settings and the version. Each chat row shows a status dot, the title, the relative time, the status word, and the codebase folder. Each Fanout row shows the project name, its branch in mono, and live activity (`1 running`, `2 need approval`, or both); a project outside git says `No git repository`.
- **Session header:** breadcrumb `project / chat`, the run chip (`Working`, `Needs approval`, `Stopping`) while a turn is in flight, a Chat actions menu (Export as Markdown…, Archive chat), the Conversation / Changes tabs with the changed-file count, and the panel toggle.
- **Composer:** attachments, textarea, attach control, keyboard hint, and a send button. The home composer also has Local machine, Project, Branch and Run in a worktree controls under the textarea; while a turn runs the session composer swaps to Stop / Steer / Queue and a queue strip above it shows the current plan step and any waiting prompts.
- **Environment panel:** Runs on, Folder, Branch and Worktree rows, a warning when the working tree has changes outside the session, Move… and Reload, the changed-file list with `+/−` counts and totals, and a Context section with a ten-segment bar, `31k of 128k` and the share. It mirrors the Changes tab and loads diffs when the panel is visible.
- **Changes:** a 300px grouped file list (Source / Generated, generated collapsed) and a unified or split diff table with old/new line gutters, `+`/`−` markers, hunk headers, collapse for long runs, Revert file / Revert all with a confirmed Undo toast, and Commit… for the kept changes.
- **Permission:** a 560px modal with a `Waiting for you` eyebrow, the requested action as a command block, Directory / Resources / Why rows, the Always scope note, and Reject (Esc) / Always allow / Allow once (Enter, focused).
- **Settings:** a searchable grouped nav (Personal, Models, Workspace, with About in the footer) and a 820px content column of cards and rows.
- **Narrow windows:** below 1120px the environment panel is hidden; below 900px the rail narrows to 220px, the settings nav to 220px, and the breadcrumb drops the project segment.

## 4. Shipped in this revision

- `styles.css` rewritten against the tokens above; light theme and `data-theme` switching removed, `color-scheme: dark` in `index.html`, window background `#0E0E0D`.
- Window default size raised to 1280×820 (minimums unchanged at 720×480).
- Start screen, rail, session header, environment panel, composer, changes table, permission modal, settings page, and onboarding all restyled to the new system.
- Diff rows gained old/new line numbers through `src/renderer/diff-lines.ts` (unit tested).
- Composer and hero ignore Enter while an IME composition is active.

## 5. Deliberately not built

The mockup shows several affordances that the engine contract cannot back yet. They are omitted rather than faked; adding them needs engine work first.

| Mockup element | Why it is absent |
|---|---|
| Plan card and progress segments | Not absent: the checklist is derived from the agent's `todowrite` tool runs. When the agent never writes a plan the card stays hidden. |
| Context meter (31k / 128k) | Built: the Environment panel reads `experimental.session.contextUsage` after each turn and offers Compact from 80%. The bar has no figure until a model window exists, because this install exposes no models. |
| Worktree toggle in an open session | The home composer can start a new session in a worktree; moving an existing session still uses Environment → Move…, and the engine worktree is detached at the chosen branch. |
| Cloud runtime picker | No cloud runtime backend; the runtime pill reads `Local machine` until L-706. |
| Automations | No scheduler. Archived, Ctrl K search and Fanout are built. |
| Starter cards | No backed action beyond prefilling text. |
| Commit… | Built: the sheet commits the ticked paths with a message drafted from the chat; push and pull requests wait for a code provider (L-702). Share exports the chat as Markdown to a file; copying a link waits for cloud sync (L-706). |
| Provider connectors (GitHub/GitLab/Bitbucket/Azure), account and org rows | No connector or identity layer. L-702 is blocked: engine 2.5.1 exposes model-provider integrations only, not source-control connections. |
| Custom titlebar menus, window controls, Update ready chip | The window keeps its native frame; there is no updater. |
| Share/panel icons as drawn | The panel toggle is implemented; Share is not. |

## 6. Interaction notes

- Enter sends (or steers while running); Ctrl/Cmd+Enter queues behind the current step; Shift+Enter inserts a newline; Escape in the permission dialog rejects.
- The queue strip above the composer shows the active plan step and `n / N`, then a numbered list of waiting prompts with a `Steers next` or `Queued` tag. Enter steers, Ctrl/Cmd+Enter queues, and the visible Steer / Queue buttons do the same. Edit rewrites the prompt in place; Remove cancels it. Queued text stays in the strip rather than the transcript until the engine delivers it, so a cancelled or rewritten prompt cannot leave a stale bubble. The strip falls back to `Working` before the agent publishes a plan.
- The titlebar wordmark returns to the start screen without closing the chat or the codebase.
- The titlebar also holds Back and Forward buttons that follow the session/home history, and a sidebar toggle that collapses the project rail to nothing (`Ctrl/Cmd+B`). The collapsed state is remembered in `griphook.railOpen` and applies on the next launch.
- The rail footer reads `Usage today`, the token count and a 3px meter against the daily limit set in Settings → Limits. The count starts at zero each local day and adds up the cumulative per-session totals the engine reports; input, output and reasoning tokens count, cached tokens do not. From 80% of the limit the meter and its label turn amber, and the label always states the share in words (`93% of daily limit · near limit`, `100% of daily limit · limit reached`, then `Over daily limit · 172%`). With no limit set the footer shows the count and `No daily limit` and draws no meter. Settings → Limits saves a positive whole number or clears it, and keeps `Account budgets: Not available` because the engine reports none for local-only accounts.
- Rail chats group by date (Today, Last 3 days, Last 30 days, Older), sort approval-first inside a group, show the branch in mono, and can be filtered by status and project.
- The Environment panel's Context section draws a ten-segment bar with the count and the share (`31k of 128k`, `24%`). It prefers the tokens the provider measured for the last turn and falls back to the engine's estimate for the next one. From 80% of the window the bar and its legend turn amber and a `Compact conversation` button appears; it calls `session.compact` and the next read shows the smaller figure. With no model window to compare against, the section reads `31k tokens · window unknown` and draws no bar.
- Session actions sit in the header's Chat actions menu and on each user message. Export as Markdown… asks where to save, then writes the conversation with a `# title`, a `_directory · exported <date>_` line and one section per message named with the speaker and time; reasoning folds into a details block and tool runs list their tag and summary. The toast names the saved path. Archive chat returns to the start screen, drops the chat from the rail list and from Fanout activity, and files it under a collapsed `Archived` section where Restore puts it back. `Duplicate from here` on a user message forks the conversation before that prompt into a new chat and opens it; the first prompt has no such action because nothing comes before it.
- Fanout is the persisted list of open projects. `+` opens the folder picker and adds the folder even when it is not a git repository; the row then reads `No git repository` instead of a branch. Activity counts come from every chat whose directory is that project: a running or stopping turn counts as running, and a waiting permission counts as needing approval. A right-click on a row opens Reveal in file manager, Rename and Remove from Fanout. Rename edits only the stored label and keeps the project in place; Remove drops the row and never touches files on disk. Dragging a row onto another reorders Fanout, and the order survives relaunch.
- The home composer’s run controls are Local machine, Project, Branch and Run in a worktree. Project lists Fanout entries. Branch loads `vcs.branch.list`, filters as you type, and offers Create branch…; choosing a branch other than the checked-out one turns the worktree checkbox on. Create branch runs `git branch` from the selected branch and adds the name to the list immediately. Sending with Run in a worktree creates a worktree named from the first prompt (for example `fix-login-redirect`), moves the new chat there, and the Environment panel’s Worktree row shows that path. The last branch and worktree choices are stored per project in `griphook.runChoices`; a repository with no commits refuses branch creation with a plain message.
- Autonomy is a permission preset, not an engine level: Low asks before commands, searches, edits and reads; Medium reads, searches and edits freely and asks before commands; High allows all five. Each level states `shell`, `read`, `glob`, `grep` and `edit` rules because the engine asks for any action with no matching rule. The composer menu and the environment panel share one sentence per level that says what it allows and what it still asks about (`Allows reading and editing files; asks before commands.`), and a change goes through `session.update` and updates both places immediately. The menu ends with `Saved rules for this project`, which opens Settings → Permissions filtered to the open codebase.
- The plan card above the conversation mirrors the latest `todowrite` run: one segment per step, an empty box for pending, an accent box labelled "In progress" for the current step, and a struck-through checked box for done. A revised plan flashes the changed rows once and notes "Plan updated"; collapse is remembered per chat.
- The approval dialog shows `Waiting for you · step n of N`, the exact command, Directory / Reads / Network / Why rows and a plain risk note when the action deletes, writes outside the project, reaches the network or starts a long-running process. While it is open the chip and rail row read `Needs approval`. Allow once is focused; Always states the patterns it will save; Reject asks for an optional reason that goes to the agent. Decisions appear in the environment panel with their time and choice.
- When approval is needed while the window is in the background, an OS notification reads `Approval needed · <project folder>` with the chat title and the requested action, and clicking it brings the window forward and opens that chat with the dialog waiting. The app badge counts every session waiting for approval. Settings → Notifications lists the Fanout projects with a switch each; turning one off stops its notifications without removing its chats from the badge or the rail.
- Settings → Permissions lists saved rules with pattern, scope, source and grant date, revokes one at a time or all after a confirmation, and can be opened filtered to the current project from the environment panel or the composer's autonomy menu.
- Settings opens on General. Personal holds General, Connectors, Limits and usage, Notifications, Appearance and Session history; Models holds Your API keys and Agent profiles; Workspace holds Cloud environments, Secrets, Worktrees, Permissions and Billing; About sits in the nav footer. Search filters the nav and returns every matching setting across groups, highlights the query in labels, descriptions and section names, and jumps to the row with a short flash. Back to app closes settings over the screen it was opened from. Sections without backing behavior yet show their current state (`Not connected`, `Local machine`, `Dark`, `Not applicable`) instead of fake controls.
- Settings → Your API keys lists engine-held keys with a provider monogram, label, last-four redaction, active state and source (`Added in Griphook` or `From OpenCode config`). Add key selects a provider, tests the key with a real model call, keeps it only on success, and shows `Verified` or the provider's error such as `Rejected (401)`. Remove asks to confirm and names the chats whose selected model belongs to that provider. Keys live in the engine's credential store, not the OS keychain.
- The Changes tab groups files into Source and Generated, keeps Generated collapsed until opened, and remembers Unified or Split per app. Revert file and Revert all confirm with a line count; the resulting toast offers Undo for ten seconds. Revert only reverses the session's own patches, so edits made outside the chat are never discarded. Commit… opens a sheet listing the changed files as checkboxes in Source and Generated groups, all ticked, with a message drafted from the chat title and its files. The sheet names the branch and folder it will commit in, commits only the ticked paths, and keeps the sheet open with git's own output when a hook or the commit itself fails; a success closes it and shows `Committed <hash> · n files`. Push and open pull request is deferred with L-702.
- Ctrl/Cmd+K opens the search palette over any screen, including while a turn streams or a permission waits. Results group into Projects, Sessions, Files in current project and Settings with five each; Up/Down move, Enter opens, Esc closes and returns focus to the control that had it. Opening a project lands on the start screen with that codebase selected. Results filter locally and appear as you type; file hits arrive from the engine's index a moment later.
- The model chip lists `model.list` for the open codebase. Models without a key show `Add key` and open Settings → Providers & keys. `Reasoning` is omitted because the engine has no reasoning-effort setting; it appears if a settable variant exists.
- The environment panel toggle is per window and defaults to open.
- `Always` writes a permission rule for the project and is revocable in Settings → Permissions.

## 7. Verification

- `pnpm test` 201 tests across 29 files, `pnpm typecheck`, `pnpm lint` (boundary guard), and `pnpm build` pass.
- The built app was exercised under Xvfb with the fake engine: start screen geometry (40px titlebar, 264px rail, 760px column), chat creation from the rail and from the start-screen composer, a full turn (reasoning, streamed text, tool row, permission modal, approval, completion), Changes empty state, settings sections, the panel toggle, and a 760px-wide window (220px rail, hidden panel, no horizontal overflow).
- Fanout was exercised live in the same harness: stored projects render in order with branch and activity, `1 running` and `1 running · 1 needs approval` update while a fake turn waits and runs, the non-git row shows `No git repository`, the context menu opens at the pointer, Rename keeps the row in place, Remove leaves the folder on disk, and a drag order survives relaunch.
- L-202 was exercised live: the run pills sit under the home composer, Project lists Fanout, Branch search filters, Create branch… created a real local branch through `git`, selecting it turned on Run in a worktree, the remembered branch and worktree survived relaunch, and sending created `/tmp/griphook-fake-worktrees/final-worktree-check` and showed it in the Environment panel. A repository with no commits showed the plain branch-creation error.
- L-305 was exercised live: the strip showed `Inspect the repository · 1 / 5`, Enter created a `Steers next` row, Ctrl+Enter created a `Queued` row, two rows numbered `1` and `2`, Edit rewrote a queued prompt, and Remove dropped another without adding it to the transcript. After approval and the scripted turn, the edited prompt was delivered once as a user message, the strip cleared, and the next turn’s step appeared.
- L-701 was exercised live: the nav showed the Personal, Models and Workspace groups plus About, search `permissions` filtered the nav and returned four matching rows with highlighted text, opening “Saved permission rules” landed on Permissions with the matching section flashed, an unmatched query showed its empty state, and Back to app returned to both the start screen and an open chat.
- L-704 was exercised live with the fake engine: Your API keys showed an adopted `From OpenCode config` key redacted to `••••1234`, adding `sk-ant-live-9876` produced an `Added in Griphook` row with `••••9876` and `Verified`, removing it confirmed with `No chats use this provider.` and dropped the row, and removing the last key showed the empty state. With a forced test failure the UI showed `Rejected (401) · The provider rejected this key. The key was not saved.` and left no new row. Removing a key used by one fake chat named that chat. No real provider key was tested because the engine exposes no models.
