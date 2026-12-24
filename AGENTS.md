# KazVault agent laws

These rules reload after every context compaction. They override convenience.

1. Do not stop, and do not ask the user questions, while any slice in `docs/REFACTOR_PROGRESS.md` is `[ ]` or `[-]`. Return only after Phases 0 through 7 are implemented, tested, committed locally, and Phase 7 verification has passed.
2. After any context compaction, read `docs/REFACTOR_PROGRESS.md` and `docs/INDEXARC_MASTER_PLAN.md` before editing files.
3. Upgrade in place. Keep the hardened Electron shell (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP, fuses, `asar` integrity). It is on Electron 45; a newer Electron major is allowed when the full CI run is green. Never migrate to Tauri.
4. Never run watch-mode test runners or foreground servers that hold the turn. Use `npx vitest run`, `npx playwright test`, and `cargo test`.
5. Commit every green slice locally on `feat/billion-dollar-upgrade`. You can `git push` after getting the owner approval and make sure its green before pushing, never `git reset --hard`, and never modify files outside this repository.
6. Do not `.skip`, `.only`, delete, or weaken an existing test to force a green result.
7. When two valid designs exist, pick the cleaner backwards-compatible option, log it in `docs/REFACTOR_PROGRESS.md`, and continue.
8. If a host toolchain limit survives three distinct fixes, apply the fallback named in that phase, write the rationale in `docs/ADR-autonomous-decisions.md`, and continue.
9. Kazma tokens stay the visual source of truth (dark wall `#080d18`, surface `#101a2e`, light paper `#f6f7f9`, accent `#2563eb`). Do not reintroduce aurora or starfield.
10. Scratchpad clipboard rule stays: one visual line is one clipboard line, a real blank Enter stays, and paste collapses extra blank lines.

Repository guides that still apply: `docs/ARCHITECTURE.md`, `docs/THREAT-MODEL.md`, `SECURITY.md`, `docs/DEVELOPER_GUIDE.md`.
