# IndexArc — Audit Remediation Execution Plan

**Date:** 2026-12-10
**Branch:** `feat/billion-dollar-upgrade`
**Baseline HEAD:** `30fb29b` (`fix: align spellcheck underlines to overlay frame`)
**Scope:** Remediate the 2026-12-10 deep audit across security, storage, AI egress, editor data integrity, build/release, performance, accessibility, and documentation.
**Status of baseline tree:** dirty — 39 modified files + 20 untracked files. The tested local EXE was built from that dirty tree. Phase 0 must make the tree committable and reproducible before feature fixes stack on top.

This plan supersedes only the remediation sequencing in the older `docs/EXECUTION_PLAN.md` for audit findings. It does not rewrite the product roadmap in `docs/INDEXARC_MASTER_PLAN.md`; where the master plan overclaims shipped state, Phase 10 corrects the record.

---

## 0. Non-negotiables and execution rules

1. Upgrade in place. Keep hardened Electron 44 shell: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP, fuses, ASAR integrity. Never migrate to Tauri.
2. Kazma tokens remain visual source of truth: dark wall `#080d18`, surface `#101a2e`, light paper `#f6f7f9`, accent `#2563eb`. Do not reintroduce aurora/starfield.
3. Scratchpad clipboard rule stays: one visual line = one clipboard line; real blank Enter stays; paste collapses extra blank lines.
4. No `git push`. No `git reset --hard`. No files outside this repository. Commit every green slice locally on `feat/billion-dollar-upgrade`.
5. Do not `.skip`, `.only`, delete, or weaken existing tests to force green.
6. When a phase starts, copy only that phase’s slices into `docs/REFACTOR_PROGRESS.md` as `[-]`; mark `[x]` only after its tests pass. Do not park all future phases there as open slices.
7. Bug fixes ship with a failing regression test first where feasible. If a faithful regression test is impractical, document why and add the closest contract/integration test.
8. Tests use temporary fixtures/roots only. Never inspect, copy, or print real user vault contents.
9. Preserve backward compatibility for existing vaults unless a phase explicitly includes a migration with backup/rollback proof.
10. Every slice ends with: targeted tests → `npm run lint` → slice commit. Every phase ends with the phase gate in §12.

### Global verification commands

```powershell
npm run lint
$env:GOOGLE_GEMINI_BASE_URL="https://generativelanguage.googleapis.com"; npx vitest run
npm run test:coverage
npx playwright test
cargo test --manifest-path crates/vault-core/Cargo.toml --locked
npm run bench
npm audit --omit=dev --audit-level=high
docker compose --env-file .env.example config
npm run build
npm run check:dist
```

`npm run desktop:win` is a phase/release gate, not an every-slice command.

### Slice naming

Use the phase/task IDs below in commit messages, e.g.:

```text
fix(editor): isolate undo history per tab
fix(security): require settings key in hosted mode
ci: build vault-core before test and package
```

---

## 1. Phase map and sequencing

| Phase | Theme | Depends on | Rough solo estimate |
|---|---|---|---:|
| 0 | Freeze dirty tree; reproducible baseline | — | 1–2 days |
| 1 | CI/build/release trust | 0 | 2–3 days |
| 2 | Dependency security updates | 0, 1 | 2–4 days |
| 3 | Editor data-integrity fixes | 0 | 3–5 days |
| 4 | Editor functionality, UX, perf, a11y | 3 | 5–8 days |
| 5 | Auth/startup security quick wins | 0 | 3–4 days |
| 6 | Storage integrity and lifecycle re-auth | 0, 5 | 4–6 days |
| 7 | AI egress/privacy correctness | 0 | 4–6 days |
| 8 | Backend robustness and path containment | 0, 7 for provider overlap | 5–8 days |
| 9 | Bundle/Docker/release hygiene | 1, 2 | 2–3 days |
| 10 | Documentation truth pass | 3–9 findings known | 2–4 days |
| 11 | Final proof / release candidate | 0–10 | 2–3 days |

Total planning range: **35–56 solo working days**, excluding signing procurement, pentest scheduling, and CI queue time. Estimates are order-of-magnitude only.

Parallelization guidance:

- Phase 1 and Phase 5 can proceed in parallel after Phase 0.
- Phase 3 owns editor files; Phase 4 must not start until Phase 3 history/save behavior is stable.
- Phase 6 (`store.ts`) and Phase 7 (`providers.ts`/`vault.ts`) touch adjacent contracts; sequence storage schema decisions before AI indexing changes.
- Phase 8 folder/document parsing is independent of Phase 4 except shared test fixtures.
- Phase 10 can draft throughout, but final wording lands after code fixes.

---

## 2. Phase 0 — Freeze the dirty tree and establish a trustworthy baseline

**Goal:** HEAD alone builds, tests, and packages the same app that was manually verified.

### 0.1 Inventory and slice the dirty tree

Files/areas to slice atomically:

- [ ] Milestone 1 AI/egress/logging/sanitize changes + tests.
- [ ] Milestone 2 wikilinks/surface/omnibar/export/editor changes + tests.
- [ ] Milestone 3 secret verification (`server/verifySecret.ts`, `shared/secretVerify.ts`), vault references, CLI pipe status + tests.
- [ ] `Dockerfile` Node 24/native-validated changes.
- [ ] Remaining small fixes (`electron-main.cjs`, `preload.cjs`, `bin/indexarc.mjs`) each with their tests/callers.

For every untracked source file, commit it in the same slice as its importers:

- `server/htmlText.ts` with `server/routes/ai.ts` and `server/services/ask.ts`.
- `server/verifySecret.ts` with `server/routes/entries.ts`.
- `shared/secretVerify.ts` with `src/components/EntryCard.tsx`.

Acceptance:

- [ ] `git status --short` shows only intentionally deferred work, with a written reason per remaining path.
- [ ] No tracked file imports an untracked file.
- [ ] `git diff --check` clean except known CRLF warnings.

### 0.2 Clean-tree proof

- [ ] Create a fresh `git worktree`/clone at new HEAD in a temp directory inside the repo parent temp area approved for tests.
- [ ] Run `npm ci`, `npm run build:native`, `npm run build`, `npm run check:dist`, targeted smoke tests.
- [ ] Record exact commands/results in `docs/RELEASE_VERIFICATION_REPORT.md` only after Phase 11; during Phase 0 keep notes in slice commits.

Acceptance:

- [ ] Clean tree builds without relying on pre-existing `native/vault-core.node`.
- [ ] Built `dist/vault-core.node` hash matches manifest.

### 0.3 Remove ambient test-env pollution

Problem: developer shell currently exports `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8787`, which makes `server/egress.test.ts` fail unless overridden.

Tasks:

- [ ] In `vitest.setup.ts` or egress test setup, explicitly set/sanitize `GOOGLE_GEMINI_BASE_URL` for the fake-fetch harness.
- [ ] Add a guard test or setup assertion that SDK base URL seen by tests is the fake official host.

Acceptance:

- [ ] `npx vitest run server/egress.test.ts` passes in a shell where `GOOGLE_GEMINI_BASE_URL` points at loopback.
- [ ] No production behavior changes.

### 0.4 Baseline artifacts

Capture before fixes, store summaries in commit messages or Phase 11 report draft:

- [ ] `npm audit --json` and `--omit=dev` summaries.
- [ ] Coverage summary totals.
- [ ] Largest bundle assets and gzip sizes.
- [ ] Largest source files.
- [ ] Route inventory count from `server/route-matrix.test.ts`.

**Phase 0 gate:** clean tree builds; lint passes; full Vitest passes without manual env override; dirty-risk paths are committed or explicitly deferred with reasons.

---

## 3. Phase 1 — CI, native build, and release trust

**Goal:** a fresh GitHub checkout can test and package without a pre-existing native addon.

### 1.1 Build `vault-core` in every CI job that needs it

Files:

- `.github/workflows/ci.yml`
- `package.json`
- `scripts/build-native.mjs`
- `scripts/copy-vault-core.cjs`

Tasks:

- [ ] Add Rust toolchain setup + `node scripts/build-native.mjs` before test/build in verify, e2e, and installer-preservation jobs.
- [ ] Add `cargo test --locked` as its own CI job/step.
- [ ] Add `--locked` to `cargo build --release` in `scripts/build-native.mjs`.
- [ ] Add `rust-toolchain.toml` pin.
- [ ] Make `desktop:win`, `desktop:mac`, and `desktop:linux` depend on a fresh native build or fail when `crates/vault-core` is newer than `native/vault-core.node`.

Acceptance:

- [ ] Simulated fresh checkout (no `native/*.node`) passes CI verify job.
- [ ] `server/vaultNative.test.ts` passes in CI.
- [ ] Installer-preservation job reaches install test.

### 1.2 Dependabot and pinning

Files:

- `.github/dependabot.yml`
- `.github/workflows/desktop-builds.yml`
- `Dockerfile`
- `docker-compose.yml`

Tasks:

- [ ] Add `cargo` ecosystem for `crates/vault-core`.
- [ ] Add `docker` ecosystem for `Dockerfile`.
- [ ] Pin `@cyclonedx/cyclonedx-npm` as a locked devDependency; remove `npx --yes` latest execution from release path.
- [ ] Pin `cloudflare/cloudflared` by digest or explicit version.
- [ ] Pin Node Docker image by digest.
- [ ] Add `timeout-minutes` and PR `concurrency` cancel-in-progress to workflows.
- [ ] Add `feat/billion-dollar-upgrade` push/PR triggers only if the owner wants branch CI before opening a PR; keep `main` release gates unchanged otherwise.

Acceptance:

- [ ] No `latest`/`npx --yes` unpinned execution remains in release paths.
- [ ] Dependabot covers npm, GitHub Actions, Cargo, Docker.

### 1.3 Packaged-app smoke coverage

Files:

- `e2e/*.spec.ts`
- `playwright.config.ts`
- `package.json` (`test:e2e`)

Tasks:

- [ ] Add one packaged-app smoke test: launch installed/unpacked packaged build, assert dist integrity passes, window loads, unlock screen renders.
- [ ] Make `test:e2e` build first or assert `dist/` freshness against source mtimes/manifest.
- [ ] Upload traces on flaky-pass as well as final failure.
- [ ] Keep retries, but report retry count in CI summary.

Acceptance:

- [ ] Packaged-only regressions in ASAR unpacking, manifest location, fuses, or updater config fail CI.
- [ ] Stale `dist/` cannot be silently tested.

### 1.4 Coverage and lint scope

Files:

- `vitest.config.ts`
- `package.json`
- `tsconfig.json`
- `tsconfig.electron.json`

Tasks:

- [ ] Add `shared/**/*.ts` and `shared/**/*.cjs` to coverage include with an initial floor at or just below measured level.
- [ ] Add report-only coverage for `src/**` and `electron-main.cjs` before gating them.
- [ ] Extend typecheck to `e2e/`, `scripts/`, `bin/`, `playwright.config.ts`.
- [ ] Extend Electron tsconfig to all shipped `shared/*.cjs`, or enable `checkJs` file-by-file with a burn-down list.
- [ ] Consider `noUnusedLocals` only after current warnings are burned down; do not mass-delete unrelated code.

Acceptance:

- [ ] `npm run lint` covers shipped JS/CJS surfaces it claims to cover.
- [ ] Coverage gate fails if `shared/postject`/`verify-dist`/`updater` regress below floor.

**Phase 1 gate:** fresh-checkout CI equivalent passes: lint, coverage tests, cargo tests, e2e build, installer preservation. `desktop:win` from clean tree succeeds.

---

## 4. Phase 2 — Dependency security updates

**Goal:** production audit high/critical = 0, or any remainder has a written accepted-risk note with owner and expiry. No blind major upgrades.

### 2.1 DOMPurify

Current: `dompurify@3.4.17` (`package.json:58`), high advisories fixed in newer 3.x.

Files:

- `package.json` / `package-lock.json`
- `src/sanitize.ts`
- `src/documents/DocumentApp.tsx`

Tasks:

- [ ] Update DOMPurify within semver to patched 3.x.
- [ ] Keep sanitizer config explicit: do not enable `SAFE_FOR_TEMPLATES`.
- [ ] Add/extend sanitizer regression fixtures for notes, docx HTML, archive/revision previews.
- [ ] Grep audit for direct `DOMPurify.sanitize` outside `src/sanitize.ts`; route DocumentApp through shared helper if feasible.

Acceptance:

- [ ] `npm ls dompurify` shows patched version.
- [ ] Sanitizer tests pass; no new `dangerouslySetInnerHTML` sinks.

### 2.2 electron-updater / builder-util-runtime

Current: `electron-updater@6.6.2`; high redirect credential-leak chain.

Files:

- `package.json` / lockfile
- `shared/updater.cjs`
- `scripts/release-scripts.test.ts`

Tasks:

- [ ] Update to patched compatible version; verify `builder-util-runtime` resolved version is outside vulnerable range.
- [ ] Re-run updater policy tests: unsigned cannot install, downgrade blocked, prerelease blocked.
- [ ] Confirm no custom auth headers are configured for public GitHub releases.

Acceptance:

- [ ] Production audit no longer lists `electron-updater`/`builder-util-runtime` high.
- [ ] Updater tests pass.

### 2.3 ExcelJS chain

Current: `exceljs@4.4.0`; high `unzipper` Zip Slip plus moderate `archiver`/`glob`/`uuid` chain. Audit suggests a major ExcelJS line; treat as investigation, not automatic upgrade.

Files:

- `server/services/docParse.ts`
- `server/services/folderScan.ts`
- `electron-main.cjs` (Files window XLSX path; Phase 8 moves it out of main)
- `e2e/files-window.spec.ts`

Tasks:

- [ ] Determine whether vulnerable `unzipper` write-to-disk APIs are reachable. Current app loads workbooks from buffers; document reachability.
- [ ] Try least-breaking patched resolution: lockfile update, npm overrides for transitive packages only if API-compatible.
- [ ] If no patched compatible ExcelJS path exists, spike replacement XLSX reader behind existing `parseDocument` interface using zip-budget streaming reader; keep worker isolation from Phase 8.
- [ ] Keep fixtures: valid XLSX, zip-bomb declared-size lie, path-traversal entry names, huge sheet.

Acceptance:

- [ ] Production audit high count reduced or ExcelJS remainder has written reachability analysis + expiry.
- [ ] XLSX extraction tests pass in worker and Files-window paths.

### 2.4 Milkdown/KaTeX lows and dev highs

Current full audit includes `cross-spawn` critical (dev), `tar` high, `ws` high, Milkdown/KaTeX lows via `@milkdown/crepe@7.23.0`.

Tasks:

- [ ] Update lockfile-only where patch/minor updates exist.
- [ ] For Milkdown, evaluate patched release vs pinned older line; do not downgrade blindly from audit “fixAvailable” major hints.
- [ ] Re-run MarkdownEditor and DocumentApp tests/manual smoke.

Acceptance:

- [ ] Full audit critical = 0.
- [ ] Remaining highs are production-addressed or explicitly accepted with expiry.

### 2.5 Build-time/high-risk tooling

Tasks:

- [ ] Evaluate `postject@1.0.0-alpha.6` replacement/pin justification in `scripts/build-cli-sea.mjs`.
- [ ] Add `engines.node` and `.nvmrc` aligned to Node 24.
- [ ] Pin esbuild `--target` in build scripts.
- [ ] Document `@napi-rs/canvas` exact pin rationale or move to maintained range with tests.

**Phase 2 gate:** `npm audit --omit=dev --audit-level=high` exits 0. Full audit critical = 0. Full Vitest + desktop build still pass.

---

## 5. Phase 3 — Editor data-integrity fixes

**Goal:** no editor operation can silently move text between notes or discard user typing. Ship each item as its own slice with regression tests.

### 3.1 Per-tab undo isolation

Files:

- `src/components/scratchpad/useScratchEditor.ts`
- `src/components/scratchpad/useEditorCommands.ts`
- `src/components/ScratchpadTab.tsx`

Tasks:

- [ ] Add failing component/integration test: type in A, switch to B, Ctrl+Z/toolbar undo must not resurrect A into B.
- [ ] Choose implementation:
  - Preferred: dispatch tab-switch/external `setContent` with `addToHistory:false` and reset ProseMirror history plugin state; or
  - Recreate editor per tab if history plugin reset API is unreliable.
- [ ] Remove/replace false `historyRef` comment.
- [ ] Verify undo/redo still works within a tab, including paste sealed as one step.

Acceptance:

- [ ] Regression test passes.
- [ ] Manual Electron smoke: A→B undo, B edits undo, redo behavior.

### 3.2 Clear-restore routing

Files:

- `src/components/ScratchpadTab.tsx` (`handleRestoreCleared`, `setContent`)

Tasks:

- [ ] Add failing test: clear A, switch to B, Restore must not overwrite B editor.
- [ ] Route restore through `setContent(clearedAlert.tabId, html)`.
- [ ] If tab is not active, switch to it first or update state only; never set current editor DOM directly.

Acceptance:

- [ ] Wrong-tab restore test passes.
- [ ] Restore while same tab active still works and clears alert.

### 3.3 Initial-load merge preservation

Files:

- `src/components/scratchpad/useScratchpadSync.ts`
- `src/lib/mergeLoadedTabs.ts`
- `src/scratchpadSaveQueue.ts`

Tasks:

- [ ] Add failing tests for:
  - typing in existing cached tab during locked/slow load,
  - creating a new local tab during load,
  - user-selected active tab not equal to `serverTabs[0]`.
- [ ] Preserve dirty local content/new tabs until first sync completes.
- [ ] Do not force active tab to `serverTabs[0]` when user has already selected/created a tab.
- [ ] Ensure legacy localStorage migration still drops legacy copy only after server owns data.

Acceptance:

- [ ] Load-merge tests pass for dirty content, dirty title, new tab, active-tab preservation.
- [ ] Locked-startup manual smoke: type while locked/retrying, unlock/load, text remains.

### 3.4 Stale AI overwrite guards

Files:

- `src/components/scratchpad/useNoteActions.ts`
- `src/components/ScratchpadTab.tsx` (`setContent` routing)

Tasks:

- [ ] For proofread/rewrite: capture original + tab id.
- [ ] Before applying response, compare current `contentRef[tabId]` with original.
- [ ] If changed, abort apply and show non-destructive status (“Note changed while AI was running — result not applied”).
- [ ] Keep Before snapshot/rephrase-undo behavior for unchanged applies.

Acceptance:

- [ ] Unit/component test with delayed fetch mock + interim edit.
- [ ] Changed-note response does not call `setContent`.

### 3.5 Save-queue failure merge

Files:

- `src/scratchpadSaveQueue.ts`

Tasks:

- [ ] Add failing test: flush in flight, enqueue newer snapshot, flush fails → newer pending must survive.
- [ ] On failure, merge keep-newest per tab instead of blind `pending = save`.

Acceptance:

- [ ] Queue test passes.
- [ ] Exit-flush still drains latest snapshot.

### 3.6 Tab-action race cleanup

Files:

- `src/components/scratchpad/useTabActions.ts`

Tasks:

- [ ] Fix `closeTab` empty-notebook check using post-await functional state, not captured `tabs`.
- [ ] Add test: tab created during awaited DELETE is not wiped.

**Phase 3 gate:** new regression tests pass; full Vitest passes; Playwright Electron multi-tab smoke passes; manual two-note undo/clear/load scenarios pass.

---

## 6. Phase 4 — Editor functionality, UX, performance, accessibility

### 4.1 Ghost predictions: wire or remove

Recommended default: **wire it**, because hook/server path already exists.

Files:

- `src/components/scratchpad/usePredictions.ts`
- `src/components/ScratchpadTab.tsx`
- `src/components/scratchpad/EditorPanel.tsx`

Tasks:

- [ ] Trigger debounced autocomplete from editor update after transaction settles.
- [ ] Preserve cancellation on typing/selection/blur/tab switch/protected note.
- [ ] Avoid trigger loop after accepting a completion (accept paths may intentionally chain one follow-up request).
- [ ] Render ghost at caret (`caretPos`) or keep badge only if inline placement is deferred with documented limitation.
- [ ] Add component test: typing invokes `/api/autocomplete` once after debounce; rapid typing aborts stale.

Acceptance:

- [ ] Typing in an unprotected note can produce a ghost without prior ghost acceptance.
- [ ] Protected notes never trigger.

Alternative accepted outcome: remove toggle/feature and all dead wiring in one slice.

### 4.2 Spellcheck menu and stale ranges

Files:

- `src/components/scratchpad/useSpellcheck.ts`
- `src/components/scratchpad/EditorPanel.tsx`
- `src/components/scratchpad/CursorMenu.tsx` (or current menu component)

Tasks:

- [ ] Capture ProseMirror `from`/`to` + expected word at right-click via `getWordAtPoint` mapping.
- [ ] Verify `doc.textBetween(from,to)` still equals expected word before applying suggestion.
- [ ] Close menu on editor input, selection change, scroll, blur, resize.
- [ ] Keep live-glyph underline measurement from `30fb29b`.

Acceptance:

- [ ] Stale-range test: type after right-click, apply does not replace wrong span.
- [ ] English/Arabic live geometry spot-check remains exact.

### 4.3 Paste sanitization

Files:

- `src/components/scratchpad/useScratchEditor.ts`
- `src/lib/noteHtml.ts`
- `src/lib/copyBlocks.ts`

Tasks:

- [ ] Sanitize rich paste HTML with storage sanitizer before any `innerHTML` sink, or parse with inert `DOMParser` and feed `parseSlice` from that document.
- [ ] Preserve formatting allowed by schema; strip scripts/handlers/iframes/javascript URLs before DOM insertion.
- [ ] Add hostile paste fixture test (`<img onerror>`, `<svg onload>`, `javascript:` href).

Acceptance:

- [ ] Hostile fixture inserts inert text/schema nodes only.
- [ ] Normal rich paste formatting still works.

### 4.4 Wikilink popup and code blocks

Files:

- `src/components/scratchpad/useScratchEditor.ts`
- `src/index.css`
- `src/components/surface/codeBlockView.ts`

Tasks:

- [ ] Add `.wikilink-suggestion-popup` CSS: surface, border, radius, max-height, overflow.
- [ ] Clamp/flip popup position to viewport; close on scroll/blur/destroy.
- [ ] CodeMirror code blocks: add history/keymap or delegate keys consistently; preserve CM selection on PM external update.
- [ ] Vault pill: preserve focus or make widget keyboard activation stable across doc changes; do not embed position in widget key if it forces remount on each edit.

Acceptance:

- [ ] Popup usable at editor bottom/right edges.
- [ ] Code block Ctrl+Z/Tab/caret behavior documented and tested.

### 4.5 Remote token prompt UX

Files:

- `src/apiAuth.ts`
- `src/apiAuth.test.ts`
- new remote-token dialog component if needed

Tasks:

- [ ] Prompt-once latch per session after cancel.
- [ ] Dedupe concurrent `loadApiToken(true)` force refreshes.
- [ ] Replace `window.prompt` with masked dialog + error state (“token rejected”), or keep prompt only as fallback behind latch.
- [ ] Add explicit “Disconnect remote token” UI affordance calling `clearApiToken()` where appropriate.

Acceptance:

- [ ] Cancel does not re-prompt on subsequent fetches in same session.
- [ ] Wrong token shows one error state, not modal loop.
- [ ] Token remains memory-only; never localStorage/URL.

### 4.6 Render/performance chain

Files:

- `src/components/ScratchpadTab.tsx`
- `src/components/scratchpad/EditorPanel.tsx`
- `src/components/surface/BacklinksPanel.tsx`
- `src/components/scratchpad/useScratchEditor.ts`
- `src/components/scratchpad/useScrollAffordances.ts`
- `src/components/scratchpad/domText.ts`

Tasks:

- [ ] Stabilize EditorPanel props/store slices; memoize expensive subtrees.
- [ ] Cache plain-text conversion per content hash/length.
- [ ] Debounce/index backlinks computation; avoid full-vault regex scan per keystroke.
- [ ] Cache BIDI plain-text/dir computation.
- [ ] Reuse one `Intl.Segmenter` instance where safe.
- [ ] Hide spell overlay during scroll or move overlay into scroll content; choose one and test.

Acceptance:

- [ ] Typing in 100KB note has no obvious jank in manual Electron smoke.
- [ ] Bench remains green.

### 4.7 Accessibility and i18n polish

Files:

- `src/components/scratchpad/NoteTabStrip.tsx`
- `src/components/scratchpad/FormattingToolbar.tsx`
- `src/components/scratchpad/EditorPanel.tsx`
- `src/components/CursorMenu.tsx` / spell menu components
- `src/components/ScratchpadTab.tsx`
- `src/utils/i18n.ts`

Tasks:

- [ ] Note tabs: button semantics or `role=tablist/tab`, `tabIndex`, Enter/Space activation; keyboard reorder alternative.
- [ ] Icon-only buttons: `aria-label` (title alone insufficient).
- [ ] Spell/slash menus: `menuitem` roles, Escape close, focus return, arrow-key navigation where pattern requires.
- [ ] Cleared-restore toast: `role="alert"`/status and labeled dismiss button.
- [ ] Replace hardcoded English statuses with i18n keys (vault copy, markdown export, backlinks, code language placeholder).
- [ ] Fix status timer races (clear/own timer per message).
- [ ] Placeholder reads current settings or remounts on language change.

Acceptance:

- [ ] Keyboard-only smoke: switch tabs, open spell menu, escape, slash menu, restore toast.
- [ ] No new hardcoded user-facing English in touched strings.

**Phase 4 gate:** full Vitest + Playwright pass; manual Electron smoke for ghost text, spell menu, paste hostile fixture, wikilink popup at edges, remote prompt cancel once.

---

## 7. Phase 5 — Auth and startup security quick wins

### 5.1 Standalone bootstrap token handout

Files:

- `server/auth.ts`
- `package.json` (`start`)
- `server/auth*.test.ts` / route tests

Tasks:

- [ ] Require explicit development mode (`NODE_ENV === "development"`) or `INDEXARC_ALLOW_BOOTSTRAP=1` for `/api/auth/bootstrap`.
- [ ] Set `NODE_ENV=production` in `start` script.
- [ ] Keep loopback + `Sec-Fetch-Site` checks.
- [ ] Add tests: unset NODE_ENV standalone bootstrap → 404; explicit bootstrap → loopback only.

Acceptance:

- [ ] `npm start` does not hand out token via bootstrap.
- [ ] Dev workflow still works with explicit dev mode.

### 5.2 Hosted settings-key enforcement

Files:

- `server/hosted.ts`
- `server.ts`
- `server/hosted.test.ts`
- `docker-compose.yml`
- `.env.example`
- `README.md`

Tasks:

- [ ] In `validateHostedStartup`, require a valid canonical base64 32-byte settings key from env or file.
- [ ] Validate env-provided key too (currently file loader skips when env present).
- [ ] Fail closed with clear variable name, never key material.
- [ ] Fix Compose so file alternative works without dummy env var: use Compose interpolation with default/empty and document secret mount, while server still fails closed if neither is valid.
- [ ] Pass through `TRUSTED_PROXY_IPS` in Compose (also Phase 9).

Acceptance:

- [ ] Hosted startup tests: missing key fails; malformed env fails; valid file passes; valid env passes.
- [ ] Direct `HOSTED=1 node dist/server.cjs` cannot silently fall back to plaintext settings keys.

### 5.3 KDF semaphore and import ceilings

Files:

- `server/store.ts` (`verifyMasterPassword`, key-op queue)
- `server/crypto.ts`
- `server/porting.ts`

Tasks:

- [ ] Route `verifyMasterPassword` through same serialized/semaphore path as unlock/setup/remove, max 1–2 concurrent derivations.
- [ ] Add import-specific KDF ceilings near current write params for `.iaexport` preview/import.
- [ ]Keep vault envelope bounds for legitimate legacy vaults; document any tightening migration impact.

Acceptance:

- [ ] Concurrent verify calls do not run unlimited Argon2id.
- [ ] Crafted high-parameter import envelope fails fast with clear error.

### 5.4 CLI capture scope decision

Recommended default: **CLI tokens read-only again; capture requires pairing token/Electron shortcut.**

Files:

- `server/auth.ts`
- `server/routes/cli.ts`
- `bin/indexarc.mjs`
- CLI tests/docs

Tasks:

- [ ] Remove `/cli/capture` from CLI-token paths, or explicitly document/approve write scope in design + SECURITY.
- [ ] Update `indexarc capture` flow to use pairing token/pipe path that already supplies correct auth, or return clear “capture requires desktop session” error.
- [ ] Add auth-matrix test.

Acceptance:

- [ ] CLI token cannot create entries, or docs/route-matrix explicitly classify capture as write with rationale.

### 5.5 Secret verification consent/audit

Files:

- `server/routes/entries.ts`
- `server/ai/providers.ts` (reuse consent helper if appropriate)
- `server/verifySecret.test.ts`

Tasks:

- [ ] Gate verification on `ai_cloud_consent` or explicit per-action confirmation stored in request.
- [ ] Audit log: entry id + provider kind + valid/status only; never secret.
- [ ] Keep no `recordFailure`/`recordSuccess` contamination of master-password throttle; keep scoped throttle.

Acceptance:

- [ ] Consent-off verification returns clear blocked state without network call.
- [ ] Audit trail exists without secret material.

### 5.6 Locked `/api/ollama/warm` and pull guards

Files:

- `server/app.ts` protected paths
- `server/routes/ai.ts`
- `server/ai/adapters/ollama.ts`
- `server/route-matrix.test.ts`

Tasks:

- [ ] Add warm to locked protection like ensure.
- [ ] Single-flight model pulls; validate model-name shape; cap pull concurrency/time.

Acceptance:

- [ ] Locked warm → 423.
- [ ] Concurrent pull requests do not spawn parallel downloads.

### 5.7 IPC quit-handshake senderFrame checks

Files:

- `electron-main.cjs`
- `shared/ipc-trust.cjs`

Tasks:

- [ ] Use `isTrustedSender` for `flush-complete` and `docs-flush-complete`, not sender-only checks.
- [ ] Add unit tests for subframe rejection.

Acceptance:

- [ ] Subframe cannot end flush early.

### 5.8 File modes

Files:

- `server/store.ts` (`atomicWrite`, manifest key, directory creation)

Tasks:

- [ ] Create temp files with `0o600` where supported; directories `0o700` for vault/config sensitive dirs on POSIX.
- [ ] Write manifest key with `0o600`.
- [ ] Preserve Windows behavior (ACLs) without breaking writes.

Acceptance:

- [ ] POSIX mode tests or documented platform guard.
- [ ] Existing vaults still readable/writable.

### 5.9 Cloudflare JWKS refresh damping

Files:

- `server/cloudflareAccess.ts`

Tasks:

- [ ] Single-flight JWKS refresh.
- [ ] Minimum forced-refresh interval (e.g. 60s) + brief negative cache for unknown kids, while preserving rotation recovery within interval.

Acceptance:

- [ ] Unknown-kid spam test shows bounded outbound fetches.
- [ ] Rotation test still passes after interval/forced legitimate refresh path.

**Phase 5 gate:** auth/hosted/settings/import/CLI/Ollama tests pass; route-matrix updated; manual hosted-config failure smoke shows clear startup errors.

---

## 8. Phase 6 — Storage integrity and lifecycle re-authentication

### 6.1 Refuse plaintext substitution under encrypted vaults

Files:

- `server/store.ts` (`openRow`, `readProtectedJson`, unlock reseal)
- `server/db/recordDb.ts` (rowsum)
- storage/security tests

Tasks:

- [ ] In `openRow`, if encryption is expected/header encrypted/key present, tag-less rows must throw/quarantine, not parse as plaintext.
- [ ] In `readProtectedJson`, plaintext file under encrypted vault must fail closed (preserve copy + clear error), not return raw.
- [ ] Keep explicit unencrypted-vault path working.
- [ ] Count tag-null rows as rowsum mismatch; include `vault.db` in integrity story or document rowsum equivalence.
- [ ] Add tests:
  - encrypted DB + injected plaintext row → refused/warning, not served/resealed silently;
  - encrypted notes file replaced with plaintext JSON → refused/preserved;
  - legitimate unencrypted vault still opens.

Acceptance:

- [ ] Substitution fixtures fail closed.
- [ ] Existing encrypted/unencrypted vault fixtures still open.

### 6.2 Emergency restore re-authentication

Files:

- `server/routes/misc.ts`
- `server/store.ts` (`restoreEmergencySnapshot`, `applyEmergencySnapshot`)
- settings/emergency UI

Tasks:

- [ ] Require throttled master-password verification for restore when current vault is encrypted.
- [ ] Refuse plaintext-snapshot restore in `HOSTED=1`.
- [ ] Keep locked plaintext block; add unlocked-session password requirement.
- [ ] Audit restore with snapshot name only.

Acceptance:

- [ ] Token-only restore attempt fails without password.
- [ ] Correct password restores; wrong password throttled/audited.

### 6.3 Recovery removal re-authentication

Files:

- `server/routes/vault.ts`
- recovery tests

Tasks:

- [ ] Require throttled `verifyMasterPassword` for `/api/vault/recovery/remove`,App parity with creation.
- [ ] Record failure/success in throttle/audit without master-password oracle side effects beyond intended gate.

Acceptance:

- [ ] Unlocked token alone cannot delete recovery key.
- [ ] Wrong password → 401 + throttle; correct → removed + audited.

### 6.4 Rollback hardening follow-up design

Not a silent schema change. Produce ADR before coding:

- Whole-vault rollback/rev binding to header.
- File-envelope swapping protections beyond file-role AAD.
- Row deletion/insertion detection completeness.

Acceptance for this phase: ADR accepted/rejected with migration plan; no half-schema change.

**Phase 6 gate:** storage/security test suites pass; crafted plaintext substitution fixtures fail closed; legitimate encrypted + unencrypted fixtures open; backup/restore smoke passes.

---

## 9. Phase 7 — AI egress and privacy correctness

### 7.1 Effective embedding provider locality

Files:

- `server/services/vault.ts`
- `server/ai/providers.ts`
- `server/services/ask.ts`
- `server/egress.test.ts`

Tasks:

- [ ] Add helper to resolve effective embed provider using same precedence as `embedText`.
- [ ] Compute `indexTextFor(..., cloudSafe)` from effective embed provider locality, not LLM provider.
- [ ] Apply same rule to Ask query embedding: never send entry secret values to cloud embed; be explicit about user query text.
- [ ] Add matrix tests:
  - local LLM + cloud embed + consent ON → metadata only outbound;
  - cloud LLM + local embed + consent ON → metadata only outbound (existing);
  - consent OFF → no cloud embed;
  - pinned unavailable embed → no fallback egress.

Acceptance:

- [ ] Regression test for local-LLM/cloud-embed proves value/raw/notes absent from outbound bodies.
- [ ] Existing egress suite passes.

### 7.2 `analyzePaste` minimization

Files:

- `server/ai/providers.ts`
- `server/ai/heuristics.ts`
- consent UI text in Settings

Tasks:

- [ ] Broaden local-only triggers for prose passwords, credential-adjacent patterns, high-entropy tokens, split/base64-like secrets.
- [ ] Consider sending cloud only redacted/minimized excerpt when detection is uncertain.
- [ ] Document residual risk in consent copy: heuristic detection is defense-in-depth, not proof.

Acceptance:

- [ ] Novel-format secret fixtures stay local or are redacted before cloud call.
- [ ] Normal note/command classification still works with consent ON.

### 7.3 Provider fetch hardening

Files:

- `server/ai/adapters/net.ts`
- `server/ai/adapters/anthropic.ts`
- `server/ai/adapters/ollama.ts`
- `server/ai/adapters/openaiCompatible.ts`
- `server/ai/adapters/gemini.ts`
- `server/validate.ts`
- `server/routes/settings.ts`

Tasks:

- [ ] Add `redirect: "error"` to hand-written fetches; configure Gemini SDK fetch/client to not follow redirects if supported, otherwise document SDK residual and wrap transport.
- [ ] Require HTTPS for non-loopback configurable endpoints; allow HTTP only loopback or explicit hosted configured internal endpoint.
- [ ] Reject userinfo in base URLs.
- [ ] Block link-local/metadata destinations for configurable bases.
- [ ] Add byte-capped response readers (success + error), provider-appropriate caps.
- [ ] Fix `localComplete` missing try/catch and auth consistency.
- [ ] Log provider status/code only at adapter sites; rely on central redaction as backstop, not primary defense.

Acceptance:

- [ ] Redirect fixture errors without following.
- [ ] Oversized-body fixture aborts at cap.
- [ ] Metadata/link-local configured endpoint rejected in hosted and non-hosted settings saves.

### 7.4 Protected-note AI guard strengthening

Files:

- `server/routes/ai.ts`
- `server/services/ask.ts`

Tasks:

- [ ] Add token-shingle/Jaccard overlap between request text and protected tabs.
- [ ] Treat short text conservatively when protected tabs exist and provider is cloud.
- [ ] Keep fail-closed locked behavior and tab-id path.
- [ ] Document residual: client-text guard cannot be adversarially proof.

Acceptance:

- [ ] Mutated/short protected excerpt fixtures blocked for cloud providers.
- [ ] Normal unprotected text still passes.

### 7.5 LanguageTool deadline and locked policy

Files:

- `server/routes/spellcheck.ts`
- `shared/spellcheck.cjs`
- `shared/languagetool.cjs`
- `server/app.ts` protected paths

Tasks:

- [ ] Add per-request overall deadline (~10s) for spellcheck-words.
- [ ] Batch LanguageTool check or bounded concurrency; avoid sequential per-word 10s waits.
- [ ] Decide and enforce locked-state policy explicitly in route matrix.
- [ ] Cap response accumulation in LT client.

Acceptance:

- [ ] Slow LT fixture completes/fails within deadline.
- [ ] Route-matrix policy matches implementation.

**Phase 7 gate:** egress matrix tests pass; no outbound test body contains secret values where cloudSafe=false; provider fetch hardening tests pass.

---

## 10. Phase 8 — Backend robustness and path containment

### 8.1 Document parsing fail-closed and bounded output

Files:

- `server/services/docParse.ts`
- `server/services/folderScan.ts`
- `server/services/parseWorker.ts` (worker entrypoint)

Tasks:

- [ ] In production/hosted, require bundled worker; in-process fallback only for explicit dev/test.
- [ ] Cap extracted text returned from worker and parent (e.g. 5MB) with truncation reason.
- [ ] Verify actual inflated bytes with streaming count; do not trust central-directory declared sizes alone.
- [ ] Keep ZIP budgets: 5MB compressed input, 64MB declared uncompressed, 5,000 entries, no ZIP64.

Acceptance:

- [ ] Lying central-directory fixture rejected/aborted at actual cap.
- [ ] Worker OOM/timeout terminates and scan continues.

### 8.2 Move Files-window parsing out of Electron main

Files:

- `electron-main.cjs`
- `server/services/docParse.ts`
- `shared/ipc-trust.cjs` / utility process channel

Tasks:

- [ ] Route DOCX/XLSX parsing through existing worker/utility path with timeout.
- [ ] Pre-check file size via `stat` before reading whole file.
- [ ] Return extracted text only; sanitized HTML display remains renderer-side with shared sanitizer.

Acceptance:

- [ ] Crafted large/pathological DOCX/XLSX does not hang main process beyond deadline.
- [ ] Files-window e2e still passes.

### 8.3 Folder walk symlink/junction containment

Files:

- `server/services/folderScan.ts`
- `server/services/folderWatcher.ts`
- `server/hygiene.ts`

Tasks:

- [ ] Skip `isSymbolicLink()` entries explicitly.
- [ ] Realpath-verify every subdirectory remains inside real scan root before recursing.
- [ ] For file reads, open handle → `fstat` → capped read from same handle; recheck realpath where platform allows.
- [ ] Add Windows junction fixtures (skip gracefully if platform cannot create them in CI).

Acceptance:

- [ ] Junction escape fixture outside root is not scanned.
- [ ] Normal nested folders still scan.

### 8.4 Hosted usages scan-root enforcement

Files:

- `server/routes/entries.ts`
- `server/hygiene.ts`
- `server/hosted.ts`

Tasks:

- [ ] In hosted mode, realpath-assert every `findUsages` root inside `INDEXARC_SCAN_ROOT`.
- [ ] Drop out-of-root watched/source roots with truncated/filtered response semantics documented.
- [ ] Make usages scan async or chunked with deadline yielding; avoid 10s synchronous block.

Acceptance:

- [ ] Hosted test: `source_file` outside root does not leak paths/line numbers.
- [ ] Local mode usages still work.

### 8.5 Long-operation lock/deadline/single-flight

Files:

- `server/services/ask.ts`
- `server/services/folderScan.ts`
- `server/routes/folders.ts`
- `server/routes/ai.ts`

Tasks:

- [ ] Recheck `store.isLocked()` before provider calls and before responding in ask/scan/apply.
- [ ] Add scan single-flight and overall deadline.
- [ ] Make folder apply idempotent per candidate `temp_id`; persist progress so retry does not duplicate saved entries.
- [ ] Clamp Ask `limit` (1–100) in route and service; cap query length/term count; precompile/tokenize instead of per-term RegExp construction.

Acceptance:

- [ ] Lock during long operation stops further provider calls.
- [ ] Failed apply retry does not duplicate already-saved candidates.
- [ ] Huge-limit Ask request is clamped.

### 8.6 Concurrency caches

Files:

- `server/services/vault.ts` (`reindexAllEntries`)
- `server/ai/adapters/ollama.ts` (`checkOllama` cache)

Tasks:

- [ ] Reindex: generation counter; if settings change mid-run, queue one rerun with newest settings.
- [ ] Ollama cache: `Map<baseUrl, {at,result}>`; assign from captured locals atomically.

Acceptance:

- [ ] Concurrent settings-change test reruns with new embed model.
- [ ] Interleaved base-url check test cannot cross-cache.

### 8.7 Filesystem browser bounds

Files:

- `server/services/fsBrowser.ts`
- `server/routes/folders.ts`

Tasks:

- [ ] Async directory listing with entry cap (e.g. 2,000) + truncation flag.
- [ ] Avoid probing all drive letters when a default root suffices; keep hosted `/api/fs/list` disabled.

Acceptance:

- [ ] Huge-directory fixture returns capped list without blocking event loop.

### 8.8 Import parser hardening

Files:

- `server/porting.ts`
- `server/crypto.ts`

Tasks:

- [ ] Range-check numeric XML entities before `String.fromCodePoint`.
- [ ] Import-specific KDF ceilings (see 5.3) with clear 400 errors.

Acceptance:

- [ ] Malformed entity fixture → 400, not thrown RangeError path.
- [ ] Crafted high-KDF envelope rejected fast.

**Phase 8 gate:** hostile fixture suites pass; scan/watch/usages containment tests pass; lock-during-operation tests pass; full Vitest pass.

---

## 11. Phase 9 — Bundle, Docker, and packaging hygiene

### 9.1 Bundle size and lazy boundaries

Files:

- `vite.config.ts`
- `src/App.tsx`
- `src/documents/*`
- `package.json`

Tasks:

- [ ] Audit why main chunk is ~2.76MB (gzip ~863KB). Keep password-policy/zxcvbn lazy; ensure Milkdown/CodeMirror/pdfjs are lazy by route/window.
- [ ] Set bundle budget in CI (initial JS gzip budget) after measuring post-fix baseline.
- [ ] Remove unused CSS/JS imports found by bundle audit.

Acceptance:

- [ ] Main chunk gzip measurably down or budget documented with accepted size.
- [ ] Desktop startup smoke still passes.

### 9.2 Dist integrity extras and sourcemaps

Files:

- `shared/verify-dist.cjs`
- `electron-main.cjs`
- `Dockerfile`
- `package.json` build files

Tasks:

- [ ] `verifyDist` fails on unexpected non-map files in packaged mode.
- [ ] Delete `*.map` in Docker runner stage.
- [ ] Keep desktop ASAR maps excluded (already).

Acceptance:

- [ ] Extra-file fixture fails verification in packaged mode.
- [ ] Hosted Docker image contains no sourcemaps.

### 9.3 Docker/Compose correctness

Files:

- `.dockerignore`
- `Dockerfile`
- `docker-compose.yml`
- `.env.example`
- `README.md`

Tasks:

- [ ] Add to `.dockerignore`: `crates/**/target/`, `native/*.node` (builder rebuilds it), `coverage/`, `test-results/`, `playwright-report/`, `.spell-test-root/`-style temp roots if generalized.
- [ ] Pass `TRUSTED_PROXY_IPS` through Compose or use `env_file`.
- [ ] Support settings-key file alternative without requiring dummy env var (see 5.2).
- [ ] Healthcheck uses `process.env.PORT`.
- [ ] Pin `cloudflared` and Node images (Phase 1).

Acceptance:

- [ ] `docker build` context excludes target/coverage/native artifacts.
- [ ] `docker compose --env-file .env.example config` valid; optional vars pass through.

### 9.4 Dependency classification

Files:

- `package.json`
- packaging scripts/tests

Tasks:

- [ ] Add release test: every bare import in shipped non-bundled files (`electron-main.cjs`, `preload.cjs`, `shared/*.cjs`, server runtime entrypoints) resolves from `dependencies`, not only devDependencies.
- [ ] Reclassify runtime-critical bundled packages carefully; verify packaged ASAR contents and installer size.

Acceptance:

- [ ] Packaged smoke passes with production-only prune.
- [ ] No dev-only package is required at packaged runtime.

### 9.5 macOS decision

Recommended default until funded properly:

- [ ] Either implement per-arch native builds + notarization, or mark mac artifacts unsupported/host-arch-only in release notes.
- [ ] CI must not silently ship wrong-arch `.node`.

Acceptance:

- [ ] Release matrix either produces correct per-arch addons or excludes mac with explicit note.

**Phase 9 gate:** desktop packaging passes; Docker build/context checks pass; bundle budget recorded.

---

## 12. Phase 10 — Documentation truth pass

**Goal:** docs make only claims code/tests support.

### 10.1 Canonical security docs

Files:

- `SECURITY.md`
- `docs/THREAT-MODEL.md`

Tasks:

- [ ] Add HOSTED boundary: Cloudflare Access necessary-not-sufficient, app token still required, server-side decryption/host TCB, container `0.0.0.0` private bridge only, scan-root/fs restrictions, settings-key fail-closed.
- [ ] Scope localhost claims to desktop/standalone default.
- [ ] Fix self-contradictions:
  - `/api` `Cache-Control: no-store` is implemented.
  - File envelopes have file-role AAD.
  - Row rollback detection exists via rowsum; whole-vault rollback remains residual.
  - Password policy is 12-char + zxcvbn/common check for set/change paths.
  - Recovery key is shipped; remove “until this ships” stale text.
- [ ] Point route-gating section to `server/route-matrix.test.ts` as source of truth; include CLI Bearer mode, porting, diagnostics, recovery, autocomplete.
- [ ] Update IPC channel counts from code.

Acceptance:

- [ ] No SECURITY/THREAT claim contradicts code grep/tests.

### 10.2 Architecture and developer guides

Files:

- `docs/ARCHITECTURE.md`
- `docs/DEVELOPER_GUIDE.md`

Tasks:

- [ ] Rewrite process model with three modes: packaged Electron in-memory, standalone TCP, hosted Docker TCP behind tunnel.
- [ ] Rewrite on-disk layout for Storage v2: `vault.db`, recovery, audit, manifest, CLI tokens, envelopes.
- [ ] Correct KDF docs: Argon2id current, PBKDF2 legacy read/upgrade only.
- [ ] Correct Electron version, test suite existence, route modules, lock prefixes, layout.
- [ ] Document packaged EXE cannot serve Cloudflare Tunnel; web/server build or Docker required.

Acceptance:

- [ ] New contributor can build/test/run from guide without discovering missing native step.

### 10.3 Progress and roadmap honesty

Files:

- `docs/REFACTOR_PROGRESS.md`
- `docs/INDEXARC_MASTER_PLAN.md`
- `docs/RELEASE_VERIFICATION_REPORT.md`
- `docs/ADR-autonomous-decisions.md` if Rust/SQLCipher fallback needs new ADR

Tasks:

- [ ] Downgrade/mark partial:
  - 2.1 Markdown storage → converter/export only.
  - 2.5 parser sandbox → folder-scan worker only; Files path separate.
  - 3.1–3.4 intelligence → live parts vs test-only parts enumerated.
  - 4.1 plurals → utility/tests, not wired unless Phase 4 wires it.
  - 5.1–5.3 → in-memory Express retained; typed contracts unwired.
  - 6.1–6.4 → Rust boot round-trip only; TS store live; mock biometrics.
- [ ] Add ADR if SQLCipher remains deferred in favor of bundled SQLite + per-record AEAD.
- [ ] Re-run and re-date release verification report at Phase 11 with current counts and hosted section.

Acceptance:

- [ ] Every `[x]` claim has code + test evidence or is downgraded.

### 10.4 README/user docs

Files:

- `README.md`
- `.env.example`

Tasks:

- [ ] Prerequisites: Node 24 (or actual supported floor), Rust/MSVC for native build, `npm run build:native` before first desktop build.
- [ ] Clarify hosted data layout: `INDEXARC_ROOT=/app/data` means files under `/app/data/data/...`.
- [ ] State explicitly: no multi-device sync; no offline browser vault; host sees plaintext while unlocked.
- [ ] Qualify portability/trace-free claims with actual exceptions (registry/marker, CLI state, emergency dirs).
- [ ] Align Ollama model guidance with defaults in `server/types.ts`.
- [ ] Correct scanner library names (ExcelJS, not SheetJS/xlsx) where applicable.

Acceptance:

- [ ] README self-hosting steps match Compose + hosted validation exactly.

**Phase 10 gate:** docs grep audit finds no stale “PBKDF2-only”, “no automated tests”, “localhost-only” unscoped, “Express removed”, “Rust live store”, or “sandbox iframe live” claims.

---

## 13. Phase 11 — Final proof and release candidate

### 11.1 Clean release proof

From a clean worktree/clone at final HEAD:

- [ ] `npm ci`
- [ ] `npm run build:native`
- [ ] `npm run lint`
- [ ] `npm run test:coverage`
- [ ] `GOOGLE_GEMINI_BASE_URL=https://generativelanguage.googleapis.com npx vitest run`
- [ ] `npx playwright test`
- [ ] `cargo test --manifest-path crates/vault-core/Cargo.toml --locked`
- [ ] `npm run bench`
- [ ] `npm audit --omit=dev --audit-level=high`
- [ ] `npm audit --audit-level=high`
- [ ] `docker compose --env-file .env.example config`
- [ ] `docker build` (hosted image) and container `/api/ping` TCP healthcheck smoke
- [ ] `npm run build && npm run check:dist`
- [ ] `npm run desktop:win`
- [ ] Installer preservation test

### 11.2 Manual security/UX smoke

- [ ] Packaged app: create/unlock, two-tab undo isolation, clear/restore, spellcheck EN/AR geometry, hostile paste inert, settings health modal opens.
- [ ] Locked state: route matrix expectations hold; settings cosmetic-only; CLI reads 423.
- [ ] Hosted config failures: missing CF vars, bootstrap=1, unencrypted vault, missing/malformed settings key, wrong Host, wrong Origin, invalid/expired/wrong-aud/wrong-iss/wrong-email JWT, unknown kid rotation.
- [ ] Hosted routes: `/api/fs/list` disabled, scan outside root rejected, remove-password blocked, settings endpoint lock holds.
- [ ] Tunnel decision point: if remote mode is re-enabled, verify `https://index.kazma.ai` with dedicated tunnel + web server (not packaged EXE), Cloudflare Access + app token + unlock.

### 11.3 Signing decision

Choose one and document it:

- **Signed release:** configure Azure Trusted Signing or SignPath vars in GitHub; CI verifies every artifact signature + publisher; updater install only on signed builds.
- **Unsigned release:** release notes state unsigned, SmartScreen/manual install required, auto-update install disabled.

Do not ship a silent unsigned “release” while docs imply signed updates.

### 11.4 Final records

- [ ] Update `docs/RELEASE_VERIFICATION_REPORT.md` with date, HEAD, commands, counts, audit summary, signing status.
- [ ] Ensure `docs/REFACTOR_PROGRESS.md` has no `[ ]`/`[-]` for completed phases.
- [ ] Record ADR decisions for:
  - Rust/SQLCipher deferral or migration,
  - ExcelJS dependency strategy,
  - CLI capture scope,
  - Hosted settings-key fail-closed behavior,
  - macOS support level.
- [ ] Final `git status` review: only intended uncommitted work remains, listed explicitly.

**Phase 11 gate:** all commands above pass or have written accepted-risk notes with owners/expiry. No push performed unless the owner explicitly lifts the no-push rule.

---

## 14. Risk register and rollback

| Risk | Mitigation |
|---|---|
| Dirty-tree slices break build when split incorrectly | Phase 0 atomic slices; clean-tree proof before fixes |
| Storage plaintext-refusal locks out legitimate legacy vaults | Fixtures for encrypted, plaintext, legacy PBKDF2, grace snapshots; preserve undecryptable copies |
| Hosted settings-key fail-closed breaks existing deployments | Clear startup error naming variable; Compose/env documentation; no key material in logs |
| Editor history change breaks undo expectations | Regression tests for within-tab undo/redo, paste sealing, tab switch |
| Dependency majors break parsers/updater | Isolate per package; fixtures for XLSX/DOCX/PDF, updater policy, package smoke |
| AI endpoint restrictions break LAN HTTP setups | Explicit hosted configured-endpoint allowlist; clear settings errors; document migration |
| Performance work changes editor behavior | Behavior-neutral refactors first; component tests + manual typing smoke |
| Docs pass exposes unfinished roadmap | Downgrade claims honestly; do not invent shipped features |

Rollback unit = one local commit/slice. Storage-affecting slices must include backup/restore fixtures before merge.

---

## 15. Owner decisions with recommended defaults

Execution should not stall on these; defaults below are recommended unless owner overrides before the phase starts.

1. **Dirty tree:** commit Milestones 1–3 in slices first. Default: yes.
2. **macOS:** default to host-arch/unsupported until per-arch native + notarization is funded.
3. **ExcelJS:** default to patched compatible path if exists; otherwise replacement spike behind `parseDocument` interface.
4. **CLI capture:** default to pairing-token-only write; CLI tokens read-only.
5. **Ghost predictions:** default to wiring existing hook; remove only if typing-trigger design fails perf/cancel tests.
6. **Hosted settings key:** default fail closed immediately for `HOSTED=1`.
7. **AI HTTP endpoints:** default HTTPS for non-loopback; HTTP only loopback or explicit hosted configured internal endpoint.
8. **Signing:** default unsigned local builds are test artifacts only; public release requires signed decision in Phase 11.

---

## 16. Definition of done for the whole audit remediation

- Clean checkout builds/tests/packages without manual native-binary rescue.
- Production dependency audit has no high/critical findings, or each remainder has owner + expiry + reachability note.
- Editor cannot move text across tabs via undo/restore/load-merge/AI overwrite in regression tests.
- Hosted mode fails closed without Cloudflare config, encrypted vault, or valid settings key.
- Cloud embeddings never receive secret values/raw fragments/notes, including local-LLM + cloud-embed combinations.
- Hostile documents and folder scans are bounded by worker isolation, byte caps, and realpath containment.
- Docs describe shipped modes accurately: packaged Electron in-memory, standalone TCP, hosted Docker/tunnel.
- Final release report is current, dated, and reproducible from final HEAD.
