# MiliSync Build Manager channel

This branch supplies the versioned recipe used by the existing MiliSync Build Manager. The current recipe selects **MiliSync 0.4.0**, a private full-project preview. It does not publish a release or install the application automatically.

## Build the new candidate

1. Open the existing Build Manager and choose **Build latest candidate**. No replacement manager ZIP is required.
2. Review the displayed version and pinned source commit, then run the build. Existing tool caches and saved signing credentials are reused when available.
3. After verification succeeds, choose **Open verified bundle** and run `MiliSync_0.4.0_x64-setup.exe`.
4. Start **MiliSync** from Windows. In a project, use **Overview → Project contents → Inspect project**. In **Merge copies**, select the **Game copy + object transforms** preview when one copy has broader game changes and the other contains eligible existing-object transforms.

**Retry with cache** reruns the previously selected recipe. Use **Build latest candidate** to discover this version.

## Candidate scope

The app adds a read-only content inventory covering known scene, prefab, UI, node-graph, Lua and environment structures. The new merge mode retains one complete broader project and transfers checked object vectors from the other copy. Different broader changes in both copies block export. This is not independent merging of scripts, graphs or UI records.

Local tests and complete-save byte-preservation checks passed. Windows execution and a new full-game Miliastra import, re-export and gameplay check remain pending. Previously accepted native scene cases do not need to be repeated. See the validation and scope documents in the exact application commit pinned by `plan.json`.

## Integrity and worker

The recipe identifies the exact application commit, tree, tracked-file count, source blob pins and permanent signing public-key hash. The existing manager downloads the worker from the same immutable channel commit as the recipe, verifies its SHA-256, and parses it before execution.

`workers/Build_Worker_v2.ps1` preserves the previous worker's build gates, cache behavior, signing flow, fixture checks and success status. Its only functional changes validate optional native-acceptance metadata and record that the new full-game trial is pending while the completed scene cases do not require repetition. Static byte comparison reviewed those changes; PowerShell parsing and Windows execution were not performed on the preparation host.

The worker retains all 28 automated gates, including exact source checks and offline signature verification. A successful receipt establishes those executed gates, not native gameplay acceptance or an installed upgrade. The numeric application version remains `0.4.0` for compatibility with the existing manager; the interface and recipe notes identify the preview status. No public release feed or automatic updater trial is created.
