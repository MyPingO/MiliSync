# Native control-assisted projection (experimental)

A creator's independent import can regenerate descriptor values, save metadata, and linked registry data before the creator changes anything. Comparing the edited export directly to the shared original can therefore mistake native changes for edits.

This prototype requires an explicitly confirmed untouched control exported from each creator's imported project, before any edits. The subsequent edited export must come from that same project without reimporting. The common baseline supplies the output metadata, identifiers, registry records, and unrelated bytes. Only verified existing-object transform vectors and independent existing Lua source edits are projected onto it. The ordinary project merge planner then checks both projections and refuses unresolved conflicts. No global identifier renumbering is performed.

## Reproduce the isolated corpus checks

Use the six exact Conquest files from the previous experiment, in order:

```
node scripts/verify-native-control-projection.mjs <baseline> <same-project-control> <scene-test> <game-test> <merged-candidate> <native-reexport>
```

The locally executed equivalent harness passed 13 checks against the actual corpus, including byte-identical recovery of the merged candidate from its native re-export, synthetic position and Lua changes projected onto the candidate, and rejection of unexplained or post-control changes. The new module passed strict TypeScript checking; the committed module blob matches the tested local source (db2f39f21782ff744476adb06470114f6a5a1402). The prior 12 Lua/descriptor checks also passed again. The re-export used as a proxy control had already passed an owner-reported gameplay smoke test, but is not a fresh untouched import of the original December 4 baseline.

The registry audit corroborates replacements in section 31 with changed references in section 6 and recognizes the associated timestamp field. This establishes the observed record relationship, not general dependency closure or the semantics of every generated record.

## Controlled merge entry point

```
node scripts/merge-native-controlled.ts --confirm-untouched-controls <baseline.gil> <local-control.gil> <local-edited.gil> <incoming-control.gil> <incoming-edited.gil> <new-output.gil>
```

The CLI refuses to overwrite an existing output. Unknown changes and unresolved conflicts must block export. This research entry point is not yet exposed in the desktop UI.

## Remaining gates

Obtain two genuine independent no-edit imports of the exact shared baseline and an edited export from each same project. Compare and project them, execute the full planner and test suite in a complete checkout, then import/re-export and playtest the merged result in the native editor. Edits that introduce references to newly generated identifiers, new scripts, object additions/deletions, graphs, UI layouts, variables, or arbitrary registry data are not authorized by this prototype. Full reference closure remains unverified.

Direct Git checkout was unavailable in the isolated environment, so the new CLI and full desktop integration have not been executed there. No release or updater channel has been changed. Private GIL payloads are not committed.

## Finding saved controls

See [Find saved untouched imports](saved-control-discovery.md) for the bounded read-only History search. It can preselect compatible controls without changing this projection's admission or confirmation requirements.
