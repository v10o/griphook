# Lathe Desktop UI: User Stories

Dec 10, 2026 · @Sarthok

> This file covers Epics 1–7 (34 stories). Epic 8, Fanout mode, is in
> [stories-fanout.md](stories-fanout.md); together they form the 59-story set.
> Live status for every story: [tracking-board.html](tracking-board.html).

## Overview

These 34 stories across 8 epics cover the Lathe v2 desktop UI as mocked in lathe-ui-v2.html: the dark shell, new session, running session, environment panel, approvals, changes review and settings. Backend agent behaviour (model calls, tool execution, git operations) is assumed to exist behind an API; the stories cover what the user sees and does.

**Personas**

- **Developer**: opens a repo, runs sessions, approves actions, reviews diffs. The primary persona.
- **Org owner**: manages members, provider policy and shared secrets.

**Conventions**

- IDs are `L-<epic><nn>`, for example L-301 is the first story in Epic 3.
- Priority: **P0** must ship in the MVP, **P1** follows in the next release, **P2** is a later improvement.
- Size: S is about 1 to 2 days, M about 3 to 5 days, L about 1 to 2 weeks.
- Acceptance criteria (AC) are testable statements; each story is done when every AC passes, together with the cross-cutting criteria in the last section.
- "Fanout" is the sidebar group of open projects (formerly called Workstreams).

## Epic 1: App shell and sidebar

The shell gives the developer one place to find any project or session and see what is running, without opening it.

**L-101 · Window chrome and update notice** (P0 · S) As a developer, I want a slim title bar with back/forward, a sidebar toggle and an app menu, so that navigation feels native and stays out of the way.

- Title bar is 40px with back, forward and sidebar-toggle buttons, and a File / Edit / View / Window / Help menu.
- When an update is downloaded, an "Update ready" chip with an accent dot appears; clicking it asks to restart, and restarting is never automatic.
- Back and forward follow the history of screens and sessions within the window.

**L-102 · Search or jump to** (P0 · M) As a developer, I want one search box (Ctrl K) that finds projects, sessions, files and settings, so that I never hunt through lists.

- Ctrl K (Cmd K on macOS) focuses search from anywhere, including while a session streams.
- Results are grouped by type (Projects, Sessions, Files in current project, Settings) and show the 5 best per group.
- Arrow keys move, Enter opens, Esc closes and returns focus to where it was.
- Results appear within 100 ms for up to 5,000 sessions.

**L-103 · Fanout: open projects** (P0 · M) As a developer, I want a Fanout group listing my open projects with their live activity, so that I can see at a glance where agents are working.

- Each project row shows its name and, when sessions are active, a dot plus text such as "1 running" or "2 need approval".
- The + button opens the Open folder dialog; a folder with no git repo shows a warning but can still be added.
- Right-click offers Reveal in file manager, Rename and Remove from Fanout; removing never deletes files.
- Rows can be reordered by drag and the order persists.

**L-104 · Session list with readable status** (P0 · M) As a developer, I want sessions grouped by date with their status in words, so that I know which need me without relying on colour.

- Groups: Today, Last 3 days, Last 30 days, Older; empty groups are hidden.
- Each row shows title, relative time, branch (monospace) and a status label: Running · step n/N, Needs approval, Done, Stopped or Failed.
- The current session has a raised background and border; Needs approval rows sort to the top of their group.
- The filter button filters by status and by project.

**L-105 · Sidebar footer and collapse** (P1 · S) As a developer, I want today's usage, settings and my account in the sidebar footer, and to collapse the sidebar, so that I can watch cost and reclaim width.

- Footer shows "Usage today" with a token count and a thin meter against the daily limit set in Settings > Limits.
- At 80% of the limit the meter turns amber and the label says so.
- The sidebar toggle (Ctrl B) collapses the sidebar to 0px and the state persists between launches.

## Epic 2: New session home

The home screen gets a developer from an idea to a running session in one prompt, with the where and how already chosen.

**L-201 · Start a session from the home composer** (P0 · M) As a developer, I want to type a task under "What should we work on?" and press Enter, so that a session starts without any setup screen.

- The composer is focused on load; the subtitle shows the selected project, branch and runtime.
- Send stays disabled (dimmed) until the prompt has non-whitespace text; Enter sends and Shift+Enter adds a newline.
- Sending creates the session, adds it to the top of Today and opens the session view in under 300 ms.
- The + button attaches files from the project or the file system; attachments show as removable chips.

**L-202 · Choose where the session runs** (P0 · M) As a developer, I want pills under the composer for runtime, project, branch and worktree, so that I can set the context before sending.

- Runtime: Local machine, or any configured cloud environment from Settings.
- Project lists Fanout projects; Branch lists local branches with a search field and "Create branch…".
- "Run in a worktree" is a checkbox; when ticked, the session runs in a new git worktree named after the session and the Changes panel shows that path.
- The last choices per project are remembered.

**L-203 · Autonomy and model controls** (P0 · M) As a developer, I want to set autonomy and model per session from the composer, so that risky work runs with tighter control.

- Autonomy shows three bars and a text label (Low, Medium, High); each level's description matches the one in the environment panel.
- The model chip shows the model name and "Reasoning: Low / Medium / High" as separate, labelled parts.
- Only models with a valid key in Settings are selectable; others show "Add key" and link to Settings > Your API keys.
- The same control is reused in the session composer (L-306).

**L-204 · Starters, automation hint and background** (P2 · S) As a developer, I want three suggested starting tasks and a quiet background, so that the empty screen is useful without being noisy.

- Three starter cards fill the composer with editable text when clicked; they never send automatically.
- Starters adapt to the repo: "Fix failing tests" appears only if a test script is detected.
- The "Automate repeat work" hint links to Automations and can be dismissed for good.
- The dot-field background stays at least 4.5:1 contrast behind all text and is turned off when the OS reduces transparency or motion.

## Epic 3: Running session

The session view shows what the agent plans, what it is doing right now and what it has done, readable at a glance and steerable mid-run.

**L-301 · Session header** (P0 · S) As a developer, I want a header with the project / session breadcrumb, a live status chip and view tabs, so that I always know where I am and whether work is in progress.

- Breadcrumb shows project / session title; clicking the title renames it inline.
- The status chip reads "Working · 1m 12s" (live timer), "Waiting for you", "Done in 4m 03s" or "Stopped".
- Tabs: Conversation and Changes, with the changed-file count on Changes.
- The panel toggle shows or hides the environment panel, and the state is remembered.

**L-302 · Plan card** (P0 · M) As a developer, I want the agent's plan shown as a checklist with progress, so that I can see every step, not just "1/5".

- Each step shows a box: empty (pending), accent square (current, labelled "In progress"), filled with a check (done, text struck through).
- A segmented progress bar in the card header has one segment per step and an accessible label such as "1 of 5 in progress".
- When the agent revises the plan, changed steps highlight once and the card notes "Plan updated".
- The card collapses to its header and the state is remembered per session.

**L-303 · Tool activity timeline** (P0 · L) As a developer, I want each tool call as a compact row I can expand, so that I can audit reads, edits and commands without wading through output.

- Each row shows a text tag (READ, LIST, EDIT, SHELL, FETCH), the target in monospace with the project-root prefix dimmed, a detail (line count, file count, +/- lines, duration) and a status word: Running, Done or Failed.
- Rows are readable at 4.5:1 contrast or better, including the running row.
- Expanding a SHELL row shows live terminal output (last 200 lines, with "Show all"); an EDIT row shows its inline diff; a READ row shows the range read.
- The running row is expanded by default and collapses when it completes, unless the user opened it.
- A Failed row stays expanded and shows the exit code or error.

**L-304 · Streaming reply** (P0 · M) As a developer, I want the agent's prose to stream in with a visible caret, so that I can read as it thinks.

- Text renders markdown incrementally; inline code is styled as code.
- An accent block caret marks the stream position and disappears when the turn ends.
- Auto-scroll follows the stream until the user scrolls up; a "Jump to latest" button then appears.
- Screen readers get the reply in polite chunks, not character by character.

**L-305 · Follow-ups and queue** (P0 · M) As a developer, I want to send a follow-up now or queue it for after the current step, so that I can steer without breaking the agent's flow.

- A strip above the composer shows the current step text and "n / N".
- Enter sends immediately and interrupts after the current tool call; Ctrl+Enter queues the message for after the current step.
- Queued messages show as a numbered list in the strip and can be edited or removed before they run.

**L-306 · Stop and composer controls** (P0 · S) As a developer, I want a clear Stop button while the agent works, so that I can halt it instantly.

- While running, the primary button is Stop (square icon, accessible label "Stop"); otherwise it is Send.
- Stop ends the turn within 1 second, kills child processes started by the agent and marks the session Stopped.
- File changes made before the stop are kept and stay listed under Changes.
- The composer reuses the autonomy and model controls from L-203; changing them mid-session applies from the next step.

**L-307 · Session actions** (P1 · S) As a developer, I want to share, archive or duplicate a session, so that I can hand off or retry work.

- Share exports the conversation as Markdown or copies a link when cloud sync is on.
- Archive moves the session to Archived; it can be restored.
- "Duplicate from here" starts a new session with the conversation up to a chosen message.

## Epic 4: Environment panel

The right-hand panel answers "where is this running, what has it changed and how much room is left" without leaving the conversation.

**L-401 · Runtime, branch and worktree** (P0 · S) As a developer, I want the session's runtime, branch and worktree shown as label/value rows, so that I can confirm the agent is working where I expect.

- Rows: Runs on, Branch (monospace), Worktree (Off, or the worktree path).
- Switching branch while a session is running is disabled, with a tooltip explaining why.
- If the working tree has uncommitted changes from outside the session, a warning row says how many files.

**L-402 · Changes summary** (P0 · M) As a developer, I want a per-file change list in the panel, so that a large total like +17,635 is explained.

- Lists up to 8 files with status letter (A, M, D, R), path (directory dimmed) and +/- counts; more files show "and n more".
- Lockfiles and generated files (pnpm-lock.yaml, package-lock.json, dist/, \*.min.js, and paths in .gitattributes marked linguist-generated) are dimmed and counted separately: "3 files · 1 generated".
- The total row shows +added / −removed; "Review" opens the Changes tab.
- The list updates within 1 second of each EDIT tool call.

**L-403 · Context usage** (P1 · S) As a developer, I want to see how much of the model's context window is used, so that I know when to start fresh or compact.

- A 10-segment bar plus text: "31k of 128k · 24%".
- At 80% the label turns amber and offers "Compact conversation".
- The figure matches the token count the provider reports for the last turn.

**L-404 · Autonomy explained** (P1 · S) As a developer, I want the current autonomy level described in plain words, so that I know what the agent may do without asking.

- Shows the level name and one sentence on what it allows and what it asks about.
- Changing autonomy from the composer updates this text immediately.
- Links to the granted permission rules for this project (L-504).

## Epic 5: Permission approvals

When the agent hits something its autonomy level does not cover, it pauses and asks; the developer decides with full context in one keystroke.

**L-501 · Approval dialog with context** (P0 · M) As a developer, I want the paused action shown with its directory, inputs, network reach and reason, so that I can judge the risk before allowing it.

- The dialog opens over the session and says "Waiting for you · step n of N".
- It shows the exact command in monospace with an amber left border, then Directory, Reads, Network and Why rows.
- A risk note in plain words appears when the action deletes data, writes outside the repo, reaches the network or starts long-running processes.
- The session status chip and sidebar row change to "Needs approval" while the dialog is open.

**L-502 · Allow once, Always allow, Reject** (P0 · M) As a developer, I want three clearly ranked choices with keyboard shortcuts, so that the safe choice is easy and the broad one is deliberate.

- Buttons: Reject (left, Esc), Always allow (secondary), Allow once (primary, focused, Enter).
- The line above the buttons states exactly what "Always allow" will save, for example `docker compose -f infra/dev.yml *` in this project.
- Reject asks for an optional reason, which is passed to the agent so it can try another approach.
- Every decision is written to the session log with time and choice.

**L-503 · Notify when not looking** (P1 · S) As a developer, I want an OS notification when a session needs approval and the app is not focused, so that work does not sit blocked.

- A system notification names the project, session and action; clicking it opens the dialog.
- The app icon shows a badge with the number of sessions waiting.
- Notifications can be turned off per project in Settings.

**L-504 · Review and revoke granted rules** (P0 · S) As a developer, I want a list of every "Always allow" rule, so that I can see and undo what I have pre-approved.

- Settings > Permissions lists rules with pattern (monospace), scope (project name or All projects), source (granted on a date, or "From OpenCode config") and a Revoke button.
- Revoke takes effect on the next tool call; "Revoke all" asks to confirm first.
- The environment panel links to this list filtered to the current project.

## Epic 6: Changes review

The Changes tab is where the developer decides what to keep: real code first, generated noise out of the way, every hunk readable.

**L-601 · Grouped file list** (P0 · M) As a developer, I want changed files grouped into Source and Generated, so that I find the meaningful diff first.

- Two groups with counts: Source and Generated (same rules as L-402).
- Each row shows the status letter, path with the directory dimmed, and +/- counts; the selected file is highlighted.
- Up/Down arrows move between files; the first Source file opens by default.
- Generated files are collapsed by default and say so under the list.

**L-602 · Readable diff** (P0 · L) As a developer, I want a monospace diff with muted green and red and both line-number gutters, so that long reviews are easy on the eyes.

- Unified view by default; a Split toggle shows old and new side by side, and the choice is remembered.
- Added and removed lines use muted backgrounds plus a + / − sign column, so they never rely on colour alone.
- Hunk headers show the range and the enclosing function or file name.
- Long unchanged regions and new files over 40 lines collapse behind "n more lines · Expand".
- Syntax highlighting covers at least TypeScript, JavaScript, Python, Go, Java, Markdown, YAML and JSON.
- Files over 1 MB or binary files show a summary instead of a diff.

**L-603 · Revert a file or everything** (P0 · S) As a developer, I want to revert one file or all agent changes, so that I can throw away work I do not want.

- "Revert file" and "Revert all" ask to confirm and say how many lines will be discarded.
- After a revert, an Undo toast appears for 10 seconds.
- Revert affects only changes made in this session, never edits made outside it.

**L-604 · Commit from the app** (P1 · M) As a developer, I want to commit the kept changes with a drafted message, so that I can finish without switching to a terminal.

- "Commit…" opens a sheet with file checkboxes (Generated files included but listed separately) and a message drafted from the session.
- The message is editable; the commit runs on the session's branch or worktree.
- Errors from git hooks show their output in the sheet, and the commit is not retried silently.
- An optional "Push and open pull request" uses the connected code provider (L-702).

## Epic 7: Settings

Settings stay compact and scannable: one row per thing, its state in words, one action beside it.

**L-701 · Settings navigation and search** (P0 · S) As a developer, I want grouped settings sections with search, so that I can reach any option in two clicks.

- Left nav groups: Personal (General, Connectors, Limits and usage, Appearance, Session history), Models (Your API keys, Agent profiles), Workspace (Cloud environments, Secrets, Worktrees, Permissions, Billing).
- "Back to app" returns to the screen settings were opened from.
- Search filters to matching settings across all sections and highlights the match.

**L-702 · Code providers** (P0 · M) As a developer, I want to connect GitHub, GitLab, Bitbucket and Azure DevOps and see each one's state, so that agents can read repos and open pull requests as me.

- One row per provider: monogram icon, name, a description that wraps (never truncated), state with a dot and words (Connected as sarthok, Not connected, Token expired) and one action (Connect, Manage, Reconnect).
- Connect uses the provider's OAuth flow in the system browser; the app never asks for the provider password.
- Self-hosted GitLab, GitHub Enterprise and Bitbucket Data Center accept a base URL.
- An expired token also shows a warning on affected sessions.

**L-703 · Account and organization** (P1 · S) As an org owner, I want my account and organization in one compact card, so that I can manage them without scrolling past empty space.

- Account row: avatar or initials, name, email, "Manage account".
- Organization row: monogram, name, member count and my role, "Edit" (owners only).
- "App permissions" lets owners choose which apps members may connect, with a summary line of the current policy.

**L-704 · Your API keys** (P0 · M) As a developer, I want to add, test and remove model provider keys, so that I can bring my own models.

- Keys are stored by the local engine and shown redacted to the last 4 characters.
- Adding a key runs a test call and shows "Verified" or the provider's error (for example "Rejected (401)").
- Removing a key asks to confirm and lists sessions that use it.
- An existing OpenCode config can be adopted; adopted keys and rules are labelled "From OpenCode config".

**L-705 · Appearance** (P1 · S) As a developer, I want to choose dark, light or match system, plus density and code font size, so that the app suits long sessions.

- Theme options show a small preview swatch; the change applies instantly to every window.
- Density: Comfortable (default) or Compact, which reduces row heights by 4px.
- Code font size from 11 to 16px applies to the timeline, terminal and diff.
- "Reduce background texture" turns off the dot field.

**L-706 · Cloud environments and secrets** (P2 · L) As an org owner, I want to define cloud runtimes and shared secrets, so that sessions can run off my machine with the right credentials.

- An environment has a name, base image, setup script and the secrets it may read.
- Secret values are write-only after saving; the UI shows name, last updated and which environments use it.
- Environments appear in the runtime picker (L-202) for members allowed to use them.

## Cross-cutting criteria and release plan

Every story must also meet these criteria before it is done.

- **Accessibility:** text meets WCAG AA contrast (4.5:1 body, 3:1 large text and icons); status is always given in words as well as colour; every control has an accessible name; dialogs trap focus and restore it on close.
- **Keyboard:** every action is reachable by keyboard; focus is shown as a 1px accent outline; shortcuts are listed under Help > Keyboard shortcuts.
- **Theming:** all colours come from design tokens; dark is the default and light must pass the same contrast checks.
- **Performance:** cold start under 2 seconds on a 2022 laptop; the timeline stays above 50 fps with 1,000 tool rows; typing latency in the composer stays under 16 ms while streaming.
- **Local-first:** sessions, plans and logs are stored on disk; nothing leaves the machine except calls to the chosen model provider and connected code providers.
- **Resilience:** if the app quits mid-run, the session reopens as Stopped with its log and changes intact.

| Release | Scope | Stories |
| --- | --- | --- |
| MVP | All P0 | 24: L-101 to L-104, L-201 to L-203, L-301 to L-306, L-401, L-402, L-501, L-502, L-504, L-601 to L-603, L-701, L-702, L-704 |
| Next | All P1 shipped | 7: L-105, L-307, L-403, L-404, L-503, L-604, L-705 (L-703 deferred) |
| Later | All P2 | 1 buildable: L-204 (shipped); L-706 deferred |
