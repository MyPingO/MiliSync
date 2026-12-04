# Signed in-place updates — 0.3 candidate

This branch stages the first Windows-only updater. **It is not a released build.** The existing 0.2 installer does not contain an updater, and its next install must be manual. No GitHub Actions are required.

## Design

- The app uses Tauri's official Rust updater plugin, without additional JavaScript dependencies. The sidebar checks the public release feed after startup, and a dialog offers another check, release notes, and explicit installation.
- The Windows installer uses the existing current-user NSIS configuration and application identifier. Install only after completing active project actions and exporting any reviewed merge. Native installation waits for the current workspace lock, so it does not interrupt an active history write. The updater installs the application, not the workspace.
- The release feed is https://github.com/MyPingO/MiliSync/releases/latest/download/latest.json. The native check accepts stable three-part versions only, and the selected URL must match the exact repository, release tag, versioned installer name, and x64 NSIS format.
- The signed release build requires version-bound signatures, HTTPS, and no downgrades. Tauri verifies the artifact before launching the Windows installer. Release preparation also independently verifies the staged installer against the pinned public key with `minisign-verify`, then checks the authenticated signed version. The manifest helper's format checks are an additional gate, not the signature verifier.
- No installer is downloaded without an explicit install action. No user saves, project identifiers, account credentials, or history are sent in the update check. Development builds and the browser preview do not check the release feed.
- An unsigned Windows installer may still trigger Windows reputation warnings. Tauri updater signing is distinct from Authenticode.

Official references: https://v2.tauri.app/plugin/updater/ and https://docs.rs/tauri-plugin-updater/2.14.1/tauri_plugin_updater/struct.Update.html.

## Blocking release gates

The Rust lockfile has now been resolved for application version 0.3.0 and the pinned updater 2.14.1. Source and signature validation have been expanded. Do not distribute this branch or merge it into develop until the remaining native and UI checks have passed. A configured signing key and an actual Windows install/upgrade trial remain release requirements.

On a configured validation machine, use the committed dependency locks:

```powershell
npm ci
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
cargo test --locked --manifest-path crates/milisync-release-verify/Cargo.toml
npm run check
npm run test:updates
npm run test:storage
npm run test:browser
```

The candidate preserves the locked npm dependencies, changing only the root package version and test script. JavaScript manifest tests use artificial signatures to exercise format validation. The independent Rust verifier tests use authenticated public fixtures from upstream Tauri; no release signing key is part of those tests. See the verifier's fixture provenance in `crates/milisync-release-verify/tests/fixtures/provenance.json`.

The independent check is required because the pinned [Tauri CLI 2.13.0 signing path](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.13.0/crates/tauri-cli/src/bundle.rs) logs a warning when a signing key disagrees with the configured public key and can still return success. Successful bundling and a matching `.pub` sidecar do not prove that installed clients will accept the artifact.

The desktop-mode browser tests cover an available update, choosing Later without downloading, offline retry, progress, failed verification recovery, and the development-build message. They mock only the native IPC boundary; they do not prove that a Windows installer launched or that history survived an upgrade. In the current execution environment Chromium exits before loading the application because socket creation is denied, so those browser assertions and visual layout checks remain unexecuted.

## Executed integration validation

The [integrated candidate receipt](../validation/updater/0.3.0-integrated.json) records the December 2, 2026 merge of the validated production corpus and resource index into this feature branch. Its exact source tree passed 60 Node tests with one optional re-export-pair skip, seven update-manifest/release-source tests, nine signature-verifier tests, TypeScript checking, the frontend production build, Linux native compilation, one native unit test and clean-source release preflight. The unchanged storage crate retains its earlier 33-test result. Browser assertions, visual inspection, Windows packaging and install/upgrade acceptance remain open; no signing identity or signed installer was produced.

## One-time owner-controlled signing key

On the intended release machine, using the installed Tauri CLI:

```powershell
npm ci
$SigningDirectory = Join-Path $env:LOCALAPPDATA "MiliSyncSigning"
New-Item -ItemType Directory -Path $SigningDirectory -Force
npm run tauri -- signer generate --write-keys (Join-Path $SigningDirectory "milisync.key")
```

Choose a strong passphrase when prompted. Back up the private key securely outside the source repository and record its passphrase in a protected password manager. Never paste either into a chat, commit either to Git, or upload either as a release asset. The public key is not secret: review it and commit the content of the generated .pub file at src-tauri/updater-public.key. The release helper refuses to proceed without that pinned public key or if the supplied private key's companion .pub file differs. After building, independent signature verification also proves that the actual signing key matches the pinned key; a matching companion file alone is insufficient. The same signing identity must be used for all subsequent updates; losing it requires a new manually installed trust anchor.

If a separate build machine produces an installer, the release owner can use the Tauri signer to sign it on the protected signing machine. Use the same version-bound signing procedure and verify the build provenance before signing. Do not distribute a build generated with a temporary key.

## Local release packaging

Set the same new stable version in package.json, package-lock.json, src-tauri/Cargo.toml, its lockfile, and src-tauri/tauri.conf.json. Commit the verified sources before building.

```powershell
.\scripts\windows-release.ps1 -PrivateKeyPath "$env:LOCALAPPDATA\MiliSyncSigning\milisync.key" -ReleaseNotesPath "C:\path\to\release-notes.txt"
```

The helper requires a clean committed source tree, consistent versions across npm, Cargo and Tauri, the pinned updater dependency in the lockfile, and the existing application identifier and current-user install mode. It runs the locked checks and browser tests, requests the signing password without printing it if not already available, creates a temporary non-secret Tauri configuration, and builds a signed x64 NSIS installer. It verifies the source commit again after building and authenticates the staged installer and its signed version before creating the manifest. Failed staging is removed; a completed version directory is never replaced.

The completed `release-output/vVERSION` directory contains the installer, `.sig`, `latest.json`, `build-receipt.json`, and `SHA256SUMS.txt`. The receipt records source commit, pinned-key and installer hashes, executed build checks, and the still-pending Windows upgrade acceptance. The helper never publishes a release automatically. Do not reuse or replace a published version.

Once tested, create the GitHub release with the exact tag vVERSION pointing to the verified source commit, attach all five files, and only then publish it as the latest full release. A draft or a prerelease is not served by the latest-release endpoint. The very first installer is downloaded manually; later versions use the built-in updater.

## Windows upgrade acceptance

1. Install the first signed build manually; open a disposable project and capture at least two revisions.
2. Start offline: the update check reports an error without preventing project access. Check again when connected.
3. Verify no-update, available-update, and later/retry behavior. Canceling the dialog never installs.
4. Publish a higher-version signed candidate from the same source family and key in a controlled release trial. Confirm the displayed version and progress, user-confirmed install, restart, and preserved history and source paths.
5. Verify that corrupted bytes, incorrect signing keys, mismatched signed versions, unapproved asset URLs, equal versions, and lower versions cannot be installed. Use a dedicated test feed or disposable test build for tampered cases; do not tamper with the public release feed.
6. Test installation with a project being captured and with an exported merge. Confirm a failed install leaves the prior application and workspace usable. Test the current-user NSIS install and restart on Windows before distributing.
7. Verify the 0.3 source and installer hashes. Record the actual test platform and results separately from manifest unit tests.

## Private Conquest regression fixtures

Keep owner-provided complete games and original binaries in ignored local-evidence/ or a separate private directory. Only artificial fixtures and owner-approved metadata receipts belong in this public repository. A decoded text export can guide schema discovery but cannot establish a lossless binary round trip. Begin with read-only inventory and byte-identical round trips, then controlled three-way merges and native re-export checks.

## 0.3 combined desktop candidate

This feature branch combines the independently native-validated unified structural merger, installed 0.2 desktop smoke evidence, reversible project archiving, float32-safe display formatting and the previously isolated signed updater source. The existing official updater version and its committed dependency lock are retained; the npm dependency sets are unchanged. The 0.2 installer cannot update itself, so the first signed 0.3 install must be manual. Later in-place updates require a persistent owner-controlled signing identity and successful Windows upgrade validation.

The private signing key and passphrase are not included. The owner-provided release public key is now pinned; no signed installer or published release is included. The new archive/storage/browser changes and combined updater build have not yet run in the full Windows validation environment. Keep the previous validated candidate available. The original merge algorithm and approved native byte outputs are unchanged by these usability and updater changes.

### Owner-provisioned update trust anchor

The owner generated the permanent MiliSync signing identity locally and supplied only the public key. The supplied canonical Tauri base64 envelope decodes to a minisign Ed25519 public-key record with the matching key identifier `7CCCFBD76851D92E`. Its exact 152-byte file is pinned at `src-tauri/updater-public.key` (SHA-256 `8c1399b2b9da9a853b983eb676840d24609646fb4791ed78f205d1926ffcf62d`). The private key and passphrase remain on the owner's Windows machine. Public-key format validation does not establish successful signing or possession of the matching private key; the actual installer must pass independent signature and signed-version verification before use. No installer has been built or published in this checkpoint.

## Optional Windows Credential Manager storage (tooling candidate)

This release-tooling branch keeps the 0.3 signed candidate unchanged while preparing an opt-in convenience feature for later local builds. The current portable 0.3 R2 launcher is not affected.

The repository's Windows release helper checks Credential Manager for a generic credential scoped to the SHA-256 fingerprint of its pinned public key. If a saved credential is unavailable, the helper prompts securely. After a manually entered passphrase has produced an independently verified signed release, the helper asks once whether to remember it. It never enrolls an unverified or environment-supplied passphrase. Declining or a vault failure leaves manual signing available.

The stored credential persists for the same Windows account on this machine. It does not encrypt or replace the existing private key or provide isolation from malware running under that account. Keep the private key and passphrase backed up independently. Do not share either or store them in the repository, release bundle, logs, or plaintext settings. The signer receives its passphrase through the process environment only during the signing build; the helper clears it before independent verification. Temporary secure buffers are disposed.

To bypass the remembered credential for one release (for example, after changing the signing passphrase), pass -PromptSigningPassphrase to scripts/windows-release.ps1. A successful signing run may then replace the saved credential with explicit consent.

To remove the saved credential, open Control Panel > Credential Manager > Windows Credentials > Generic Credentials and remove the entry beginning MiliSync:ReleaseSigning:MyPingO/MiliSync:. This does not delete the private signing key or any project files. Alternatively, from the trusted source checkout:

```powershell
. .\scripts\signing-credential.ps1
$CredentialTarget = Get-MiliSyncSigningCredentialTarget -PublicKeyPath .\src-tauri\updater-public.key
Remove-MiliSyncSigningCredential -TargetName $CredentialTarget
```

The isolated Windows-only test exercises create, retrieval, Unicode replacement and removal using a unique disposable credential target; it does not read or write the actual release credential:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\signing-credential.test.ps1
```

The new native Credential Manager bridge and repository release-helper integration have not yet been executed on Windows. Verify them before integrating the feature into a subsequent portable release launcher. No signing secret was received, stored, or committed by the source-editing process.

## Windows receipt formatting compatibility

The R3 signed 0.3.0 build completed and independently verified its signed installer (2,061,663 bytes), as reported in the owner's console output. Packaging then stopped because Windows PowerShell removed quotation marks from a Node --eval argument. This tooling-only correction replaces inline JavaScript with a standalone receipt normalizer and uses the ordinary Node version output for the runtime check. The standalone normalizer was exercised locally with space-containing paths, CRLF JSON, canonical output, and overwrite refusal. The revised repository release script still needs Windows execution. The already-built 0.3 candidate commit and signing identity remain unchanged; finish its packaging from its original evidence and signed artifacts without recompiling or signing again. Do not publish until final evidence and the installed update workflow have passed review.
