# Standalone batch identity collision trial

**Separate developer candidate.** No structural admission changes are made to the normal desktop merger. The original single-collision API remains unchanged.

The batch planner requires both branches independently to pass the strict standalone-addition writer, including exact byte reproduction of each branch. It permits only distinct competing additions in the existing template-bound minimal-static profile. Matching additions under the same ID remain ambiguous and refuse the entire batch. Noncolliding additions are preserved exactly. Existing object edits, deletion, components, prefab changes and unrelated save-section changes are outside this trial.

All local identities remain unchanged. In incoming source order, colliding objects receive fresh IDs above the highest observed placed-object or registry identity in all three sources. The bounded search reserves up to 32 additional candidates. Only the two verified canonical identity scalar values per remapped object are rewritten. The complete rewritten branch must then pass the unchanged strict disjoint-addition writer. The final output is reparsed and screened again.

The Aho-Corasick scanner checks all requested canonical/padded varints, little- and big-endian fixed-width patterns and decimal text in one pass per source, with overlap and span validation. It is conservative, may refuse harmless byte coincidences, and cannot establish complete dependency closure. Bounds: 128 combined additions, 64 collisions, 256 identities per screen, 64 MiB inputs and 1 GiB of charged batch screening; all existing strict writer bounds also apply.

## Validation

The exact scanner passed seven Node 22 unit tests. Seven repository batch test callbacks passed in an isolated V8 loader executing the actual pinned source after custom TypeScript type erasure. The largest synthetic case combined 128 additions with 64 collisions. Partial overlap, noncolliding records, registry ordering, source-envelope choices, allocation refusals, plan mutation and single-collision equivalence passed. These isolated callbacks are not the locked Node suite or full TypeScript build.

A constructed batch based on the retained native 39-entity ancestor merged sixteen additions per branch, including twelve overlapping IDs and eight noncolliding additions. The output contains 71 entities and 61 memberships. All original records, memberships and 43 unrelated root occurrences were preserved byte-for-byte. An independent Python reconstruction matched all three generated file hashes, including the exact 31,477-byte merged output. The input branches are constructed rather than independent observed native editing histories.

[Private trial archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/2a961a3f6cc3109463270a1b4b1237d37f779e8e/generated/milisync/standalone-batch-collision-2026-12-03) retains the exact four GIL files and manifest. Its file blobs and lengths were read back after publication. The controlled batch native import/re-export gate has passed; see the native return below.

For later locked-suite validation, set `MILISYNC_BATCH_COLLISION_DIRECTORY` to the private trial directory. The optional native-derived regression test reproduces the exact retained output. This test has been prepared, but not separately executed under Node. The full repository checkout and locked dependencies, full build, storage/browser/Windows checks and ordinary integration remain outstanding. Keep the candidate separate until the applicable checks pass.

See [receipt](../validation/standalone-batch-collisions/2026-12-03.json).

## Native return — December 3, 2026

The owner imported the exact 31,477-byte batch and supplied a screenshot showing both 4×4 groups. Independent comparison of the returned file verified all 32 added objects, their expected names, model identities, position/rotation/scale values, and registry group, including all 12 remapped identities. All 71 entity records and the complete registry containing 61 known memberships remain byte-identical. 44 of 45 root occurrences, the header and footer are unchanged; only three bytes in root 40 differ. The native editor version is not recorded. The screenshot is not exhaustive scene or runtime behavior validation.

The [native receipt](../validation/native-editor/batch-collision-reexport.json) pins both file hashes; the [private archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/90c024621f02656925e8001bdc2c523f9434ba6e/generated/milisync/standalone-batch-collision-2026-12-03/native-return) retains the exact returned GIL separately. Do not repeat this completed native test. This closes the specific batch's native acceptance gate, not general dependency closure, authentic independent editing history, ordinary integration, or the unrun locked build/platform checks. Next structural milestone: combine independently verified standalone additions and existing-object edits without weakening either profile's reconstruction checks.
