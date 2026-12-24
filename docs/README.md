# KazVault Documentation

**KazVault** is a portable, local-first personal vault. Paste secrets, API keys, tokens, commands, and notes; the app multi-extracts values, requires a **name** for every secret, parks unidentified items until you label them, and answers questions in **English and Arabic** — all backed by optional local (Ollama) or cloud (Gemini/OpenAI-compatible) AI, with a deterministic heuristic fallback when no AI is available.

Everything lives in **one folder** (USB-safe), with optional AES-256-GCM encryption and automatic timestamped backups.

---

## Documentation set

| Document | Audience | What's inside |
|----------|----------|---------------|
| [User Guide](./USER_GUIDE.md) | End users | Install, unlock, paste & identify secrets, scratchpad, folder scanning, Ask, backups, tray, Ollama setup, troubleshooting |
| [Developer Guide](./DEVELOPER_GUIDE.md) | Contributors | Tech stack, project layout, dev workflow, how the Electron + Express + React pieces fit, how to add a feature, coding conventions |
| [Architecture & Data Model](./ARCHITECTURE.md) | Engineers | Process model, portable-root resolution, encryption, vault/vectors file formats, backups, AI provider abstraction, data-safety design |
| [API Reference](./API_REFERENCE.md) | Integrators | Every `/api/*` endpoint: method, path, request, response, and vault-lock behavior |
| [Build & Release](./BUILD_AND_RELEASE.md) | Maintainers / ops | Producing signed Windows/macOS/Linux builds, NSIS installer, code signing, data-safety on update/reinstall |
| [Audit Report](./AUDIT_REPORT.md) | Maintainers | 2026-09 deep audit: security findings (CRITICAL→LOW), correctness bugs, fix order |
| [Scratchpad & Protection Plan](./SCRATCHPAD_AND_PROTECTION_PLAN.md) | Maintainers | Scratchpad refactor design, Pin/Protect/Lock note-protection spec, industry-grade roadmap |
| [Industrial-Grade Roadmap](./INDUSTRIAL_ROADMAP.md) | Maintainers | **Authoritative build order** (2026-11) — what "industrial grade" means, phases R0–R6 with acceptance criteria, owner decisions, dependency map |
| [Key Lifecycle](./KEY-LIFECYCLE.md) | Security reviewers, maintainers | Every key and secret: where it comes from, where it lives, how it is rotated and destroyed |
| [Code Signing](./CODE_SIGNING.md) | Owner / release manager | Signing Windows releases: Azure Trusted Signing or SignPath Foundation, setup and verification |
| [Execution Plan](./EXECUTION_PLAN.md) | Maintainers | Previous build order (2026-09); Phases 1–3 shipped, remaining work moved to the roadmap |

Root-level docs that still apply:

- [`../README.md`](../README.md) — quick project overview.
- [`../SECURITY.md`](../SECURITY.md) — security policy and repository cleanliness rules.

---

## At a glance

- **Type:** Electron desktop app **and** a self-hosted web app (same codebase).
- **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4.
- **Backend:** Express 4 (bundled to a single `dist/server.cjs` via esbuild).
- **Desktop shell:** Electron 43 (`electron-main.cjs` + `preload.cjs`), packaged with electron-builder.
- **AI:** Ollama (local), Gemini, and OpenAI-compatible providers (OpenAI/Groq/OpenRouter/Anthropic/local OpenAI) — with an always-on heuristic engine.
- **Storage:** JSON files under a single portable root; optional AES-256-GCM at rest; atomic writes; timestamped backups.
- **Languages:** English + Arabic UI and search.

## Quick start

```bash
npm install
npm run dev            # web app at http://127.0.0.1:3000
# or
npm run desktop        # Electron shell (dev)
npm run desktop:win    # build Windows portable .exe + NSIS installer
```

See the [Developer Guide](./DEVELOPER_GUIDE.md) for the full workflow.
