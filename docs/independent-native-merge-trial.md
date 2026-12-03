# Independent native merge trial

The exact four archived sources from the [native branch experiment](independent-native-branch-experiment.md) now produce combined candidate files. The standalone developer replay is hash-locked to these four private fixtures and refuses other input files. It is **not** an ordinary merge admission rule or a general writer.

Two independently implemented byte reconstructions (Python and JavaScript) matched all nine output SHA-256 fingerprints. The independent JavaScript replay derives the changes from the archived native inputs and requires exact reconstruction of each edited branch. It combines the independent complete vectors, preserves both expanded additions, allocates the screened next identity to the incoming addition and requires a whole-record choice for the deletion-versus-modification conflict. Every output retains exact surviving records and memberships, except the two verified identity fields and selected raw vectors. It screens the conflicting/deleted/replacement identities in the complete sources and outputs, in canonical/padded varint, both fixed-width orders and decimal text. This is not full dependency closure.

The metadata choice deliberately retains the complete set of roots 1, 2, 40 and 46 from one selected source, without combining individual root-46 records. The non-selected metadata is excluded from that candidate, not declared noise or erased from its retained source. Native acceptance of this explicit copying policy is pending. Both local-envelope choices (retain the modified object or delete it) are available as controlled import candidates. Native editor import and re-export must be tested in disposable projects. No ordinary desktop merge guard has been weakened.

## Replay

Retrieve the exact four fixtures privately, preserving their names and fingerprints. Run:

```sh
node scripts/independent-native-merge-trial.mjs /private/independent-native-2026-12-03
node scripts/independent-native-merge-trial.mjs /private/independent-native-2026-12-03 local incoming /private/new-keep.gil
node scripts/independent-native-merge-trial.mjs /private/independent-native-2026-12-03 local local /private/new-delete.gil
```

No output is written without all three explicit choices. Existing output paths are refused. The [receipt](../validation/independent-native/merge-trial-2026-12-03.json) records the nine matching hashes and the remaining validation limits. The normal Node runner, locked full build, browser, and Windows gates have not been executed. The replay function was executed directly in isolated V8 with compatibility SHA-256 and UTF-8 operations, and compared against independent Python output hashes. Next: inspect native import/re-export evidence, then integrate the verified subset into the unified TypeScript planner and review UI with the existing guards intact.
