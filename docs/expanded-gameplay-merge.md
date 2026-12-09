# Expanded controlled gameplay merging

This development iteration extends **Independent imports** rather than relaxing the normal scene or game-copy modes. The original source-validation checkpoint is eb140e4534fc1d5956ed4ba36be3d542a647bdb2. The corrected five-edit native candidate and owner-confirmed custom-variable display are recorded in validation/project-preservation/gameplay-native-scalar-candidate-2026-12-06.json.

## Scope

- Numeric and Boolean input values on existing graph nodes, with unchanged graph, node, port, type and other pin data.
- Integer, Boolean, float and string defaults of existing graph variables in the observed typed layouts.
- The same primitive types in an atomic custom-variable group when one prefab definition, bounded placed instances and exactly one additional scene record have matching references and byte-identical custom-variable components. Multiple-instance groups also require matching existing model fields. The edited copy must have the same complete group and equal components. The output changes every corroborated value record together. See [linked prefab variables](linked-prefab-variables.md) for the expansion and its resource limits.
- Independent gameplay values from both contributors combine with the previously verified scene-transform and simple Lua-source edits. Exact identical concurrent values are deduplicated. Different concurrent encodings require a shared/local/incoming choice; selecting the shared value retains its complete original encoding.
- The worker keeps private merge decisions. Changing a displayed review cannot redirect the actual export, and the ordinary resolver cannot export an expanded gameplay plan without applying its selected edits.

The new adapter copies existing native encodings, not guessed serialized numbers. It extracts recognized edits, proves exact reconstruction of the edited source, and leaves every unsupported change visible to the existing control projection. After resolving the ordinary project merge it applies the selected values, verifies their complete contextual encoding and proves that reversing the changes restores the ordinary result byte-for-byte.

The earlier gameplay-scalar-trial.ts is historical research, including its initial incomplete entity-only custom-variable hypothesis. The desktop path now uses gameplay-values.ts and gameplay-value-plan.ts instead.

## Validation evidence

Both new core modules and the new synthetic fixture passed local strict TypeScript 5.8.3 checks (Node 22.16.0 experimental type stripping). Their Git blob fingerprints were matched against the committed source. The real Conquest inventory recognizes 763 logical value sites: 347 numeric node inputs, 345 Boolean node inputs, 32 numeric graph-variable defaults, 13 Boolean graph-variable defaults, one string graph-variable default, and 25 complete linked custom-variable values (20 numeric, four Boolean, one string). All sites match across both untouched imports and their previous edited exports.

An independent Python record reconstruction and the new TypeScript adapter constructed identical calibrated contributor copies by transferring the exact three native-observed gameplay edits into the earlier genuine independent-edit exports. Stripping those changes restores Edited_A and Edited_B exactly. Resolving the isolated gameplay plan on the previously native-accepted ordinary merge reproduces the corrected five-edit native-accepted GIL exactly in both contributor orders.

The larger isolated stress case constructs 382 and 381 logical value edits across those respective imported copies, totaling 763 logical changes and 813 physical record writes, plus the existing scene and Lua edits. Both orders reproduce the independent expected mutation exactly. This is a synthetic stress case, never a candidate for native gameplay. Additional isolated checks exercise linked conflicts (all three choices), identical edits, incomplete/divergent groups, wrong ancestor, accessor/unknown choices, mutation isolation, signed and default values, Unicode/empty strings, and ambiguous ownership.

The integrated core, production build and both Conquest corpus gates subsequently passed on the owner’s Windows checkout. After resolving the preview-server startup problem, the owner reported 28 browser tests passed with two optional private-fixture skips. That checkpoint is recorded in [the December 8 owner receipt](../validation/project-preservation/expanded-gameplay-owner-validation-2026-12-08.json). The newer [controlled graph iteration](controlled-graph-merge.md) adds scoped complete-graph handling and replaces the preview server lifecycle; its fresh results belong to the current validation receipt.

## One validation run

Use the clean checkout, locked dependencies, Node 24 or newer and a configured Chromium-compatible browser. Place these eight exact files together (the pre-export candidates and native return are different files):

- Conquest_Baseline.gil
- Control_A.gil
- Edited_A.gil
- Control_B.gil
- Edited_B.gil
- Conquest_Control_Assisted_Merged.gil
- Conquest_Gameplay_Scalar_Corrected.gil
- Conquest_Gameplay_Scalar_Corrected Re-Export.gil

Run:

```sh
npm run validate:gameplay -- "<corpus-directory>"
```

The runner verifies all eight file lengths and SHA-256 hashes, executes six gates: core regression, production build, original controlled Conquest replay, expanded gameplay replay and 763-value stress, graph Conquest replay, and browser acceptance, rechecks private files and clean source, and records a single report under local-evidence/gameplay-desktop-*/summary.json. The new corpus gate constructs the larger inputs in memory, writes no game files, and checks the expected fingerprints and exact outputs. No installer, release or updater is published.

## Deliberate boundaries

The expanded primitive profiles are experimental beyond the specifically native-observed numeric edits. Supported type encodings are strictly bounded. The primitive adapter does not admit arbitrary data fields, string node-input references, new/deleted nodes or variables, changed graph connections, complex values, general prefab overrides or UI changes. The later [whole-graph adapter](controlled-graph-merge.md) handles only its separately defined bounded node/connection profile; other changes remain blocked. Complete reference closure and cross-system gameplay semantics are not established. Eligible same-script Lua conflicts now use [complete-source choices](lua-source-conflicts.md) in Independent imports. The application still requires explicit untouched controls and correct pairing. The ordinary controlled mode retains its existing limits (64 MiB per contributor triplet, 128 MiB combined; at most 2,048 gameplay edits), alongside the physical record and copied-context limits in the linked-prefab profile.

No repeated native trial is required for the already accepted exact corrected candidate. Native coverage of the additional types should be grouped with a subsequent broader desktop iteration rather than requesting one-off tests for each individual profile. The full new application build and browser tests must pass before release. No private GIL payloads, graph names, identities or source text are included in this repository.
