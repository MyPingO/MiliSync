# MiliSync release artifact verification

This local release helper verifies the **staged installer bytes** and their signed version against the pinned updater public key before the release directory is promoted. It uses `minisign-verify` 0.3.0, the same verification library used by the pinned Tauri updater, with streaming verification for the current Tauri prehashed signature format. It performs no installation, publication, key generation or signing.

```powershell
cargo test --locked --manifest-path crates/milisync-release-verify/Cargo.toml
cargo run --locked --manifest-path crates/milisync-release-verify/Cargo.toml -- VERSION INSTALLER PUBLIC_KEY
```

The helper reads `INSTALLER.sig`; the signature and public key must use Tauri's outer base64 encoding. A successful check authenticates both the artifact and the signature's trusted comment before checking its version. A failure exits with a nonzero status. An invalid or missing version, tampered bytes, altered trusted comment, incorrect key, or invalid encoding prevents promotion. Current Tauri builds produce the supported prehashed signatures; legacy unprehashed signatures are intentionally rejected by this release gate.

The `.pub` sidecar comparison in the release script remains a convenient early check. It is insufficient proof that the private key matches the pinned public key: Tauri CLI 2.13.0 [`sign_updaters`](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.13.0/crates/tauri-cli/src/bundle.rs) only warns about a mismatch and still returns success. This helper is the cryptographic release gate.

## Test fixture provenance

Tests use only publicly available **public keys, signatures and the four-byte payload `test`**. No signing secret is included or generated. The versioned and unversioned vectors are copied from the `offline_tests` module in `tauri-plugin-updater` 2.14.1, [`plugins/updater/src/updater.rs`](https://github.com/tauri-apps/plugins-workspace/blob/128190689dbe59b59d344e01bf07b00862aa3791/plugins/updater/src/updater.rs). The versioned signature authenticates `2.0.0`; the unversioned vector originally comes from `minisign-verify`.

The upstream Tauri MIT notice is retained in `tests/fixtures/TAURI-LICENSE-MIT`. The verifier dependencies retain their own licences through Cargo; no cryptographic implementation is copied into MiliSync.
