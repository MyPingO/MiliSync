# Full-project preview validation — December 4, 2026

The 0.4.0 candidate on `feature/full-game-collaboration` adds read-only project inspection, recognizes the observed additional decoration owners, and offers **Game copy + object transforms** as an explicit preview. The existing scene algorithms and exact accepted native outputs remain regression checks. No new Windows installer execution or full-game native acceptance is claimed.

## Executed checks

| Check | Result | Scope |
| --- | --- | --- |
| Locked npm dependencies | Installed without dependency changes | Node 24.22.3; application version alone changes in the manifests and locks |
| Final Node suite with retained native fixtures | 336 passed, 9 optional-fixture skips, 0 failures | 345 tests total; includes project inventory, owner-index admission, preserved-game merging and existing scene workflows |
| TypeScript and production frontend build | Passed | Vite 8.4.0; includes both bundled workers |
| Browser suite | 26 passed, 0 skipped or failed | Includes five new project cases and two archived native output cases |
| Existing independent native core replay | All nine complete expected output hashes matched | Two native-enabled test callbacks; no new official-editor interaction |
| Retained torch regression | Five source fixtures passed | Exact round trips and supported move/rotation combination |
| Rust storage baseline | 36 passed, 0 failed | Linux unit/integration tests; storage source and lock unchanged by this candidate |
| Release-tooling baseline | 7 passed, 0 failed | Existing tooling is unchanged; this does not establish a newly signed installer |
| GIA invariance | All nine complete indices unchanged | Deep comparison with the previous resource-index source; originals unchanged |
| Wide and compact layouts | Inspected at 1440 × 900 and 900 × 650 | Inventory and game-preservation review; no horizontal overflow |

The [aggregate receipt](../validation/project-preservation/candidate-2026-12-04.json) binds the tested source, unchanged baseline components and log digests. The [browser receipt](../validation/project-preservation/browser-2026-12-04.json) records the exact browser configuration and exercised interactions. Nine optional Node tests were skipped because their separate private fixtures were not enabled; they are not recorded as passes.

Playwright 1.65.2's matching Chromium 159 download returned HTTP 403. Browser checks used the supported `MILISYNC_CHROMIUM_PATH` override with an existing Chromium 158.0.8127.0 binary. No package substitution or dependency-lock edit was made. These results are local browser evidence, not Windows WebView2 execution.

## Complete private-save execution

The original 21,832,332-byte project matches SHA-256 `13e00d7f8a71733e26ec7dd2937edc89059514653aff15e6100b6b7891f784a1`. Inspection ran on the complete file, including 531 placed entities, 122 additional scene records, 30,530 decorations, 140 prefab definitions, 3,740 UI nodes, 167 graphs, 3,568 graph nodes, 16 Lua scripts and five environment configurations. Known inspected UI/script relationships had zero diagnostics; reference coverage remains partial. See the [inventory scope and receipt](project-content.md).

The merge harness created two branches in memory: one adds a comment to one plain Lua source and the other changes one existing object's position. The production merge API matched independently constructed expected bytes, retaining all 41 unrelated roots and all 530 unrelated entity records. The final 21,832,377-byte output has SHA-256 `a4b02aa499fb988081c523c866b762d79e3bf9b21a567c6fb42e451e967e4cde`. Competing vectors required an explicit choice; two distinct broader edits blocked export. Original files were not modified.

The same complete-save workflow passed through the browser's import, compare, review and download controls. One run measured 849 ms for worker inspection, 6,520 ms for comparison and 854 ms for export, with zero page errors. A 50 ms main-thread heartbeat continued during inspection; it was not measured during comparison. These are single local measurements, not a Windows performance guarantee.

Separate headless preservation, conflict and refusal checks took 10.254, 8.860 and 4.548 seconds respectively. Their peak process memory was 834,220, 859,232 and 606,028 KiB. These measurements include fixture copies, constructed branches and independent expected-output verification in addition to parser/merge state. They neither isolate application memory nor establish a low-memory Windows result. The [corpus receipt](../validation/project-preservation/corpus-2026-12-04.json) contains the exact measurements and source hashes.

These were constructed branches from the actual full save. They do not replace independent native editing histories, editor import/re-export or gameplay testing. The [merge scope](project-preservation.md) specifies all current admission boundaries.

## Reproduction

Use the exact candidate checkout and retained fixture directories:

```sh
npm ci
MILISYNC_NATIVE_FIXTURE_DIRECTORY=/private/torch-fixtures \
MILISYNC_INDEPENDENT_NATIVE_DIRECTORY=/private/independent-fixtures npm test
npm run build
MILISYNC_INDEPENDENT_NATIVE_DIRECTORY=/private/independent-fixtures npm run test:browser
npm run test:storage
node scripts/verify-project-corpus.ts /private/game.gil preservation
node scripts/verify-project-corpus.ts /private/game.gil conflict
node scripts/verify-project-corpus.ts /private/game.gil both-projects
```

The exact original independent ancestor is required. A later control export is not interchangeable merely because its scene appears unchanged. Browser installation and the optional local executable override are host-specific. Private saves, decoded names/identities/scripts, derived game files and private screenshots are excluded from the public checkout.

## Existing Build Manager

The existing manager can retrieve this candidate through **Build latest candidate**. Its recipe pins the exact application commit, complete tree, tracked-file count, selected source blobs, permanent public key and channel-worker SHA-256. **Retry with cache** retains the previously selected recipe; it does not discover the new candidate.

The channel worker retains the existing 28 build gates, cached tools, signing flow and historical native fixtures. Its small receipt-metadata change distinguishes a new full-game native trial from the already accepted scene cases. Static comparison confirms those are its only functional changes. PowerShell parsing and Windows execution of that worker were not performed on this Linux host; the existing manager verifies its hash and parses it before execution.

The manager builds a signed installer locally. A successful build makes **Open verified bundle** available; the installer is `MiliSync_0.4.0_x64-setup.exe`. Running that installer and then starting **MiliSync** are separate from building. Public distribution, a release feed and the automatic updater trial remain deferred.

## Remaining acceptance

1. Build the pinned 0.4.0 candidate on Windows and verify its local evidence and signature.
2. Run the installed candidate and exercise the inspector and game-copy preview in Windows WebView2.
3. For a new compatible native editing pair, import the merged full game into Miliastra, re-export it, and check the affected gameplay, interface and scripts. Ordinary native save rewrites can still block a transform contribution; they are not broadly ignored.

The previously completed torch, decoration and independent scene acceptance cases do not need to be repeated. Independent simultaneous gameplay/UI/script merges, complete dependency closure and live synchronization remain future work. The candidate is isolated from `develop` and `main`; no GitHub Actions or public release are part of this checkpoint.
