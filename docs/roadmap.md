# Desktop-first roadmap

## Milestone 1: local history and reviewed transform merges

- Tauri desktop shell with real native file dialogs.
- Immutable local history and stable automatic capture while the app is open.
- Explicit common ancestor, local copy and incoming copy.
- Existing-entity transform comparisons and vector conflict resolution.
- Opaque metadata source choice and strict unsupported-change blockers.
- Export to a new GIL file with all originals retained.
- Regression tests, frontend inspection, native compilation, and documented platform limits.

This milestone is a development preview. It is not the complete collaboration platform.

## Completed native gate: one controlled transform merge

The owner imported the controlled torch merge, confirmed its appearance, and returned a re-export. All 12 object records and the full entity collection remained byte-identical, including the combined position and rotation. The editor changed roots 1, 2, 6, 29, 40, and 46; the core still blocks unsupported rewrites. The editor version was not supplied. See the [evidence and repeatable verifier](native-editor-validation.md).

This closes only this specific import/re-export case. Further trials need the game/editor version, input hashes, explicit metadata choice, and returned save. The next shared editing round should use identical copies of a chosen post-import baseline, with all subsequent changes still checked normally. Repeated-round compatibility and broader asset coverage remain open.

## Completed native gate: one controlled decoration-transform merge

The owner returned the isolated decoration trial's native re-export and an inspector screenshot on December 2. Both decoration records, all six stored transform vectors, all 12 entities, the prefab owner collection and the registry remained byte-identical. All nine displayed components matched the expected merged values after display rounding. The screenshot covers the inspector, not the whole scene; the editor version was not supplied. Roots 1, 2, 29, 40 and 46 changed without adding merge permissions: the normal core blocks 1/2/29 and retains the explicit 40/46 envelope choice; the trial blocks all five. See the [controlled trial and receipt](decoration-transform-trial.md#native-return-result--december-2-2026).

This closes the controlled import/displayed-transform preservation check. Normal desktop integration, broader profiles and repeated native rounds remain open.

## Milestone 2: smoother local collaboration — in progress

- Implemented: a shareable `.milisync` file with the declared base, changed snapshot, labels, and integrity hashes.
- Implemented: validation and automatic selection of an exact matching starting version already in project history. The package does not authenticate authors or prove edit ancestry.
- Implemented: local Windows build helpers and a successful x64 executable/NSIS cross-build route. Windows execution still needs a smoke test.
- Better visual change summaries and later integration with the Scene Editor's renderer.
- Tray behavior, launch preferences, source relocation, and history retention controls.
- Remaining: Windows runtime verification, installer distribution/signing, and an update process without requiring GitHub Actions.

## Milestone 3: richer GIL merges

- Implemented foundation: a bounded, read-only [resource and dependency index](resource-index.md), exercised against the complete save and all nine GIA packages. It retains unknown entries and reports incomplete identity namespaces explicitly; no additional merge categories are enabled.
- Implemented: the verified decoration-definition profile at root 27 field 1. All 5,596 records in the complete save have reciprocal prefab ownership; shared-namespace collision checks and unsupported-profile blockers are retained. See [native evidence and limits](decoration-definitions.md).
- Implemented developer trial: [whole-vector decoration-transform merging](decoration-transform-trial.md) for existing instances with unique reciprocal placed-entity ownership and verified empty metadata. Parents, definitions, references and all other save sections remain exact. Its controlled native import/displayed-transform and re-export check passed; the next integration step is to expose the verified subset through the normal comparison, conflict and export workflow with the same blockers.
- Next evidence gaps: 2,776 decoration records reference 67 owners outside the indexed owner collections, and field-12 metadata semantics remain unverified. Establish the relevant rules before dependency-based removal or reference rewriting.
- Independent object creation after verified identity allocation and registry handling.
- Explicit add/add identity collision review; no blind global replacement of integers.
- Deletion with dependency checks and deletion/edit conflicts.
- Broader verified property groups, decoration profiles and parent-child consistency.
- Later: Lua, node graphs, UI, terrain and prefab dependencies as their own adapters.

Preserve unknown bytes throughout. A category remains unsupported until its reference and rewrite semantics are demonstrated.

## Milestone 4: online shared projects

- Authentication and invitations.
- Immutable cloud history with verified parentage.
- Reliable upload/download, reconnect handling and explicit project-head updates.
- Activity updates and incoming-change notifications.
- Offline editing and clear pending changes.

Avoid inventing live native synchronization. A separate future integration could support live collaboration inside the browser Scene Editor, where the editing operations and reload behavior are under our control.
