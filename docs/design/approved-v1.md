# Approved design — Griphook (revision 2, Factory direction) — superseded

> **Superseded by [revision 3](approved-v2.md) on 2026-12-10.** Revision 3 replaces this document's colour, type, and layout with the dark-workshop design in [approved_design_v2.html](../../approved_design_v2.html). Everything below is a historical record; the renderer no longer ships a light theme or the Appearance section described here.

- **Status:** revision 2, approved by the user on 2026-12-09, superseded by revision 3 on 2026-12-10. It superseded revision 1's colour and type tokens with the Factory direction.
- **Source of truth:** colour and type come from `src/renderer/styles.css`. [approved_design_v1.html](../../approved_design_v1.html) is the historical revision-1 mockup; it is **not** the current source of truth for colour or type.
- **Product name:** **Griphook** (confirmed by the user on 2026-12-09). The mockup is branded Griphook throughout.
- **Scope:** six screens plus a dark variant of the session view, now implemented session-first. Where this document and the CSS disagree on a token or metric, the CSS wins.

## Revision history

| Revision | Date | Summary |
|---|---|---|
| v1 | 2026-12-09 | Ink-blue workbench. Superseded by v2. |
| v2 | 2026-12-09 | Factory direction, user-approved: tungsten surfaces, mica orange, Geist / Geist Mono. Shipped in `src/renderer/styles.css`. |

Revision 2 changed only the visual system and a few metrics; the screen set, session-first model, density, and interaction rules carried forward. The v1 palette and type stack remain below as a labelled historical record.

## 1. Design intent

A quiet, local-first desktop workshop for working alongside a coding agent. The visual language is deliberately not a generic SaaS dashboard:

- warm tungsten-grey workbench surfaces (`#f2f0f0` light, `#161413` dark) rather than pure white or a blue-grey chrome
- one mica-orange accent (`#f27b2f` light, `#d56a26` dark) for state — focus, running, active tab, brand mark; primary actions use solid ink so orange does not become a competing second fill
- near-square controls (2px radius), 4px panels, 8px floating surfaces (composer, modal, code block)
- hairline structure, with small shadows only on floating surfaces
- compact, technical density; Geist for UI and Geist Mono for paths, diffs, commands, and identifiers
- status is always communicated by text plus colour, never colour alone
- theme defaults to **Match system**; light and dark are both full variants
- the mood stays closer to a typeset workbench than a chat product

## 2. Tokens

### Spacing and shape (v2)

| Token | Value |
|---|---|
| Spacing | Literal values on a 2–56px rhythm (2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 40, 56); no named spacing variables |
| Control radius | 2px |
| Panel radius | 4px (rows, cards, notices); message bubbles and tool lists 6px |
| Floating-surface radius | 8px (composer, permission modal, code block, empty mark) |
| Hairlines | 1px `--line` or `--line-strong` |
| Shadows | card `0 1px 2px rgb(22 20 19 / 6%)`; floating `0 16px 48px rgb(22 20 19 / 22%)` |
| Gradients | only the Match-system theme swatch |

### Light theme (v2)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f2f0f0` | app and content background |
| `--surface` | `#e4e2e1` | user bubble, inline code, theme cards, selected rows |
| `--sunk` | `#d8d4d2` | code blocks, tool output, reasoning |
| `--hover` | `#d8d4d2` | row and button hover |
| `--line` | `#d8d4d2` | hairline separators |
| `--line-strong` | `#9b8e87` | control borders |
| `--ink` | `#000000` | primary text, solid primary button |
| `--ink-2` | `#59514d` | secondary text |
| `--ink-3` | `#736864` | metadata and hints |
| `--accent` | `#f27b2f` | focus ring, running dot, active tab, brand mark |
| `--accent-text` | `#bc4b00` | links |
| `--accent-tint` | `#f9e9dd` | blockquote, adoption callout, focus halo |
| `--accent-ink` | `#f2f0f0` | reserved text-on-accent token |
| `--ok` | `#5b8e63` | success status text and dots |
| `--warn` | `#f0a330` | warning dots and borders (not body text) |
| `--err` | `#e54048` | error text and dots |
| `--solid-hover` | `#342f2d` | solid primary button hover |
| `--add-bg` / `--add-ink` / `--add-gutter` | `#e6eee3` / `#4a7450` / `#dbe7d7` | diff additions |
| `--del-bg` / `--del-ink` / `--del-gutter` | `#f7e4e2` / `#c43037` / `#f2d7d4` | diff deletions |
| `--sidebar-bg` / `--sidebar-hover` / `--sidebar-active` | `#e4e2e1` / `#d8d4d2` / `#d8d4d2` | session rail and settings nav |
| `--sidebar-text` / `--sidebar-active-text` | `#736864` / `#000000` | rail text |
| `--scrim` | `rgb(22 20 19 / 42%)` | modal scrim |
| `--shadow-card` / `--shadow-float` | `0 1px 2px rgb(22 20 19 / 6%)` / `0 16px 48px rgb(22 20 19 / 22%)` | elevation |

### Dark theme (v2)

| Token | Value |
|---|---|
| `--bg` | `#161413` |
| `--surface` | `#1d1b1a` |
| `--sunk` | `#100f0e` |
| `--hover` / `--line` | `#282523` / `#282523` |
| `--line-strong` | `#403a37` |
| `--ink` / `--ink-2` / `--ink-3` | `#f2f0f0` / `#bfb7b3` / `#a89895` |
| `--accent` / `--accent-text` / `--accent-tint` | `#d56a26` / `#ffa469` / `#2b2019` |
| `--accent-ink` | `#f2f0f0` |
| `--ok` / `--warn` / `--err` | `#6fab78` / `#e3992a` / `#d9363e` |
| `--solid-hover` | `#e4e2e1` |
| `--add-bg` / `--add-ink` / `--add-gutter` | `#1b2419` / `#a0ca92` / `#223020` |
| `--del-bg` / `--del-ink` / `--del-gutter` | `#2a1a19` / `#ff9494` / `#33211e` |
| `--sidebar-bg` / `--sidebar-hover` / `--sidebar-active` | `#1d1b1a` / `#282523` / `#282523` |
| `--sidebar-text` / `--sidebar-active-text` | `#a89895` / `#f2f0f0` |
| `--scrim` | `rgb(0 0 0 / 58%)` |
| `--shadow-card` / `--shadow-float` | `0 1px 2px rgb(0 0 0 / 35%)` / `0 20px 56px rgb(0 0 0 / 55%)` |

### Type (v2)

- UI stack: `"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`
- Technical stack: `"Geist Mono", "SF Mono", Monaco, Inconsolata, "Roboto Mono", Consolas, "Liberation Mono", monospace`
- Both families are bundled locally in `src/renderer/fonts/` (`Geist-Variable.woff2`, `GeistMono-Regular.woff2`) under the SIL Open Font License 1.1. Nothing is fetched at runtime.
- Body: 13px / 1.5, letter-spacing -0.13px; markdown: 14px / 1.6
- Technical text: 11.5–12.5px (12px in code blocks and diffs)
- Headings: 15px chat title; 20 / 18 / 16 / 14.5px markdown h1–h4; 22px settings; 24px page; 26px first-run
- Labels and tags: 10–11px, usually uppercase with 0.06–0.09em tracking

Measured on the v2 light background: `--ink` 18.50:1, `--ink-2` 6.83:1,
`--ink-3` 4.75:1, `--accent-text` 4.46:1. Dark: `--ink` 16.18:1,
`--ink-2` 9.30:1, `--ink-3` 6.64:1, `--accent-text` 9.41:1.
`--err` measures 3.59:1 light / 3.98:1 dark and `--warn` 1.85:1 light /
7.74:1 dark; both are intended for dots, borders, and short labels rather than
body copy, and error text at small sizes remains an accessibility follow-up.

### Layout metrics (v2, from `styles.css`)

| Metric | Value |
|---|---|
| Content columns | 900px max (home), 720px max (conversation and composer) |
| Titlebar | 40px |
| Session tabs | 34px |
| Session rail | 240px; 210px at ≤980px |
| Changes file column | 320px |
| Settings nav | 220px; 200px at ≤980px |
| Conversation max width | 720px |
| First-run card | 560px |
| Permission modal | 600px max |
| Buttons | 24px small, 28px default; inputs / selects 36px |
| Diff line height | 1.65 |
| Focus ring | 2px accent, 1px offset |
| Window | responsive; no fixed artboard |

### Revision-1 tokens (superseded, kept as history)

The ink-blue palette, system type stack, and mockup metrics below were approved in revision 1. They are retained for history and are not used by the shipped renderer. The historical mockup is [approved_design_v1.html](../../approved_design_v1.html).

#### v1 spacing and shape

| Token | Value |
|---|---|
| `--s1` … `--s16` | 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px |
| Control radius | 2px |
| Panel / artboard radius | 4px |
| Hairlines | 1px `--line` or `--line-strong` |
| Shadows / gradients | none |

#### v1 light theme

| Token | Value |
|---|---|
| `--bg` | `#FAFAF7` |
| `--surface` | `#FFFEFB` |
| `--sunk` | `#F3F2EE` |
| `--hover` | `#EFEEE9` |
| `--line` / `--line-strong` | `#E4E2DC` / `#CDCAC2` |
| `--ink` / `--ink-2` / `--ink-3` | `#1C1B19` / `#46443F` / `#6A675F` |
| `--accent` / `--accent-ink` / `--accent-tint` | `#2F4A6B` / `#FFFFFF` / `#E9EEF3` |
| `--ok` / `--warn` / `--err` | `#557552` / `#94732F` / `#9A4C43` |
| `--add-bg` / `--add-ink` / `--add-gutter` | `#EAF0E5` / `#2C4729` / `#DCE6D5` |
| `--del-bg` / `--del-ink` / `--del-gutter` | `#F5E9E6` / `#6A2D25` / `#EDDAD5` |

v1 measured contrast on its light background: `--ink` 16.46:1, `--ink-2` 9.30:1,
`--ink-3` 5.40:1, `--accent` 8.68:1, `--err` on surface 5.97:1; `--warn` was
4.23:1 and safe only for dots and borders.

#### v1 dark theme

| Token | Value |
|---|---|
| `--bg` | `#161614` |
| `--surface` | `#1C1C19` |
| `--sunk` | `#121210` |
| `--hover` | `#24231F` |
| `--line` / `--line-strong` | `#2D2C28` / `#3E3C37` |
| `--ink` / `--ink-2` / `--ink-3` | `#ECEAE4` / `#BDBAB2` / `#8F8C84` |
| `--accent` / `--accent-ink` / `--accent-tint` | `#93ACC8` / `#111821` / `#1E2630` |
| `--ok` / `--warn` / `--err` | `#8DAE88` / `#C9A766` / `#D08A80` |
| `--add-bg` / `--add-ink` / `--add-gutter` | `#1C2619` / `#B9D2B2` / `#223020` |
| `--del-bg` / `--del-ink` / `--del-gutter` | `#2A1C19` / `#E2B8B0` / `#33211E` |

#### v1 type

- UI stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial, sans-serif`
- Technical stack: `ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace`
- Body: 14px / 1.5
- Technical text: 12.5px (12px in terminals and diffs)
- Headings: 17, 18, 22, 24, 28px depending on level
- Labels / tags: 10.5–12px, often uppercase with letter-spacing
- No webfont; the design relied on system fonts

## 3. Screen inventory

Revision 2 keeps the screen set and the session-first correction. The metrics in section 2 are authoritative where they differ from the v1 mockup.

1. **First run** — provider select, API key, connection test with success/error status, adoption callout for an existing `~/.config/opencode/opencode.json`, skip / continue. 560px card.
2. **Home** — session-first chat list: title, codebase path, status, and started time; “New session” and “Open…” actions; empty state. 900px content column.
3. **Session** — 240px engine-backed chat rail across directories; header with chat title, codebase path, state, Reload, Permissions; Conversation / Changes tabs; user bubble; streaming assistant markdown; expandable tool timeline with terminal output; composer with attachments, Enter-to-send hint, Stop, Steer / Queue / Send. No agent/model selector or token stats in the shell.
4. **Permission request** — modal over the current screen: action/command, affected resources, Once / Always / Reject, with a note that Always adds a revocable project rule.
5. **Changes** — 320px changed-file list with status and line counts; diff body with hunk headers and add/delete rows.
6. **Settings** — Providers & keys, Permissions, Appearance (Light / Dark / Match system), Agents, Keyboard, About; 220px nav.
7. **Dark theme** — the full dark token set applies to every screen, not only the session view.

## 4. Interaction and copy rules

- One solid primary action per surface; quiet buttons for secondary actions; destructive actions are outlined red, not filled. Orange is state, not the primary fill.
- Active navigation uses a surface fill and a 2px accent left border. No pills or heavy outlines.
- Tool rows use `<details>`-style disclosure; the running call is open, completed calls are collapsed.
- Composer: Enter sends, Shift+Enter inserts a newline; while generating, Stop is available and Send is replaced by Steer / Queue.
- Permission replies map directly to the engine’s `once | always | reject` semantics. “Always” must disclose and scope the rule, and remain revocable in Settings.
- Theme applies to every window, not one view.
- Copy is terse and concrete. “Everything stays on this machine” should stay qualified because prompts, attached files, and context may leave the machine when sent to a provider.

## 5. Alignment with the scaffold

This table began as the revision-1 gap list. Rows updated for revision 2 reflect the shipped renderer; the rest remain open.

| Design need | Current scaffold | Action |
|---|---|---|
| `once / always / reject` permission replies | `PermissionReply` matches exactly | keep |
| Text streaming | `text-delta`, `reasoning-delta` | keep |
| Tool activity | `tool-start`, `tool-end` | keep |
| Permission requests | `permission-request` | keep |
| Step completion / errors | `step-end`, `error` | keep |
| Context / token usage (`Context 38%`, `Tokens 61k`) | absent | add a usage event or session stats API |
| Changed files, diffs, “4 files changed” | implemented (`sessions.diff`, Changes tab) | keep, extend actions |
| Session status (`Running / Done / Stopped`) | implemented (header and rail state) | keep |
| Agent selector (`build`, `plan`, `review`) | `CreateSessionOptions` only has `title`, `model`; Agents is a settings placeholder | add agent selection |
| Scoped permission rules (“Always” adds a rule) | implemented (saved rules listed and revocable) | keep |
| Provider keys / keychain / OpenCode config adoption | onboarding and adoption toggle exist; ownership of engine config is still a product decision | decide ownership |
| Window chrome and `Cmd K` | native frame; Linux-first | platform-aware chrome and shortcut labels |
| 1280px fixed artboards, 880px session | responsive shell; 240px rail (210px narrow) | keep responsive behavior tested at 760–1440px |

## 6. Review notes (not approved changes)

These notes were recorded against revision 1. Unresolved items still apply where the shipped UI matches the described state.

### P0 — resolve before UI implementation

1. **Platform mismatch.** The three titlebar “lights” and `Cmd K` are macOS affordances, while the product is Linux-first. Use the native frame initially, or implement platform-aware window controls; render `Ctrl K` on Linux/Windows.
2. **Window geometry.** The v1 mockup was a fixed 1280px artboard with an 880px session. The shipped shell is responsive, so the remaining decision is the minimum supported window and which panes collapse first.
3. **Provider-config ownership.** First run collects a provider key into the system keychain and offers to adopt the existing OpenCode config. Since the engine is an external `opencode` binary, decide whether Griphook owns provider config, delegates to opencode, or merely edits/imports it. This affects security, onboarding, and the engine contract.

### P1 — fix or specify before implementation

4. **Permission safety.** `autofocus` lands on “Once” for a destructive `prisma migrate reset --force`. Prefer initial focus on Reject or the dialog itself, require an explicit choice, and consider “Always allow in this project” as the visible label. Keep the scope/risk copy.
5. **Engine data gaps.** Usage, agents, and scoped rules were shown in the UI but absent from the contract. Diffs and session status have since landed; keep extending `src/shared/engine-types.ts` explicitly rather than inventing renderer-local state.
6. **Font portability.** **Resolved in v2:** the renderer bundles Geist and Geist Mono, so the UI no longer depends on `system-ui` resolving to a proportional face.
7. **Accessibility implementation.** The static mockup has good labels and focus-visible styling, but production needs: focus trap + Escape + focus restore for the modal, `aria-live` for streaming text/tool status, proper tab semantics or documented link semantics, a valid `role=list` structure (the timeline header is not a list item), an `.sr-only` class instead of `left:-9999px`, and a check of 10–12px text sizes. `--warn` and `--err` must not become normal-size body text at their measured contrast.
8. **Missing states and flows.** Not designed: engine offline/crash, provider auth failure, permission queue with multiple requests, empty changes, long file names, many sessions/files, narrow windows, commit confirmation, clone flow, split diff, Agents/Keyboard/About pages. “Revert all” and “Revoke all” need confirmation behavior.

### P2 — polish before shipping

9. The prefilled API key in the mockup looks like a real secret; replace it with an obvious placeholder before sharing screenshots or demos.
10. File names truncate in the changes list (`csv.sp…`); add a title or accessible full name.
11. The disabled Send button reads close to an enabled secondary button at a glance; verify the disabled treatment.
12. The “Everything stays on this machine; only your prompts go to the model provider” copy should acknowledge attached files/context.
13. The diff table should define horizontal-overflow behavior at the minimum window width.

## 7. Open questions

1. Final org and bundle ID: the product name is **Griphook**; `com.griphook.app` is the current scaffold value, but the org segments still need confirmation.
2. Native window frame or custom/platform-aware titlebar? Which shortcut notation should be canonical?
3. Does Griphook own provider credentials in the OS keychain, or delegate provider config to the external engine’s config?
4. What is the minimum supported window size, and which panes collapse first?
5. Which post-v1 flows are in scope: Clone repository, Commit, Split diff, Agents, Keyboard, About?
6. ~~Font direction.~~ **Resolved in v2:** Geist and Geist Mono are bundled and used; the historical mockup CSS still shows the v1 system stack.
7. ~~Should every screen receive a dark variant?~~ **Resolved in v2:** the dark token set applies to every screen.
8. Are agent/model choices per-session, per-project, or global defaults?

## 8. Implementation checklist for the UI sprint

- [ ] Resolve P0 questions and record the outcomes here.
- [x] Add plain-CSS token variables (no CSS framework) and a `data-theme` switch; default to Match system, support light and dark.
- [ ] Build primitives: Button (primary/quiet/danger/small), Field, Input, Select, Tag, StatusDot, Panel, Kbd, DiffRow, ToolRow.
- [ ] Set the window size strategy and test at the minimum supported size.
- [x] Replace the placeholder `App.tsx` screen with the approved shell, keeping the wordmark screen only as a design/dev route if useful.
- [ ] Implement modal focus management and streaming live regions before wiring real events.
- [ ] Extend engine types for usage, changes/diffs, session lifecycle, agents, and scoped permissions.
- [ ] Add missing states and empty/error variants before calling the design implemented.

## Session-first clarification (2026-12-09)

The mockup groups sessions under one project, but the product model is session-first. A project is navigation/history; a session owns its working directory, attachments, draft, run state, permissions, and changes. Users must be able to keep multiple sessions alive with different codebase contexts, switch without stopping the current run, and attach files/context per session.

The implementation follows this correction and revision 2 keeps it: sessions are chats. Home is a chat list rather than a project list, the rail is engine-backed across directories, chats can be created against a chosen codebase, switching does not stop another running chat, and per-chat drafts/attachments/status are retained. The chat window has no Project/Agent/Model workspace panels; the codebase path is compact metadata. Switching back reloads durable history; live background message rendering for inactive chats is still a follow-up.
