## API keys stay protected after the Windows profile changes (2026-12-24)

**Everyone** · If the key that protects saved AI provider keys could no longer be opened, a newly saved API key was stored in plain text. KazVault now makes a new protection key when no saved API key depends on the old one, and keeps the old file. The health checklist is now in Arabic too.

**Developer** · `shared/settings-key.cjs`. The packaged tamper test reads the refusal from stderr (`INDEXARC_ERRORS_TO_STDERR=1`) and checks the exit code instead of showing an error box.
