## Security updates in packages (2026-12-24)

**Developer** · `semver`, `protobufjs`, `minimatch` and `katex` are on versions without known vulnerabilities. Three are pinned in `overrides`, because `electron-updater`, `electron-builder` and the Markdown editor still ask for older ones. Remove a pin once its parent package accepts the fixed version. `npm audit` reports none.
