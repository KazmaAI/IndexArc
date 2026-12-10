# Release verification — feat/billion-dollar-upgrade

Re-recorded 2026-12-10 after the audit-remediation plan (Phases 0–10).
Proof ran in a **clean git worktree** at HEAD `0a5116b` (plus `b2533a5`,
the packaged-smoke user-data isolation fix, exercised in the same tree):
`C:\Users\bAlfaris\AppData\Local\Temp\opencode\ia-clean`, detached HEAD,
fresh `npm ci`, native addon built from source. No pre-existing
`native/vault-core.node` or `dist/` was present.

## Commands and results (clean tree)

| Command | Result |
|---|---|
| `npm ci` | Exit 0 (install-scripts warnings for esbuild/protobufjs postinstalls; builds proceed via platform packages) |
| `npm run build:native` | Exit 0. `vault-core.node` built from `crates/vault-core` (MSVC) |
| `npm run lint` | Exit 0 (`tsc --noEmit` + `tsc -p tsconfig.electron.json`) |
| `npm run test:coverage` | Exit 0. **124 files, 653 tests passed.** Coverage: statements 69.37%, branches 57.55%, functions 75.06%, lines 72.6% (gates 65/50/70/68) |
| `npx vitest run` (GOOGLE_GEMINI_BASE_URL=official) | 652 passed + 1 load-sensitive timeout, fixed with explicit test timeouts (`95335a7`), then fully green under coverage above |
| `cargo test --manifest-path crates/vault-core/Cargo.toml --locked` | Exit 0 |
| `npm run bench` | Exit 0 (10k-entry budgets) |
| `npm audit --omit=dev --audit-level=high` | Exit 0. Remaining: 4 low, 5 moderate, **0 high/critical** |
| `npm audit --audit-level=high` | Exit 0. Remaining: 4 low, 16 moderate, **0 high/critical** |
| `docker compose --env-file .env.example config` | Exit 0 (valid; required vars from example) |
| `docker build -t indexarc-proof:phase11 .` | Exit 0 |
| Container smoke | `GET /api/ping` → HTTP 200 `{"status":"ok"}` with token; Docker HEALTHCHECK `healthy`; **zero `*.map` files in `/app/dist`** (deleted in runner stage) |
| `npm run build && npm run check:dist` | Exit 0. Dist manifest 230 files. Bundle budget: entry chunk **96,169 gzip bytes** (budget 150,000; was 871,848 before the lazy-surface split) |
| `npx playwright test` | **6 passed.** First cold run in the fresh tree: 1 flake (Files-window first test, cold engine init); isolated rerun and full rerun both green |
| `npm run desktop:win` | Exit 0. `IndexArc-Portable-2.1.0.exe` (164 MB) + `IndexArc-Setup-2.1.0.exe` (189 MB), unsigned (see Signing) |
| `node scripts/test-installer-preservation.cjs` | **PASS.** Install → marker data → reinstall over live data → vault+settings intact → CLI folder on PATH exactly once → uninstall removes only that PATH entry |
| `node scripts/test-packaged-smoke.cjs` | **PASS** after user-data-dir isolation fix (`b2533a5`): packaged app passes ASAR/dist integrity gate and reaches first-run password setup over CDP |

Load-sensitivity notes (honest residuals): two new tests needed explicit
timeouts (`server/long-op-guards.test.ts`, `server/languagetool-deadline.test.ts`
`beforeAll`) because first-use engine init under full parallel load can
exceed the 5s/10s defaults. The Playwright cold-start flake above is the
same class. No test was skipped, `.only`-ed, or weakened.

## Manual/security smoke coverage

Items from the plan's §11.2 are covered by automated suites run above:
route lock-matrix (`server/route-matrix.test.ts`, incl. Cache-Control and
locked-state policy per route), hosted config-failure matrix
(`server/hostedApp.test.ts`), Files-window edit/save/history + XLSX viewer
and vault lock/restart persistence (Playwright), packaged boot + integrity
(CDP smoke). Visual-only checks (spellcheck underline geometry EN/AR,
two-tab undo feel) were verified interactively during Phases 3–4 of this
remediation and are covered by component tests; they were not re-judged by
eye in this headless proof.

## Audit remediation summary (Phases 0–11)

Security/startup fail-closed defaults (bootstrap, hosted settings key, KDF
serialization + import ceilings, read-only CLI tokens, verify consent,
Ollama warm lock, sender-frame flush trust, JWKS damping); storage
integrity (plaintext-substitution refusal, rowsum tag-null mismatch,
restore/recovery re-authentication, rollback ADR); AI egress (effective
embed locality — closed a real secret-to-cloud-embed leak — paste
minimization, fetch hardening, protected-note overlap guard, LanguageTool
deadline); backend robustness (streaming zip verification, fail-closed
parser worker, off-main Files parsing, walk containment, hosted usages
root, long-op guards, cache races, fs bounds, import hardening);
packaging (lazy surfaces −776KB entry gzip, bundle budget in CI path, dist
extras check, Docker hygiene, macOS support decision); docs truth pass.

## Signing decision (11.3): UNSIGNED release posture

Artifacts from this proof are **unsigned** (electron-builder logged
"no code signing certificate configured" for every binary). Consequences,
documented in SECURITY.md and accepted explicitly here:

- Windows SmartScreen will warn; users must install manually from a
  trusted download.
- Auto-update **install** is disabled: `shared/updater.cjs` only installs
  on signed NSIS builds whose `app-update.yml` carries a `publisherName`;
  unsigned builds only notify + link to the release page.
- The CI workflow already supports Azure Trusted Signing / SignPath when
  the corresponding GitHub variables are set; until those secrets exist,
  the unsigned posture above is the release posture. Revisit trigger:
  signing secrets provisioned → flip to signed, verify publisher on every
  artifact, and enable update installs.

## Still open (accepted, tracked)

- No push performed (local commits only on `feat/billion-dollar-upgrade`).
- Wholesale vault-copy rollback remains undetectable in-vault (accepted
  residual, ADR Phase 6.4); per-arch macOS builds/notarization unfunded
  (macOS experimental, ADR Phase 9.5); Gemini SDK transport cannot force
  redirect/cap internally (residual noted in `server/ai/adapters/gemini.ts`).
- Remaining npm audit findings are low/moderate only (Milkdown/KaTeX chain
  et al.), zero high/critical in both prod and full audits.
