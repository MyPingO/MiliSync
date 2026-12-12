# Windows desktop builds

MiliSync targets 64-bit Windows through Tauri 2 and the Rust `x86_64-pc-windows-msvc` target. The application configuration produces an NSIS installer for the current Windows user. These build commands run locally and do not require GitHub Actions.

## Validate the current source in one run

Reuse the existing expanded Conquest corpus and a clean checkout of the current feature branch. The corpus directory must contain the same eight fingerprinted files used by `validate:gameplay`; no new corpus download is required. Node.js 24 or newer, the locked npm dependencies, Rust with the `x86_64-pc-windows-msvc` target, and the Windows C++ build prerequisites must already be installed. The offline release-verifier gate also requires its locked crates in the Cargo cache. Dependency preparation remains separate from validation.

Run this command in PowerShell from the repository, substituting the folder that already holds those eight files:

```powershell
npm run validate:windows -- "C:\path\to\existing\Conquest-corpus"
```

The validator selects an existing Microsoft Edge installation from Program Files, Program Files (x86), or the current user's local application directory. An explicit `MILISYNC_CHROMIUM_PATH` takes priority and must identify an existing browser `.exe`; an invalid explicit path is reported rather than silently replaced. Browser acceptance uses its own temporary loopback server, so an existing MiliSync preview on port 1420 can stay open.

The current source run collects these sixteen gates:

| Gate | Check |
| --- | --- |
| Core regression | Complete Node test suite |
| Production build | TypeScript and the frontend production build |
| Controlled Conquest corpus | Exact previously accepted controlled merge in both contributor orders, including version-two contributor package round trips and saved-control discovery |
| Gameplay Conquest corpus | Corrected primitive-gameplay candidate and expanded value stress case |
| Graph Conquest corpus | Retained 149-node layout output, combined gameplay/scene/Lua edits and node-position choices |
| Expanded Conquest corpus | Combined structured values, edits within shared graphs and 256 UI property vectors |
| Lua conflict Conquest corpus | Complete source choices and automatic non-overlapping line edits through the full controlled planner for thirteen existing scripts |
| Native rewire Conquest corpus | Witnessed data-connection retargets, additions and removals, exact complete-graph choices and retained unrelated edits |
| Prefab variable Conquest corpus | Complete multi-instance variable groups, explicit conflicts and incomplete-group refusal |
| UI content Conquest corpus | Existing control text and font sizes, simultaneous layout edits and complete source choices |
| Browser acceptance | Production import, review, conflict and export workflows |
| Rust storage | Locked storage crate tests |
| Rust release verifier | Locked, offline verifier tests |
| Update tooling | Manifest and source tests |
| Release readiness tooling | Release-checker regression tests, including public signature fixtures |
| Windows desktop check | Locked `cargo check` for `x86_64-pc-windows-msvc` |

Each gate has a separate log, and independent gates continue after a failure. Browser acceptance requires a successful production build from the same run; it records a failure instead of testing an older build. Missing commands and browser configuration errors are recorded in their logs. The console prints the full evidence directory and summary path; reports are saved under:

```text
local-evidence/windows-desktop-<commit>-<timestamp>/summary.json
```

The summary records the exact source commit, selected browser, every gate result, and before/after corpus and source integrity. A successful desktop check sets `nativeDesktopChecked`; installer creation and release publication remain false. The run does not build an installer, publish a release, install an application or download a browser. Child processes receive a validation-only environment with signing configuration removed; the caller's environment is unchanged. The release-verifier fixture uses this same checkout.

The runner's orchestration is regression-tested on the source-validation host. The previous source `b4c8741` completed its eleven Windows gates across the owner's original run and targeted retries; retain that evidence without rerunning it. The expanded source adds five corpus gates and needs its own applicable Windows result. A successful run establishes automated source checks and desktop compilation; installed application behavior, native editor acceptance of new profiles, and a signed in-place upgrade remain separate checks.

## Build on Windows

Install the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows): Microsoft C++ Build Tools with the desktop C++ workload, the Windows SDK, and WebView2. Install Node.js 24 or newer and Rust stable with the MSVC toolchain. Open a PowerShell terminal in the repository and run:

```powershell
.\scripts\windows-build.ps1
```

The script installs the locked npm dependencies, adds the Rust Windows target, builds the frontend, and runs the release build with the Rust dependency lockfile. The expected installer location is:

```text
src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/
```

`CARGO_TARGET_DIR`, when set, changes the target directory. Tauri prints the exact installer path after a successful build. The standalone `milisync.exe` is in the target's `release` directory. Prefer the installer for testing because it also handles the configured WebView2 bootstrapper when needed.

## Cross compile on Linux

Tauri documents [Linux to Windows cross compilation](https://v2.tauri.app/distribute/windows-installer/#cross-compiling-windows-apps-on-linux-and-macos) with `cargo-xwin`. This route produces an NSIS installer; Tauri's MSI packaging requires Windows. Tauri supports the MSVC target for this workflow.

Install LLVM, Clang, LLD, and NSIS using your distribution's normal package tooling. Ensure `clang`, `lld-link`, `llvm-rc`, and `makensis` are available on `PATH`. `cargo-xwin` prepares its own `clang-cl` wrapper; a separate system-wide wrapper is not a prerequisite. Then install the Rust target and the cross compiler:

```bash
rustup target add x86_64-pc-windows-msvc
cargo install --locked --version 0.24.2 cargo-xwin
bash scripts/windows-build.sh
```

`cargo-xwin` downloads the Microsoft CRT and Windows SDK. It needs normal HTTPS access to Microsoft's distribution endpoints as well as access to the npm and Cargo registries. Tauri may also download NSIS helper components during packaging. Use your environment's approved network configuration; a failed dependency download does not establish that the application failed to compile.

Optional environment settings:

```bash
export XWIN_ARCH=x86_64
export XWIN_CACHE_DIR=/path/to/a/reusable/windows-sdk-cache
export CARGO_TARGET_DIR=/path/to/a/reusable/windows-target
```

For an NSIS installation extracted into a local directory, `NSISDIR` must identify its `share/nsis` directory. LLVM shared libraries may also need the local toolchain's library directory on `LD_LIBRARY_PATH`. These settings belong to the build environment and are not required by the installed Windows app.

The installer is unsigned unless a signing configuration is supplied. Record the artifact's SHA-256 and exact source revision when sharing a test build. A successful cross build verifies compilation and packaging; it does not verify application behavior on Windows.

## Windows smoke checks

Use a disposable project folder and copies of sample saves for the first run.

1. Install, launch, close, and reopen MiliSync. Confirm that the window renders and that there are no unexpected permission prompts after installation.
2. Open a `.gil` save through the native file picker. Capture a version, restart MiliSync, and confirm that the version history and file contents survive the restart.
3. Use a folder containing spaces and non-ASCII characters. Confirm file selection, snapshots, and exports work there.
4. Compare a common ancestor with two independently edited copies. Resolve a supported conflict, then export the reviewed result to a new file.
5. Confirm that the application prevents export over the active source file and blocks unresolved or unsupported changes.
6. Export a `.milisync` sharing file with the chosen common starting version. Import it into a project that already contains that exact starting save, and confirm that the incoming revision selects it for comparison. A project without that starting version should reject the import.
7. Import the merged GIL export into the official editor. Check the expected edits, save, re-export, and retain the resulting file for round-trip verification.
8. Uninstall the app and record whether the intended project data remains available. Do not remove the project folder during this check.

Record the Windows version, installer SHA-256, WebView2 version, source revision, and observed results. Keep Windows execution results separate from frontend/browser tests, Rust tests on another operating system, and official-editor import results.
