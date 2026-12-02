# Signed in-place updates — 0.3 candidate

This branch stages the first Windows-only updater. **It is not a released build.** The existing 0.2 installer does not contain an updater, and its next install must be manual. No GitHub Actions are required.

## Design

- The app uses Tauri's official Rust updater plugin, without additional JavaScript dependencies. The sidebar checks the public release feed after startup, and a dialog offers another check, release notes, and explicit installation.
- The Windows installer uses the existing current-user NSIS configuration and application identifier. Install only after completing active project actions and exporting any reviewed merge. Native installation waits for the current workspace lock, so it does not interrupt an active history write. The updater installs the application, not the workspace.
- The release feed is https://github.com/MyPingO/MiliSync/releases/latest/download/latest.json. The native check accepts stable three-part versions only, and the selected URL must match the exact repository, release tag, versioned installer name, and x64 NSIS format.
- The signed release build requires version-bound signatures, HTTPS, and no downgrades. The artifact is verified by Tauri before the Windows installer is launched; the manifest helper only validates its format and trusted-comment version, not cryptographic authenticity.
- No installer is downloaded without an explicit install action. No user saves, project identifiers, account credentials, or history are sent in the update check. Development builds and the browser preview do not check the release feed.
- An unsigned Windows installer may still trigger Windows reputation warnings. Tauri updater signing is distinct from Authenticode.

Official references: https://v2.tauri.app/plugin/updater/ and https://docs.rs/tauri-plugin-updater/2.14.1/tauri_plugin_updater/struct.Update.html.

## Blocking release gates

This candidate was prepared where npm registry access and the Rust compiler were unavailable. The 0.2 Rust lockfile is deliberately retained as the starting point; it does not yet include the new updater dependency. Do not distribute this branch or merge it into develop until the lockfile has been resolved and the native and UI checks have passed.

On a configured release machine, resolve the dependency lock once, then commit the reviewed lockfile:

```powershell
npm ci
cargo check --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
npm run check
npm run test:updates
npm run test:storage
npm run test:browser
```

The candidate preserves the locked npm dependencies, changing only the root package version and test script. A local Node 22 run of the three manifest tests passed with artificial signatures. This is not a native build or signature-verification test.

## One-time owner-controlled signing key

On the intended release machine, using the installed Tauri CLI:

```powershell
npm ci
$SigningDirectory = Join-Path $env:LOCALAPPDATA "MiliSyncSigning"
New-Item -ItemType Directory -Path $SigningDirectory -Force
npm run tauri -- signer generate --write-keys (Join-Path $SigningDirectory "milisync.key")
```

Choose a strong passphrase when prompted. Back up the private key securely outside the source repository and record its passphrase in a protected password manager. Never paste either into a chat, commit either to Git, or upload either as a release asset. The public key is not secret: review it and commit the content of the generated .pub file at src-tauri/updater-public.key. The release helper refuses to proceed without that pinned public key or if the supplied private key's companion .pub file differs. The same signing identity must be used for all subsequent updates; losing it requires a new manually installed trust anchor.

If a separate build machine produces an installer, the release owner can use the Tauri signer to sign it on the protected signing machine. Use the same version-bound signing procedure and verify the build provenance before signing. Do not distribute a build generated with a temporary key.

## Local release packaging

Set the same new stable version in package.json, package-lock.json, src-tauri/Cargo.toml, its lockfile, and src-tauri/tauri.conf.json. Commit the verified sources before building.

```powershell
.\scripts\windows-release.ps1 -PrivateKeyPath "$env:LOCALAPPDATA\MiliSyncSigning\milisync.key" -ReleaseNotesPath "C:\path\to\release-notes.txt"
```

The helper runs the locked checks, requests the signing password without printing it if not already available, creates a temporary non-secret Tauri configuration, and builds a signed x64 NSIS installer. It stages the installer, .sig, latest.json, and SHA256SUMS.txt in release-output/vVERSION. It never publishes a release automatically. Do not reuse or replace a published version.

Once tested, create the GitHub release with the exact tag vVERSION pointing to the verified source commit, attach all four files, and only then publish it as the latest full release. A draft or a prerelease is not served by the latest-release endpoint. The very first installer is downloaded manually; later versions use the built-in updater.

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
