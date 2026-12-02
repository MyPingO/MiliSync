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

## Next gate: official-editor acceptance

Use an existing controlled base and independently edited copies. Combine one object's position edit with a rotation edit. Select one native save envelope explicitly, export the merged GIL, then import it into the official editor. Confirm both visible edits and re-export the result.

Compare the returned bytes with the selected inputs and merge output. Record the game/editor version, selected metadata source, exact hashes, and differences. Do not treat one successful example as evidence for all asset types or file versions.

## Milestone 2: smoother local collaboration

- A shareable bundle with the common ancestor, changed snapshot, hashes, and provenance.
- One-click selection of a verified bundle's common ancestor.
- Better visual change summaries and later integration with the Scene Editor's renderer.
- Tray behavior, launch preferences, source relocation, and history retention controls.
- Windows installer build and update process without requiring GitHub Actions.

## Milestone 3: richer GIL merges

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
