# KazVault — Developer Guide

For contributors working on the KazVault codebase.

- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Prerequisites](#prerequisites)
- [Development workflow](#development-workflow)
- [How the pieces fit](#how-the-pieces-fit)
- [Frontend (src/)](#frontend-src)
- [Backend (server/)](#backend-server)
- [Electron shell](#electron-shell)
- [Configuration files](#configuration-files)
- [Adding a feature](#adding-a-feature)
- [Coding conventions](#coding-conventions)
- [Testing & verification](#testing--verification)

See also: [Architecture & Data Model](./ARCHITECTURE.md) · [API Reference](./API_REFERENCE.md) · [Build & Release](./BUILD_AND_RELEASE.md).

---

## Tech stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Frontend | React + React DOM | ^19.0.1 |
| Bundler / dev server | Vite (`@vitejs/plugin-react`) | ^6.2.3 |
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`, CSS-first, **no `tailwind.config`**) | ^4.1.14 |
| Icons / animation | `lucide-react` ^0.546.0, `motion` ^12.23.24 | |
| Backend | Express | ^4.21.2 |
| Language | TypeScript (bundler resolution) | ~5.8.2 |
| Server bundling | esbuild | ^0.25.0 |
| Desktop shell | Electron | ^43.1.0 |
| Packaging | electron-builder | ^26.15.3 |
| AI | `@google/genai` ^2.4.0 (Gemini) + Ollama (HTTP) + OpenAI-compatible providers | |
| File extraction | `mammoth` (docx), `pdf-parse` (pdf), `xlsx` (xlsx) | |

The app runs in two modes from **one codebase**:
- **Web app** — `tsx server.ts` serves the Express API and (in dev) Vite middleware.
- **Desktop app** — Electron (`electron-main.cjs`) forks the bundled server (`dist/server.cjs`) and loads the UI in a `BrowserWindow`.

---

## Repository layout

```
KazVault/
├── .github/workflows/desktop-builds.yml   # CI for desktop builds
├── assets/            # app/installer icon (icon.png)
├── build/installer.nsh  # NSIS installer customization
├── public/            # Logo1.png / Logo1.svg (served as favicon)
├── server/            # Express + AI backend (TypeScript)
│   ├── ai/            # heuristics.ts, providers.ts
│   ├── services/      # vault.ts, ask.ts, folderScan.ts, folderWatcher.ts, fsBrowser.ts
│   ├── crypto.ts      # AES-256-GCM helpers
│   ├── logs.ts        # in-memory ring log
│   ├── paths.ts       # portable root resolution + layout
│   ├── store.ts       # VaultStore persistence (+ backups)
│   └── types.ts       # backend types (authoritative)
├── src/               # React frontend
│   ├── components/    # all UI components (tabs + modals + cards)
│   ├── utils/i18n.ts  # EN/AR translations
│   ├── App.tsx        # app shell & state orchestrator
│   ├── main.tsx       # React entry
│   ├── types.ts       # frontend types (mirror of server)
│   ├── utils.ts       # small helpers (maskValue, readJson, ...)
│   ├── global.d.ts    # window.electronAPI typings
│   └── index.css      # Tailwind v4 import + theme + styles
├── electron-main.cjs  # Electron main process
├── preload.cjs        # Electron preload (contextBridge → window.electronAPI)
├── server.ts          # Express server entry (routes)
├── index.html         # Vite HTML entry
├── vite.config.ts     # Vite config
├── tsconfig.json      # TypeScript config
├── package.json       # scripts + electron-builder "build" config
├── Dockerfile
├── README.md
├── SECURITY.md          # Security policy and repository cleanliness rules
├── CHANGELOG.md
├── LICENSE            # GPL-3.0
├── bin/               # indexarc CLI
├── .signpath/         # SignPath artifact configurations (code signing)
└── docs/              # this documentation set
```

Runtime-created folders (never committed, excluded from the installer): `data/`, `config/`, `logs/`, `tmp/`, `backups/`, `dist/`, `dist-desktop/`, `.desktop-sandbox/`.

---

## Prerequisites

- **Node.js 24+** (pinned by `engines` in package.json and `.nvmrc`)
- **Rust toolchain** (pinned by `rust-toolchain.toml`) + MSVC Build Tools on Windows — required once to build the `vault-core` native addon: `npm run build:native` (produces `native/vault-core.node`). CI builds it in every job that needs it; a fresh checkout cannot build/test the packaged app without this step. `npm run desktop*` scripts run it for you.
- Windows 10/11 x64 to build the Windows targets (macOS builds are experimental/host-arch only — see README).
- Optional: [Ollama](https://ollama.com) and/or a cloud AI key for AI features.

```bash
npm install
```

---

## Development workflow

| Command | What it does |
|---------|--------------|
| `npm run dev` | Runs `tsx server.ts` — Express + Vite middleware at <http://127.0.0.1:3000>. Hot reload for the UI. |
| `npm run build` | `vite build` (UI → `dist/`) then esbuild bundles `server.ts` → `dist/server.cjs`. |
| `npm start` | Runs the built server (`dist/server.cjs`) with `NODE_ENV=production` unless it is already set. |
| `npm run lint` | `tsc --noEmit` + `tsc -p tsconfig.electron.json` — type-checks app, server, shared CJS, Electron, e2e, scripts and bin (there is no separate ESLint). |
| `npm test` | Unit and integration tests (Vitest). `npm run test:coverage` adds the server coverage gate. |
| `npm run test:e2e` | Builds first, then runs the Playwright Electron e2e suite (files window, vault lifecycle). |
| `npm run bench` | Performance budgets at 10k entries ([server/perf.bench.ts](../server/perf.bench.ts)): unlock, list, p95 save/update/delete and p95 Ask. Fails when a budget is exceeded; CI runs it on every push. |
| `npm run desktop` | Build, then launch the Electron shell (dev). Uses an isolated `.desktop-sandbox/` vault so your real data is untouched. |
| `npm run build:native` | Build `crates/vault-core` → `native/vault-core.node` (Rust). Required before first packaged build/test run. |
| `npm run desktop:win` | Native build + web/server build + dist check (incl. bundle budget) + electron-builder → portable `.exe` + NSIS installer. |
| `npm run desktop:pack` | Unpacked Windows folder only (`dist-desktop/win-unpacked/`). |
| `npm run clean` | Remove `dist/` and `dist-desktop/`. |

> **`npm run lint` is the primary verification gate** (it also fails on unused locals). Always run it before finishing a change. Also validate the Electron entry points with `node --check electron-main.cjs` and `node --check preload.cjs` after editing them.

Environment variables (all optional):

| Variable | Purpose |
|----------|---------|
| `INDEXARC_ROOT` | Force the portable data root. |
| `INDEXARC_DIST_DIR` | Location of built UI/server assets (set by Electron). |
| `PORT` | Server port (default 3000). |
| `HOST` | Bind address (default `127.0.0.1`). |
| `NODE_ENV` | `production` in packaged builds. |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` | Dev overrides for provider keys. |
| `DISABLE_HMR` | Disables Vite file watching (used by editing agents). |
| `INDEXARC_NO_LISTEN` | Set by the desktop shell: the server answers over the in-memory bridge and binds no TCP port. |
| `INDEXARC_CAPTURE_SHORTCUT` | Accelerator for quick capture (default `CommandOrControl+Alt+Shift+I`). |
| `INDEXARC_DICT_DIR` | Folder holding the spelling dictionaries. |
| `INDEXARC_SPELLCHECK_DEADLINE_MS` | Overall deadline for one spellcheck batch (default 10000). |
| `INDEXARC_SEARCH_ROOTS` | Extra folders searched for an existing vault. |
| `INDEXARC_RUNTIME_FILE` / `INDEXARC_TOKEN_FILE` / `INDEXARC_CLI_BIN` | CLI: where the runtime file, the stored token and the CLI binary live. |
| `INDEXARC_ERRORS_TO_STDERR=1` | Desktop: a fatal startup error is written to stderr instead of shown in a box. For automated tests; the app exits either way. |
| `INDEXARC_URL` / `INDEXARC_TOKEN` | CLI: server origin and token, instead of the runtime file and `kazvault login`. |
| `INDEXARC_ALLOW_HTTP` | CLI: `1` allows plain http to a host other than this machine. |
| `INDEXARC_PAIRING_TOKEN` | CLI: the server's pairing token, needed by `kazvault capture` (CLI tokens are read-only). |

Hand-run tools in `scripts/` that no npm script or workflow calls: `launch-devroot.cjs`, `swap-root.cjs` and `reinstall-local.cjs` (local install juggling), `restore-archive.js` and `verify-integrity.mjs` (recovery checks), `find-vaults.mjs` and `check-live-data.mjs` (locating vault data on this machine). Read a script before running it: several assume a Windows profile folder.

---

## How the pieces fit

```
                         ┌──────────────────────────────────────────┐
                         │              Electron main                │
                         │            (electron-main.cjs)            │
                         │  • resolves portable root                 │
                         │  • fork()s dist/server.cjs                │
                         │  • tray, Ollama IPC, spellcheck           │
                         └───────────────┬──────────────────────────┘
                                         │ fork (env: INDEXARC_ROOT, PORT, ...)
                                         ▼
   Browser / BrowserWindow      ┌──────────────────────┐        ┌───────────────┐
   ┌───────────────────┐  HTTP  │   Express server     │        │  AI providers │
   │  React UI (src/)  │◀──────▶│   (server.ts)        │◀──────▶│ Ollama/Gemini │
   │  App.tsx + tabs   │ /api/* │  routes → services   │        │ OpenAI-compat │
   └───────────────────┘        │  VaultStore (store)  │        └───────────────┘
                                 └───────────┬──────────┘
                                             ▼
                                 ┌──────────────────────┐
                                 │  Portable root files  │
                                 │  data/ config/ backups│
                                 └──────────────────────┘
```

- The **UI never touches the filesystem or AI directly** — it calls the Express API over `http://127.0.0.1:PORT`.
- In dev, Vite middleware is mounted inside the same Express server; in production, Express serves the static `dist/` build and Electron loads the window only after `/api/ping` responds.

---

## Frontend (src/)

State lives primarily in **`App.tsx`**, the shell/orchestrator (~1100 lines). It owns:
- the active **tab**, **theme** (dark/light), **language**, and **vault lock** state;
- **entries**, the **attention/needs-review** inbox, **logs**, **settings**, and **toasts**;
- paste/analyze, ask, folder-scan, and fs-browser flows;
- the three modals (**Clarify**, **Confirm**, and folder browser) and re-polls `fetchAll()` every 5s.

### Key components

| File | Role |
|------|------|
| `HomeTab.tsx` | Quick-paste + inline multi-extract candidate review (type/name editors, Save/Park) + "Needs Review" inbox + recent entries. |
| `ScratchpadTab.tsx` | Multi-tab notepad (localStorage), auto-analyze, save secret/note, rephrase, rename, spellcheck. |
| `FoldersTab.tsx` | Folder scan/watch UI + review session decisions. |
| `LibraryTab.tsx` | Full vault browser, filter chips, duplicate finder, bulk delete. |
| `AskTab.tsx` | Search (hybrid) + Rewrite (style selector). |
| `SettingsTab.tsx` | Language, AI provider config, encryption setup/remove, emergency snapshots, and the **Logs** viewer section. |
| `LockScreen.tsx` | Master-password unlock screen when vault is encrypted+locked. |
| `SetupChecker.tsx` | AI/Ollama readiness banner (install/start/pull in Electron). |
| `EntryCard.tsx` | Reusable entry card (status, masked value, actions). |
| `FsBrowserModal.tsx` | Server-side folder picker (web). |
| `ClarifyModal.tsx` | Identify/clarify an entry (name/type/reveal value). |
| `ConfirmModal.tsx` | Promise-based confirmation dialog. |

### i18n
`src/utils/i18n.ts` holds a bilingual (EN/AR) dictionary and `getTranslation(settings, key)`. **Every new UI string must be added to both languages** (and use the `{model}`-style interpolation where relevant).

### Styling
Tailwind **v4** via `@tailwindcss/vite`. There is no `tailwind.config` — theme tokens (fonts, colors) are defined in `src/index.css` with `@import "tailwindcss"`, an `@theme {}` block, and CSS variables for dark/light themes.

---

## Backend (server/)

Routes live in **`server/routes/*.ts`** (one module per area), mounted by `server/app.ts` (embedded in `server.ts` for the TCP modes); services do the work. The gating policy for every route is enumerated in `server/route-matrix.test.ts`. See the [API Reference](./API_REFERENCE.md) for the full endpoint list.

| File | Responsibility |
|------|----------------|
| `paths.ts` | Resolve the portable root (`getAppRoot`) and create the folder layout (`ensurePortableLayout`). |
| `store.ts` | `VaultStore`: atomic JSON persistence, encryption/lock, entries CRUD, vectors, watched folders, scan sessions, **backups**. |
| `crypto.ts` | AES-256-GCM: `deriveKeyAsync` (Argon2id current; PBKDF2 legacy read/upgrade only), `generateSalt`, `encryptString`, `decryptString`, envelope helpers. |
| `logs.ts` | In-memory ring buffer (max 300) mirrored to console. |
| `types.ts` | Authoritative backend types + `DEFAULT_SETTINGS`. |
| `ai/heuristics.ts` | LLM-free regex extraction + query expansion (the always-on fallback). |
| `ai/providers.ts` | Provider abstraction: Ollama/Gemini/OpenAI-compat, `analyzePaste`, `generateText`, embeddings, `resolveActiveProvider`. |
| `services/vault.ts` | Analyze → candidate → save/park/clarify + indexing (embeddings). |
| `services/ask.ts` | Hybrid keyword + semantic search and answer generation. |
| `services/folderScan.ts` | Recursive folder scan + text extraction from many file types. |
| `services/folderWatcher.ts` | `fs.watch`-based live re-scan of watched folders. |
| `services/fsBrowser.ts` | Server-side directory browser (roots + list). |

The server is bundled to a single **`dist/server.cjs`** so packaged builds need no `node_modules` at runtime.

---

## Electron shell

- **`electron-main.cjs`** — main process (Electron 45, hardened: sandbox, contextIsolation, no Node integration, CSP, fuses, ASAR integrity). Resolves the portable root, `utilityProcess.fork()`s the server with in-memory transport (`INDEXARC_NO_LISTEN=1` — the packaged EXE never opens a TCP port and **cannot serve a Cloudflare Tunnel**; use the standalone/Docker build for remote access), creates the window after the token-fingerprint `/api/ping`, manages the **tray**, Ollama IPC, and the Files window (whose DOCX/XLSX parsing runs in a worker thread, never on the main thread).
- **`preload.cjs`** — exposes `window.electronAPI` via `contextBridge`: 24 sender-checked invoke channels (folder picking, Ollama lifecycle, clipboard, doc read/write/backups, text crypto, spellcheck, file association, updater) plus the in-memory API token. Every handler verifies the caller is the main window's top frame on the app origin (`shared/ipc-trust.cjs`).

Details in [Architecture → Electron shell](./ARCHITECTURE.md#electron-shell).

---

## Configuration files

- **`tsconfig.json`** — ES2022, `moduleResolution: bundler`, `jsx: react-jsx`, `noEmit: true`, path alias `@/*` → project root, `.js`-extension imports allowed in TS.
- **`vite.config.ts`** — `react()` + `@tailwindcss/vite`, alias `@` → project root, HMR gated on `DISABLE_HMR`.
- **`package.json` → `build`** — electron-builder config (targets, `files` include/exclude, NSIS, portable). See [Build & Release](./BUILD_AND_RELEASE.md).

---

## Adding a feature

A typical end-to-end change touches these layers in order:

1. **Types** — add/adjust interfaces in `server/types.ts` (authoritative), then mirror in `src/types.ts`.
2. **Persistence** — if data is stored, add methods to `VaultStore` (`server/store.ts`) and, if a new file is needed, extend `ensurePortableLayout` in `server/paths.ts`.
3. **Service logic** — put non-trivial logic in a `server/services/*.ts` module.
4. **Route** — add the endpoint to the matching `server/routes/*.ts` module (mounted in `server/app.ts`). Decide its lock policy: add the prefix to `protectedPaths` in `server/app.ts` if it needs an unlocked vault, and record the policy in `server/route-matrix.test.ts` (the matrix test fails until every route has an explicit policy).
5. **Frontend** — call the endpoint from the relevant component/`App.tsx`, add UI, and register any new nav tab in the `Tab` type + sidebar.
6. **i18n** — add EN + AR strings in `src/utils/i18n.ts`.
7. **Electron (if needed)** — add an IPC handler in `electron-main.cjs` and expose it in `preload.cjs` + `src/global.d.ts`.
8. **Verify** — `npm run lint`, and `node --check` the `.cjs` files if changed.

> Follow the existing patterns and file conventions. Don't introduce a new library without confirming it's already used or truly required.

---

## Coding conventions

- **TypeScript everywhere** on the frontend and `server/` (the Electron process files are `.cjs`).
- **No comments unless they add real value** — the codebase favors self-descriptive code.
- **Zero-Secrets Compliance:** Never hardcode secrets, API keys, passwords, or personal credentials anywhere in tracked code or logs. Always use local `.env` files for developer overrides and adhere strictly to the guidelines in [SECURITY.md](../SECURITY.md).
- **Never log full secret values.** Mask in the UI (`maskValue`) and avoid writing secrets to logs.
- **Atomic writes** for any on-disk state (use `VaultStore` / `atomicWrite`).
- **Loopback by default** — desktop/standalone binds `127.0.0.1` only; `HOSTED=1` (Docker, private bridge, tunnel-only) is the documented exception. Never expose the standalone server on a LAN interface.
- Keep the **frontend free of direct filesystem/AI access**; go through the API.

---

## Commit convention

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<optional scope>): <imperative summary, ≤ 72 chars>

<optional body: what and why, wrapped at ~72 chars>

<optional trailers, e.g. Co-Authored-By:, BREAKING CHANGE:>
```

- **Types:** `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build` (packaging, deps, electron-builder), `ci` (workflows, Dependabot), `chore`.
- **Scopes** are optional and name the area: `server`, `ui`, `electron`, `security`, `deps`, `scripts`, …
- One theme per commit. A `!` after the type (`feat!:`) or a `BREAKING CHANGE:` trailer marks a breaking change (major version bump).
- User-visible changes get a line under `## [Unreleased]` in [`CHANGELOG.md`](../CHANGELOG.md) (Keep a Changelog format); releases are tagged `vMAJOR.MINOR.PATCH` (semver).

---

## Testing & verification

There IS an automated test suite — use it, and add tests with your change:

1. `npm run lint` — must pass with exit code 0 (type-checks everything shipped).
2. `npx vitest run` — the full Vitest suite (server, shared, routes, components; 650+ tests at time of writing). Never run `vitest` without `run` (watch mode holds the terminal). `npm run test:coverage` adds coverage gates.
3. `cargo test --manifest-path crates/vault-core/Cargo.toml --locked` — native addon tests.
4. `npx playwright test` (or `npm run test:e2e`, which builds first) — Electron e2e: Files window edit/save/history, XLSX viewer, vault lock/restart persistence.
5. `npm run bench` — performance budgets (10k entries); CI runs it.
6. `node --check electron-main.cjs` and `node --check preload.cjs` after editing the Electron files (also covered by lint).

Manual smoke still matters for editor feel (undo isolation, spellcheck geometry, ghost text): `npm run desktop` (dev shell, isolated sandbox) or a full `npm run desktop:win` build. Tests must use temporary roots/fixtures only — never a real vault.
