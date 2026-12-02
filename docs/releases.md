# Preparing a signed GitHub release

The updater candidate is separate from the ordinary development source until its runtime validation gates are completed. The portable release tools described here can run from the development checkout against an explicit candidate path. They do not enable the updater, create signing keys, upload files, create tags or publish releases. The aggregate check reads source and bundle inputs; the Windows build helper creates new build and staging files.

The existing 0.2 installer has no updater. Its first move to an updater-enabled version requires one manual installation. Subsequent versions can use the built-in update flow when they retain the application identity, installation mode and signing key. This setup does not upgrade an application that is already installed merely by changing GitHub source files.

## Inputs and remaining owner steps

Use a Windows release machine with Node.js 24+, Git, Rust, the Windows MSVC build prerequisites, the Tauri prerequisites and a working browser test environment. Work from the exact reviewed updater candidate, including any development changes intended for that release.

1. **Provision the permanent signing identity once.** Follow the candidate's `docs/updater.md` signing section on the release machine. Keep the private key and its passphrase in protected owner-controlled storage. Commit only the generated public key at `src-tauri/updater-public.key`. The same public key must remain trusted across later updater releases. No signing key is supplied by this repository.
2. **Validate the candidate.** Complete the candidate's local Node, Rust, browser and Windows smoke checks. Browser discovery or server-rendered component tests do not establish interaction or visual layout. Keep the Windows install/upgrade observations separate from successful compilation and packaging.
3. **Build a new version.** Keep the npm, Cargo and Tauri version fields and locks consistent. Commit the reviewed sources. Run this checkout's portable `scripts/windows-release.ps1` with the candidate source directory, external private-key path and release-notes path. It stages a signed current-user x64 NSIS bundle, verifies the actual signature and signed version, and runs the aggregate check before promoting the completed directory. The helper does not publish.
4. **Check the exact completed bundle.** Run the offline command below. A missing public key, missing bundle, dirty candidate, wrong tag, inconsistent asset or unavailable signature verifier stops the check.
5. **Retain actual Windows acceptance evidence.** Follow the candidate's Windows upgrade checklist, including preserved project history and source paths, offline/retry behavior, explicit installation, restart and invalid-update refusal. Use a controlled test feed or disposable test build for upgrade/tampering cases. Do not alter the production feed to test corrupted artifacts. The original build receipt remains unchanged; record observations separately, bound to the source commit and installer hash.
6. **Review a GitHub draft before publication.** Set the tag to the exact reported `vVERSION` and its target to the exact source commit. Attach only the five reported files. Confirm the remote tag and asset bytes correspond to the local evidence. After acceptance and review, publish it as a normal release and explicitly select it as latest. A draft or prerelease does not become the production latest-release feed. Do not replace published assets or move an existing release tag; use a new version.

If the permanent public key or a tested bundle is absent, the next step is to supply those inputs on the release machine. There is no unsigned fallback for the updater.

## Build from an explicit candidate

From the development checkout containing the portable tools, on the Windows release machine:

```powershell
.\scripts\windows-release.ps1 -SourceDirectory "C:\work\MiliSync-updater" -PrivateKeyPath "C:\keys\milisync.key" -ReleaseNotesPath "C:\work\release-notes.md"
```

`-SourceDirectory` names the trusted, clean updater candidate. The helper runs that candidate's source preflight, npm build/test commands, manifest helper and locked Rust signature verifier. Its aggregate checker and readiness tests come from the portable tooling directory. The private signing key must be outside both repositories; its matching `.pub` sidecar must agree with the committed candidate public key.

Omitting `-SourceDirectory` selects the repository containing the helper. A development checkout without the updater candidate's source helper fails immediately at that preflight boundary; the portable tools do not add updater support to it. They do not merge branches or change the selected candidate's committed source.

The builder runs the optional real-verifier readiness test using that candidate after caching its Rust dependencies. Unlike the offline aggregate check, building and dependency setup can require network access. The refactored PowerShell helper still requires execution on Windows and the separate install/upgrade acceptance checklist; Node and Rust tests here do not establish those results.

## Offline aggregate check

From a checkout containing the portable tool:

```powershell
node scripts/release-readiness.mjs --source "C:\work\MiliSync-updater" --bundle "C:\work\MiliSync-updater\release-output\v0.3.0"
```

Both paths are explicit. The source path is a **trusted code checkout**: the command runs that candidate's `scripts/release-source.mjs` and `crates/milisync-release-verify` implementation. Bundle metadata never selects a module, command or executable. The candidate must be clean and committed, and its preflight must confirm the locked application/updater versions and installation identity. Use bundles produced by the portable Windows helper; older candidate receipts without the current schema and recorded checks are rejected rather than relabeled as validated.

The tool checks:

- Exactly five regular files: `MiliSync_VERSION_x64-setup.exe`, its `.sig`, `latest.json`, `build-receipt.json` and `SHA256SUMS.txt`. Missing files, extra files, symbolic links and special files are rejected.
- The receipt's repository, source commit, version, release tag, target, pinned-key hash and installer hash. Only the known receipt fields and build-check labels are accepted; canonical JSON rejects duplicate fields.
- The exact production manifest URL, platform and signature, plus canonical manifest JSON. A manifest cannot silently point to a different repository, version, installer or architecture.
- One matching checksum entry for each of the four payload files. Metadata reads are capped at 256 KiB and installer hashing streams at most 512 MiB.
- A locally existing release tag resolves to the candidate commit. If the tag does not exist locally, the report requires it to be created at that commit. Remote tags and assets are not inspected by this offline command.
- Private temporary copies of the installer, signature and pinned key whose hashes must match the inspected inputs. The candidate's independent cryptographic verifier runs on those copies with `cargo run --quiet --offline --locked`, authenticating the installer and trusted signed-version comment against the pinned key. It must report the exact version and verified byte count. The copied bytes are rechecked afterward, so a transient replacement at the original bundle paths cannot supply different bytes to the verifier.
- Unchanged source identity, key, tag and all five asset hashes after authentication. The check never rewrites the sources or bundle.

Cargo and its locked verifier dependencies must already be cached. Preparing that cache is a separate, potentially networked setup step:

```powershell
cargo fetch --locked --manifest-path "C:\work\MiliSync-updater\crates\milisync-release-verify\Cargo.toml"
cargo test --offline --locked --manifest-path "C:\work\MiliSync-updater\crates\milisync-release-verify\Cargo.toml"
```

The check itself requests no network access. It creates private temporary verification copies and removes them on success or failure; budget disk space for one installer copy. Cargo may create or update its local build cache/target directory while compiling the verifier. These writes are distinct from the source and release files, which are read-only inputs. The verified candidate uses no build script or network operation in that verifier.

A zero exit status means these local bundle and authentication checks succeeded. It does **not** authorize publication, validate the Windows runtime, prove the remote GitHub contents, or establish that the build receipt's stated checks ran in this invocation. The report always retains `publicationAuthorized: false` and the separate Windows acceptance gate. Hash-only inspection explicitly reports that signature verification was not performed and cannot satisfy the command's successful path.

## Repeatable checks for the tool

```sh
npm run test:release
```

The default test fixtures are artificial metadata and bytes, not installers or release evidence. They cover mixed versions/tags/commits, mismatched manifests and hashes, unexpected files/receipt fields, links, oversized inputs and refusal when the cryptographic verifier cannot run. The candidate's separate Rust tests use authenticated public upstream fixtures to verify actual cryptographic success and tampering rejection.

With the candidate's locked Rust dependencies cached, the optional end-to-end test runs the real offline verifier against that public four-byte fixture, then changes the payload and regenerates every checksum. The altered bundle must still fail authentication, including when the original installer path is temporarily replaced with signed bytes only while the real verifier runs. This tests the command's cryptographic gate; neither fixture is an installer or evidence that a Windows release was built:

```powershell
$env:MILISYNC_RELEASE_VERIFIER_SOURCE = "C:\work\MiliSync-updater"
npm run test:release
```

Without that explicit trusted source, the end-to-end cryptographic test is reported as skipped. The default suite never substitutes a fake successful verifier.

## References

- [Tauri updater signing, static manifests and Windows installation modes](https://v2.tauri.app/plugin/updater/)
- [GitHub release creation, draft assets and latest-release selection](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
- [Candidate updater implementation and Windows acceptance](https://github.com/MyPingO/MiliSync/blob/feature/signed-updater/docs/updater.md)
