## Move the desktop shell to Electron 45 (2026-12-23)

**Developer** · Electron 44.10.1 to 45.8.2 (Chromium 156, Node 24.24).

The hardening is unchanged: sandbox, context isolation, no Node integration, CSP, fuses and ASAR integrity. The agent rules and the docs no longer pin the shell to Electron 44; a newer Electron major is allowed when the full CI run is green.
