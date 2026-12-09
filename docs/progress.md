# Active implementation checkpoint

## Resume here

Work on `feature/independent-lua-source-merge`. The owner authorized continued implementation and periodic publication to this feature branch. Keep `main`, `develop`, GitHub Actions and release publication outside this batch.

**Current validated source: `37dd1d331c0c3959e741ecfa8e4cb7af9ff0b30b`.** All seven clean-source gates passed. The [completed receipt](../validation/project-preservation/expanded-layout-source-2026-12-08.json) retains the exact source tree, original-file fingerprints, full logs and synthetic browser screenshots. The source checkout and eight original files remained unchanged. This checkpoint is ready for the remaining Windows/native acceptance work below.

The completed Windows baseline is source `b4c874111bf7e4acf18c6bbf3e2c7977e3b69a90`, with owner evidence completed at `de94ff6bd95f2f72a284b666fd16ef27606a1554`. All eleven automated Windows gates passed across the original run and targeted retries: 525 tests passed and 21 optional/platform-specific tests skipped. The historical summary retains its initial failures; the [owner receipt](../validation/project-preservation/windows-owner-validation-2026-12-08.json) records the subsequent successful results.

The missing offline verifier dependency was fetched into the owner's Cargo cache. The remaining linker failure disappeared when the verifier tests used a short independent temporary target directory. These were environment repairs; the accepted application source did not change. Do not ask the owner to repeat the completed automated gates for that exact source.

## Current batch — native graph rewiring

A new isolated data-rewire validator has been implemented and strictly typechecked against the exact retained wire parser and gameplay-value decoder. Ten focused tests passed locally (Node 22.16.0). A read-only Conquest probe found 4,887 saved connections; many flow and data destinations are implicit. The new profile admits only existing basic ordinary-server data input retargets to a previously witnessed explicit matching primitive output. It preserves all other graph bytes, excludes dynamic/persistent ports and unsupported type metadata, and checks visible final data dependencies for cycles.

A constructed read-only replay admitted 92 retargets across 17 graphs on the eight pinned original files. The output retained all unrelated roots and the previously accepted scalar/scene/Lua changes; its length is 21,833,454 bytes and SHA-256 is 067e2c94326928246f998a45f288df8190c15096c7ec25b2492f9b244bdddf3e. This is isolated adapter evidence, not full controlled-planner or native-editor acceptance.

The focused tests and standalone corpus verifier are saved alongside the exact tested core. The adapter is integrated into the existing complete-graph planner in source, preserving the original strict fallback for other graph edits. The full application and controlled-planner regression have not run here. Next exercise the integrated graph adapter and full planner on the retained corpus, then continue graph creation/deletion, UI hierarchy/style and prefab/component profiles. The previous Lua conflict UI/integration remains authored but not fully validated. The current container cannot resolve GitHub for a normal clone or install the locked Node 24 dependencies.

## Next batch — Lua source choices

Owner confirmed the expanded 0.4.0 Windows development application launched and displayed the Independent imports merge view. See the [launch observation](../validation/project-preservation/expanded-layout-windows-launch-2026-12-08.json); it is not a signed installation or native merge check.

- [x] Implement opt-in complete-script conflict decisions, preserving exact existing simple Lua source records and withholding choices for unsupported source metadata.
- [x] Execute eleven isolated actual-source tests and strict core type checking. Constructed root-level replay covers all thirteen eligible Conquest scripts, including the largest 397,967-byte source, in both contributor orders. All eight originals unchanged.
- [x] Integrate the choices into the Independent imports planner, review/export and mixed conflict tests in source. Keep default noncontrolled Lua behavior unchanged. Added a lazy complete-source text review, export gating, an 81-combination mixed regression and browser workflow. The integration tests are authored but have not run on the locked application environment.
- [ ] Run the locked application suite, browser workflow and full controlled-planner corpus; this session's shell cannot clone GitHub or install the locked dependencies. Do not treat isolated root-level evidence as full application acceptance.

Continue saving checkpoints to the existing feature branch. Native graph structure, UI hierarchy/style/bindings, prefab/component changes and complex Lua metadata remain open.

## Current expansion batch

The current source integrates three independently bounded profiles:

- [x] Reference-free structured gameplay values: direct server vectors and homogeneous integer, Boolean, float, string and vector lists now have bounded exact-encoding adapters. Linked custom-variable scope remains unchanged. Arbitrary string/string-list node inputs remain blocked. See [admitted profiles](structured-gameplay-values.md).
- [x] Independent edits within the same existing graph: positions and attached notes have per-node choices and compose with supported gameplay values. Structural/reference changes remain under the existing whole-graph profile and explicit conflict handling. See [graph presentation](graph-presentation-merging.md).
- [x] Existing interface layout properties: scale, anchor vectors, position offset, size delta and pivot use complete tuples for each existing control and platform. Identities, hierarchy, scripts, style, references and unrecognized bytes remain unchanged. See [UI property scope](ui-property-merging.md).
- [x] Integrate admitted profiles into desktop review and export with refusal, conflict, input-invalidation and exact-reconstruction regressions.
- [x] Validate the combined source against the same eight Conquest files, inspect desktop/compact browser flows and publish a fresh receipt.

The completed items describe source behavior within the documented profiles. They do not establish native acceptance or an installed update. Record actual test results and unresolved blockers here as each checkpoint is published.

### Structured-value implementation checkpoint

The first implementation chunk adds 13 dedicated regressions; all 22 focused gameplay tests and TypeScript checking passed in the working source. The eight original files contain 68 newly admitted sites: 60 node vectors, three graph-vector defaults, one integer-list default and four string-list defaults. Their exact encodings match across the baseline and both untouched controls. The original 763-scalar stress case remains separately selected so its pinned candidate does not change as inventory coverage expands.

This chunk was published at `65984c4b232f29c0c1b7acdba9f7825bcb4cf882`. No new profile has native acceptance or a released installer.

### Integrated source checkpoint

The graph-presentation adapter, UI-property adapter, central composition and desktop review are implemented. The complete working core suite passed 486 tests with 12 optional/platform-specific skips (498 total). The new browser suite passed all four tests, with exact combined downloads and readable 1440/900-pixel review. The mixed core tests cover all 27 choices across simultaneous value, graph-position and UI conflicts, plus whole-graph promotion and input/review mutation.

The constructed Conquest case combines all 68 admitted structured values, 256 UI tuples and 16 graph-node positions across eight shared graphs, including eight same-node value/layout overlaps. Both contributor orders and all three UI tuple choices matched independent direct field replacement. Its pinned result is 21,833,894 bytes, SHA-256 `90d64c6f48592a5680e585a9156181032c4b3a2cda1effa9674b0f95474de377`.

An additional retained verifier exercises all 3,568 existing node positions and 226 attached annotations across 167 graphs, with the previous accepted scene/Lua/gameplay edits. Its exact independently constructed result is 21,833,838 bytes, SHA-256 `b731ce8a85c3ca2658bb451a7f24f677e55cde3effa87855a511594dfa120f6d`. Both verifiers rehash all eight originals and write no GIL files.

The clean published source passed all seven `validate:gameplay` gates: 486 core tests passed with 12 optional/platform-specific skips, the production build passed, all four Conquest corpus verifiers passed, and 36 browser tests passed with two optional native-file skips. The additional full-presentation verifier passed, all four changed/new corpus scripts passed strict TypeScript checking, and release/update tooling passed 16 tests with one optional offline signature fixture skipped. All remaining failure counts are zero. The current Windows command has twelve gates because it includes the new combined corpus case. Keep the historical eleven-gate Windows acceptance tied to `b4c8741`.

The integrated application was published at `862432b476980c3a3d9af234218f94b7cb36028f`. A subsequent strict check of all four corpus verifiers found that the retained scalar-only helper needed explicit scalar assertions after `GameplayValue` expanded. Those assertions were corrected at `37dd1d3`. The initial consolidated run was interrupted before completion and is superseded by the completed clean-source receipt above. Application source and dependencies are unchanged by this helper correction.

## Recovery and private evidence

The previous temporary workspace was pruned. The published branch was restored from GitHub at `de94ff6`; no source reconstruction or reuse of unpushed code was needed. The same expanded Conquest archive was recovered and every original checked against its retained length and SHA-256.

- Saved archive: `MiliSync_Expanded_Gameplay_Validation.zip`.
- Archive SHA-256: `a6a5a83237fab57665edc1e3a99ee68681e73179202fa3e0fbbad05c4e341cb5`.
- The eight original file fingerprints are in the [consolidated source receipt](../validation/project-preservation/windows-validation-runner-2026-12-08.json).
- Broader private corpus retrieval is documented in [private reference corpus](private-reference-corpus.md).

Keep originals and private probes outside the public checkout. Never commit private GIL payloads, extracted scripts, resource names or identities. Constructed tests are separate from original native exports.

## Checkpoint discipline

Publish completed, reviewable chunks to the feature branch and verify its remote head. Update this note before long validation runs and at completion. Preserve the last tested source commit in each receipt; distinguish clean source validation from evidence-only commits. When publication creates different commit metadata, verify the entire Git tree or validate the canonical commit directly.

The command-line checkout can read GitHub; prior publication used the connected GitHub Git-data API because CLI push credentials were unavailable. Use a branch-head lease and preserve unrelated updates. A local commit alone is not a durable checkpoint against workspace pruning.

## Remaining delivery gates

The expanded source/browser/corpus checks are complete. The Rust crates, native application files and dependency locks are unchanged from the completed Windows baseline; this is recorded in the receipt. Windows execution of the expanded frontend, native acceptance of new graph/value/interface profiles, current installed-desktop behavior, and signed in-place update delivery remain open. No new installer has been built, signed, published or installed by this batch. Reuse accepted exact native scene and primitive-gameplay outputs as regressions without requesting duplicate native trials. Reuse the existing checkout and eight-file corpus; another corpus archive is unnecessary.
