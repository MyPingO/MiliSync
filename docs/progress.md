# Active implementation checkpoint

## Resume here

Work on `feature/independent-lua-source-merge`. The owner authorized continued implementation and periodic publication to this feature branch. Keep `main`, `develop`, GitHub Actions and release publication outside this batch.

The most recent completed baseline is source `b4c874111bf7e4acf18c6bbf3e2c7977e3b69a90`, with owner Windows evidence completed at `de94ff6bd95f2f72a284b666fd16ef27606a1554`. All eleven automated Windows gates passed across the original run and targeted retries: 525 tests passed and 21 optional/platform-specific tests skipped. The historical summary retains its initial failures; the [owner receipt](../validation/project-preservation/windows-owner-validation-2026-12-08.json) records the subsequent successful results.

The missing offline verifier dependency was fetched into the owner's Cargo cache. The remaining linker failure disappeared when the verifier tests used a short independent temporary target directory. These were environment repairs; the accepted application source did not change. Do not ask the owner to repeat the completed automated gates for that exact source.

## Current expansion batch

Implementation is being evaluated in three independent workstreams:

- [x] Reference-free structured gameplay values: direct server vectors and homogeneous integer, Boolean, float, string and vector lists now have bounded exact-encoding adapters. Linked custom-variable scope remains unchanged. Arbitrary string/string-list node inputs remain blocked. See [admitted profiles](structured-gameplay-values.md).
- [ ] Independent edits within the same existing graph: evaluate per-node layout choices and composition with existing gameplay values. Keep structural/reference changes under the existing whole-graph profile and explicit conflict handling.
- [ ] Existing interface display properties: inspect root-9 control layouts for an evidence-backed property adapter. Preserve identities, hierarchy, scripts, resource references and unrecognized bytes. Read-only inspection alone grants no write permission.
- [ ] Integrate admitted profiles into desktop review and export with meaningful refusal, conflict and exact-reconstruction regressions.
- [ ] Validate the combined source against the same eight Conquest files, inspect desktop/compact browser flows and publish a fresh receipt.

These entries describe investigation and planned implementation, not completed merge support or native acceptance. Record admitted profiles, actual test results and unresolved blockers here as each checkpoint is published.

### Structured-value implementation checkpoint

The first implementation chunk adds 13 dedicated regressions; all 22 focused gameplay tests and TypeScript checking passed in the working source. The eight original files contain 68 newly admitted sites: 60 node vectors, three graph-vector defaults, one integer-list default and four string-list defaults. Their exact encodings match across the baseline and both untouched controls. The original 763-scalar stress case remains separately selected so its pinned candidate does not change as inventory coverage expands.

The graph-presentation adapter, UI-property adapter, central composition and desktop review are still being integrated at this checkpoint. A mixed synthetic regression already combines structured gameplay values, graph position/note edits, UI properties, scene transforms and Lua sources with exact output in both contributor orders; it is not yet the completed clean-source validation receipt. No new profile has native acceptance or a released installer.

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

The completed Windows evidence covers the baseline above. A new application revision needs applicable fresh source/browser checks and a clearly scoped Windows follow-up. Native acceptance of new graph/value/interface profiles and signed in-place update delivery remain open. No new installer has been built, signed, published or installed by this batch. Reuse accepted exact native scene and primitive-gameplay outputs as regressions without requesting duplicate native trials.
