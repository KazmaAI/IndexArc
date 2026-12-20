## Preserve encrypted records across Rust upgrades (2026-12-20)

**Developer** · Update the vault algorithms together and draw nonces from the OS.

The native reader checks pre-upgrade ciphertext fixtures and obtains fresh nonces from SysRng.
