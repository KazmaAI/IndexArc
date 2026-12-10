# Autonomous decisions

Decisions made while executing `docs/INDEXARC_MASTER_PLAN.md` without stopping for a preference question. Fallback entries appear only after three distinct attempts fail.

## 2026-12-06 — Phase 0 toolchain snapshot

- Branch `feat/billion-dollar-upgrade` was created from `main` at `3bd4aea`. The tracked tree was clean, so no pre-upgrade snapshot commit was required.
- Vault JSON copies (not SQLite) were stored under `tmp/pre-upgrade-vault-backup/20261206-024115/`. `tmp/` stays gitignored.
- Node `v26.13.1`, npm `11.20.0`. `rustc`, `cargo`, `cl`, `clang`, and `cc` are not on PATH.
- Ollama answers on `127.0.0.1:11434`. Installed models: `gemma3:4b`, `qwen3:4b`, `qwen3.5:4b`, `nexuz/qwen3.5-agent:4b`, `SparkLLM/Spark-X2.6-4B:latest`, `llama3.2:latest`, `bge-m3:latest`, `qwen2.5:7b`. The plan's small coder, prose, and embedding tags are not installed. Phase 3 will prefer those tags and fall back to an installed local model when a tag is missing. No model pull during Phase 0.
- `npm run lint` (`tsc --noEmit` and `tsc -p tsconfig.electron.json`) exited 0.
- Baseline `npx vitest run`: 67 files, 461 tests, all passed.

## 2026-12-06 — SQLCipher and Express

- `rustc` 1.100.1 was installed with `rustup-init -y`. `cl`, `clang`, and `cc` are still absent, so vendored SQLCipher and `rusqlite` with the `bundled` feature cannot be compiled. `crates/vault-core` therefore implements Argon2id, XChaCha20-Poly1305, a legacy AES-256-GCM reader, `zeroize`, a mock biometric unwrap, and SHA-256 checksums. `cargo test` passed 5 tests. A C compiler is required before the encrypted SQLite file replaces the TypeScript store.
- The Electron utility process no longer calls `listen`. `INDEXARC_NO_LISTEN=1` makes `server.ts` answer the shell over `parentPort`, and the window is `indexarc://app/`. Express still implements the routes in memory so the existing handlers stay. Vitest servers still bind a port. The CLI prefers `runtime.json` `pipe` and falls back to HTTP.
- Bundled SQLite compiled with MinGW gcc 15.2.0 for the `x86_64-pc-windows-gnu` target. SQLCipher was not used: it needs OpenSSL, Perl, and NASM. The production vault file was not switched to that store.
- The Node-API addon is `native/vault-core.node`, linked with MSVC 14.52 from Visual Studio 2026 Build Tools. Node 26 and Electron both load it. The utility process calls `vaultCoreReady()` at startup and posts the result to the shell, which logs `vault-core napi 0.1.0 ready`. `cargo test --lib` leaves that module out of the test binary so N-API is not loaded outside Node. The dist manifest requires `vault-core.node`.

## 2026-12-10 — Whole-vault rollback (audit Phase 6.4)

- Decision: **accept the residual; no schema change in this phase.**
- What already holds: per-row AEAD (a disk-write attacker without the password cannot forge or read rows), file-role AAD (envelopes cannot be swapped across files), and the keyed `rowsum` over every row tag stored in `vault.db` meta (Phase 6.1 added tag-null mismatch, so plaintext injection also breaks it). Mixed swaps (new header + old `vault.db`, or vice versa) are detected because the rowsum is checked under the current vault key.
- What does not hold: wholesale rollback — replacing the entire data directory with an older, internally consistent copy (header, `vault.db`, manifest, all envelopes together). Every in-directory check then verifies, because the anchor itself was rolled back. No in-file `rev` binding can fix this; only an externally anchored monotonic checkpoint (e.g. a counter stored outside the vault root, or a signed log the user keeps elsewhere) can.
- Impact bounds: rollback only resurrects ciphertext the attacker already had; it cannot reveal content under a password they do not know, and rolling back past a password change makes the *new* password stop working, which the user notices immediately. The realistic attacker here already has write access to the user's disk.
- Revisit trigger: if hosted/multi-device sync ever lands, rollback resistance becomes load-bearing (server-side monotonic rev in the header, verified against a server-held counter) and must be designed then, with a migration — not bolted onto the local store now.
- Emergency snapshots are the sanctioned rollback path and now require master-password re-authentication (Phase 6.2), which is the user-visible control for intentional restores.

## 2026-12-10 — macOS support level (audit Phase 9.5)

- Decision: **macOS desktop artifacts are experimental, host-architecture-only, and officially unsupported** until per-arch native builds and notarization are funded.
- Rationale: CI `macos-latest` runners are Apple Silicon; `scripts/build-native.mjs` builds `vault-core.node` for the host arch only, and `desktop:mac` packages `--x64 --arm64` — so the x64 artifact silently ships an arm64 native addon that Intel Macs cannot load. There are no signing/notarization credentials in this environment to do the job properly.
- Mitigation shipped now: README states the limitation explicitly ("use the Docker/web build on macOS"), and the workflow matrix carries the same warning at the macOS entry so a future maintainer sees it before touching the job.
- Revisit trigger: funded signing identity + per-arch addon builds in CI (one runner per arch), then re-enable with a packaged-smoke test per arch.

## 2026-12-10 — ExcelJS dependency strategy (audit Phase 2.3)

- Decision: **keep `exceljs@4.4` and pin its vulnerable transitives via npm overrides** (`unzipper@^0.12.5`, `uuid@^11.1.1`; plus `tar@^8.1.6` for the dev chain) instead of a blind major upgrade or a reader rewrite.
- Reachability: the app only calls `workbook.xlsx.load(buffer)` — unzipper's Zip-Slip write-to-disk APIs are not reachable from buffer loads... and parsing now runs in the isolated parse worker (folder scan + Files window) with declared+streamed-actual zip budgets before ExcelJS ever sees the bytes (audit 8.1/8.2).
- The lazy `@aws-sdk/client-s3` require inside unzipper's unused `s3_v3` path is externalized in the esbuild bundles (see `package.json` build externals) — it is never loaded at runtime.
- Production audit after overrides: 0 high/critical (Phase 11 proof). Revisit if ExcelJS publishes a patched major or a maintained successor with a compatible buffer API.
