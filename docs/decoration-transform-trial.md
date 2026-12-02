# Controlled decoration-transform merge trial

This developer-only path combines local transform edits on a verified subset of existing GIL decorations. It is isolated from the normal desktop merge workflow. Native-editor acceptance is pending; ordinary `compareGil` and `planMerge` continue to block root-27 changes.

The explicit APIs are `planDecorationTransformTrial` and `resolveDecorationTransformTrial` in `src/core/decoration-transform-trial.ts`. They are not exported through the ordinary core barrel or connected to a desktop control. Trial outputs belong in a separate private folder and must not replace a working save.

## Supported trial subset

A candidate must satisfy the same eligibility checks in the common ancestor and both edited copies:

- An existing root-27 field-2 instance, with a unique identity in the verified decoration range `0x40000001..0x403fffff` and a native model reference.
- Exactly one reciprocal owner in the root-5 placed-entity collection. Parent identities use the distinct placed-object range; a prefab or a numerically matching resource cannot substitute. Nested parent relationships are excluded.
- A present, singular, empty length-delimited metadata field 12, with neither definition marker 3 nor definition tail 11. Missing metadata and empty metadata are different cases. Nonempty field-12 forms remain outside the trial because their mapping semantics are unverified.
- A complete local transform in component collection 5, type 1, payload 11. Position, rotation and scale vector messages must all exist uniquely, and their numeric axes must be finite float32 values. Omitted zero axes are supported; an absent vector message is excluded.
- Complete relevant identity inventories and a unique ownership relationship. Field-1 definitions and field-2 instances share the conservative decoration namespace, including collision checks.

The trial uses stored parent-local values. It performs no world-coordinate conversion or parent/child transform composition. The parent objects and all other non-27 roots, including save metadata, must remain byte-identical across the three inputs. Definitions, object additions/deletions, membership changes, names, references, metadata and component changes are outside this operation.

## Merge and preservation rules

Position, rotation and scale are independent whole-vector changes. Edits to different vectors or different eligible records can combine. Competing edits to the same vector require an explicit choice of the ancestor, local or incoming vector. Equal numeric edits from both branches must also have identical raw vector bytes. No averaging or per-axis combination is performed.

The comparison masks only verified numeric axes when checking structure. Unknown fields inside vectors remain immutable. Each edited root-27 collection must then be reproduced exactly from the ancestor using only the selected raw vectors and necessary length updates. This catches unexplained record, component, collection and root framing changes, including edits that accompany an otherwise valid numeric change. A representation-only change is blocked rather than normalized.

Plans own their source bytes and retain authoritative state privately. Changing caller buffers or the public plan summary cannot alter export decisions; cloned plans and plans from the normal merger are rejected. Resolution objects must contain explicit valid source choices.

Export writes from the ancestor, reparses the result, and verifies the selected vector bytes, untouched records and vectors, root layout, container metadata and all other root sections. The existing 64 MiB per-input bound and resource-index limits remain applicable. These are binary guarantees for the admitted operation; they do not establish complete dependencies or native acceptance.

## Read-only regression command

```powershell
node scripts/verify-decoration-trial.ts "C:\private\scene.gil"
```

The harness builds independent branches and runs the actual trial merger in memory. One branch changes a candidate's local position; the other changes its local rotation and scale. It checks preservation, conflicting vectors and the normal merger's continuing root-27 blocker. It emits aggregate counts and fingerprints only and writes no game files. `createDecorationTrialCases` is available from that script for controlled private artifact preparation; its returned target metadata is private and must not be published.

## Native import and re-export gate

The first owner trial uses a retained native scene with two attached decorations. The supplied trial package identifies the selected child and exact expected values and includes the ancestor and independent branches. The merged file should be imported as a separate disposable scene, visually inspected, then re-exported without further edits. Record the actual editor/game version when available.

Compare the returned file with the exact supplied merged output:

```powershell
node scripts/verify-decoration-reexport.ts --expected "C:\private\merged.gil" --returned "C:\private\reexport.gil" --report "C:\private\decoration-report.json"
```

The report separates decoration-record, vector and child-ownership payload preservation from unrelated native rewrites. Its preservation gate also requires unchanged placed-entity and optional prefab owner collections, decoration order, root layout and non-length container metadata. It contains fingerprints, counts and ordinals, without names, identities, private paths or payloads. Report files are new-only; existing files and either input cannot be overwritten. Matching a returned file is binary evidence and still requires separate owner confirmation of successful native import and appearance. Native rewrites are reported without granting new merge permissions.

Keep this path isolated until the returned native file and visual result have been reviewed. A successful first trial would establish only its documented case, not prefab-definition editing, inherited instance mapping, creation/deletion, ID rewriting or general collaboration compatibility.

## Executed checkpoint — December 2, 2026

All 46 focused decoration tests passed: ten source-eligibility cases, 21 merger cases, six harness cases and nine independent re-export-verifier cases. The final complete Node suite passed 113 tests with one optional historical re-export-pair check not configured; the retained torch-fixture regression passed. TypeScript and the production frontend build passed. The normal merge API, desktop UI and native/storage implementation are unchanged.

The actual merger passed on both the retained 23,273-byte native two-decoration source and the complete 21,832,332-byte private save. Each case selected one eligible instance, independently changed its position and its rotation/scale, then combined three complete vectors. Both also passed unresolved-conflict refusal, all three explicit conflict choices, unsupported-root rejection, loss-of-eligibility rejection and the normal merger's continued blocker.

| Evidence | Small native source | Complete private save |
| --- | ---: | ---: |
| Instance decorations | 2 | 24,934 |
| Instances eligible for this trial policy | 2 | 12,584 |
| Selected instances in the executed merge | 1 | 1 |
| Untouched collection records preserved | 1 | 30,529 |
| Definition records preserved | 0 | 5,596 |
| Other root sections preserved | 44 | 41 |

The complete-save harness took 72.582 seconds and reached 1,724,924 KiB peak resident memory on this Linux host with Node 24.22.3. This measurement covers repeated plans, conflict exports and refusal checks; it is not a single-merge benchmark. Large-project performance work remains open.

The small merged file is 23,278 bytes, SHA-256 `02f07916a3b6d88eaf2cd13bf9c3fc89dedc48ef54a58c7d78a8627dc5870f90`. An independent generated-output check confirmed the intended three-vector delta and exact owner collections. Comparing the output with itself also exercised the preservation verifier; neither check is a native import. Native import, visual confirmation and the actual returned file remain pending.

See the [aggregate receipt with exact source-file hashes](../validation/decoration-trial/2026-12-02.json). The [private reference guide](private-reference-corpus.md#controlled-decoration-trial) locates the owner test package and its original branch inputs for subsequent work.

## Source provenance

The locator's transform and ownership readers are adapted from the owner's retained private Scene Editor source at `8cb508d9c18f9358e8ed3b598594fc8fbbaf85ca`, using MiliSync's existing pinned binary helpers:

| Source path | SHA-256 | Reused evidence |
| --- | --- | --- |
| `src/scene/decorations.ts` | `5be8b16613c9458cb89e4404614a27a14e4f380fd3b0d8be814950f6438fd07f` | Parent-local transform locations and ownership paths |
| `src/scene/decoration-operations.ts` | `bdd689ebaefe8d04b4b0dca91779fbb52b830972abab31e7b59f7f22885e58de` | Decoration identity bounds |

The trial eligibility policy is deliberately narrower than those readers. No original saves, project names, resource identities or game payloads are included in the public source or receipts. The normal merger and updater release gates remain unchanged.
