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
- Candidate: signed in-place updates with startup checking, explicit installation, and release packaging. The [updater guide](updater.md) lists the unresolved dependency lock, signing setup, and Windows validation gates. The previous verified build remains on develop.

## Milestone 3: richer GIL merges

- Implemented foundation: a bounded, read-only [resource and dependency index](resource-index.md), exercised against the complete save and all nine GIA packages. It retains unknown entries and reports incomplete identity namespaces explicitly; no additional merge categories are enabled.
- Next decoding gap: 5,596 opaque field-1 entries alongside the verified field-2 decorations in root 27. Establish their identity and ownership rules before treating the full-save decoration namespace as complete.
- Independent object creation after verified identity allocation and registry handling.
- Explicit add/add identity collision review; no blind global replacement of integers.
- Deletion with dependency checks and deletion/edit conflicts.
- Verified property groups, decorations and parent-child consistency.
- Later: Lua, node graphs, UI, terrain and prefab dependencies as their own adapters.

Preserve unknown bytes throughout. A category remains unsupported until its reference and rewrite semantics are demonstrated.

## Milestone 4: online shared projects

- Authentication and invitations.
- Immutable cloud history with verified parentage.
- Reliable upload/download, reconnect handling and explicit project-head updates.
- Activity updates and incoming-change notifications.
- Offline editing and clear pending changes.

Avoid inventing live native synchronization. A separate future integration could support live collaboration inside the browser Scene Editor, where the editing operations and reload behavior are under our control.
