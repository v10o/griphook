# Griphook — Fanout implementation plan (59-story set)

> **Source:** 59-story "Lathe Desktop UI: User Stories" revision supplied 2026-12-12. Epics 1–7 are in [stories-v2.md](stories-v2.md); Epic 8 is in [stories-fanout.md](stories-fanout.md).
> **Design:** [griphook-fanout.html](../design/griphook-fanout.html), screens F1 (Plan), F2 (Run), F3 (Sub-agent), F4 (Integrate); the supplied mockup is preserved in the repo. "Lathe" is the design name; the product is **Griphook**.
> **Live tracker:** [tracking-board.html](tracking-board.html). Statuses there are updated as stories land.
> **Status convention:** `[ ]` open · `[~]` in progress · `[x]` done. Story sizes use the document's S≈1–2, M≈3–5, L≈1–2 weeks.

## 1. Review

### What exists

Epics 1–7 are largely shipped against the pinned `opencode` 2.5.1 engine. The current code has a working shell, project registry, sessions, streaming, plan cards, tool timeline, approvals, changes/diff/revert/commit, settings/search, credentials, notifications, and the embedded browser. The existing plan records 34 stories: every P0 is at least substantially implemented except L-702, while L-104, L-202, L-203 and L-401 still have named gaps, and the P1 set is mostly shipped.

Current story state (also in the board):

- **Done (25):** L-101, L-102, L-103, L-201, L-204, L-301, L-302, L-303, L-304, L-305, L-306, L-402, L-403, L-404, L-501, L-502, L-503, L-504, L-601, L-602, L-603, L-701, L-704, L-705, L-807.
- **Partial (27):** L-104, L-203, L-401 and every Fanout story except L-807. The externally dependent L-105, L-202, L-307 and L-604 moved to Blocked after the 2026-12-12 scope decision. F1–F3 cover planning, execution, controls, the lane detail and intervention. F4–F5 now cover handoffs, integration, overlap cards, verification, the combined diff, local final merge and cleanup, token budgets, relaunch recovery, Fanout defaults in Settings, report export/reuse and detected project checks. The exact remaining acceptance criteria are recorded per story on the board.
- **Blocked/deferred (7):** L-702 (no source-control connector), L-703 (no identity/org layer), L-706 (no cloud runtime/secrets backend), plus L-105, L-202, L-307 and L-604, which depend on those services.
- **Not started (0).**

### What Fanout needs that does not exist yet

1. A fanout orchestrator and durable fanout state. The engine only knows sessions and worktrees; it has no lead/sub-agent, plan, brief, handoff, escalation, overlap or budget concepts.
2. A structured lead protocol: draft plan, clarifying questions, handoff review, integration report and overlap resolution all need validated JSON, not free-form prose.
3. A safe scope boundary for sub-agents: one worktree and one editable glob set per task, with out-of-scope writes blocked before they run.
4. Parallel scheduling and recovery: queue by dependency, respect a parallel limit, rebase worktrees, serialize overlaps, pause/resume/stop, and survive a crash.
5. Integration: merge branches into `fo/integration` in dependency order, detect git and symbol-level overlaps, run project checks, and gate the final merge.
6. New renderer surfaces for F1–F4, the fanout sidebar tree, the plan pane, lane board, inbox, agent detail and integration result.

### Reusable primitives

- `Engine` sessions, prompts, event streams, history, models, permissions, forms, worktrees, VCS and diff.
- `SessionStreamState` and the pure reducer for agent conversations and tool rows.
- Approval dialog, changes/diff, plan card, notifications, settings services and the fake engine.
- The main-process composition-root pattern and `handleIpc` guard.

## 2. Decisions to lock first

These block or shape the UI and should be answered before F1:

| Decision | Recommendation | Why |
| --- | --- | --- |
| "Fanout" has two meanings | Rename the current open-project group to **Projects**; reserve **Fanout** for multi-agent runs; keep **Sessions** below it. | L-103 calls the project group Fanout, while Epic 8 and F1 use Fanout for runs. One label cannot mean both. |
| Worktree path | Default to `.griphook/wt/<role>` (configurable), and display the actual path. The design says `.lathe/wt`, but Lathe is only the design name. | The product and repo name is Griphook; the path is functional and user-visible. |
| Fanout orchestration owner | App-side `FanoutService`; do not wait for an engine fanout API. | 2.5.1 has no roles/orchestration surface. The stories explicitly assume behaviour behind an API. |
| Lead/sub-agent protocol | Strict JSON schemas with validation + one repair attempt; never parse free prose silently. | The plan, questions, handoffs and overlaps drive UI and git actions. |
| Scope enforcement | Spike session permission globs first; fallback to "ask every edit and auto-decide in main", plus a shell command classifier. | The story requires blocking before the write; the engine may not offer direct glob enforcement. |
| Provider pricing | Versioned static price table in main, shown as estimates; allow user override in settings later. | L-821 needs cost ranges, and the engine does not provide prices. |
| Update chip | Intentionally omitted (user decision, no app updater). | The board notes this as a scope deviation from L-101. |
| Theme | Dark-only, no theme switch (recorded non-goal). | Existing design decision. |

## 3. Architecture

### 3.1 Main process

```
src/main/fanout/
  service.ts          Fanout lifecycle, commands, subscriptions, recovery
  store.ts            Per-fanout snapshot + append-only event log
  planner.ts          Lead prompt/JSON protocol, plan revisions, questions
  scheduler.ts        Queue, dependency order, parallel limit, rebase
  worktrees.ts        git worktree/branch creation, verification, cleanup
  scope.ts            Glob matching + write gate + escalation
  handoff.ts          Handoff schema, definition-of-done checks
  integration.ts      Merge order, overlap detection, lead fix-ups
  checks.ts           Project check detection, execution, streaming
  budget.ts           Token/cost accounting, 80/100% thresholds
  pricing.ts          Provider price table
  recovery.ts         Startup reconciliation of agents/worktrees
  gateway.ts          Fake/real gateway seam for tests and dev
  ipc.ts              handleIpc registrations
```

- **FanoutService** owns one fanout state machine and N sub-agent sessions. It subscribes to each engine session's event stream, maps events to fanout events, persists them, and broadcasts them to the renderer.
- **Sessions, not a new engine implementation.** The lead and each sub-agent are ordinary engine sessions created in their worktree directories. This reuses the adapter, streaming, permissions and history already built.
- **Lead protocol.** The lead is prompted with the approved conversation and repository context and must answer with a JSON object. The app validates it, repairs once with a schema error message, and otherwise fails into a clear error state. No git or worktree action is taken until validation passes.
- **Scope gate.** Two candidate mechanisms, decided by a spike:
  1. `session.update` permission presets with `edit` resource globs (`allow` for scope, `ask` elsewhere). Preferred because the engine blocks before the write.
  2. Run sub-agents with edit permission `ask`; `FanoutService` auto-replies `once` for in-scope paths and `reject` with an escalation for out-of-scope paths. Slower, but guaranteed to intervene before the write.
  Shell writes are classified conservatively; ambiguous commands are rejected/escalated. Reads are never blocked.
- **Worktrees.** `git worktree add -b fo/<role>-<slug> <root>/<role> <base>` in main, where `<base>` is `fo/integration` or the dependency branch. The app owns paths, branches and cleanup. Engine sessions start in those directories.
- **Integration.** `git merge --no-ff` in dependency order into `fo/integration`; conflicts and symbol-level overlaps become overlap records. The lead gets an integration session in `fo/integration` to fix up docs/glue/lockfiles.
- **Persistence.** `app.getPath("userData")/fanouts/<id>/`:
  - `fanout.json` — atomic snapshot of the plan, tasks, agents, inbox, feed, checks, budget and lifecycle.
  - `events.jsonl` — append-only events for recovery and audit.
  - Engine session IDs per agent; transcripts are rehydrated through the engine.
  - Write before broadcasting a state change; batch renderer updates at ~30–60 ms.
- **Recovery.** On startup, reconcile non-terminal fanouts: mark in-flight tool calls interrupted, verify worktrees, rehydrate sessions, set `Paused` with the recovery banner, and never silently re-run a tool.
- **Budgets.** Track `usage-updated` tokens per agent; cost from the price table; warn at 80%, pause at 100%, flag a single agent over 40%.
- **Security.** Worktree paths must stay under the configured root; all fanout IPC goes through `handleIpc`; prompts never include secrets; sub-agents cannot write outside their worktree; the lead cannot write during Planning; no new external network beyond the model providers.

### 3.2 Shared contracts

Add `src/shared/fanout-types.ts` with no upstream imports:

- `FanoutMode`: `planning | running | paused | integrating | ready-to-merge | merged | stopped | failed | cancelled`.
- `AgentState`: `queued | running | asking | done | failed | stopped | skipped | returned`.
- `Fanout`, `FanoutPlan`, `TaskSpec`, `TaskBrief`, `Agent`, `AgentStep`, `ClarifyingQuestion`, `Handoff`, `Escalation`, `InboxItem`, `LeadFeedEntry`, `Overlap`, `CheckResult`, `Budget`, `FanoutDefaults`, `FanoutEvent`.
- `FanoutApi` for preload: list/get/create/answer/edit/approve/pause/resume/stop/agent actions/accept-overlap/checks/merge/export/reuse.

Add `fanout` to the preload bridge and `AppActions` next to the existing domains. The board/plan assume the renderer never touches main or `opencode` types directly.

### 3.3 Renderer

- New `src/renderer/store/fanout-store.ts` with the pure reducer (`fanout-stream.ts`) and signals; keep `app-store.ts` from growing another 4,000 lines.
- Views:
  - `views/fanout-plan.tsx` — F1 chat + plan pane (520px).
  - `views/fanout-board.tsx` — F2 dependency map, inbox, lanes.
  - `views/fanout-agent.tsx` — F3 brief, lineage, conversation, right panel.
  - `views/fanout-integrate.tsx` — F4 report, merge table, overlaps, checks, result.
  - `views/fanout-history.tsx` — read-only results and reports.
- Components: `task-card`, `question-card`, `plan-stats`, `dependency-map`, `fanout-lane`, `needs-inbox`, `lead-feed`, `fanout-controls`, `brief-card`, `scope-card`, `overlap-card`, `verification-list`, `merge-table`.
- The header gains the Plan / Run / Integrate switch and a fanout tag; the mode is part of the fanout state, not local UI only.
- The right panel routes by screen: plan stats in F1 (inside the main split), Overall + Lead activity in F2, agent details in F3, Verification + Result in F4. The normal Environment/Browser tabs stay for ordinary sessions.
- The rail adds a **Fanout** group above Sessions (after the terminology decision) with a parent row, child rows, live status, and a "This fanout" usage meter.

### 3.4 Fake engine / test seam

Add a `FakeFanoutGateway` that can script F1–F4: plan revisions, questions, parallel agents, tool progress, escalations, overlap, check failures, budget pause, crash and resume. This is essential because the real engine has no fanout capability and the install may have no model key. Unit tests use the pure state machines; CDP tests use the fake gateway.

## 4. Dependency-aware delivery order

The story dependencies force some later stories earlier than their release label suggests:

- **L-821 (budgets)** is required by L-805's preflight. Build the price table + budget contract and estimates in **F0/F1**; the full budget UI can land in F5.
- **L-823 (defaults)** is required by L-810's parallel limit. Build the settings schema/defaults in **F0**, the settings UI later.
- **L-809 (lead feed)** is required by L-808 (inbox). Build the feed/coordination record in F1/F2.
- **L-104 (rail step counts)** is required for L-811's child-row states and board readiness. Close L-104 early.
- **L-702 (connectors)** is required for L-820's PR path. Merge can ship first; PR remains gated until the connector decision. L-604's push/PR has the same blocker.
- L-501/L-502 (approval semantics) and L-602 (diff) already exist, so L-808/L-819 can reuse them.

## 5. Milestones

Estimates use the story sizes, plus foundation and hardening. One developer is assumed; two developers can overlap UI and main-process work after F1.

### F0 · Foundation and spikes (≈10–14 dev-days)

- Shared `fanout-types.ts`, IPC/preload/actions/store skeleton, fanout persistence (`fanout.json` + `events.jsonl`), fake gateway, feature flag.
- Rail terminology migration plan and a temporary Fanout group with a placeholder row.
- Structured JSON schemas for plan/questions/handoff/overlap; validator and one-repair loop.
- **Spike A:** can `session.update` permission presets restrict `edit` by resource glob? If not, confirm the ask-and-decide fallback.
- **Spike B:** can a lead session reliably emit a validated plan JSON with the pinned engine? Test with a configured provider or a recorded fixture.
- **Spike C:** worktree/branch lifecycle under a real repo, including rebase onto a dependency branch and cleanup.
- **Do now:** L-104 step counts (small; unblocks rail/board), L-401 branch guard (small; unblocks target-branch selection).
- Exit: create/reload a fake fanout; render a placeholder plan screen; all schemas and state machines unit-tested; spikes documented.

### F1 · Planning (≈26–32 dev-days): L-801–L-805

> **Status (2026-12-12):** the first implementation slice has landed. The entry points, lead planning protocol, plan pane, inline editor, preflight, worktree creation and Running transition work against the fake engine. Lead revisions, a live planning timeline and cost estimates remain; execution is now covered by the F2 slice. Exact gaps are on the tracking board.

- Entry points: Fanout rail +, home Session/Fanout switch, existing-session "Continue as fanout".
- Lead planning session, read-only policy, question cards, answers, plan revisions.
- Plan pane with stats, task cards, dependency labels, draft diff, >8 warning.
- Inline plan editor: add/split/merge/reorder/remove, dependency/cycle/overlap validation, undo, "Edited by you" protection.
- Preflight sheet with keys, worktrees, disk, cycles, runtime, budget estimate, unanswered questions; approve/freeze.
- Create `fo/integration`, worktrees and initial sessions; move to Running.
- Pull the L-821 budget contract/estimate and L-823 defaults schema into this milestone.
- Exit: from a fake engine, start a fanout, answer questions, edit the plan, pass preflight, create worktrees, and open the board stub; unit + CDP checks.

### F2 · Run board, inbox and scheduling (≈26–32 dev-days): L-806, L-808–L-811

> **Status (2026-12-12):** the execution slice (L-806–L-810) is implemented against the fake engine. The run board, dependency map, inbox, lead feed and scheduler work end to end; L-807 is done and the other four are partial for the gaps named on the board.

- Lane board (one column per task), dependency map, states, steps, now box, handoff short form, lane actions.
- Lead feed and Overall panel; handoff review hooks.
- Escalation routing: sub-agent → lead → inbox; decisions stored and reused; approval requests always to the developer.
- Scheduler: dependency release, parallel limit (L-823 defaults), rebase, start early, blocked-on-failure.
- Pause/resume/stop; process cleanup; sidebar fanout tree and "This fanout" meter.
- Pull L-809/L-823 and L-821 warning plumbing from later milestones.
- Exit: run four fake agents in parallel, answer an escalation, pause/resume, stop, and show lane updates under the 1 s target; no full-board re-render.

### F3 · Sub-agent detail and scope (≈18–24 dev-days): L-812–L-815

> **Status (2026-12-12):** the first control slice landed. L-811–L-814 are partial: global controls, the sidebar tree, the lane detail transcript, per-agent message/stop/retry/model/skip/autonomy, and out-of-scope approval visibility work against the fake engine. Structured handoffs/DoD (L-815), the full F3 layout and file-scope enforcement remain.

- F3 view: breadcrumb, lineage, pinned brief, live timeline/stream, escalations as ASK rows, right-panel worktree/scope/changes/actions.
- File-scope gate (permission globs or ask-and-decide), out-of-scope escalation, lead widening, overlap serialization, symlink/generator cases.
- Per-agent interventions: message, stop, retry/retry-with-notes, model change, reassign, skip, autonomy override, attempt history.
- Handoff schema, definition-of-done checks, return/retry (2 attempts), interface propagation to dependants.
- Exit: block an out-of-scope write in the fake gateway, escalate, widen, retry, and accept a handoff; all interventions tested.

### F4 · Integration (≈18–24 dev-days): L-816–L-818 (P0) and L-819 (P1 if capacity)

> **Status (2026-12-12):** integration, overlap cards, verification and the combined diff work against real git worktrees. A full fake-engine run was merged into a target branch with two checks passing. Remaining gaps are the LEAD fix-up row, three-way overlap views, custom checks and the check-failure action menu.

- Integration state, `fo/integration` merge in dependency order, LEAD fix-up row, merge table, no target writes.
- Overlap detection (git conflicts + symbol-level heuristics), resolution cards, three-way view, accept/reject/reopen, final-merge gate.
- Checks: detected scripts + project settings, streaming output, one lead fix, failure inbox, re-run only failed.
- Combined diff with role attribution and hunk filtering/revert (P1).
- Exit: integrate fake agents, accept an overlap, pass checks, and reach Ready to merge; a failing check offers send-back/fix/merge-anyway.

### F5 · Finalization, budgets, recovery, history, settings (≈16–22 dev-days)

> **Status (2026-12-12):** local final merge with cleanup, token budgets, relaunch recovery, Fanout defaults in Settings, report export and plan reuse work. Pull requests remain blocked on L-702, and project overrides, the escalation list and `.lathe/fanout.yml` are not built.

- L-820 merge/PR/cleanup/history transition; merge path first, PR gated on L-702.
- L-821 full budgets: estimates, per-agent usage, 80/100%, outlier feed, pause.
- L-822 crash recovery: state replay, interrupted-tool handling, worktree verification, sleep/wake behavior where the OS exposes it.
- L-823 defaults and per-project overrides; L-824 history/report/reuse; L-825 checks/profiles and the project YAML file.
- Exit: merge a fanout, clean worktrees, reload history/report, crash and resume, pause at budget, and create a new fanout from defaults.

### F6 · Hardening and remaining gaps (≈8–12 dev-days)

- Accessibility: focus traps/restore, names, words for status, contrast on every new component.
- Performance: eight lanes, 1,000 events, no flicker; event batching and memoized rows.
- Close L-104 step counts and L-401 branch guard if not already; decide the connector path for L-702, the identity path for L-703, and the cloud path for L-706.
- Cross-cutting criteria and full regression pass.

**Total Fanout estimate:** ≈122 dev-days for the 20 P0 stories plus foundation, ≈20 dev-days for the 5 P1 stories, plus hardening. Roughly 30–35 weeks for one developer, 16–19 weeks with two (main-process and renderer tracks after F1).

## 6. Story-to-milestone and implementation notes

| Story | Milestone | Core implementation | Main tests |
| --- | --- | --- | --- |
| L-801 | F1 | Rail +, home mode switch, ⋯ continue, target branch slug, dirty/non-git/key guards | Entry points, branch derivation, guards |
| L-802 | F1 | Lead session, read-only preset, plan/question JSON, answer cards, revision | Schema/repair, read-only policy, defaults |
| L-803 | F1 | Plan pane 520px, stats, cards, dependency labels, revision diff, >8 warning | Stats/order/revision/warnings |
| L-804 | F1 | Inline task editor, add/split/merge/reorder/remove, dependency cycles, scope overlap, undo, edited protection | Edit operations, cycles, overlap, undo |
| L-805 | F1 | Preflight checks, budget estimate, worktree/branch creation, frozen plan, rollback | Checks, rollback, branch race, parallel start |
| L-806 | F2 | Lane board, lane state reducer, now box, handoff short form, live batching | Reducer, state labels, <1s updates |
| L-807 | F2 (P1) | Dependency map SVG, node states, edges, parallel summary, accessible description | Layout/order/edges/click |
| L-808 | F2 | Escalation routing, lead answer policy, inbox, merge duplicates, override, >5min notification | Routing cases, inbox merge, override |
| L-809 | F2 | Lead feed, Overall panel, handoff review, overlap serialization, persistence | Feed entries, DoD review, serialization |
| L-810 | F2 | Scheduler, dependency release, parallel limit, rebase, start early, failed dependency | Ordering/limit/rebase/blocked |
| L-811 | F2 | Pause/resume/stop, process kill, sidebar tree, fanout usage meter | State transitions, kill, child rows |
| L-812 | F3 | F3 view, lineage, pinned brief, timeline, escalations, right panel, scoped diff | Routing, brief, lineage, diff scope |
| L-813 | F3 | Scope gate, glob matcher, escalation/widen, overlap serialization, symlink/generator cases | Glob/block/widen/symlink |
| L-814 | F3 | Agent message/stop/retry/reassign/model/skip/autonomy, attempts, partial changes | Each intervention + attempt history |
| L-815 | F3 | Handoff schema, DoD check, return/retry twice, interface propagation | Schema, pass/fail, retries |
| L-816 | F4 | Integration state, dependency-order merges, report, merge table, LEAD fixups | Merge order, target-branch race, no target writes |
| L-817 | F4 | Overlap detection (git+symbol), cards, three-way view, accept/reject/reopen, gate | Detection, rejection, gating |
| L-818 | F4 | Checks from settings/detection, streaming, one lead fix, failure inbox, rerun failed | Commands, fix loop, gating |
| L-819 | F4 (P1) | Combined diff, role attribution/filter, hunk revert + check rerun | Attribution/filter/revert |
| L-820 | F5 | Merge/PR, result panel, cleanup, history, squash/merge commit, protected branch | Gating, cleanup, PR gated by L-702 |
| L-821 | F1 contract + F5 UI | Price table, estimates, budget, 80/100%, per-agent, outlier flag | Cost math, thresholds, pause |
| L-822 | F5 | Event-log persistence, startup reconcile, paused banner, resume, worktree verify, sleep/wake | Crash injection, resume, interrupted tool |
| L-823 | F0 schema + F5 UI | Fanout defaults, escalation kinds, project overrides, new-only application | Schema, overrides, new-only |
| L-824 | F5 | History, read-only board, export report, reuse plan, 30-day archive | Report content, reuse, archive |
| L-825 | F5 | Project checks/profiles, `.griphook/fanout.yml` (or accepted `.lathe/fanout.yml`), defaults diff | YAML, detection, profiles |

## 7. Remaining Epics 1–7 work

These are not part of Fanout but affect its quality:

- **L-104:** add per-session plan summaries to the store so the rail can show `Running · step n/N` without opening the chat.
- **L-105:** account row waits for L-703. Keep the local usage meter.
- **L-202 / L-401:** add the runtime picker when L-706 exists; disable branch switching while a session runs and explain why.
- **L-203:** decide whether to show a model variant as a "Reasoning" label; the engine has no effort API.
- **L-307:** share link waits for cloud sync; keep Markdown export.
- **L-604:** push/PR waits for L-702; commit remains complete.
- **L-702:** decide between a product-owned connector layer, an engine upgrade, or a documented "manual push/PR" non-goal. Until then, L-604's push/PR and L-820's PR action stay gated.
- **L-703:** identity/org layer; also unlocks the account footer row and org policy in L-706/L-823.
- **L-706:** cloud runtimes/secrets; unlocks the runtime picker and remote fanout.

## 8. Testing and verification

1. **Pure unit tests** for the fanout/sub-agent state machines, plan schema/revisions, task dependency cycles, scope globs, overlap detection, scheduler order/limit, budget math, handoff DoD, merge order, check parsing and persistence/recovery.
2. **Fake gateway** scenarios for every screen and edge case: unanswered questions, >8 tasks, dirty/non-git repos, worktree rollback, queued/running/asking, duplicate questions, scope violation, 2 failed attempts, failed check, overlap reject, budget pause, crash/resume.
3. **CDP pass** on the built app for F1–F4 geometry, focus order, contrast, keyboard, and lane updates under 1 s; no full-board re-render.
4. **Real-engine smoke** once a model key exists: lead plan JSON, question round-trip, one sub-agent with a real worktree, integration merge and check run.
5. **Gates:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`; boundary guard; existing story regressions.

Definition of done for each story: every AC in the story document plus the cross-cutting criteria (AA contrast, status words, accessible names, focus traps/restore, keyboard reachability, token-only colours, 50 fps timeline, local-first persistence, crash resilience).

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| Engine has no fanout/roles API; lead JSON is brittle | Strict schema, one repair, recorded fixtures, fake gateway, fail closed |
| Scope enforcement is not native to the engine | Spike permission globs; fallback to ask-and-decide per edit; conservative shell classifier; git/status verification; document residual shell risk |
| Parallel git worktrees conflict or leak | Dedicated worktree service, deterministic paths, rebase before start, verify/cleanup on resume, no force operations without explicit confirmation |
| Crash recovery replays a tool | Persist before broadcast, mark in-flight tools interrupted, resume from last completed step |
| Cost estimates drift | Versioned price table, labelled estimates, budget enforcement in tokens before cost, user override later |
| Lane board re-renders or lags | Pure per-lane reducers, keyed rows, batched IPC, measured <1 s and 50 fps |
| Rail terminology confuses projects and fanouts | Resolve the Projects/Fanout naming decision before F1 |
| L-702/L-703/L-706 block push/PR, identity and cloud | Ship merge-only paths; gate PR; record the blocked stories in the board and revisit when the engine or backend exists |
| New UI drifts from the design | F1–F4 mockup reviewed against `styles.css` tokens; CSS is the source of truth for visual tokens |

## 10. Immediate next steps

1. Lock the terminology and worktree-path decisions (Section 2).
2. Do F0: contracts, persistence, fake gateway, `FanoutService` skeleton, and the three spikes.
3. Close L-104 step counts and L-401's branch guard while F0 is in review.
4. Start F1 with L-801 and L-802; do not start the board until the preflight/worktree path (L-805) is solid.
5. Update [tracking-board.html](tracking-board.html) as each story passes its ACs; mark `partial` only with the exact remaining gap in the note.
