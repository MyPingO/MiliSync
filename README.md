# MiliSync

A Windows-first desktop companion for Miliastra Wonderland saves. Keep local versions, compare independently edited copies, and export reviewed merges.

**Status: 0.4.0 controlled collaboration candidate.** Local history, sharing, reversible archiving and reviewed scene merging are retained. Independent imports can combine verified static scene operations, non-overlapping edits to existing Lua sources, scalar and structured gameplay values, linked custom-variable groups, existing-node graph positions and notes, and existing UI layout, text and font-size values. Supported data connections can be added, removed or retargeted within the bounded whole-graph workflow. Competing property, source or graph edits require an explicit source choice. Blocked comparisons can show read-only changed-resource details. The game-copy mode still preserves broader data from one creator while transferring compatible object transforms. New profiles remain experimental until native acceptance and applicable Windows and signed-update checks. Online projects, invitations and live synchronization inside the native editor are not implemented. See [active progress](docs/progress.md), [current validation](docs/validation.md), and [game-copy preservation](docs/project-preservation.md).

## Current workflow

1. Export a `.gil` save from Miliastra and open it in MiliSync. The first version becomes a recoverable starting point.
2. Continue exporting to the selected working file. While MiliSync is open, automatic capture stores stable changes in its private history. You can also create named checkpoints.
3. Send a starting GIL copy to a teammate using your usual file-sharing method. Both creators add that same file to their own MiliSync history, then edit separate copies.
4. Choose **Share changes**, select that starting version and your edited version, and export one `.milisync` file. Send it using your usual chat or file-sharing app.
5. Your teammate chooses **Import teammate copy**. MiliSync checks the package and selects its declared starting version when the exact bytes already exist in this project's history. Plain `.gil` imports still allow manual selection.
6. Review the supported changes and resolve conflicts. Export the combined result to a **new filename**, then import that result into Miliastra.

A sharing file contains both complete GIL versions. It has integrity checks but no encryption or authenticated author identity. Matching its declared starting version establishes a byte match; it does not prove the sender's editing history. Missing starting versions and damaged packages are rejected before adding a revision. See [change packages](docs/change-packages.md) for the format and limits.

MiliSync does not modify the running game or overwrite your selected working file. Its snapshots live in the operating system's application-data directory. Closing MiliSync stops monitoring; the history remains on disk. Monitoring observes the exported file, not unsaved changes inside Miliastra.

## What can merge today?

**Scene changes** remains the default. **Independent imports** uses each creator’s untouched native import as a control for supported changes. **Game copy + object transforms** is an explicitly selected preview that keeps broader data together. The project overview's **Project contents** panel inventories scenery, UI, graphs, Lua and settings without editing or executing them; see [content inspection](docs/project-content.md).

| Change | Current source behavior |
| --- | --- |
| One creator moves an existing object; another rotates it | Combine both edits |
| Creators edit transforms of different existing objects | Combine supported edits |
| Creators edit local position, rotation or scale of eligible attached decorations | Combine independent complete vectors; identify each child and its parent in review |
| One copy edits a decoration and the other edits an unrelated object | Combine supported edits |
| Either copy also changes an edited decoration's parent | Show a parent-context blocker |
| Both make the identical transform edit | Keep that edit once |
| Both change the same position, rotation, or scale differently | Ask which complete vector to keep |
| Native save-envelope fields 40 or 46 differ | Require one explicit source for the complete opaque envelope |
| Verified standalone static objects added or deleted | Combine supported changes after exact branch reconstruction and registry/reference checks |
| Verified static changes accompany separately imported projects | Normalize against each untouched control, screen all five complete files and recheck the final composed output |
| Both copies introduce different supported static objects under the same entity ID | Keep both, remapping the incoming object and its verified membership |
| One copy deletes a supported object and the other modifies its transform | Choose one complete record or the deletion |
| Extended native save-envelope changes with the observed 1/2/40/46 pattern, alongside supported structural edits | Require one explicit complete metadata source; refuse other patterns |
| Unsupported object profiles, changed references or unexplained registry changes | Block export; retain all source copies |
| Decoration definitions, inherited metadata, unsupported owners or structural decoration edits | Preserve unchanged bytes; block edits |
| One copy changes gameplay/UI/Lua while the other contains compatible existing-object transforms | Preview mode keeps the complete broader copy and transfers checked vectors |
| Different simple existing Lua sources change | Combine eligible sources with their identities and declarations unchanged |
| Both creators edit separate unambiguous lines of an eligible Lua source in Independent imports | Combine exact line edits and show the complete combined source for review |
| Lua line edits overlap or cannot be matched unambiguously | Choose one complete shared, local or incoming source |
| Supported primitive gameplay values or complete linked custom-variable groups change | Combine independent values in Independent imports; require explicit choices for conflicting values |
| A supported prefab variable changes across all its linked instances | Update the complete verified group together; retain membership and model fields |
| Supported vectors or homogeneous lists change on existing graph defaults or eligible inputs | Keep each complete vector/list as one value; retain its declarations and exact source encoding |
| Creators move different nodes or edit separate position/note properties in the same existing graph | Combine independent properties while retaining other graph data |
| Both creators change the same node position or attached note differently | Choose one complete position or attached note |
| Creators change eligible scale, anchors, position offset, size or pivot on existing UI controls | Combine complete property vectors per control and input platform; preserve hierarchy, scripts, bindings and other data |
| Both creators change the same UI property differently | Choose one complete vector |
| Existing supported text controls change their content or font size | Combine separate properties; choose one complete saved value for a competing edit |
| Supported structural edits affect different existing graphs | Combine complete graph records in Independent imports |
| An existing ordinary-server data input changes to a previously witnessed matching explicit output | Review the supported retarget as a complete graph edit, retaining all other saved graph bytes |
| An existing unconnected data input gains a witnessed matching explicit output, or a connection is removed while its saved fallback remains | Review the supported connection addition or removal as a complete graph edit |
| Structural changes compete with other edits in the same existing graph | Require one complete shared/local/incoming graph choice; unsupported whole-graph profiles remain blocked |
| Both copies contain incompatible broader gameplay/UI/resource changes | Block export and show bounded read-only changed-resource details |
| Other opaque sections, names, Lua, node graphs, UI, terrain, components, prefabs in ordinary scene mode | Preserve in snapshots; block an unsupported merge |

The structural integration is a candidate on this branch; see [unified desktop merging](docs/unified-desktop-merge.md) for the exact supported scope, bounds and remaining release gates. The metadata choice is experimental. These fields' meanings are not established; selecting a source preserves its complete values but does not semantically combine them. All three original snapshots remain available. The completed native trial preserved the merged objects, but the editor rewrote other sections that the merge core still blocks. Retain the returned export as a new, explicitly shared baseline for another controlled round; later exports remain subject to the same blockers. A successful parser round trip alone does not prove native acceptance.

## Run the desktop application from source

Development requires Node.js 24+, npm, Rust stable, and the [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). On Windows, install Microsoft's C++ Build Tools and WebView2 as described there.

If a MiliSync checkout already exists, update that folder from PowerShell. Keep local edits saved before switching branches; Git must be able to fast-forward the feature branch.

```powershell
Set-Location "C:\path\to\existing\MiliSync"
git fetch origin
git switch feature/independent-lua-source-merge
git merge --ff-only origin/feature/independent-lua-source-merge
npm ci
npm run desktop
```

For a first checkout:

```powershell
git clone --branch feature/independent-lua-source-merge https://github.com/MyPingO/MiliSync.git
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

The local [Windows build helpers](docs/windows-build.md) support Windows and the documented Linux-to-Windows MSVC cross-build route. The historical 0.2.0 cross build produced an unsigned x64 executable and NSIS installer from source commit `5be7b124d1caf016de53311026ae777d5d3dcf81`; its [build receipt](validation/windows/0.2.0-x64-build.json) records the exact artifacts. Later Windows build and installed desktop evidence is recorded in the dated [validation checkpoints](docs/validation.md). Those results apply to their exact candidates.

The permanent release public key is pinned and the previous 0.3.0/0.3.1 signed Windows build evidence is retained on its validation branches. Publication and the real in-place updater trial are deferred. This 0.4.0 candidate needs its own Windows build and native acceptance; source availability does not establish an installed update. The [release preparation guide](docs/releases.md) describes the offline signature and exact-source checks.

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
npm run test:browser
```

Tests exercise binary preservation, semantic conflicts, unknown-data gates, immutable snapshots, hash checks, and protected exports. See [docs/validation.md](docs/validation.md) for executed checks and remaining native-editor/Windows gates. See [docs/architecture.md](docs/architecture.md) for the implementation boundaries and [docs/roadmap.md](docs/roadmap.md) for the next milestones.

On a configured Windows checkout, `npm run validate:windows -- "<existing-corpus-directory>"` collects all fifteen source, corpus, browser, Rust, update-tooling and desktop-compilation gates in one report. It reuses the existing eight Conquest files, selects installed Edge, and retains later gate results after a failure. See the [Windows validation guide](docs/windows-build.md#validate-the-current-source-in-one-run) for prerequisites and the summary location. It does not produce or install an application update. Cross-platform `validate:gameplay` runs ten applicable source gates, including the combined structured-value/graph/UI, complete Lua conflict, native connection and linked-prefab corpus cases.

General development takes place on `develop`; this unmerged candidate is isolated on `feature/independent-lua-source-merge`. GitHub Actions are not required or configured.

The owner's complete private regression corpus is retained separately, with original filenames, version notes, checksums and a recovery script. See [private reference retrieval](docs/private-reference-corpus.md) and the [production corpus audit](docs/private-corpus-audit.md).

The [read-only resource and dependency index](docs/resource-index.md) inventories supported identities, declared relationships, components and opaque records. It has been exercised on the complete private save and all nine related GIA packages. Coverage remains partial, and this development API does not enable additional merge categories or certify safe deletion.

The [read-only object-structure planner](docs/object-structure.md) distinguishes additions, deletion, matching additions, ID collisions and delete/modify conflicts, with known dependency and registry impacts. It grants no structural writes. The [native-save rewrite study](docs/native-save-rewrites.md) compares thirteen retained edit/return pairs and explains why unexplained editor changes remain blocked.

The verified [decoration-transform subset](docs/decoration-merging.md) is integrated into normal comparison, conflict review and export. It combines eligible parent-local decoration vectors with unrelated object transforms. An edited child's complete parent record must remain unchanged in both copies. The normal API reproduces the exact [controlled native trial](docs/decoration-transform-trial.md) output whose decoration records, six vectors, owner collections and displayed values were preserved. The [current candidate receipt](docs/full-game-validation.md) distinguishes completed browser regressions from the new Windows/native gates.

The separate [standalone-addition developer trial](docs/standalone-addition-trial.md) combines disjoint copies of eligible minimal static scenery with exact registry updates. It requires a valid ancestor template for each model and its controlled native import/re-export check passed; the unified desktop candidate now composes these verified structural operations; it remains subject to the full build and platform validation gates.

## Source and licensing

The file-format core reuses the owner's existing Miliastra Scene Editor modules. Exact upstream paths, commit and content hashes are recorded under `src/core/vendor/provenance.json`. No public licence has been granted by this repository; `UNLICENSED` is intentional. This is an independent tool and is not an official HoYoverse product.

## Previous 0.3 combined desktop candidate

This feature branch combines the independently native-validated unified structural merger, installed 0.2 desktop smoke evidence, reversible project archiving, float32-safe display formatting and the previously isolated signed updater source. The existing official updater version and its committed dependency lock are retained; the npm dependency sets are unchanged. The 0.2 installer cannot update itself, so the first signed 0.3 install must be manual. Later in-place updates require a persistent owner-controlled signing identity and successful Windows upgrade validation.

The private signing key and passphrase are not included. The owner-provided public key remains pinned. The previous 0.3.0 and 0.3.1 builds passed their Windows build/signature evidence gates, and the owner reported installed archive/restore success. No public release or real in-place signed upgrade has been established. The original merge algorithm and approved native byte outputs remain regression checks for this candidate.

### Owner-provisioned update trust anchor

The owner generated the permanent MiliSync signing identity locally and supplied only the public key. The supplied canonical Tauri base64 envelope decodes to a minisign Ed25519 public-key record with the matching key identifier `7CCCFBD76851D92E`. Its exact 152-byte file is pinned at `src-tauri/updater-public.key` (SHA-256 `8c1399b2b9da9a853b983eb676840d24609646fb4791ed78f205d1926ffcf62d`). The private key and passphrase remain on the owner's Windows machine. Every new installer must pass independent signature and signed-version verification. This source checkpoint contains no new installer or public release.
