# Controlled decoration-transform merge trial

This strict developer path combines local transform edits on a verified subset of existing GIL decorations. Its controlled native import/displayed-transform and re-export check passed on December 2, 2026. The same collection rules now support the [ordinary comparison, conflict and export workflow](decoration-merging.md), which also admits unrelated object transforms and the existing save-envelope choice. The strict trial retains its separate API and requires every non-27 section to remain exact.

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

Export writes from the ancestor, reparses the result, and verifies the selected vector bytes, untouched records and vectors, root layout, container metadata and all other root sections. The existing 64 MiB per-input bound and resource-index limits remain applicable. These binary guarantees do not establish complete dependencies or general native compatibility. The returned native evidence below covers one controlled case.

## Read-only regression command

```powershell
node scripts/verify-decoration-trial.ts "C:\private\scene.gil"
```

The harness builds independent branches and runs both the strict trial and ordinary merger in memory. One branch changes a candidate's local position; the other changes its local rotation and scale. Schema version 2 checks that both outputs are byte-identical, that each API refuses unresolved conflicts and unsupported edits, and that all three explicit conflict choices retain their selected source. It emits aggregate counts and fingerprints only and writes no game files. `createDecorationTrialCases` is available from that script for controlled private artifact preparation; its returned target metadata is private and must not be published.

## Native import and re-export gate

The first owner trial used a retained native scene with two attached decorations. The supplied trial package identifies the selected child and exact expected values and includes the ancestor and independent branches. The owner returned the native export and inspector screenshot; that completed case is documented below and does not need repeating. Future distinct trials should use a separate disposable scene and retain the actual editor/game version when available.

Compare the returned file with the exact supplied merged output:

```powershell
node scripts/verify-decoration-reexport.ts --expected "C:\private\merged.gil" --returned "C:\private\reexport.gil" --report "C:\private\decoration-report.json"
```

The report separates decoration-record, vector and child-ownership payload preservation from unrelated native rewrites. Its preservation gate also requires unchanged placed-entity and optional prefab owner collections, decoration order, root layout and non-length container metadata. It contains fingerprints, counts and ordinals, without names, identities, private paths or payloads. Report files are new-only; existing files and either input cannot be overwritten. Matching a returned file is binary evidence and still requires separate owner confirmation of successful native import and appearance. Native rewrites are reported without granting new merge permissions.

Keep this strict API's extra invariants and private plan state separate from normal merging. The normal implementation calls the shared collection checks directly; it does not filter the strict trial's blockers. The first native result establishes only its documented controlled case. Prefab-definition editing, inherited instance mapping, creation/deletion, ID rewriting and general collaboration compatibility remain open.

## Native return result — December 2, 2026

The owner supplied a 23,323-byte re-export and a cropped native-editor inspector screenshot. The production verifier and an independent Python container/wire parser agree: the complete root-27 decoration collection is byte-identical to the 23,278-byte merged trial output. Both records retain their identities, order, metadata, unknown bytes, all six raw transform vectors and both ownership payloads. Root 5 preserves all 12 placed objects; root 4 preserves both prefab records. The entire root-6 registry is also unchanged.

All nine displayed transform components match the expected merged values after rounding to the inspector's two decimal places, and the parent still shows two decorations. This screenshot corroborates the selected inspector state. It does not provide a whole-scene visual review, explicit verbal appearance confirmation or an editor version.

Forty of 45 root occurrences remain byte-identical. Only roots 1, 2, 29, 40 and 46 changed; root 2 grew by 23 bytes and root 46 by 22 bytes, accounting for the complete 45-byte file increase. Root layout, non-length header bytes and footer remained exact. These native rewrites are recorded without assigning unverified meanings or adding merge permissions. The normal merger still blocks roots 1, 2 and 29 against the pre-import file; the isolated trial blocks all five changed roots. Another controlled editing round should start from identical copies of an explicitly selected post-import baseline, with all subsequent changes still checked.

| Native evidence | SHA-256 |
| --- | --- |
| Supplied merged output | `02f07916a3b6d88eaf2cd13bf9c3fc89dedc48ef54a58c7d78a8627dc5870f90` |
| Owner-returned native export | `0e437b8c759ff447082a8005fc1c231e2b4f26707cfa0bb956f2681ab63c3036` |

The [aggregate native receipt](../validation/native-editor/decoration-merge-reexport.json) records the exact binary report and separately supplied visual evidence. The generic verifier intentionally leaves `nativeAcceptance` pending owner confirmation because bytes alone cannot establish an editor interaction; the receipt's outer `nativeEvidence` records the owner-returned export and matching screenshot without changing that generic report. All binaries and the original screenshot are retained privately through the [reference guide](private-reference-corpus.md#controlled-decoration-trial).

To reproduce this exact retained pair's regression:

```powershell
$env:MILISYNC_DECORATION_MERGE_INPUT = "C:\private\merged.gil"
$env:MILISYNC_DECORATION_MERGE_REEXPORT = "C:\private\reexport.gil"
node --test tests/decoration-reexport.test.ts
```

The optional test pins both file hashes and reproduces the complete recorded comparison. It skips only when neither variable is supplied and fails if exactly one is set. Use the read-only CLI for another pair; retain this evidence unchanged.

## Executed checkpoint — December 2, 2026

At the pre-import checkpoint, all 46 focused decoration tests passed: ten source-eligibility cases, 21 merger cases, six harness cases and nine independent re-export-verifier cases. That complete Node suite passed 113 tests with one optional historical re-export-pair check not configured; the retained torch-fixture regression passed. TypeScript and the production frontend build passed. The normal merge API, desktop UI and native/storage implementation were unchanged at that checkpoint. Current integration results are recorded in [validation.md](validation.md).

The original strict merger passed on both the retained 23,273-byte native two-decoration source and the complete 21,832,332-byte private save. Each case selected one eligible instance, independently changed its position and its rotation/scale, then combined three complete vectors. Both also passed unresolved-conflict refusal, all three explicit conflict choices, unsupported-root rejection and loss-of-eligibility rejection. The historical schema-version-1 receipt additionally records the ordinary merger's root-27 blocker as it existed before integration.

| Evidence | Small native source | Complete private save |
| --- | ---: | ---: |
| Instance decorations | 2 | 24,934 |
| Instances eligible for this trial policy | 2 | 12,584 |
| Selected instances in the executed merge | 1 | 1 |
| Untouched collection records preserved | 1 | 30,529 |
| Definition records preserved | 0 | 5,596 |
| Other root sections preserved | 44 | 41 |

The complete-save harness took 72.582 seconds and reached 1,724,924 KiB peak resident memory on this Linux host with Node 24.22.3. This measurement covers repeated plans, conflict exports and refusal checks; it is not a single-merge benchmark. Large-project performance work remains open.

The small merged file is 23,278 bytes, SHA-256 `02f07916a3b6d88eaf2cd13bf9c3fc89dedc48ef54a58c7d78a8627dc5870f90`. At this pre-import checkpoint, an independent generated-output check confirmed the intended three-vector delta and exact owner collections. Comparing the output with itself also exercised the preservation verifier; neither check was a native import. The subsequent owner-returned native evidence is recorded above; the original pre-import receipt remains unchanged.

See the [aggregate receipt with exact source-file hashes](../validation/decoration-trial/2026-12-02.json). The [private reference guide](private-reference-corpus.md#controlled-decoration-trial) locates the owner test package and its original branch inputs for subsequent work.

## Source provenance

The locator's transform and ownership readers are adapted from the owner's retained private Scene Editor source at `8cb508d9c18f9358e8ed3b598594fc8fbbaf85ca`, using MiliSync's existing pinned binary helpers:

| Source path | SHA-256 | Reused evidence |
| --- | --- | --- |
| `src/scene/decorations.ts` | `5be8b16613c9458cb89e4404614a27a14e4f380fd3b0d8be814950f6438fd07f` | Parent-local transform locations and ownership paths |
| `src/scene/decoration-operations.ts` | `bdd689ebaefe8d04b4b0dca91779fbb52b830972abab31e7b59f7f22885e58de` | Decoration identity bounds |

The shared eligibility policy is deliberately narrower than those readers. No original saves, project names, resource identities or game payloads are included in the public source or receipts. Normal merge admission now uses the documented verified subset; updater release gates are unchanged.
