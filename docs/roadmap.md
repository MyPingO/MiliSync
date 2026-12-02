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
- Implemented developer trial: [whole-vector decoration-transform merging](decoration-transform-trial.md) for existing instances with unique reciprocal placed-entity ownership and verified empty metadata. Parents, definitions, references and all other save sections remain exact. The normal desktop merger stays gated until the controlled native import, visual inspection and re-export are reviewed.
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
