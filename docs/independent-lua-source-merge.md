# Independent Lua source merge and native descriptor diagnostics — December 5, 2026

This branch starts from the pinned 0.4.0 full-game collaboration candidate (7c2687fd4b49c0525041cbcbbbdd0c4af055eaa1). The earlier controlled Conquest merge and owner-reported native test-play are recorded on validation/conquest-native-project-trial at 12a83fb6e9e01a21f827b7f3f6cc8fa2941f6c02.

## Admission

The project-preview merge planner now admits independent source-only edits to existing Lua records in root 50 when script identity, name, filename, record ordering, collection metadata and encoding reconstruct exactly. Changed records must contain precisely the four verified fields 1/2/3/5. Identical source edits are deduplicated; different changes to the same source block independent export. Additional script metadata, script additions/deletions, renames and unknown root changes are not admitted by this path.

Both branches are projected with their original Lua collection replaced by the exact ancestor collection. The existing strict transform comparison must reconstruct each projection exactly, and the existing merge engine resolves scene and save-envelope conflicts. The independently merged Lua root is restored and the final output is checked against the resolved scene projection, section by section. Existing one-complete-copy preservation remains a separate fallback; it does not merge two independently edited complex script collections.

The review displays the source scripts and their contributing copies. The native descriptor diagnostic recognizes the observed paths and strict two-field shape in roots 4, 5 and 10. It reports the number of matching scalar changes and which whole roots can be exactly reconstructed from only those changes. It never authorizes normalization, ID substitution, or removal of a merge blocker.

## Corpus observations and validation

- The exact December 4 baseline contains 16 Lua script records: 13 simple records and three records containing additional fields 7/8. The tested changed script is a simple record.
- The new module source and vendor parser/error dependencies were copied into an isolated environment and checked against their Git blob fingerprints. Both new modules passed strict TypeScript 5.8.3 checks. The isolated checks executed using Node 22.16.0 with experimental type stripping; the repository's supported runtime remains Node 24.
- Twelve isolated real-corpus checks passed: known source edit exact, two independent source edits exact in both directions, identical edit deduplication, same-script conflict, complex record refusal, reordered record refusal, collection metadata refusal, unchanged input, invalid UTF-8 refusal, exact 409-descriptor audit, zero changes in the control, and distinction between mixed and descriptor-only changes.
- The isolated module tests did not execute the full application planner, browser or desktop build. Sixteen additional repository regression tests and a private-corpus integration verification script were added, but are pending execution in a full checkout.
- Independent Python reconstruction of the returned native candidate matched roots 4/5/10 exactly after modifying only 5/141/263 scalar slots. The 409 old and 409 new values are distinct within each changed set, with no overlap between the two sets.
- A raw canonical-varint scan found exactly one occurrence for 393 of the old values and more than one for 16. All 409 new values appeared exactly once. Some of the older values also appear as exact scalar encodings in other partially inspected structures, including UI and script identities. This is evidence against unqualified global value substitution; it does not establish reference semantics.
- The original December 4 control changes only root 40 and retains the project identity. A true no-edit import into a new project remains necessary to isolate additional editor-generated changes in roots 1/2/6/31/40/46. The previous independently edited exports also have additional changes not explained by this descriptor pattern.

## Full checkout verification

Run with the repository-supported Node version and installed dependencies:

```sh
npm run check
npm run test:browser
node scripts/verify-independent-lua-corpus.ts /path/to/Conquest_Baseline.gil /path/to/Conquest_Dec4_Merged_Trial.gil "/path/to/Conquest_Dec4_Merged_Trial Re-Export.gil"
```

The corpus script constructs a second harmless script source edit from the supplied baseline, compares the independently expected full project with the planner result in both branch orders, and verifies the descriptor diagnostic. It does not modify the source files or publish any game content.

## Release gate

The application integration, full regression suite, browser acceptance and native validation of a two-script merged project remain pending. Direct Git checkout was unavailable in the isolated execution environment; the GitHub connector was used to commit source and tests. No release, Build Manager channel, main/develop merge, or desktop installer was updated. No private game bytes, script contents, entity identities or descriptor value lists have been published.
