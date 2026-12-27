# Griphook — a local-first desktop shell (Electron + SolidJS) for chatting with an external AI coding engine; the engine is never vendored.
Map: `src/main` (Electron window, future daemon service, engine contract) · `src/shared` (event taxonomy) · `src/renderer` (Solid UI) · `scripts` (engine fetch + boundary guard) · `resources/bin` (fetched, gitignored).
Boundary rule: renderer/shared code may never import `src/main/**` or any specifier containing `opencode`; `pnpm lint` and CI enforce it.
Lockfile: `src/main/engine/opencode/engine.lock.json` pins `latest`/2.5.1 with per-target SHA-256 from the upstream update manifest; `fetch-engine` refuses version or checksum drift.
CI: `.github/workflows/ci.yml` installs frozen, lints, typechecks, tests, builds, and self-tests the boundary guard; binary fetching is a commented job for now.
Attribution: our code is proprietary (see `LICENSE`/`NOTICE`); the external `opencode` CLI remains under its own MIT license and is fetched, never committed.
