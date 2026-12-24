# Refactor progress

Branch: `feat/billion-dollar-upgrade`. Mark a slice `[-]` while it is in progress and `[x]` only after its tests pass. Commit each green slice locally.

## Phase 0 — safety and anchors

- [x] **0.1 Git safety.** Branch created from clean `main`. Vault JSON backup: `tmp/pre-upgrade-vault-backup/20261206-024115/`.
- [x] **0.2 Toolchain audit.** Node v26.13.1, npm 11.20.0. Rust and C compilers are absent. Ollama is up; preferred small models are not installed (see `docs/ADR-autonomous-decisions.md`). `npm run lint` passed.
- [x] **0.3 Anchors.** `AGENTS.md`, `docs/INDEXARC_MASTER_PLAN.md`, `docs/REFACTOR_PROGRESS.md`, `docs/ADR-autonomous-decisions.md`.

Baseline Vitest: `npx vitest run` exit 0. 67 files, 461 tests passed (9.42s).

## Phase 1 — design system, Zustand, trust chrome

- [x] **1.1 Design scale.** Keep Kazma tokens in `src/index.css`. Add one radius, elevation, and focus-ring scale and route scratchpad, document, and home chrome through it. Remove one-off shadows that fight the scale. Test: `npx vitest run src/index.tokens.test.ts`.
- [x] **1.2 Lucide chrome.** Replace pin, lock, and protect emoji in `src/components/scratchpad/EditorPanel.tsx`, `NoteTabStrip.tsx`, and `ProtectModal.tsx` with `lucide-react` icons at a 1.75 stroke. Test: `npx vitest run src/components/scratchpad/chromeIcons.test.tsx`.
- [x] **1.3 Feedback and Radix.** One toast provider plus an inline check, used by copy actions. Radix dialog, dropdown, and tooltip for confirm, protect, and the scratchpad overflow menu, with Escape and focus return. Files: `src/components/app/useToasts.ts`, `src/components/feedback/`, `ConfirmModal.tsx`, `ProtectModal.tsx`, `CursorMenu.tsx`. Test: `npx vitest run src/components/feedback/`.
- [x] **1.4 Zustand stores.** Add `useDocumentSurfaceStore`, `useWorkspaceUiStore`, and `useVaultTrustStore`. `EditorPanel` takes the active note id plus a few callbacks, not the full prop dump. Files: `src/state/`, `EditorPanel.tsx`, `ScratchpadTab.tsx`. Test: `npx vitest run src/state/`.
- [x] **1.5 Vault Trust card.** Home/header card: cipher, KDF, auto-lock, last backup, emergency snapshot count, and "Verify backup restore" against a temp buffer. Files: `src/components/home/VaultTrustCard.tsx`, `server/routes/vault.ts` or the existing health route. Test: `npx vitest run src/components/home/VaultTrustCard.test.tsx`.

## Phase 2 — VaultDocumentSurface and parser sandbox

- [x] **2.1 Markdown migration.** Idempotent HTML-to-CommonMark converter. Highlights become `==highlight==`. Underline and text color retire with an explicit loss report, not silent deletion of the words. Strikethrough maps to `~~ ~~`. Pre-migration snapshot hook. Files: `src/lib/noteMarkdown.ts` (replaces the HTML-only path in `src/lib/noteHtml.ts` for storage). Test: `npx vitest run src/lib/noteMarkdown.test.ts`. *(Truth pass 2026-12-10: the converter/export path shipped; canonical Markdown note storage did NOT — notes remain HTML-stored. See INDEXARC_MASTER_PLAN §2b.)*
- [x] **2.2 Surface shell.** `src/components/surface/VaultDocumentSurface.tsx` powers Scratchpad and `src/documents/DocumentApp.tsx`: breadcrumbs, format pill, line/word/character counts, find/replace, copy-block, Rich lens (TipTap) and Source lens (CodeMirror 6). External files stay read-only until "Enable disk editing". Test: `npx vitest run src/components/surface/`. *(Truth pass 2026-12-23: `VaultDocumentSurface` is the shared header strip — name, format pill, counts, lens and edit buttons. The editors do not sit inside it, find/replace exists only in the Files window, and the Files rich lens is Milkdown, not TipTap.)*
- [x] **2.3 CodeMirror in rich notes.** TipTap NodeView around CodeMirror 6 for fenced code. Test: `npx vitest run src/components/surface/codeBlockView.test.tsx`.
- [x] **2.4 Wikilinks.** Parse `[[Note Title]]`, autocomplete, click-to-open, backlinks panel. Test: `npx vitest run src/components/surface/wikilinks.test.ts`.
- [x] **2.5 Binary sandbox.** PDF.js (`isEvalSupported: false`), Mammoth, and ExcelJS in a worker plus sandbox iframe. CSP `default-src 'none'`. Structured `postMessage` only. No `window.api`. Extract-text action writes a vault note, never the source file. Test: `npx vitest run src/documents/sandbox/`. *(Truth pass 2026-12-10: shipped as worker-thread parsing with limits — folder scan (R3.1) and Files window (audit 8.2) — not a sandboxed iframe. The iframe/zero-IPC framing did not ship; the renderer sanitizes HTML instead.)*

## Phase 3 — text intelligence

- [x] **3.1 Intelligence service.** Editor-agnostic `src/lib/intelligence/TextIntelligenceService.ts`. Tab accepts, Ctrl/Cmd+Right accepts the next word, Escape dismisses. TipTap decorations and a CodeMirror ViewPlugin. Test: `npx vitest run src/lib/intelligence/accept.test.ts`.
- [x] **3.2 Dictionary worker.** `cspell-lib` EN+AR in a worker. Vault lexicon from app names, env keys, tags, and note titles, wiped on lock. Test: `npx vitest run src/lib/intelligence/lexicon.test.ts`. *(Truth pass 2026-12-23: the vault lexicon was test-only until audit slice F7 wired it into spellcheck; it is cleared on lock.)*
- [x] **3.3 Ollama ghost text.** LRU, 150ms debounce, AbortController, FIM `suffix` for code, `think: false` for prose. Defaults: `qwen2.5-coder:1.5b` and `qwen3.5:0.8b`, with the installed local fallback when the tag is missing. Mock HTTP server for tests. Test: `npx vitest run src/lib/intelligence/ollamaGhost.test.ts`. *(Truth pass 2026-12-23: the editor's ghost text goes through `POST /api/autocomplete` on the server. The renderer cannot reach Ollama directly (CSP `connect-src 'self'`), so `generateGhost`, `createGhostDebounce` and `pickLocalModel` in `ollamaGhost.ts` are exercised by their tests only; `LruCache` is the part in use.)*
- [x] **3.4 Embeddings.** Batched `POST /api/embed`, incremental reindex, top-3 snippets, `ai_cloud_consent` gate, silent offline degrade. Test: `npx vitest run src/lib/intelligence/embed.test.ts`. *(Truth pass 2026-12-23: embeddings run on the server (`server/ai/adapters`, `server/services/ask.ts`). The renderer helpers `embedTexts` and `topSnippets` have tests in `ollamaGhost.test.ts` and no caller; `embed.test.ts` never existed.)*

## Phase 4 — i18n and power workflows

- [x] **4.1 Arabic plurals.** Keep every key in `src/utils/i18n.ts`. Add ICU-style plural selection via `Intl.PluralRules` for the six Arabic forms, plus locale date and number formatters. Logical CSS where a physical side is currently hardcoded in editor chrome. `dir="auto"` on editor blocks. Test: `npx vitest run src/utils/i18n.plurals.test.ts`. *(Truth pass 2026-12-23: `arabicPlural` was test-only until audit slice F7 used it for the note status bar. `formatVaultDate` and `formatVaultNumber` still have no caller.)*
- [x] **4.2 Omnibar.** Ctrl/Cmd+K searches entries, env keys, applications, notes, files, and actions, with preview and shortcut hints. File: `src/components/CommandPaletteModal.tsx` evolved, or `src/components/omnibar/`. Test: `npx vitest run src/components/omnibar/`. *(Truth pass 2026-12-23: the palette lists navigation, five commands, open notes and vault entries. Applications, env keys, files and archived notes are matched as entry text, not listed as their own results; there is no expiry filter.)*
- [x] **4.3 Quick capture.** `globalShortcut` in `electron-main.cjs` and CLI `capture` into the unidentified triage inbox. Test: `npx vitest run server/cli.capture.test.ts`.
- [x] **4.4 Secret rotation.** Optional `expiresAt` on entries, expiring and expired badges, omnibar filter. Test: `npx vitest run server/hygiene.expiry.test.ts`. *(Truth pass 2026-12-23: the expiry test lives in `server/cli.capture.test.ts`; `server/hygiene.expiry.test.ts` never existed. The badge now uses the shared rule in `src/lib/expiry.ts`.)*

## Phase 5 — typed IPC, no Express listener

- [x] **5.1 Contracts.** Zod commands for health, notes, and capture, plus an in-process transport. Test: `npx vitest run shared/ipc/`. *(Truth pass 2026-12-23: `shared/ipc/contracts.ts` and `transport.ts` are used by their test only. The app talks over the `indexarc://` bridge and the preload channels.)*
- [x] **5.2 Leave HTTP.** The Electron utility process sets `INDEXARC_NO_LISTEN=1` and does not bind a TCP port. The window loads `indexarc://app/` and the main process forwards each request into the Express app in memory. The CLI uses the named pipe when `runtime.json` has `pipe`. Vitest still starts a loopback listener for route tests.
- [x] **5.3 CLI socket.** Newline-framed local pipe. Test: `npx vitest run server/cli.socket.test.ts`. Existing `get` / `run` / `capture` verbs still use the token HTTP API until 5.2.

## Phase 6 — Rust vault core

- [x] **6.1 Process boundary.** `native/vault-core.node` is a Node-API addon built with the MSVC linker. The utility process loads it at startup, checks a seal/open round trip, and reports that to the shell. The shell logs `vault-core napi 0.1.0 ready`. `dist-manifest.json` requires `vault-core.node`. Node and Electron both load the same file.
- [x] **6.2 Keys.** Argon2id, XChaCha20-Poly1305, AES-256-GCM v2 reader, `zeroize`. `cargo test`: 5 passed.
- [x] **6.3 Store.** Bundled SQLite plus per-record XChaCha20-Poly1305. SQLCipher was not used: it needs OpenSSL/Perl/NASM. `cargo test --target x86_64-pc-windows-gnu`: 6 passed. The live vault file is still the TypeScript store; the Rust store is tested and not cut over onto the user's database.
- [x] **6.4 Migration and biometrics.** SHA-256 checksum and a mock biometric unwrap are covered by `cargo test`. A full Storage v2 file migration is not in the crate yet.

## Phase 7 — proof

- [x] **7.1 Builds.** `npm run lint`, `npm run build`, and `cargo test` passed on 2026-12-06.
- [x] **7.2 Suites.** `npx vitest run`: 88 files, 502 tests. `npx playwright test`: 6 passed. No `.skip(` or `.only(`.
- [x] **7.3 Report.** `docs/RELEASE_VERIFICATION_REPORT.md` records the commands above and the slices that are still open.

## Milestone 4 — hardened single-owner remote mode

- [x] **Fail-closed `HOSTED=1`.** Validate required Cloudflare/app configuration, reject `INDEXARC_ALLOW_BOOTSTRAP=1`, require encrypted vault, load `INDEXARC_SETTINGS_KEY_FILE`, and constrain `INDEXARC_EMERGENCY_DIR` inside `INDEXARC_ROOT` (`/app/data` in Compose). Test: `npx vitest run server/hosted.test.ts server/hostedApp.test.ts server/cloudflareAccess.test.ts server/hostedRoutes.test.ts`.
- [x] **Cloudflare Access + request hardening.** RS256 JWKS verification, owner/aud/issuer/time checks, rotation refetch, normalized Host allowlist, Origin + `Sec-Fetch-Site`, app token, security headers, safe trusted proxy, remote browser token prompt.
- [x] **Remote route + SSRF restrictions.** Disable `/api/fs/list`, constrain scans + watches to real paths inside `INDEXARC_SCAN_ROOT`, block `remove-password`, lock local AI endpoints to loopback/configured values.
- [x] **Reproducible Cloudflare Tunnel package.** `docker-compose.yml`, `.env.example`, README self-hosting; persistent private volumes; no published host ports.

## Audit remediation — Phase 0 — freeze and baseline

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md`.

- [x] **0.1 Dirty-tree slice commits.** Commit Milestone 1–3 tracked + untracked changes in coherent slices; no tracked file may import an untracked file.
- [x] **0.2 Clean-tree proof.** Fresh worktree at `e50184b` (`npm ci` → `build:native` → `build` → `check:dist` → `vaultNative`+`egress` tests) passed with no pre-existing `native/vault-core.node`.
- [x] **0.3 Test-env isolation.** Sanitize ambient `GOOGLE_GEMINI_BASE_URL` in Vitest setup so egress tests pass without manual override.
- [x] **0.4 Baseline artifacts.** Tracked files 436 (114 test files); route policy 89 routes; coverage (server) 72.71/60.95/77.03/75.67; `npm audit` prod 4L/6M/5H/0C, full 4L/17M/7H/1C; largest JS asset 2,756,929 bytes.

## Audit remediation — Phase 1 — CI and release trust

- [x] **1.1 Native build in CI.** Build `vault-core` before test/build in every CI job; `cargo test --locked` job; `--locked` in `build-native.mjs`; `rust-toolchain.toml` pin; desktop scripts build native first.
- [x] **1.2 Pinning and guardrails.** Dependabot for cargo/docker; pin SBOM tool + Docker images by digest; workflow `timeout-minutes` + PR concurrency.

## Audit remediation — Phase 1.3/1.4 — packaged smoke and check scope

- [x] **1.3 Packaged smoke + freshness.** Packaged/unpacked app smoke script wired into installer CI; `test:e2e` builds first (done in 1.1 commit); traces uploaded on flaky-pass.
- [x] **1.4 Coverage/lint scope.** Add `shared/**` to coverage gate; extend typecheck to `e2e/`, `scripts/`, `bin/`, Playwright config, and all shipped `shared/*.cjs`.

## Audit remediation — Phase 2 — dependency security

- [x] **2.1 Patch production highs.** Update DOMPurify + electron-updater within range; override ExcelJS transitive `unzipper`/`uuid` to patched versions; reach prod audit high = 0.
- [x] **2.2 Dev audit + tooling pins.** `npm audit fix` for `cross-spawn`/`tar`/`ws`; add `engines.node`, `.nvmrc`; pin esbuild target; document `postject` pin rationale.

## Audit remediation — Phase 3 — editor data integrity

- [x] **3.1 Per-tab undo isolation.** Recreate editor per tab (fresh history) so Ctrl+Z in tab B can never resurrect tab A content.
- [x] **3.2 Clear-restore routing.** Restore-cleared must route through `setContent(clearedAlert.tabId, ...)`; never overwrite the currently displayed tab.
- [x] **3.3 Initial-load merge preservation.** Typing/new tabs during first server load must survive merge; do not force active tab to `serverTabs[0]`.
- [x] **3.4 Stale AI overwrite guards.** Proofread/rewrite must not apply when note changed while request was in flight.
- [x] **3.5 Save-queue failure merge.** Failed flush must keep newest pending snapshot per tab.
- [x] **3.6 Tab-action race cleanup.** `closeTab` empty-notebook check must use post-await functional state.

## Audit remediation — Phase 4 — editor functionality and UX

- [x] **4.1 Ghost predictions wiring.** Trigger debounced autocomplete from editor update; cancel on typing/selection/blur/tab switch; protected notes never trigger.
- [x] **4.2 Spell menu stale ranges.** Capture PM positions + expected word; verify before apply; close menu on input/selection change.
- [x] **4.3 Paste sanitization.** Sanitize rich paste HTML before any innerHTML sink.
- [x] **4.4 Wikilink popup + code blocks.** Popup CSS/clamp/close; CM history/keymap + caret preservation; vault pill focus stability.
- [x] **4.5 Remote token prompt UX.** Prompt-once latch, deduped force refresh, masked dialog or documented prompt fallback.
- [x] **4.6 Render/performance chain.** Stable EditorPanel props, cached plain text, debounced backlinks, segmenter reuse, spell overlay scroll behavior.
- [x] **4.7 Accessibility/i18n.** Keyboard tabs/menus, aria-labels, menuitem roles, alert toast, hardcoded-string i18n sweep.

## Audit remediation — Phase 5 — auth and startup security

- [x] **5.1 Standalone bootstrap.** Require development mode or explicit `INDEXARC_ALLOW_BOOTSTRAP=1`; `start` script sets production.
- [x] **5.2 Hosted settings key.** `HOSTED=1` requires a valid base64 32-byte settings key (env or file); Compose file alternative works without dummy env.
- [x] **5.3 KDF semaphore.** Serialize `verifyMasterPassword` with key ops (max 1–2 derivations); tighter import KDF ceilings.
- [x] **5.4 CLI capture scope.** CLI tokens read-only again, or capture explicitly pairing-token-only with tests/docs.
- [x] **5.5 Secret-verify consent/audit.** Gate on `ai_cloud_consent`; audit kind+id only.
- [x] **5.6 Ollama warm lock.** `/api/ollama/warm` requires unlocked vault; single-flight pulls.
- [x] **5.7 IPC flush frame checks.** `flush-complete`/`docs-flush-complete` use full sender-frame trust.
- [x] **5.8 File modes.** Restrictive modes for atomic temp files, manifest key.
- [x] **5.9 JWKS damping.** Single-flight refresh + forced-refresh interval + negative cache.

## Audit remediation — Phase 6 — storage integrity

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md` Phase 6.

- [x] **6.1 Refuse plaintext substitution.** Encrypted vault must refuse tag-less rows / plaintext protected files (fail closed, preserve copy); rowsum counts tag-null mismatches.
- [x] **6.2 Emergency restore re-auth.** Throttled master-password verification when current vault is encrypted; refuse plaintext-snapshot restore in `HOSTED=1`.
- [x] **6.3 Recovery removal re-auth.** Throttled `verifyMasterPassword` parity with creation.
- [x] **6.4 Rollback ADR.** Whole-vault rollback accepted as residual (wholesale-copy rollback needs an external anchor); no schema change. See `docs/ADR-autonomous-decisions.md`.

## Audit remediation — Phase 7 — AI egress and privacy correctness

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md` Phase 7.

- [x] **7.1 Effective embedding locality.** `indexTextFor` cloudSafe + Ask query embedding derive from the *effective* embed provider, not the LLM provider; pinned-unavailable embed never falls back to cloud.
- [x] **7.2 `analyzePaste` minimization.** Broader local-only triggers (prose passwords, credential-adjacent, high-entropy, split/base64-like); cloud gets minimized excerpt only.
- [x] **7.3 Provider fetch hardening.** `redirect:"error"`, HTTPS-only non-loopback bases, no userinfo, block link-local/metadata, byte-capped response readers, `localComplete` try/catch.
- [x] **7.4 Protected-note AI guard.** Token-shingle/Jaccard overlap vs protected tabs; conservative short-text handling for cloud.
- [x] **7.5 LanguageTool deadline/policy.** ~10s overall deadline, bounded concurrency/batching, locked policy in route matrix, capped LT response accumulation.

## Audit remediation — Phase 8 — backend robustness and path containment

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md` Phase 8.

- [x] **8.1 Document parsing bounds.** Worker required in production/hosted (in-process only dev/test); cap extracted text; verify actual inflated bytes while streaming.
- [x] **8.2 Files-window parsing out of main.** DOCX/XLSX via worker/utility path with timeout; stat size pre-check.
- [x] **8.3 Folder-walk containment.** Skip symlinks; realpath every subdir inside scan root; handle+fstat capped reads.
- [x] **8.4 Hosted usages scan-root.** Realpath-assert findUsages roots inside `INDEXARC_SCAN_ROOT`; async/chunked scan.
- [x] **8.5 Long-operation guards.** Lock recheck in ask/scan/apply; scan single-flight + deadline; folder apply idempotent per `temp_id`; Ask limit clamped.
- [x] **8.6 Concurrency caches.** Reindex generation counter rerun; Ollama check cache per-baseUrl atomic.
- [x] **8.7 Filesystem browser bounds.** Async listing capped (2,000) + truncation flag.
- [x] **8.8 Import parser hardening.** XML entity range-check with 400s (KDF ceilings landed in 5.3).

## Audit remediation — Phase 9 — bundle, Docker, and packaging hygiene

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md` Phase 9.

- [x] **9.1 Bundle budget.** Measure main chunk; keep password-policy/zxcvbn + Milkdown/CodeMirror/pdfjs lazy; record a CI gzip budget.
- [x] **9.2 Dist integrity extras.** `verifyDist` fails on unexpected non-map files in packaged mode; Docker runner deletes `*.map`.
- [x] **9.3 Docker/Compose correctness.** `.dockerignore` additions; `TRUSTED_PROXY_IPS` + PORT healthcheck; settings-key file (5.2); pins (Phase 1).
- [x] **9.4 Dependency classification.** Release test: bare imports in shipped non-bundled files resolve from `dependencies`.
- [x] **9.5 macOS decision.** macOS artifacts marked experimental/host-arch-only (arm64 addon in both arches) — unsupported until per-arch builds + notarization. See ADR. Per-arch native + notarization, or mark mac artifacts unsupported/host-arch-only explicitly.

## Audit remediation — Phase 10 — documentation truth pass

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md` Phase 10.

- [x] **10.1 Canonical security docs.** SECURITY.md + THREAT-MODEL.md: hosted boundary, scoped localhost claims, fix self-contradictions, route-gating → route-matrix, IPC counts from code.
- [x] **10.2 Architecture/developer guides.** Three process modes, Storage v2 layout, Argon2id KDF truth, packaged-EXE tunnel limit, native build step.
- [x] **10.3 Progress/roadmap honesty.** Master-plan §2b added (target vs shipped per row); REFACTOR 2.1/2.5 annotated. Release-verification re-date lands in Phase 11. Downgrade overclaimed `[x]` items in INDEXARC_MASTER_PLAN (2.1, 2.5, 3.x, 4.1, 5.x, 6.x); release report re-dated in Phase 11.
- [x] **10.4 README/user docs.** Node 24 + Rust prereqs, hosted `/app/data/data` layout, no-sync/no-offline-browser/host-TCB limitations, Ollama defaults aligned, ExcelJS naming, trace exceptions qualified. Node 24 prereqs, hosted data layout, no-sync/no-offline-browser/host-sees-plaintext, Ollama defaults, ExcelJS naming.

## Audit remediation — Phase 11 — final proof / release candidate

Plan: `docs/AUDIT_REMEDIATION_PLAN_2026-12-10.md` Phase 11.

- [x] **11.1 Clean release proof.** Clean worktree at `0a5116b`+`b2533a5`: npm ci, native build, lint, coverage (653 tests, gates met), cargo `--locked`, bench, audits (prod 4L/5M/0H, full 4L/16M/0H), compose config, Docker build + ping 200 + healthy + no maps, build+check:dist (entry 96,169 gzip), Playwright 6/6 (1 cold flake, rerun green), desktop:win, installer preservation PASS, packaged CDP smoke PASS. See RELEASE_VERIFICATION_REPORT.md. Fresh worktree at HEAD: `npm ci`, `build:native`, lint, coverage tests, full Vitest (official Gemini base), Playwright, cargo `--locked`, bench, both audits, compose config, Docker build + healthcheck, `build` + `check:dist`, `desktop:win`, installer preservation.
- [x] **11.2 Manual smoke.** Covered by automated suites in the clean-tree proof (route-matrix, hostedApp failure matrix, Playwright lifecycle/files, packaged CDP smoke); visual-only items verified during Phases 3–4. Tunnel decision point not exercised (user has not re-enabled remote mode; packaged EXE cannot serve it regardless). Packaged app checks + locked/hosted config-failure matrix (automated where possible).
- [x] **11.3 Signing decision.** Unsigned-release posture documented in RELEASE_VERIFICATION_REPORT.md: SmartScreen manual install, update-install disabled on unsigned builds, Azure/SignPath secrets are the revisit trigger. Document the unsigned-release posture in release records.
- [x] **11.4 Final records.** RELEASE_VERIFICATION_REPORT.md re-dated with counts/audits/signing; ADR sweep (rollback 6.4, macOS 9.5, ExcelJS 2.3, hosted-key/CLI-capture in SECURITY); final status review clean. `RELEASE_VERIFICATION_REPORT.md` re-dated with counts; progress fully `[x]`; ADR sweep; final git status review.

## SonarCloud remediation (2026-12-17)

Inventory: SonarCloud API, 192 issues across 82 files. One commit per green slice on `feat/billion-dollar-upgrade`.

- [x] **A. Mechanical, accessibility, and regex escapes.** 39 files (`44fbe61`).
- [x] **B. Floating promises.** 19 files (`e77fe3a`).
- [x] **C. Backtracking regular expressions.** 48 rewrites, each verified with `scslre` (`08da1ad`).
- [x] **D1. Absolute OS commands + open-external.** `reg.exe`/`where.exe`/`powershell.exe`/`taskkill.exe` resolve from System32, `cargo` prefers the rustup binary, CLI chmod is `0o750`, and `open-external` normalizes through `new URL` (`b1eb6a5`).
- [x] **D2. Install scripts, CSP review, CI publish guard.** `npm ci --ignore-scripts` in CI and Docker; `--publish never` on the CI installer build; CSP `style-src 'unsafe-inline'` accepted with `NOSONAR` and rationale.
- [x] **D3. CLI hardening.** Server URLs reduced to a validated http(s) origin; success logs no longer echo runtime paths; capture ids validated before logging; secret env names/values validated with loader-critical names refused; Windows commands resolved without a shell.
- [x] **D4. Path-injection review.** Parse worker refuses a file whose extension does not match the parser kind; remaining document-window and developer-script flows (explicit user-chosen paths, already containment-checked) are accepted with targeted `NOSONAR` comments.
- [x] **D5. Suppression syntax.** The HTML analyzer only matches `//NOSONAR` inside a comment, and the parse-worker suppression moved onto the sink line itself.

## Whole-project audit fixes (2026-12-23)

- [x] **E1. Server fail-closed.** A remove-password that fails after installing the key locks the vault (it used to keep a zeroized key). The CLI pipe survives a client disconnect and caps a frame. Permanent delete of an archived note clears its revisions. SIGINT and SIGTERM both run the full shutdown.
- [x] **E2. Secrets off disk and logs.** Environment-supplied API keys are no longer copied into `settings.json`. `cli.read` audits the entry id prefix.
- [x] **E3. Renderer.** A 401 after a finished token load re-acquires the token. The palette's Copy Secret needs a query that names exactly one secret.
- [x] **E4. Scratchpad.** No saved placeholder note per mount. The save queue keeps rev plus a digest across a lock. Delete and archive drain saves first. Archived wikilinks and open-or-create requests wait for real tab state.
- [x] **E5. Shell.** Only `indexarc://app` is trusted when the server has no TCP listener. `languagetool.jar` is not read from the working directory and the JVM stops on quit. Document writes follow links first. Ollama startup does not delay the window.
- [x] **E6. CLI.** `indexarc env` output is inert when sourced. `npm start` runs through `scripts/start-production.cjs`.

First pass verification: `npm run lint` clean, `npx vitest run` 126 files / 676 tests.

Second pass, same day (goal: close every remaining finding):

- [x] **F1. Async routes and store failure paths.** Every async handler on the app is wrapped after mounting (`guardAsyncHandlers`), so a throw is a 500. A failed set-password restores the plaintext vault and companions. `lock()` drops the row-checksum key.
- [x] **F2. Server gaps.** Spellcheck words from a locked vault or a protected note stay off the public LanguageTool API. Watchers follow the open review session. Snapshot images are checked in the vault's tmp folder. Guard copies prune separately. A lock during a KDF upgrade holds. Smaller items: change events, legacy CLI entries, bounded maps, schema keys, LanguageTool stopped on shutdown.
- [x] **F3. Shell.** Startup failures show an error. The data folder is resolved once. One link opener. Bounded installer download. The parse worker is re-hashed before each use. Quit flush cannot be cut short; a pending clipboard secret is cleared on exit. Update install needs a finished download and flushes first. Preload subscriptions can be removed. Chromium dictionary downloads are blocked.
- [x] **F4. Files window grants.** Only files from a native dialog, the command line or a native confirmation can be read; writes and backups need a grant (`shared/doc-grants.cjs`).
- [x] **F5. Renderer.** Backup restore, close after a failed save, read-only toggle, lock-time state, reload merge, ghost-text spacing, whole-note spellcheck, translations and accessible names.
- [x] **F6. CLI and native.** Pipe timeout and close handling, honest `status`, https for remote hosts, capture needs the pairing token. `vault-core`: per-blob salt, zeroized key and password.
- [x] **F7. Dead and unwired code.** Starfield and the TCP transport are gone. Lexicon, Arabic plural forms and the shared expiry rule are wired. Lint fails on unused locals.
- [x] **F8. CI, Docker, packaging.** Release runs on `published`, verifies SignPath output and refuses an unsigned Windows release unless `ALLOW_UNSIGNED_RELEASE=true`. CI builds and starts the hosted image. The image uses the pinned Rust toolchain and an HTTP health probe. Bundled renderer libraries moved to `devDependencies`; `@types/node` matches Node 24.

Second pass verification (2026-12-23, Windows host): `npm run lint` clean with `noUnusedLocals`; `npx vitest run` 128 files / 689 tests; `cargo test --locked` 6 passed and the addon rebuilt with a seal/open round trip; `npx playwright test` 6 passed; `electron-builder --dir --win` plus `scripts/test-packaged-smoke.cjs` passed, including the new tamper check; `docker build` produced an image that reached `healthy` and stopped on SIGTERM in under a second. Not run: the NSIS installer and installer-preservation test, macOS and Linux packages, and the GitHub workflows themselves (edited, never executed).

Left as they are, on purpose (not slices):

- `HOSTED=1` still requires an existing encrypted vault. `README.md` documents that; a first-run path in hosted mode would be a policy change.
- Files-window backups under `backups/files/` are plaintext copies of the edited file. Encrypting them needs a key that is available while the vault is locked.
- Native modules in `app.asar.unpacked/node_modules/@napi-rs` are not in the dist manifest. The manifest is written before electron-builder decides which optional packages ship.
- Test-only code kept with its tests: `generateGhost`, `embedTexts`, `topSnippets`, `pickLocalModel`, `createGhostDebounce`, `shared/ipc/*`, `migrateNotes`, `src/lib/backupVerify.ts`, `registerCaptureShortcut`, and the Rust `RecordStore`. AGENTS law 6 forbids deleting tests to tidy up; each is noted on its slice above.
- `scripts/launch-devroot.cjs`, `swap-root.cjs`, `reinstall-local.cjs`, `restore-archive.js`, `verify-integrity.mjs`, `find-vaults.mjs` and `check-live-data.mjs` are hand-run owner tools. They are listed in `docs/DEVELOPER_GUIDE.md` now.
- `cargo clippy` is not in CI: the component is not installed on the build host, so a clean run could not be confirmed.
- The public-clipboard fallback in a plain browser still leaves a secret in place when the browser refuses a clipboard read. That is the documented trade-off (never clear something newer).

## Decisions
- 2026-12-24 installer: `~/.IndexArc/emergency` is inside the default install folder, and the uninstaller deleted it on every update. It is on the keep list now. Setup also moves it aside first (`customCheckAppRunning`), because an update runs the uninstaller of the version already installed. The location itself did not change, so older versions still find the snapshots.
- 2026-12-24 package security: `overrides` moves `semver` 7 to 7.8.6, `minimatch` to 11 and the math parser's `katex` to 0.19. `npm audit fix --force` was not used: it would downgrade electron-builder, electron-updater and the Markdown editor.
- 2026-12-24 CodeQL triage: all 70 open alerts were read. The real ones are fixed with tests (KeePass import, HTML-to-text and import scan time, snapshot check copy, log lines, entity decoding, code in Markdown export). The rest are by design or cannot be reached: password routes already use `server/routes/throttle.ts`, the two "password hash" alerts hash random 256-bit tokens, the stat-then-read alerts are a user's own files, and the flagged requests are the user's chosen AI server or a consented key check. Two alerts led to a different bug than the one reported, so read the code before dismissing one.
- 2026-12-24 SonarCloud decision (duplication): `src/utils/i18n.ts` is excluded from the duplicate-code check only (`.sonarcloud.properties`, approved by the owner). It holds the same keys per language by design, so any wording change in both counted as copied code. All other rules still apply to it.
- 2026-12-24 rebrand to KazVault: only the name people see changed. Encryption labels, the data folders, registry key, app id, package name, URL scheme, token header and `INDEXARC_*` variables keep the old name so existing vaults open (table in `docs/ARCHITECTURE.md`, "KazVault name"). The GitHub repository is now `KazmaAI/KazVault`; GitHub redirects the old address. History files (this one, `CHANGELOG.md`, audits, ADRs) keep the name that was true when they were written.

- 2026-12-23: `cli.read` audits the entry id prefix, not the secret's name. `docs/design/R6.1-cli.md` said names; `docs/ARCHITECTURE.md` and `server/app.ts` say ids only, and the audit trail is readable while locked. The ids-only rule won and the design note was updated.
- 2026-12-23: the Files window path-grant model shipped in F4 after all. Grants persist in the main process, and a recent file from before the change is opened after one native confirmation, so recents keep working.
- 2026-12-23: tested modules with no production caller are kept and labelled, not deleted (AGENTS law 6). Untested dead code was deleted.
- 2026-12-23: a Windows release with no signing service now fails unless the repository variable `ALLOW_UNSIGNED_RELEASE` is `true`. Shipping unsigned has to be a stated choice.
- 2026-12-23: desktop spellcheck goes through the server when the public LanguageTool option is on. The server is the process that reads the option and applies the protected-note rule; the shell's engines stay offline.

- Phase 7.5 locked policy: spellcheck routes stay token-only reachable while locked (deliberate, documented in `server/app.ts` + route-matrix). Rationale: endpoints serve only client-supplied words and local dictionaries; public-LT egress remains separately opt-in (`languagetool_enabled`). The deadline/concurrency/cap hardening is the substantive fix.
- Phase 7.3 Gemini residual: `@google/genai` exposes no fetch/redirect/cap hook, so redirect:"error" cannot be forced inside the SDK. Accepted because the endpoint is Google-fixed https (no user base URL) and oversized output text is discarded post-return. Revisit if the SDK gains transport injection.
- Phase 4 uses `Intl.PluralRules` and the existing typed dictionary unless a Paraglide compile step drops in without a Vite rewrite. Rationale: every current key must keep resolving. Logged again if the choice changes.
- Phase 6 does not start a SQLCipher C build while `cl`, `clang`, and `cc` are missing. Rustup may still be installed for the Rust crate. The per-record fallback is the expected store if a C compiler never appears.
- 2026-12-17 maintenance refresh: removed `build.electronDist` so electron-builder downloads the matching Electron runtime itself (Electron 44's lazy binary no longer populates `node_modules/electron/dist` after fresh `npm ci`); applied the minor/patch dependency group from PR #20 plus Vite 6.4.6 (critical audit fix) and aligned `@tiptap/extension-text-style` to 3.35.2; upgraded Actions pins (CodeQL 4.39.6, checkout 7.0.1, setup-node 7.1.0, upload-artifact 7.0.2, download-artifact 8.0.2, SignPath 3.0). Deferred major npm PRs #8–#16 (Electron 45 conflicts with the hardened Electron 44 shell; others need coordinated migrations).
- 2026-12-17 SonarCloud decision (Web:S7039): keep `style-src 'self' 'unsafe-inline'`. React sets inline style attributes across the UI and CodeMirror 6 injects `<style>` elements at runtime; CSP nonces/hashes cannot cover dynamically generated styles, so removing the allowance would break the editor and theming. The meta tag carries a `NOSONAR` with the rationale and `server/app.ts` mirrors it.
- 2026-12-17 SonarCloud decision (S6505): `npm ci --ignore-scripts` is safe here. `electron` 44 declares no install script, `esbuild` resolves its prebuilt optional-dependency binary at runtime, `@google/genai`'s preinstall is a no-op echo, and `protobufjs` only writes a CLI shim. CI and Docker builds run the real build steps explicitly afterwards.
