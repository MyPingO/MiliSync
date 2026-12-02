# Validation checkpoint

Executed for the first desktop development milestone, December 1, 2026 (America/New_York).

## Checks executed

| Check | Result | What it establishes |
| --- | --- | --- |
| Node core/transport tests with private native fixtures enabled | 22 passed | Lossless GIL parsing, supported three-way merging, conflicts, hostile/malformed input guards, metadata decisions, output verification and byte transport |
| Rust storage tests | 17 passed | Persistent revisions, hashes, duplicate detection, source stability, new-file exports, locked writers, corruption reporting, interrupted writes and metadata compaction |
| TypeScript check | Passed | Interface, merge core and preview adapter type consistency |
| Vite production build | Passed | Application bundle builds from the locked dependencies |
| Playwright Chromium workflows | Four scenarios verified | Actual file pickers and downloads in the temporary browser adapter; supported merge, conflict decisions, invalidation, blocked additions, malformed imports and compact layout |
| Tauri/Rust native check | Passed on Linux | Native handlers, dialog integration, app configuration and storage integration compile-check successfully |
| Rust formatting | Passed | Desktop and storage crate formatting |

The browser interface was visually inspected at 1440 × 900 and 900 × 650. The temporary preview banner remains visible, source choices fit without horizontal overflow, and merge decisions/export are reachable through the project-content scroller. No fake projects, collaborators or cloud activity appear.

## Commands

```sh
npm ci
npm test
npm run build
cargo test --locked --manifest-path crates/milisync-store/Cargo.toml
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo fmt --manifest-path crates/milisync-store/Cargo.toml --check
npx playwright install chromium
npm run test:browser
```

The default Node run skips one optional native-fixture test. Enable it with `MILISYNC_NATIVE_FIXTURE_DIRECTORY=/path/to/retained/native/fixtures`; the executed checkpoint included it. The exact fixture names and base hash are documented in [gil-format.md](gil-format.md).

The build host's system Chromium launcher lacked a binary, and Playwright's browser download endpoint was unavailable. Browser verification therefore used an already available local Chromium 158 binary through `MILISYNC_CHROMIUM_PATH`; no production code depends on that executable or its location. Native compilation used an isolated Rust installation and locally extracted Debian GTK/WebKit development dependencies. These are build-host accommodations, not bundled application dependencies.

## Native-file evidence

Five retained native exports round-tripped byte-for-byte. The native base/move/rotate merge produced two supported changes and one coherent save-information source choice, with no blockers. The output retained the native moved position and rotated orientation, and every non-entity section came unchanged from the explicitly selected position-edited copy.

The controlled native import trial is `MiliSync_Torch_Merge_Test.gil`, 22,830 bytes, SHA-256:

```text
7f05d114ec4cb136de52d7cc1d56f1456ce78afa03ba4ec3a5a18e59b984d7a4
```

It was delivered privately to the owner. No native source saves, user projects or game assets are included in this public repository. Tracked fixtures are explicitly artificial data for automated tests.

## Remaining gates

- **Windows execution and installer:** not run or produced on this Linux host. NSIS packaging is configured, and the README provides the Windows prerequisites and commands. A compile check is not a runnable-installer test.
- **Official-editor import/re-export:** the owner must import the controlled merge as a separate test save, inspect the Elemental Torch and return its re-export. Local parsing does not prove native acceptance.
- **Windows filesystem and dialog behavior:** Rust tests ran on Linux; Windows-specific path normalization, file-lock behavior, dialogs and minimized monitoring still need a Windows smoke test.
- **General project coverage:** only the documented transform subset is enabled. Creation/deletion, ID remapping, terrain, scripts, node graphs, UI, decorations and prefab/component edits remain blocked.
- **Cloud and live native editing:** not implemented. Files are exchanged manually; monitoring observes exported files while MiliSync is open.

The desktop application is a development preview until these relevant platform and native-import checks pass.
