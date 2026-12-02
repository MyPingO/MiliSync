# MiliSync

A Windows-first desktop companion for Miliastra Wonderland saves. Keep local versions, compare independently edited copies, and export reviewed merges.

**Status: first development build.** Local history and a narrow, tested GIL merge engine are implemented. Online projects, invitations, and live synchronization inside the native editor are not implemented. A MiliSync-generated merge still needs a controlled import and re-export in the official editor.

## Current workflow

1. Export a `.gil` save from Miliastra and open it in MiliSync. The first version becomes a recoverable starting point.
2. Continue exporting to the selected working file. While MiliSync is open, automatic capture stores stable changes in its private history. You can also create named checkpoints.
3. Send a starting GIL copy to a teammate using your usual file-sharing method. Both creators can edit separate copies.
4. Import the teammate's exported GIL into MiliSync. Select the common starting version, your version, and their version.
5. Review the supported changes and resolve conflicts. Export the combined result to a **new filename**, then import that result into Miliastra.

MiliSync does not modify the running game or overwrite your selected working file. Its snapshots live in the operating system's application-data directory. Closing MiliSync stops monitoring; the history remains on disk. Monitoring observes the exported file, not unsaved changes inside Miliastra.

## What can merge today?

| Change | First build behavior |
| --- | --- |
| One creator moves an existing object; another rotates it | Combine both edits |
| Creators edit transforms of different existing objects | Combine supported edits |
| Both make the identical transform edit | Keep that edit once |
| Both change the same position, rotation, or scale differently | Ask which complete vector to keep |
| Native save-envelope fields 40 or 46 differ | Require one explicit source for the complete opaque envelope |
| Objects added/deleted, identity sets changed, references changed | Show blockers; do not export a partial merge |
| Other opaque sections, names, Lua, node graphs, UI, terrain, components, prefabs | Preserve in snapshots; block an unsupported merge |

The metadata choice is experimental. These fields' meanings are not established; selecting a source preserves its complete values but does not semantically combine them. All three original snapshots remain available. A successful parser round trip does not prove the official editor will accept a merged save.

## Run the desktop application from source

Development requires Node.js 24+, npm, Rust stable, and the [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). On Windows, install Microsoft's C++ Build Tools and WebView2 as described there.

```powershell
git clone --branch develop https://github.com/MyPingO/MiliSync.git
cd MiliSync
npm ci
npm run desktop
```

After installing the prerequisites, you can also double-click `Start-MiliSync.cmd`. The native file picker selects the project. There is no cloud account, telemetry, or game-account login.

To create a Windows installer on a configured Windows development machine:

```powershell
npm run desktop:build
```

The NSIS installer is written under `src-tauri/target/release/bundle/nsis/`. A compiled installer and Windows execution are separate validation steps; source availability alone does not establish either.

## Browser preview for interface development

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:1420`. The preview can import real GIL files, compare them, and request a download. It stores files **only in memory for that tab session** and has no background file monitoring. Its banner distinguishes it from the persistent desktop application. Do not use this preview as your backup system.

## Verification

```sh
npm test
npm run build
npm run test:storage
```

Tests exercise binary preservation, semantic conflicts, unknown-data gates, immutable snapshots, hash checks, and protected exports. See [docs/validation.md](docs/validation.md) for executed checks and remaining native-editor/Windows gates. See [docs/architecture.md](docs/architecture.md) for the implementation boundaries and [docs/roadmap.md](docs/roadmap.md) for the next milestones.

Development takes place on `develop`. GitHub Actions are not required or configured.

## Source and licensing

The file-format core reuses the owner's existing Miliastra Scene Editor modules. Exact upstream paths, commit and content hashes are recorded under `src/core/vendor/provenance.json`. No public licence has been granted by this repository; `UNLICENSED` is intentional. This is an independent tool and is not an official HoYoverse product.
