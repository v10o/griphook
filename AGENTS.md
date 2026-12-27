# AGENTS.md

Griphook: a local-first Electron + SolidJS desktop shell for the external `opencode` CLI. The engine is fetched into the gitignored `resources/bin/`, never vendored. `CLAUDE.md` is the maintained deep-dive (architecture, behaviours that closed real bugs, product epics) — read it before non-trivial work; this file is the distilled checklist.

## Commands

```bash
pnpm install --frozen-lockfile        # Node 22.20 / pnpm 12.16.1, both pinned (engines + packageManager)
pnpm dev                              # add GRIPHOOK_FAKE_ENGINE=1 to run UI without the engine binary
pnpm lint                             # oxlint --deny-warnings THEN scripts/check-boundaries.ts (boundary rule is enforced here)
pnpm typecheck                        # two tsc projects: tsconfig.json (main/preload/shared/scripts/tests) + tsconfig.web.json (renderer)
pnpm test                             # vitest run, node env
pnpm exec vitest run tests/unit/x.test.ts -t "case"   # single test / case
pnpm run pack                         # NOT `pnpm pack` — that is pnpm's tarball packer, not this script
pnpm run dist:all | dist:appimage | dist:rpm
```

CI (`/.github/workflows/ci.yml`) = install frozen → lint → typecheck → test → build, plus a boundary-guard self-test. CI never fetches the engine binary.

## Hard rules (enforced)

- `src/renderer/**` and `src/shared/**` may never import `src/main/**` or any specifier containing `opencode`. Upstream `@opencode/client/*` types may appear only in `src/main` and `scripts`. Enforced by `scripts/check-boundaries.ts` (runs inside `pnpm lint`).
- New engine capabilities reach the UI in this order: contract into `src/shared/engine-types.ts` first, then implement in `src/main`. Every `Engine` interface method (`src/main/engine/engine.ts`) must also be mirrored in `src/main/engine/fake/in-memory-engine.ts`, or `GRIPHOOK_FAKE_ENGINE=1` and the fake-based tests break.
- IPC handlers go through `handleIpc` (`src/main/ipc-guard.ts`), never bare `ipcMain.handle`. Channel names and payload types live in `src/shared/*-types.ts`. Validate renderer arguments by hand — they arrive untyped.

## Engine binary & upgrades

- Without `resources/bin/opencode` the real engine cannot start; packaging scripts refuse to run until it is executable and `resources/licenses/opencode-LICENSE` exists. The binary is fetched, never committed.
- Upgrading the engine = edit `src/main/engine/opencode/engine.lock.json` (version + per-target SHA-256), bump `@opencode/client` in `package.json`, update the hard-coded values in `tests/unit/engine-lock.test.ts`, then run `pnpm probe:engine` and consult `docs/engine/probe-<version>.md` before assuming an upstream capability exists.

## Build quirks

- Main process is built as CommonJS with `externalizeDeps: false` (`electron.vite.config.ts`) because `@opencode/client` is ESM-only. A new main-process dependency is therefore bundled into `out/main`; native binaries must go through `extraResources` instead. `node_modules` is excluded from the asar (`electron-builder.yml`).
- `pnpm-workspace.yaml` holds install policy only — there is no `packages:` key; this repo is intentionally not a monorepo.

## Tests

- One file per module under `tests/unit/*.test.ts`. Renderer logic is tested through pure modules plus a fake bridge; engine adapters run against `InMemoryEngine` or a fake client. Keep renderer pure logic (e.g. `src/renderer/session-stream.ts`) free of Solid/DOM/Electron so it stays testable this way.
- `tests/fixtures/boundaries/` is deliberately illegal. It is excluded from lint and typecheck; only CI's guard job scans it and expects exit code 1. Never "fix" those imports, and keep the fixture excluded from lint/typecheck if you touch tsconfig or oxlint config.

## Gotchas

- `GRIPHOOK_FAKE_ENGINE=1` swaps the engine plus the credential and onboarding gateways together; scenario flags (`GRIPHOOK_FAKE_QUESTION`, `GRIPHOOK_FAKE_PERMISSION`, `GRIPHOOK_FAKE_FAIL_PROMPT`, …) live in `src/main/engine/fake/in-memory-engine.ts` and `src/main/credentials/gateway.ts`.
- State files under Electron `userData` (`recent-projects.json`, `settings.json`, `onboarding.json`, security reports, fake pasted images) are written via temp file + rename with mode `0600` — keep that pattern for any new persistent state.
- The service password and browser/terminal native-view details are security-sensitive; see `CLAUDE.md` ("Engine seam", "Embedded browser") before touching `src/main/service`, `src/main/browser`, or `src/main/terminal`.
- Fanout is app-side orchestration (the engine has no multi-agent concept); plans live in `src/shared/fanout-*.ts` and the runtime mirrors them in persistence under `src/main/fanout`.
- Product status lives in `docs/product/`: `tracking-board.html` (per-story status) and `work-tracker.html` (delivery log) must be updated as stories land; story IDs are in `stories*.md`.
