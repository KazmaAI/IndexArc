# KazVault — portable local vault + AI assistant

<p align="center">
  <strong>Ultra-Secure, Portable Local Vault + AI Assistant</strong>
</p>

<p align="center">
  <img src="docs/screenshots/v2.1.0/01-home-dark.png" alt="KazVault vault home screen" width="100%" />
</p>

<p align="center">
  <a href="#key-features--capabilities">Features</a> •
  <a href="#installation--setup-guide">Installation</a> •
  <a href="#ai-engine-configuration">AI Setup</a> •
  <a href="#keyboard-shortcuts">Shortcuts</a> •
  <a href="#security--data-protection">Security</a> •
  <a href="#documentation">Docs</a>
</p>

---

## Executive Overview

**KazVault** is a zero-telemetry, portable personal vault and AI intelligence suite built for developers, engineers, operators, and power users. It provides an all-in-one environment to store, organize, query, and refine sensitive API keys, tokens, secrets, environment configs, shell commands, notes, applications, and private knowledge.

Unlike cloud password managers or traditional note apps, **KazVault keeps vault data local** and stores it next to the executable in a portable directory structure (`data/` + `config/`). Cloud AI providers are optional; they receive processed content only after the user configures a provider and gives cloud consent. You can copy the entire folder onto a USB stick and run it on any computer without administrator privileges. (Deliberate exceptions to a fully trace-free folder: the vault-root registry pointer + AppData marker, emergency-snapshot directories, and the Chromium profile — see SECURITY.md.)

**Limitations, stated plainly:** there is **no multi-device sync** and **no offline browser vault** (remote use needs the always-on host you set up below; the packaged desktop EXE cannot serve a tunnel). In hosted mode the host decrypts server-side and therefore **sees plaintext while unlocked** — the host is part of your trusted computing base.

---

## Key Features & Capabilities

### 🔒 1. Secrets & Key Vault Management
- **Multi-Extract Ingestion**: Paste a blob of text (e.g. an entire `.env` file or terminal output) and KazVault automatically parses out all embedded API keys, JWTs, AWS credentials, Telegram IDs, and tokens into individual structured candidates.
- **Strict Naming & Freeform Types**: Every secret requires a user-approved name and custom type (`telegram user id`, `github PAT`, `AWS production secret`).
- **Unidentified Inbox**: Candidates missing names or types are safely parked in the **Needs Review** inbox on Home until you label them.

### ✍️ 2. Advanced Scratchpad Notepad
- **CSpell Trie Engine**: Powered by `cspell-lib` and binary Arabic Tries (`ar.trie.gz`) with $O(L)$ Trie lookups.
- **Developer Technical Dictionary**: Includes developer terms (`checkpointer`, `hardcoded`, `autocompletion`, `proofread`, `scratchpad`, `indexarc`, etc.) to prevent false red underlines on code tokens.
- **Custom Right-Click Context Menu**:
  - Right-clicking any word under the cursor detects the token without needing manual selection.
  - Offers high-precision spelling suggestions.
  - **`Add "[word]" to Dictionary`**: Appends the word to `config/user_dict.txt` so it is permanently remembered across app restarts.
  - **`Ignore "[word]"`**: Appends the word to `config/ignored_words.txt` so it is permanently ignored across app restarts.
- **Inline Ghost-Text Predictions**:
  - Copilot-style live text predictions appear as faint, italicized gray ghost text directly ahead of your typing cursor inside the text box.
  - Features an anti-duplication filter (`extractContinuation`) preventing text cloning across all LLM backends.
  - Press **`Tab ↹`** or **`Right-Arrow`** to accept predictions, or **`Esc`** / type to dismiss.
- **AI Rephrase & Proofread**: Rewrite text across 6 tones (*Human, Professional, Technical, Concise, Formal, Casual*) or proofread with AI or automatic local CSpell Trie fallback.

### 🔍 3. Ask Intelligence & Hybrid Search
- **Bilingual Natural Language Search**: Query your vault in English or Arabic (*e.g. "telegram id", "معرف تيليجرام", "bot token"*).
- **Hybrid Search Engine**: Combines BM25 keyword matching with Cosine similarity vector embeddings (`VectorChunk`s).
- **AI Summarized Answers**: When an AI model is active, Ask generates a concise natural-language response directly referencing matching vault entries.

### 📁 4. Folder Scanner & Directory Watcher
- **Multi-Format Ingestion**: Recursively scans folders and extracts secrets from `.txt`, `.env`, `.json`, `.docx` (via Mammoth), `.pdf` (via PDF-Parse), `.xlsx` (via ExcelJS), and source code files.
- **Live Folder Watcher**: Monitors designated directories using a debounced `fs.watch` pipeline and automatically flags newly added secrets in review sessions.

### 📚 5. Library & Duplication Management
- **Filter Chips**: Instant filtering by family (*Secret, Command, Note, Unknown, Attention*).
- **Duplicate Finder**: Identifies duplicate values or similar entry names across your vault and provides one-click bulk cleanup.

### 🔐 6. Bank-Grade Security & Portability
- **AES-256-GCM Encryption**: Master password protection with Argon2id key derivation (64 MiB, t=3, p=4); failed unlock attempts are throttled with an escalating delay.
- **Automatic Backups**: A timestamped backup on every startup (`backups/vault-<stamp>.json`, last 10 kept), plus rolling emergency snapshots shortly after changes (last 15 per location).
- **Portable by design**: Configuration (`config/`) and data (`data/`) live in the application folder. The only copies kept elsewhere are encrypted emergency snapshots and a pointer to the vault folder (registry + AppData), so a reinstall or wiped folder can be recovered — see [SECURITY.md](./SECURITY.md).

---

## Installation & Setup Guide

### Option A: Pre-compiled Desktop Releases (Windows)

Download the latest release from GitHub or use the pre-built executables:

| Build Output | Path | Description |
| :--- | :--- | :--- |
| **Portable Build** | `dist-desktop/KazVault-Portable-2.1.0.exe` | Zero installation. Double-click to run directly from USB or any folder. |
| **Setup Installer** | `dist-desktop/KazVault-Setup-2.1.0.exe` | Standard Windows installer with Start Menu & Desktop shortcuts. |

> **macOS status (audit 9.5):** macOS builds are **experimental and host-architecture only**. The CI `macos-latest` runners are Apple Silicon, so the bundled `vault-core.node` native addon is arm64 in every mac artifact — Intel Macs cannot load it. Until per-architecture native builds and notarization are funded, treat macOS desktop artifacts as unsupported; use the Docker/web build on macOS.

---

### Option B: Running from Source (Developer Setup)

#### Prerequisites
- **Node.js**: Version 24 or higher
- **Rust toolchain** (+ MSVC Build Tools on Windows) for the `vault-core` native addon: run `npm run build:native` once after `npm install` (the `desktop*` scripts do it automatically)

#### Step 1: Clone Repository
```bash
git clone https://github.com/KazmaAI/KazVault.git
cd KazVault
```

#### Step 2: Install Dependencies
```bash
npm install
```

#### Step 3: Run Development Web Server
```bash
npm run dev
```
Open [http://127.0.0.1:3000](http://127.0.0.1:3000) in your browser. (Bound to `127.0.0.1` only).

#### Step 4: Run Electron Desktop App
```bash
npm run desktop
```

#### Step 5: Build Production Executables
```bash
# Build web production bundle & server
npm run build

# Package Windows portable & installer executables
npm run desktop:win
```

---

## Self-Hosting with Cloudflare Tunnel

Single-owner remote mode (`HOSTED=1`); no multi-tenant accounts. The trusted host runs KazVault, Cloudflare Tunnel, and your existing **encrypted** vault.

1. **Cloudflare:** create a Tunnel, add a Public Hostname whose service is `http://indexarc:3000`, and protect it with a Cloudflare Access application allowing only `OWNER_EMAIL`. Copy the tunnel token, team domain, application AUD tag, public `https://` hostname, and owner email.
2. **Configure:** `cp .env.example .env`. Set `CF_TUNNEL_TOKEN`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `OWNER_EMAIL`, `INDEXARC_ALLOWED_HOSTS`, `INDEXARC_PUBLIC_ORIGIN`, `INDEXARC_API_TOKEN`, and `INDEXARC_SETTINGS_KEY`.
   ```bash
   openssl rand -hex 32       # INDEXARC_API_TOKEN
   openssl rand -base64 32    # INDEXARC_SETTINGS_KEY
   ```
   `INDEXARC_ALLOWED_HOSTS` is the public hostname; `INDEXARC_PUBLIC_ORIGIN` is `https://<public-hostname>` with no trailing slash. Keep `INDEXARC_ALLOW_BOOTSTRAP=0`. `INDEXARC_SETTINGS_KEY_FILE` can point to a mounted base64 32-byte Docker secret instead of `INDEXARC_SETTINGS_KEY`.
3. **Vault:** restore or mount the existing encrypted data volume at `/app/data`. Note the layout: `INDEXARC_ROOT=/app/data` means vault files live under `/app/data/data/…` inside the volume. Unencrypted or incomplete configuration makes startup fail closed. `INDEXARC_EMERGENCY_DIR`, if set, must remain inside `/app/data`. Optional `TRUSTED_PROXY_IPS` is a comma-separated allowlist, never `*`.
4. **Run:** `docker compose up -d --build`. The `indexarc-data` and `indexarc-workspace` volumes persist; **no host ports** are published. `cloudflared` reaches `indexarc:3000` on the private bridge. Folder scanning is limited to real directories inside `/workspace`, `/api/fs/list` is disabled, and removing vault encryption is blocked.
5. **Browser:** open `INDEXARC_PUBLIC_ORIGIN`. Pass Cloudflare Access, then enter `INDEXARC_API_TOKEN` when KazVault prompts. The token stays in browser memory, not `localStorage`; never put it in URLs. Reload clears it; `clearApiToken()` clears it explicitly.

**Security model:** Cloudflare Access *and* `X-IndexArc-Token` are both required. Origin and `Sec-Fetch-Site` checks remain enabled. The host runs server-side decryption and is part of your trusted computing base. Self-hosted only; no hosted multi-tenancy, plaintext vault, arbitrary provider URLs, or server-wide filesystem browsing.

## AI Engine Configuration

KazVault supports **3 AI Operating Modes**:

### 1. Local AI Mode (Ollama — 100% Offline & Private)
1. Install [Ollama](https://ollama.com).
2. Download recommended models:
   ```bash
   ollama pull qwen2.5:7b   # matches the default `ollama_llm_model`
   ollama pull bge-m3       # matches the default `ollama_embed_model`
   ```
3. Open KazVault **Settings** tab and set AI Provider to **Local (Ollama)**.

### 2. Cloud API Mode (Gemini, OpenAI, Groq, OpenRouter, Anthropic)
1. Get an API key from Google AI Studio, OpenAI, Groq, OpenRouter, or Anthropic.
2. Open KazVault **Settings** tab, select your cloud provider, and paste your API key.
3. Keys are stored locally inside `config/settings.json` — wrapped under an OS-sealed key in packaged desktop builds, and encrypted with `INDEXARC_SETTINGS_KEY` in hosted mode.

### 3. Heuristic Mode (No AI Required)
Without any AI provider configured, KazVault's built-in **regex & rule heuristic engine** continues to parse `.env` files, API tokens, commands, and notes completely offline.

---

## Folder Layout & Data Model

```
KazVault/                     ← Copy this entire folder for USB portability
├── config/                   ← Application configuration
│   ├── settings.json         # AI provider, API keys, models, language
│   ├── user_dict.txt         # Persistent custom dictionary words
│   └── ignored_words.txt      # Persistent ignored words
├── data/                     # Vault data
│   ├── vault.json            # Encrypted or plaintext vault entries
│   ├── vectors.json          # Search embeddings
│   ├── watched_folders.json  # Monitored directory configurations
│   └── scan_sessions.json    # Folder scan session history
├── backups/                  # Automatic timestamped backups (last 10 retained)
├── dist/                     # Compiled web application and server bundle
├── docs/                     # Full technical documentation
├── electron-main.cjs         # Electron main process
├── server.ts                 # Express backend server
└── package.json
```

---

## Keyboard Shortcuts & Controls

| Shortcut | Context | Action |
| :--- | :--- | :--- |
| **`Tab ↹`** or **`→`** | Scratchpad Editor | Accept inline ghost text prediction |
| **`Escape`** | Scratchpad Editor | Dismiss ghost prediction / Close context menu |
| **Right-Click** | Scratchpad Editor | Open Spelling Context Menu (Suggestions, Add, Ignore) |
| **`Ctrl + Z`** | Scratchpad Editor | Undo text edit |
| **`Ctrl + Y`** | Scratchpad Editor | Redo text edit |

---

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `INDEXARC_ROOT` | Application directory | Override portable root directory location |
| `GEMINI_API_KEY` | None | API key override for development |
| `PORT` | `3000` | HTTP backend server port |
| `HOST` | `127.0.0.1` | Bind interface (loopback default; `HOSTED=1` Docker sets `0.0.0.0` on the private bridge) |

---

## Documentation Index

Full technical documentation is located in the [`docs/`](./docs/README.md) directory:

- 📖 **[User Guide](./docs/USER_GUIDE.md)** — Comprehensive usage instructions, workflow guide, and AI setup.
- 🏗️ **[Architecture & Data Model](./docs/ARCHITECTURE.md)** — Process model, CSpell Trie engine, vector search, and encryption.
- 🔌 **[API Reference](./docs/API_REFERENCE.md)** — Complete `/api/*` endpoint documentation.
- 💻 **[Developer Guide](./docs/DEVELOPER_GUIDE.md)** — Development workflow and extension guides.
- 📦 **[Build & Release Guide](./docs/BUILD_AND_RELEASE.md)** — Packaging, code signing, and distribution.
- 🛡️ **[Security Policy](./SECURITY.md)** — Threat model, local encryption scheme, and Zero-Secrets compliance.

---

## License

KazVault is free software: you can redistribute it and/or modify it under the terms of the
**GNU General Public License, version 3** ([LICENSE](./LICENSE)).

Copyright (C) 2026 Mubder

It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the
implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

- Committers and reviewers: [Mubder](https://github.com/Mubder)
- Approvers: [Mubder](https://github.com/Mubder)

Only builds produced by this repository's GitHub Actions from a published release are signed, and
each signing request is approved by hand. Details: [docs/CODE_SIGNING.md](./docs/CODE_SIGNING.md).

## Privacy

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it. There is no telemetry, analytics
or crash upload. Each outbound connection is something the user turns on or starts:

- **Cloud AI providers** (Gemini, OpenAI, Anthropic, Groq, OpenRouter): only after the user adds an
  API key and gives cloud consent; the text being processed goes to the chosen provider.
- **Local AI (Ollama)**: talks to the Ollama address the user configures; downloading the Ollama
  installer happens only when the user asks for it.
- **Public LanguageTool grammar check** (languagetool.org): off by default.
- **Update check** (GitHub Releases): only when the user clicks *Check for updates*, or turns on
  the startup check (off by default).

Your vault never leaves your device unless you export it. Security details: [SECURITY.md](./SECURITY.md).
