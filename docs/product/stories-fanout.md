# Fanout mode — user stories (Epic 8)

> Source: the 59-story "Lathe Desktop UI: User Stories" document supplied 2026-12-12 (Dec 10, 2026 revision).
> Epics 1–7 remain in [stories-v2.md](stories-v2.md). This file holds Epic 8, which expands the set to 59 stories.
> Design reference: `griphook-fanout.html` (screens F1–F4). Product name: **Griphook**; "Lathe" is the design name.
> Implementation plan and live status: [fanout-implementation-plan.md](fanout-implementation-plan.md) and [tracking-board.html](tracking-board.html).

Fanout lets one lead agent act as a senior engineer: it plans the work with the developer, splits it into tasks, runs each task with a sub-agent in an isolated worktree, coordinates them, then merges and verifies the result. Sub-agents never write to the developer's branch; only the lead merges, and only after the developer approves.

## Concepts

| Term | Definition |
| --- | --- |
| Fanout | One unit of work run by a lead and N sub-agents. Listed under Fanout in the sidebar, with its own title, target branch and lifecycle. |
| Lead | The coordinating agent (role tag LEAD). Plans, writes briefs, answers sub-agent questions, enforces scope, merges and verifies. Never edits product code during Plan; may make fix-ups during Integrate. |
| Sub-agent | A worker agent (role tags W1, W2, …) that runs exactly one task. Has its own session, model, autonomy level, worktree and file scope. |
| Task | A plan item: title, description, brief, file scope, model, dependencies, estimate and a definition of done. One task maps to one sub-agent. |
| Brief | The instructions the lead writes for a sub-agent: what to do, constraints, interfaces from other tasks and how to tell it is done. |
| File scope | Glob patterns a sub-agent may edit, for example `apps/runner/src/**`. Reads are allowed everywhere in the repo; writes outside scope are blocked. |
| Dependency | Task B depends on task A when B needs A's output. B's worktree branches from A's finished branch. |
| Handoff | The structured summary a sub-agent returns on completion: what changed, interfaces exported, open issues, test results. |
| Escalation | A question or approval a sub-agent cannot settle. It goes to the lead first; the lead answers it or forwards it to the developer's inbox. |
| Integration branch | `fo/integration`, where the lead merges finished task branches in dependency order before anything touches the target branch. |
| Target branch | The developer's branch that receives the final merge, for example `feat/tenant-rate-limit`. |

## Fanout lifecycle

| State | Meaning | Moves to | Trigger |
| --- | --- | --- | --- |
| Planning | Lead and developer shape the plan. Nothing is edited. | Running | Developer presses Approve and fan out |
| Planning |  | Cancelled | Developer discards the plan |
| Running | Sub-agents are working; the lead coordinates. | Paused | Developer presses Pause all, or a budget limit is hit |
| Running |  | Integrating | Every task is Done or Skipped |
| Running |  | Failed | A required task fails twice and the developer chooses Stop |
| Paused | All sub-agents are halted at their next safe point. | Running | Developer presses Resume |
| Integrating | Lead merges, resolves overlaps and runs verification. | Ready to merge | All checks pass and every overlap is accepted |
| Integrating |  | Running | Developer rejects an overlap fix, so the task is reopened |
| Ready to merge | Waiting for the developer's final decision. | Merged | Developer merges, or opens a pull request |
| Any active state |  | Stopped | Developer presses Stop fanout |

## Sub-agent lifecycle

| State | Label on the board | Meaning |
| --- | --- | --- |
| Queued | Waiting on W1 | Its dependencies are not finished. |
| Running | Running · step n of N | Working through its steps. |
| Asking | Waiting for you, or Asking lead | Blocked on an escalation. |
| Done | Done | Handoff accepted by the lead. |
| Failed | Failed | Gave up, or tests still fail after retries. Shows the reason. |
| Stopped | Stopped | Stopped by the developer or the lead. |
| Skipped | Skipped | Removed from the run by the developer; dependants are re-planned. |

## 8A Planning with the lead

### L-801 · Start a fanout (P0 · M)

As a developer, I want to start a fanout from the sidebar, the home composer or an existing session, so that I can switch to multi-agent work wherever the idea starts.

Acceptance criteria:

1. The + button in the Fanout sidebar group opens the new-session home with Fanout mode already on.
2. The home composer has a Session / Fanout switch next to the context pills; Fanout shows the hint "A lead agent plans, then splits the work across sub-agents".
3. In an existing session, "Continue as fanout" in the ⋯ menu starts a fanout whose lead receives that conversation as context.
4. Sending the first prompt creates the fanout in Planning state, titles it from the prompt (editable), and opens screen F1.
5. The fanout row appears at the top of the Fanout group with the status "Planning".
6. Project, runtime and target branch come from the context pills; the target branch defaults to a new `feat/<slug>` branch from the current branch, and the developer can pick an existing one.

Edge cases:

- The project has uncommitted changes: show "3 uncommitted files will not be included in sub-agent worktrees" with Commit first and Continue anyway.
- The folder is not a git repo: Fanout is disabled with the tooltip "Fanout needs a git repository for worktrees".
- No model with a valid key supports the lead role: show "Add a key" linking to Settings > Your API keys.

Out of scope: starting a fanout from the command line.

Depends on: L-201, L-202.

### L-802 · Lead investigates and asks clarifying questions (P0 · L)

As a developer, I want the lead to read the code and ask me only the questions that change the plan, so that the breakdown fits my codebase and my intent.

Acceptance criteria:

1. In Planning the lead may only read, list, search and run read-only commands (for example `git log`, `tsc --noEmit`); writes and other shell commands are refused with "The lead does not edit during planning".
2. The lead's header shows its model and a live count such as "read 41 files"; its tool calls appear in a collapsible timeline (L-303).
3. Each clarifying question renders as a card with a number, the question and 2 to 4 options; the lead marks a recommended option, which is pre-selected.
4. The developer can pick an option, type a custom answer, or leave the question unanswered.
5. Picking an answer updates the draft plan within 10 seconds, and the plan header shows "Plan updated from your answer".
6. Unanswered questions are listed in the approval preflight (L-805); the lead's stated default applies if the developer approves anyway.
7. The composer label reads "Plans only, no edits" while in Planning.

Edge cases:

- The repo is too large to read fully: the lead says which areas it read and which it skipped, and the developer can point it at more with @path.
- The developer asks for something the lead judges unsafe or out of scope: the lead says so in the chat and leaves it out of the plan; it does not silently drop it.
- The task is too small for fanout (one task estimated under 5 minutes): the lead suggests a normal session and offers "Run as one session".

Depends on: L-303, L-304.

### L-803 · Draft plan panel (P0 · L)

As a developer, I want the proposed breakdown beside the chat as task cards, so that I can judge the plan at a glance before anything runs.

Acceptance criteria:

1. The plan panel (520px, right of the chat) shows "Plan · draft n" and a stats row: sub-agents, tasks, maximum parallel, estimated time.
2. Each task card shows the role tag (W1…Wn, or LEAD for the integration task), title, estimate, a one-line description, file scope in monospace, model and its dependency ("Starts first" or "After W1").
3. Dependency labels use amber text; a task with no dependencies says "Starts first".
4. The LEAD integration task is always last and cannot be deleted.
5. When the lead revises the plan, the draft number increases and changed cards are marked "Changed" until the developer views them.
6. "Compare with draft n−1" shows added, removed and changed tasks.
7. Estimates are ranges from the lead's judgement and are labelled "est."; the total accounts for parallelism, not the sum of tasks.

Edge cases:

- More than 8 tasks: the panel scrolls, and the stats row warns "Over 8 sub-agents is costly to coordinate" and suggests merging tasks.
- Plans with no parallelism (a single chain): the lead says so and suggests a normal session.

Depends on: L-802.

### L-804 · Edit the plan by hand (P0 · L)

As a developer, I want to edit, add, split, merge, reorder and remove tasks myself, so that I keep control of how the work is divided.

Acceptance criteria:

1. Clicking a card opens it for inline editing: title, description, brief, file scope (one glob per line), model, autonomy level, dependencies (multi-select of other tasks) and definition of done.
2. "Add task" creates a blank card with the next free role tag; "Split" asks the lead to divide a card into two; "Merge" combines two selected cards and unions their scopes.
3. Removing a task that others depend on asks whether to remove the dependants too or re-plan them.
4. Dependencies are validated live: a cycle shows "W2 and W4 depend on each other" and disables approval.
5. File scopes that overlap between tasks that can run at the same time show a warning on both cards, "Overlaps W3 on apps/web/lib/**", and suggest making one depend on the other.
6. Manual edits are marked "Edited by you" and the lead must not overwrite them; if the lead wants to change an edited card it proposes the change as a suggestion the developer accepts or rejects.
7. Drag to reorder changes display order only; execution order comes from dependencies.
8. Undo (Ctrl Z) works for every plan edit within the planning phase.

Edge cases:

- A scope glob matches no files: warn "No files match apps/runnr/**" but allow it, since the task may create them.
- A model is chosen whose key has expired: the card shows "Key expired" and approval is blocked until it is fixed or changed.

Depends on: L-803.

### L-805 · Approve and fan out (P0 · M)

As a developer, I want one approval step with a preflight check, so that the run starts cleanly and I know what it will cost.

Acceptance criteria:

1. "Approve and fan out" opens a preflight sheet listing: task count, models used, estimated tokens and cost range, unanswered questions with the default that will apply, scope overlap warnings, and the target branch.
2. Preflight checks run automatically and show ok, warning or blocked: valid keys for every model, git worktree support, enough free disk space (estimated per worktree), no dependency cycles, runtime available.
3. Any blocked check disables Start; warnings allow Start with a checkbox "I understand".
4. On Start, the app creates `fo/integration` from the target branch, then one worktree per task under `.lathe/wt/<role>` branched from the integration branch, or from the branch of the task it depends on.
5. Tasks with no dependencies start immediately, up to the maximum parallel limit; the others show Queued.
6. The fanout moves to Running, the header switch moves to Run, and the board (F2) opens.
7. The approved plan is frozen as "Approved plan v1" and stays viewable from the Plan tab.

Edge cases:

- Worktree creation fails for one task: roll back all worktrees, stay in Planning and show the git error.
- The target branch moved since planning began: show "main has 3 new commits" with Rebase plan base and Continue.

Depends on: L-804, L-821.

## 8B Execution and the run board

### L-806 · Run board with one lane per sub-agent (P0 · L)

As a developer, I want every sub-agent in its own column, so that I can see the whole team's progress without opening each one.

Acceptance criteria:

1. The board shows one lane per task in plan order; up to 4 lanes fit at 1280px, and more scroll horizontally with the lane headers kept visible.
2. Each lane header shows the role tag, task title (truncated with the full title on hover), branch name in monospace and +added / −removed lines.
3. Below the header a status row shows a dot and words (Done, Running · step n of N, Waiting for you, Asking lead, Waiting on W2, Failed, Stopped) plus elapsed time.
4. The lane lists the sub-agent's own steps as a checklist: done (ticked, struck through), current (accent square) and pending.
5. A "now" box shows the current tool call as TAG + target (for example EDIT apps/runner/src/hooks/ratelimit.ts), or the open question when the sub-agent is asking.
6. A finished lane shows the handoff summary in a dashed box.
7. The lane footer shows the model and token use, plus one context action: Open, Answer, Start early or Retry.
8. Lane borders follow state: neutral when queued or done, stronger while running, amber while waiting for the developer, red when failed. The status words always carry the same meaning.
9. Updates arrive within 1 second of the underlying event, with no full-board re-render (no flicker).

Edge cases:

- A lane's step list grows past the lane height: the list scrolls inside the lane and keeps the current step in view.
- A sub-agent rewrites its own steps mid-run: changed steps highlight once.

Depends on: L-805.

### L-807 · Dependency map (P1 · M)

As a developer, I want a small graph of which tasks wait on which, so that I understand why something has not started.

Acceptance criteria:

1. The map sits above the lanes and draws each task as a labelled node left to right in dependency order, ending with the LEAD integration node.
2. Node labels carry role and state in words ("W2 running", "W3 needs you"), with matching fill: green done, accent running, amber needs you, neutral queued, red failed.
3. Edges from finished tasks are solid; edges into tasks not yet started are dashed.
4. The header summarises parallelism, for example "W2 and W3 run in parallel".
5. Clicking a node scrolls to and highlights its lane; the map has an accessible text description that lists the same order and states.

Edge cases: more than 8 nodes switch to a compact layout with role tags only and the state in a tooltip.

Depends on: L-806.

### L-808 · "Needs you" inbox and escalation routing (P0 · L)

As a developer, I want sub-agents' questions and approvals collected in one inbox, filtered by the lead, so that I am interrupted only for decisions that are really mine.

Acceptance criteria:

1. Every escalation from a sub-agent goes to the lead first.
2. The lead answers it itself when the answer follows from the approved plan, the brief, the code or an earlier answer of mine, and logs its answer in the activity feed (L-809).
3. The lead forwards it to me when it changes product behaviour, user-facing text or units, security or data handling, cost limits, or scope outside the plan; the forward says why ("it changes what admins see").
4. Approval requests for risky actions (L-501 rules) always come to me; the lead may add its recommendation but cannot approve on my behalf.
5. The inbox sits next to the dependency map with a count, "Needs you · 2", and one row per item: role tag, the question or command, and Answer or Review.
6. Answer opens the question in place with the sub-agent's options and context; Review opens the approval dialog (L-501) with the requesting role tag in its title.
7. My answer goes to both the sub-agent and the lead, and the lead stores it as a decision it applies to later questions of the same kind.
8. When the inbox is empty it reads "Nothing needs you. The lead is handling questions."
9. Items that wait more than 5 minutes trigger the OS notification from L-503, naming the fanout and role.

Edge cases:

- Two sub-agents ask the same question: the lead merges them into one inbox item that lists both roles.
- I answer an item that the lead resolved meanwhile: show "Already answered by the lead" with the lead's answer and an option to override.

Depends on: L-501, L-502, L-809.

### L-809 · Lead activity feed and coordination (P0 · M)

As a developer, I want a running log of what the lead decides, so that I can trust its coordination and catch mistakes early.

Acceptance criteria:

1. The right panel on the board shows Overall (segmented progress bar, counts in words, time left estimate, tokens) and Lead activity.
2. Each feed entry has the LEAD tag, one plain sentence, and a time: handoffs reviewed, tasks unblocked, questions answered or forwarded, scope violations blocked, overlaps spotted, re-plans.
3. File paths and identifiers in entries are monospace and clickable.
4. The lead reviews each handoff against the task's definition of done before marking the task Done; if it falls short it sends the sub-agent back with a reason, shown in the feed.
5. When the lead sees two running tasks about to edit the same file, it serialises them and logs "W4 will start after W2".
6. The feed is persisted with the fanout and is included in the exported report (L-824).

Depends on: L-806.

### L-810 · Scheduling and parallelism (P0 · M)

As a developer, I want queued tasks to start automatically when their dependencies finish, within a parallel limit, so that the run proceeds without me.

Acceptance criteria:

1. A queued task starts within 5 seconds of its last dependency being marked Done by the lead.
2. Its worktree is rebased onto the finished dependency branches before it starts; a rebase conflict is handed to the lead to resolve before the task runs.
3. The number of Running sub-agents never exceeds the maximum parallel setting (default 3, range 1 to 8).
4. "Start early" on a queued lane starts it against the dependency's current state after a confirmation explaining that it may need rework.
5. If a dependency fails, its dependants stay queued and show "Blocked: W2 failed".

Depends on: L-806, L-823.

### L-811 · Global controls and sidebar tree (P0 · M)

As a developer, I want to pause, resume or stop the whole fanout and see its agents in the sidebar, so that I stay in control from anywhere in the app.

Acceptance criteria:

1. Pause all halts every sub-agent and the lead at their next safe point (after the current tool call) and marks the fanout Paused; Resume continues from there.
2. Stop fanout asks to confirm, kills all agent processes, keeps all worktrees and changes, and marks the fanout Stopped.
3. Message lead opens the lead's own conversation with the composer focused.
4. In the sidebar the fanout row shows status in words ("Running · 2 of 5 done") and expands to child rows: LEAD then W1…Wn, each with a role tag and a short state (Done, Run, Ask, Wait, Fail).
5. Child rows link to the sub-agent detail view (L-812); the fanout row links to the board.
6. The sidebar footer meter switches to "This fanout" with its token total while a fanout is open.

Depends on: L-806, L-104.

## 8C Sub-agent detail and control

### L-812 · Sub-agent detail view (P0 · M)

As a developer, I want to open any sub-agent and see its brief, its live session and its worktree, so that I can check its work in depth.

Acceptance criteria:

1. Opening a lane or a sidebar child row shows screen F3; the breadcrumb reads project / fanout / role · task, and each part is a link.
2. A lineage strip under the header says who assigned the task and when, and that the sub-agent "reports back to the lead, not to your branch", with Back to board.
3. The brief from the lead is pinned at the top of the conversation: bullet instructions, interfaces it may rely on, and "Done when" criteria.
4. Below it the sub-agent's tool timeline and streaming text behave exactly as in a normal session (L-303, L-304); escalations appear as ASK rows showing who answered.
5. The right panel shows Worktree (branch, base branch, path), File scope (allowed globs; excluded areas struck through), Changes (per file, as in L-402) and Actions.
6. The Changes tab shows this sub-agent's diff against its base branch only.

Depends on: L-806, L-303.

### L-813 · File scope enforcement (P0 · L)

As a developer, I want each sub-agent limited to its own files, so that parallel agents cannot trample each other or touch areas I did not approve.

Acceptance criteria:

1. Any write (edit, create, delete, rename, or a shell command whose effect is detected as writing) to a path outside the task's scope is blocked before it runs.
2. A blocked write becomes an escalation to the lead: "W3 wants to edit packages/protocol/src/tenant.ts (outside scope)". The lead can widen the scope, hand the change to the owning task, or refuse.
3. Widening a scope during a run is logged in the feed and shown on the task card as "Scope widened by lead".
4. If a widened scope overlaps another running task, the lead must serialise the two tasks first.
5. Reads are never blocked, and lockfiles are written only by the lead during integration.
6. Shell commands run with the worktree as their working directory and cannot change directory outside it.

Edge cases:

- Code generators that write many files (for example Prisma client): the task may declare generated output paths in its scope; those paths are also excluded from overlap checks.
- Symlinks that point outside the worktree are treated as outside scope.

Depends on: L-804, L-808.

### L-814 · Intervene in one sub-agent (P0 · M)

As a developer, I want to message, stop, retry, reassign, re-model or skip one sub-agent, so that I can fix a single problem without stopping the fanout.

Acceptance criteria:

1. The detail composer messages the sub-agent directly; its placeholder says "The lead sees this too", and the lead's feed logs the message.
2. Stop halts only that sub-agent and marks it Stopped; its dependants show "Blocked: W2 stopped".
3. Retry restarts the task from its brief in a fresh worktree; "Retry with notes" adds my notes to the brief; the previous attempt stays viewable as Attempt 1.
4. Change model applies from the next step and is logged; the model picker shows only models with valid keys.
5. Reassign asks the lead to rewrite the brief, for example to split the task, and shows the new brief for approval before it runs.
6. Skip marks the task Skipped after confirmation; the lead re-plans its dependants and shows the changes for approval.
7. Autonomy can be changed per sub-agent and overrides the fanout default.

Edge cases: a sub-agent stopped mid-edit keeps the partial change, which is listed as "Incomplete" in its Changes.

Depends on: L-812.

### L-815 · Handoff and definition of done (P0 · M)

As a lead (and as the developer reviewing it), I want every sub-agent to finish with a structured handoff checked against its definition of done, so that integration starts from verified pieces.

Acceptance criteria:

1. A sub-agent finishes by submitting a handoff with fixed fields: summary, files changed, interfaces added or changed (names and signatures), tests run with results, known issues, and follow-ups for other tasks.
2. The lead checks the handoff: the definition of done is met, the task's tests pass in its worktree, and its changes stay in scope.
3. If the check fails, the lead returns the task with a reason, the lane shows "Returned by lead", and the attempt counter increases.
4. After 2 failed attempts the task becomes Failed and an inbox item asks me to Retry with notes, Skip or Stop fanout.
5. Accepted handoffs show in the lane (short form) and in full in the detail view; interfaces from a handoff are added to the briefs of dependent tasks automatically.

Depends on: L-809, L-812.

## 8D Integration and merge

### L-816 · Lead merges task branches in order (P0 · L)

As a developer, I want the lead to combine all finished work on an integration branch first, so that my target branch only changes once everything works together.

Acceptance criteria:

1. When every task is Done or Skipped, the fanout moves to Integrating and the header switch moves to Integrate (screen F4).
2. The lead merges task branches into `fo/integration` in dependency order; independent tasks are merged in plan order.
3. The lead posts an integration report at the top of F4: what was merged, overlaps fixed, check results, and one key number from verification, for example "p95 overhead 1.8 ms at 2× the limit".
4. A merge table lists each agent: role tag, task, branch, +/− lines, merge result (Clean, Resolved by lead, Needs you, Failed) and a Diff link.
5. The lead's own fix-ups (docs, glue code, lockfile) appear as a LEAD row on `fo/integration`.
6. Nothing is written to the target branch during Integrating.

Edge cases: the target branch received new commits during the run, so the lead rebases `fo/integration` onto it first and reports any conflicts as overlaps.

Depends on: L-815.

### L-817 · Overlaps and conflict resolution (P0 · L)

As a developer, I want each overlap the lead resolved explained and left for my decision, so that no silent choice changes my code.

Acceptance criteria:

1. An overlap is a git conflict, or the same symbol defined differently by two tasks (for example two `makeTenant()` helpers), even when git merges cleanly.
2. Each overlap gets a card: file, the agents involved, what each did, what the lead kept and why, and the call sites it updated.
3. View resolution opens a three-way view: each agent's version and the lead's result.
4. Accept keeps the resolution. Reject asks for a note and sends the task back to the named agent with the note, and the fanout returns to Running for that task only.
5. Final merge is disabled until every overlap is accepted; the verification list shows "Overlap needs your accept" with a count.
6. An overlap the lead cannot resolve is marked "Needs you" with both versions and no proposed result.

Depends on: L-816.

### L-818 · Verification checks (P0 · M)

As a developer, I want type checks, tests, lint and any custom checks run on the integrated result, so that I merge something proven to work.

Acceptance criteria:

1. Checks come from project settings (L-825), defaulting to detected scripts: type check, test, lint, build.
2. Each check shows a text mark (ok, !, fail), its name and a result summary ("318 passed", "0 issues", "42 s").
3. A failing check shows its output inline; the lead attempts one fix on `fo/integration`, re-runs the checks, and logs what it changed.
4. If the check still fails, the result is "Failed" and an inbox item offers: Send back to W n (the lead names the likely owner), Fix myself, or Merge anyway (which needs typed confirmation).
5. Checks that only the plan asked for (for example a k6 load run) appear with their key metric.
6. Re-run checks is always available and re-runs only failed checks by default.

Depends on: L-816.

### L-819 · Review the combined diff (P1 · M)

As a developer, I want to review the whole change with each line attributed to the agent that wrote it, so that I can trace any line back to its task and brief.

Acceptance criteria:

1. The Changes tab in Integrate shows the combined diff of `fo/integration` against the target branch, grouped into Source and Generated (L-601).
2. A filter shows all agents or one role; each hunk carries a role tag in its header.
3. Clicking a role tag opens that sub-agent's detail view at the step that made the change.
4. Reverting a hunk here records a lead fix-up and re-runs affected checks.

Depends on: L-602, L-816.

## 8E Limits, cost, recovery, history and settings

### L-820 · Final merge or pull request (P0 · M)

As a developer, I want one clear final action, merge or open a pull request, with cleanup afterwards, so that the fanout ends tidily.

Acceptance criteria:

1. The result panel shows the target branch, total +/− lines and file count, and total cost (tokens and number of agents).
2. "Merge into <target branch>" is the primary action; it is enabled only when every check is ok and every overlap is accepted.
3. "Open pull request instead" pushes `fo/integration` as the target branch and opens a PR through the connected code provider (L-702) with a description drafted from the plan, handoffs and check results.
4. After merge or PR, sub-agent worktrees and `fo/w*` branches are removed; `fo/integration` is kept for 7 days unless I tick "Delete now".
5. The fanout becomes Merged, its sidebar row shows "Merged · n agents", and it moves to history (L-824).
6. The merge is a regular merge commit by default; squash is offered as an option, and the commit message lists the tasks.

Edge cases: a protected branch rejects the push, so offer Open pull request with the error shown.

Depends on: L-817, L-818, L-702.

### L-821 · Budgets and cost limits (P0 · M)

As a developer, I want a token and cost budget per fanout, so that many agents running in parallel cannot run up an unexpected bill.

Acceptance criteria:

1. Preflight (L-805) shows an estimated token range and cost range per model, using each provider's published prices stored in the app, labelled "estimate".
2. Each fanout has a budget (default from L-823) that I can change in preflight.
3. At 80% of budget an inbox item warns me and the meter turns amber; at 100% the fanout pauses automatically and asks to Raise budget or Stop.
4. Per-agent token use shows in lane footers, the detail view and the final report.
5. A single sub-agent using more than 40% of the budget is flagged in the lead's feed.

Depends on: L-105.

### L-822 · Crash recovery and resume (P0 · L)

As a developer, I want a fanout to survive an app crash, sleep or reboot, so that I never lose a long run.

Acceptance criteria:

1. Plan, briefs, handoffs, escalations, the feed and each agent's conversation are written to disk after every event.
2. On restart, an interrupted fanout opens Paused with the banner "Lathe closed during this run" and Resume.
3. Resume restarts each interrupted agent from its last completed step with its conversation restored; a tool call that was mid-flight is reported as interrupted, not silently re-run.
4. Worktrees are verified on resume; a missing or corrupted worktree marks its task Failed with Retry.
5. If the laptop sleeps, agents are paused at sleep and resumed on wake once the network is back.

Depends on: L-811.

### L-823 · Fanout defaults in Settings (P1 · M)

As a developer, I want to set Fanout defaults once, so that every new fanout starts the way I like.

Acceptance criteria:

1. Settings > Fanout has: lead model and reasoning level, default sub-agent model, maximum parallel sub-agents (1 to 8, default 3), default sub-agent autonomy, default budget, worktree location (default `.lathe/wt`), and how long to keep the integration branch.
2. An "Escalate to me" list sets which question kinds the lead must forward (defaults: product behaviour, user-facing text, security, cost, scope changes).
3. Settings can be overridden per project; the project override shows a "Project" badge.
4. Changes apply to new fanouts only; running fanouts keep their settings.

Depends on: L-701.

### L-824 · Fanout history and report (P1 · M)

As a developer, I want finished fanouts kept with a readable report, so that I can review later what each agent did and reuse a good plan.

Acceptance criteria:

1. Finished fanouts stay in the sidebar Fanout group with their outcome (Merged, Stopped, Failed) and agent count; older ones move to Archived after 30 days.
2. Opening one shows the read-only board as it ended, with the plan, feed, handoffs and integration report.
3. "Export report" writes Markdown: goal, approved plan, timeline, per-agent summaries, decisions I made, checks and cost.
4. "Reuse plan" starts a new fanout in Planning with this plan as draft 1.

Depends on: L-820.

### L-825 · Project verification checks and agent profiles (P1 · M)

As a developer, I want to define the checks and agent profiles a project uses, so that verification and sub-agent behaviour match my repo.

Acceptance criteria:

1. Settings > Project > Checks lists commands with a name, the command, a timeout and whether it blocks the merge; detected scripts are proposed on first use.
2. Agent profiles (L-701, Models > Agent profiles) can be chosen per task in planning, for example "Test writer" with its own instructions and default model.
3. A project file `.lathe/fanout.yml` can hold checks and profiles so the team shares them; the settings screen reads and writes it and shows when it differs from the app defaults.

Depends on: L-818, L-701.
