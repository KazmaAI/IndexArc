# IndexArc — Billion-Dollar Lab Architecture & In-Place Execution Plan

## 1. Executive Mandate & Non-Negotiables

IndexArc will be upgraded **in place** rather than rewritten from scratch. Keeping the hardened Electron shell (Electron 45 today) preserves months of working infrastructure (sandbox fuses, CSP, `asar` integrity, Azure Trusted Signing / SignPath pipelines, Storage v2 recovery, folder watcher, unidentified triage inbox, CLI, and E2E tests) while eliminating multi-webview rendering regressions across Windows, macOS, and Linux.

### Core Product Principles
1. **Desktop Footprint Acceptance:** A ~150 MB Electron distribution is accepted in exchange for deterministic 120 FPS Chromium typography, consistent ProseMirror/CodeMirror behavior, and identical bidirectional English/Arabic (EN/AR) rendering on every OS.
2. **Defense-in-Depth Security Without Friction:** Vault keys, KDF, and database pages move behind a Rust process boundary (`NAPI-RS` inside an isolated Electron `utilityProcess`), unlocked via Windows Hello / Touch ID, with zero internal HTTP server sockets and zero-IPC document sandboxing.
3. **Billion-Dollar Lab Craft:** Every surface enforces one strict design token scale (spacing, elevation, radius, typography), accessible primitives, crisp Lucide icons, unified toast/inline-check feedback, and visible vault health metrics.
4. **One Text Quality Standard (`VaultDocumentSurface`):** Rich notes, Markdown, JavaScript/TypeScript, JSON, SQL, `.env`, and plain text share the exact same container chrome, typography, search/replace, spellcheck, and local AI ghost-text predictions across both Scratchpad and the File Editor/Viewer.
5. **Low-Latency Local Intelligence:** Instant `cspell-lib` dictionary checks (EN/AR + live Vault Lexicon) combine with sub-200 ms local Ollama Fill-in-the-Middle (FIM) ghost text and hybrid lexical (`FTS5` BM25) plus semantic (`sqlite-vec`) search.

---

## 2. Target Reference Architecture

| Layer | Locked Production Choice | Architectural Rationale |
|---|---|---|
| **Desktop Shell** | **Hardened Electron 45** (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP, fuses, signed updates) | Matches 1Password 8, Signal Desktop, Notion, and Claude Desktop; avoids Linux WebKitGTK and macOS WKWebView RTL editor bugs. |
| **Trusted Core & Crypto** | **Rust Core (`NAPI-RS`)** inside an isolated Electron **`utilityProcess`** (`argon2`, `XChaCha20-Poly1305`, `zeroize`, OS Keychain / Biometrics) | Keeps master keys out of V8 heap memory, eliminates local HTTP bearer tokens, and adds hardware-backed Windows Hello / Touch ID unlock. |
| **Encrypted Storage** | **Static SQLCipher 4 (`rusqlite`)** + Atomic **`VACUUM INTO`** Snapshots | Stores records, `FTS5` full-text indexes, and `sqlite-vec` embeddings inside one portable encrypted `.vault` file without leaking plaintext index tokens on disk. |
| **Unified Text Surface** | **Headless TipTap (`@tiptap/markdown`)** + **CodeMirror 6** inside one **`VaultDocumentSurface`** | Lossless CommonMark + GFM storage for vault notes; mounts CodeMirror 6 `NodeView` blocks inside rich notes so embedded code matches standalone code files. |
| **Binary File Sandbox** | **Zero-IPC Sandboxed Frame / Worker** (`PDF.js` with `isEvalSupported: false`, `Mammoth`, `ExcelJS`) | Parses untrusted `.pdf`, `.docx`, and `.xlsx` files with `default-src 'none'` CSP and zero access to Electron preload bridges. |
| **Dictionary & Local AI** | **`cspell-lib` Worker** (EN/AR + Vault Lexicon) + **Ollama `/api/generate` (FIM)** & **`/api/embed`** | Delivers sub-5 ms spellcheck/lexicon completion, debounced inline ghost text, and multilingual EN/AR + code vector indexing completely offline. |
| **UI, State & i18n** | **React 19 + Tailwind v4 Tokens + Radix UI + Lucide + Zustand + Paraglide JS** | Eliminates 50-prop component drilling, inline CSS drift, emoji buttons, and broken 6-form Arabic pluralization. |
| **IPC & CLI** | **Typed Electron IPC (`ipcMain.handle` / `MessageChannelMain`)** + **OS Peer-Verified Named Pipe / Unix Socket** | Replaces Express HTTP; allows the CLI (`get`, `run`, `capture`) to talk securely to the unlocked desktop process without open TCP ports. |

---

## 2b. Status vs shipped reality (truth pass, 2026-12-10)

The table in §2 is the **target**. This section records what actually shipped, so no `[x]` below overclaims. Detail lives in `docs/REFACTOR_PROGRESS.md` slice notes and `docs/ADR-autonomous-decisions.md`.

| Target row | Reality |
|---|---|
| Desktop Shell | **Shipped.** Hardened Electron 45 (sandbox, contextIsolation, no Node integration, CSP, fuses, ASAR integrity). macOS artifacts are experimental/host-arch-only (audit 9.5). |
| Trusted Core (Rust) | **Partial.** `crates/vault-core` builds and is verified at startup (`vaultCoreReady()` boot round-trip); the live store/crypto remains TypeScript (Argon2id + AES-256-GCM in `server/crypto.ts`). Biometric unlock is a mock, not hardware-backed. |
| Encrypted Storage | **Partial (fallback is production).** Storage v2 shipped: SQLite (`node:sqlite`) + per-record AES-GCM + AAD + keyed `rowsum`, envelope companions with file-role AAD. SQLCipher 4, FTS5, and sqlite-vec did **not** ship (toolchain fallback in Phase 6 below is the live design). |
| Unified Text Surface | **Partial.** Shared surface chrome (`VaultDocumentSurface`) and CodeMirror-6 code blocks in notes shipped; notes remain HTML-stored — Markdown exists as converter/export and the Markdown editor surface, NOT as canonical note storage. |
| Binary File Sandbox | **Partial.** Parsing runs in a `worker_threads` worker with heap/deadline/size limits (folder scan since R3.1; Files window since audit 8.2) and fails closed in production/hosted without the worker. There is no zero-IPC sandboxed iframe; the renderer sanitizes HTML with DOMPurify. |
| Dictionary & Local AI | **Partial.** cspell-lib engines run server-side (EN/AR + user dicts) with a LanguageTool layer (10s deadline, bounded concurrency); ghost text is wired via debounced `/api/autocomplete` (generate-based, not native FIM suffix streaming). Search is keyword scoring + cosine over stored vectors — no FTS5/sqlite-vec. |
| UI, State & i18n | **Partial.** React 19 + Tailwind v4 + Zustand slices shipped. Paraglide JS did NOT ship — the typed EN/AR dictionary in `src/utils/i18n.ts` is live; `Intl.PluralRules` exists as a utility/tests only and is not wired through the dictionary (Phase 4 decision, logged). |
| IPC & CLI | **Partial.** CLI works over the OS pipe/socket with HTTP fallback and read-only `iax_` tokens (capture requires the pairing token). **Express was NOT removed**: it runs in-memory inside the packaged app and over TCP in standalone/hosted modes. Typed Zod IPC contracts were not adopted as the replacement. |
| Phase 5 exit gate ("Express gone") | **Not met as written** — superseded by the in-memory-Express design above; packaged mode opens zero TCP ports, which was the security intent. |
| Phase 6 exit gate (SQLCipher migration) | **Not met as written** — Storage v2 (§2 fallback) is the production store; a future SQLCipher migration needs its own ADR + migration proof. |

---

## 3. Pillar 1 — Unified Text Architecture (`VaultDocumentSurface`)

Scratchpad notes and File Editor/Viewer tabs must never feel like two separate products.

* **Single Outer Chrome & Store:** Create `VaultDocumentSurface` backed by focused Zustand slices. It standardizes the header breadcrumb, document type/language pill, line/word statistics, unified `Ctrl/Cmd + F` find-and-replace bar, copy-confirmation feedback, and explicit **Editing** vs **Viewing (Read-Only)** state.
* **Canonical Markdown for All Vault Notes:** Replace HTML note persistence (`noteHtml.ts` workarounds) with strict CommonMark + GFM Markdown via `@tiptap/markdown`. Retire HTML-only underline and arbitrary text-color marks; support highlights cleanly via `==highlight==` syntax. Switching between **Rich Lens** (TipTap) and **Source Lens** (CodeMirror 6) must pass byte-and-semantic round-trip tests across nested lists, tables, code blocks, and mixed EN/AR text.
* **CodeMirror 6 Inside Rich Notes:** Register a custom TipTap `NodeView` backed by CodeMirror 6 for all fenced code blocks. Editing JS, TS, Python, SQL, JSON, or `.env` blocks inside a Scratchpad note shares the exact same syntax highlighting, bracket matching, keymaps, dictionary rules, and Ollama FIM ghost text as opening a code file directly.
* **Read-Only Safety for External Disk Files:** Vault notes autosave seamlessly into the encrypted database. Arbitrary user files opened from disk open in strict **Viewing** mode by default: text/code files require an explicit toggle before writing to disk, while `.pdf`, `.docx`, and `.xlsx` files stay strictly read-only with a one-click **Extract to Vault Note** action.

---

## 4. Pillar 2 — Shared Text Intelligence & Local Ollama Bus

One editor-agnostic TypeScript service feeds both ProseMirror decorations (TipTap) and CodeMirror 6 ghost-text widgets:

1. **Tier 0 — Sub-5 ms Dictionary & Live Vault Lexicon (`cspell-lib` Worker):**
   Run English and Arabic trie dictionaries in a dedicated Web Worker. Upon vault unlock, hydrate an in-memory **Vault Lexicon** containing saved Application names, environment keys, tags, and `[[Note Titles]]` to prevent false spellcheck squiggles and provide instant prefix completions.
2. **Tier 1 — LRU Cache + 150 ms Debounced Ollama Ghost Text:**
   Check an in-memory LRU prefix cache first; on miss, debounce keystrokes by 150 ms and stream from Ollama with an `AbortController` that aborts immediately on any new keystroke or cursor move. Support `Tab` to accept the full completion and `Ctrl/Cmd + Right Arrow` to accept one word or line at a time:
   * **Code, JSON, `.env` & Technical Blocks:** Call Ollama `POST /api/generate` using the native `suffix` parameter for Fill-in-the-Middle (FIM) on `qwen2.5-coder:1.5b` (`keep_alive: "30m"`).
   * **Bilingual EN/AR Prose & Rich Notes:** Call `qwen3.5:0.8b` or `qwen3.5:2b` with thinking mode explicitly disabled (`think: false`) so latency stays under 200 ms.
3. **Tier 2 — Hybrid Lexical + Semantic Vault Search:**
   Replace legacy single-prompt embedding calls with batched Ollama `POST /api/embed` using `qwen3-embedding:0.6b` (multilingual EN/AR + code support). Pair `FTS5` BM25 (exact key/identifier lookup) with `sqlite-vec` cosine similarity (semantic recall and top-3 context injection for ghost text). Enforce `ai_cloud_consent` before any external cloud provider call.

---

## 5. Pillar 3 — Six-Phase In-Place Execution Roadmap

### Phase 1: Design System Consolidation, Zustand Refactor & Vault Trust Chrome
* **Deliverables:**
  * Audit `index.css` and component styles; replace one-off inline styles, radii, and shadows with unified Kazma dark/light theme tokens.
  * Replace all emoji status/action buttons (`📌`, `🔒`, `🛡️`) with Lucide icons (`16px`/`18px` stroke consistency).
  * Replace scattered `copied` flags and ad-hoc status bars with one global Toast + inline checkmark feedback system.
  * Introduce **Radix UI** primitives for accessible dialogs, dropdowns, popovers, and tooltips with proper keyboard focus rings.
  * Decompose `EditorPanel`'s ~50 props into modular **Zustand** stores (`useDocumentStore`, `useEditorUiStore`, `useVaultHealthStore`).
  * Surface a **Vault Trust Card** on Home displaying encryption parameters, lock policy, last backup time, and one-click backup restore verification.
* **Exit Gate:** Zero visual regressions in dark/light themes; `EditorPanel` prop count under 10; all existing Vitest and Playwright E2E suites green.

### Phase 2: Canonical Markdown Migration, `VaultDocumentSurface` & Parser Sandbox
* **Deliverables:**
  * Build an automatic pre-migration vault backup plus an idempotent HTML-to-Markdown note converter with golden test fixtures (tables, nested lists, code fences, hard breaks, Arabic/English mixed blocks).
  * Implement `VaultDocumentSurface` unifying Scratchpad and File Editor/Viewer around `@tiptap/markdown` (Rich Lens) and CodeMirror 6 (Source Lens + fenced-code `NodeView`).
  * Add `[[wikilink]]` autocomplete and a collapsible Backlinks panel for vault notes.
  * Isolate `PDF.js` (`isEvalSupported: false`), `Mammoth`, and `ExcelJS` inside a sandboxed zero-IPC `iframe` + Worker (`CSP: default-src 'none'; script-src 'self'`) communicating exclusively via structured-clone `postMessage`.
* **Exit Gate:** 100% lossless Rich-to-Source-to-Rich round-trip tests pass; sandbox escape test confirms parser context cannot invoke any Electron IPC channel; external files never mutate on open.

### Phase 3: Shared Text Intelligence Bus (Dictionary + Ollama FIM + Embeddings)
* **Deliverables:**
  * Build the unified `TextIntelligenceService` driving inline ghost-text widgets and spellcheck decorations in both TipTap and CodeMirror 6.
  * Connect `cspell-lib` (EN/AR) + dynamic Vault Lexicon hydration on unlock/lock (clearing lexicon immediately on vault lock).
  * Wire 150 ms debounced Ollama `/api/generate` FIM streaming (`qwen2.5-coder:1.5b` for code/config, `qwen3.5:0.8b` or `2b` with `think: false` for EN/AR prose), LRU prefix cache, `AbortController` cancellation, `Tab` full accept, and `Ctrl/Cmd + Right Arrow` partial accept.
  * Upgrade background indexing to batched Ollama `POST /api/embed` (`qwen3-embedding:0.6b`) with graceful fallback when Ollama is offline.
* **Exit Gate:** Typing frame times remain smooth at 60/120 FPS on 100 KB+ documents; rapid keystrokes cancel stale Ollama streams cleanly; offline mode degrades gracefully to `cspell-lib` + Vault Lexicon without errors.

### Phase 4: ICU Arabic/English Localization & Power-User Velocity
* **Deliverables:**
  * Migrate the ~2,800-line `src/utils/i18n.ts` dictionary incrementally to **Paraglide JS** (ICU MessageFormat) supporting all six Arabic plural categories (`zero`, `one`, `two`, `few`, `many`, `other`) plus `Intl` number/date formatting.
  * Convert directional CSS to Tailwind logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `text-start`, `border-s-*`) and enforce per-paragraph `dir="auto"` bidi isolation in editors.
  * Upgrade `Ctrl/Cmd + K` into a unified command & search omnibar (fuzzy-searching secrets, apps, `.env` sets, notes, files, and quick actions with instant preview and keyboard hints).
  * Add a global OS Quick-Capture shortcut (and CLI `capture` subcommand) sending text/clipboard directly into Unidentified Triage.
  * Add Secret TTL / expiry metadata with "Rotating Soon / Expired" attention badges.
* **Exit Gate:** Full RTL layout and 6-form Arabic plural unit tests pass; global quick capture works while app window is unfocused.

### Phase 5: Replace Express HTTP Server with Typed IPC & Secure CLI Socket
* **Deliverables:**
  * Define strict TypeScript/Zod domain contracts (`vault:*`, `notes:*`, `files:*`, `search:*`, `ai:*`) routed through Electron `ipcMain.handle` and `MessageChannelMain` streams—designed 1:1 like future Rust command signatures.
  * Remove the internal Express 4 HTTP server, random localhost port binding, and HTTP bearer-token plumbing from Electron.
  * Upgrade the CLI (`get`, `run`, `capture`) to communicate with the running main process over an OS-permissioned Unix Domain Socket (`0600` on macOS/Linux) or user-SID-restricted Named Pipe (Windows).
* **Exit Gate:** Zero open TCP ports when IndexArc runs; Express dependency removed; full E2E and CLI integration tests pass.

### Phase 6: Rust Vault Core (`NAPI-RS`), Static SQLCipher 4 & Biometric Unlock
* **Deliverables:**
  * Create a Rust workspace (`crates/vault-core`) loaded via `NAPI-RS` inside a dedicated Electron `utilityProcess`.
  * Move `Argon2id` KDF, wrapped key hierarchy, `XChaCha20-Poly1305` envelope encryption, `zeroize` secret wiping, and Rust-timed clipboard auto-clear into `vault-core`.
  * Migrate Storage v2 cleanly (with automated backup and rollback verification) into a single static **SQLCipher 4** database housing vault tables, `FTS5` BM25 indexes, and `sqlite-vec` vectors, using WAL checkpointing + `VACUUM INTO` for single-file USB portability.
  * Add optional **Windows Hello** (`Windows.Security.Credentials.UI`) and **macOS Touch ID / Keychain** key-unwrapping unlock alongside master password entry.
* **Exit Gate:** `cargo test` property/crypto/migration suites green; Storage v2 -> v3 migration verified against real backup fixtures; master key never enters renderer or Node UI heap; signed release artifacts pass verification.
* **Approved toolchain fallback:** If the host cannot compile vendored SQLCipher (missing Perl, NASM, or a C compiler) after three distinct fix attempts, use `rusqlite` with the `bundled` feature plus RustCrypto `XChaCha20-Poly1305` and AAD per-record encryption. Encrypted inverted and vector index blobs stay in `Zeroizing` memory only while the vault is unlocked. Plaintext tokens and embeddings never touch disk. Record the rationale in `docs/ADR-autonomous-decisions.md`.

### Phase 7: Final Proof
* Typecheck, production build, `cargo test` when the Rust crate exists, full `vitest run`, and Playwright smoke.
* No `.skip` or `.only` introduced to force a green run.
* Express is gone from the Electron runtime. BrowserWindows keep `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, and strict CSP. Master keys never cross IPC into the renderer.
* `docs/RELEASE_VERIFICATION_REPORT.md` records commands, counts, and the architecture summary. `docs/REFACTOR_PROGRESS.md` is entirely `[x]`.

## 6. Execution laws

1. Upgrade in place. Do not migrate to Tauri. Do not rewrite the Electron shell. Electron major upgrades are allowed when the full CI run is green.
2. Work slice by slice from `docs/REFACTOR_PROGRESS.md`. Mark `[-]` while implementing, `[x]` only after typecheck and the slice tests pass, then commit locally.
3. Never `git push`. Never weaken or skip an existing assertion to force green.
4. Single-run test commands only (`npx vitest run`, `npx playwright test`, `cargo test`). No watch mode and no interactive prompts.
5. External disk files open read-only until the user enables editing. Tests use temporary fixtures only.
6. After context compaction, read this file and `docs/REFACTOR_PROGRESS.md` before editing application code.