# Standalone scenery addition trial

This developer trial combines disjoint additions of simple static scenery while preserving the existing objects and their save data. The strict developer API remains separate. The ordinary integration candidate delegates a complete successful addition-only plan to this writer; it is not yet validated or admitted to `develop`. Deletion and identity remapping remain unsupported.

The added record must use a verified minimal static shape, and its model must already appear on an eligible minimal static object in the common ancestor. This is a template-bound copy policy. It does not introduce a new model, convert a dynamic object into static scenery, synthesize component defaults or prove that the supplied files share an editing history.

## Admitted changes

Each added object must have a unique native placed-object identity, a direct built-in model reference with its matching mirror, a static display-name component, and complete finite position, rotation and scale vectors with the verified transform sentinel. Only those fields are admitted. Omitted zero-valued vector axes retain the existing native interpretation; a missing entire vector is refused.

The ancestor template must satisfy the same record checks and have one exact known registry membership. Configured components, runtime components, attached decorations, parent links, prefab references and unknown fields prevent template or addition eligibility. Other existing objects may retain their original opaque data, but none of their bytes can change in either branch.

Each new object also needs exactly one matching kind-200 membership in an existing group of the unique kind-3 placed-entity registry tab. The trial creates no registry group or tab. It preserves the complete original group, tab and registry contents, including opaque siblings. Added entries must occur immediately after the last existing entity or membership field at the evidenced insertion point. In a group with memberships, inserting after its opaque trailing fields is refused. An initialized empty group has no such anchor, so its first membership is appended at the message end, preserving all existing fields. Retained records cannot be reordered.

For each branch, the planner reconstructs both changed collections from the ancestor and only the admitted raw additions. Exact equality with the branch is required. A semantic match cannot hide extra edits, changed framing, missing records or registry changes.

## Identities, references and bounds

The trial keeps each branch's IDs and copies its complete encoded records. Entity records retain local-then-incoming append order; each existing registry group applies that ordering to its own new memberships, preserving their branch order independently of the entity list. Both different and identical concurrent additions under the same ID block export. The trial does not select one of them, deduplicate them, allocate IDs or rewrite references.

The existing conservative identity screen refuses canonical or zero-padded varint matches outside the two validated identity-value spans for each addition. It checks all three source payloads, including opaque sections and every possible envelope source. This can reject an innocent byte coincidence. It does not establish that fixed-width values, strings or other opaque encodings contain no references, and `completeDependencyClosure` remains false.

Inputs and output are limited to 64 MiB. The combined branches may propose at most 128 additions, and cumulative identity-screen work is capped at 512 MiB. Registry inspection also has an aggregate field budget. Exceeding a limit blocks the whole trial; no partial merge is exported.

## Save metadata

All sections outside roots 5 and 6 must remain exact, apart from the existing explicit choice of one complete roots-40/46 envelope. If that envelope differs, select the ancestor, local or incoming source. The selection affects only those opaque metadata fields and retains both branches' admitted additions.

No meanings are assigned to those fields. Roots 1, 2, 29 and every other unsupported change remain blockers. The trial retains the chosen source's envelope placement and the relative order of all other sections. Raw untouched fields, footer and header metadata remain exact; only the required message and container length framing changes.

## Run the trial

The command inspects and verifies the combined output in memory by default:

```sh
node scripts/standalone-addition-trial.ts --base /private/base.gil --local /private/local.gil --incoming /private/incoming.gil
```

To write one new file after successful verification:

```sh
node scripts/standalone-addition-trial.ts --base /private/base.gil --local /private/local.gil --incoming /private/incoming.gil --output /private/merged-addition-trial.gil
```

Add `--envelope base`, `--envelope local` or `--envelope incoming` when the report identifies an envelope conflict. An unresolved conflict or any blocker creates no output. Existing destinations, including links to original files, are refused. Reports contain counts, fingerprints and blocker codes, without private names, identities or file paths.

The direct core APIs are `planStandaloneAdditionTrial` and `resolveStandaloneAdditionTrial` in `src/core/standalone-addition-trial.ts`. Plans retain owned source bytes and authoritative decisions privately. Editing a public plan, reusing a serialized plan or changing the caller's original buffers cannot authorize a write. Resolution reparses the actual output and verifies the complete union, raw additions, memberships, retained objects, untouched fields and chosen envelope before returning a fresh buffer.

## Evidence and native acceptance

The retained native scenery example contains 39 entities. Its 23 minimal static records cover seven models, each with one verified membership; those complete records and the registry survived native import and re-export exactly. The remaining 16 records do not satisfy this trial's profile. Only root 40 changed in that historical return. This establishes the observed record shape and the individual tested models, not arbitrary model compatibility or a new three-way merge acceptance result.

The regression harness constructs controlled branch copies from eligible templates and checks the actual merger. Fixture construction may assign fresh test IDs; the production trial writer never does. A full-save test augmented with a separate minimal static seed is explicitly a constructed fixture, not the original save or an observed native editing history.

Run the aggregate-only harness with an artificial source, a retained eligible native source, or an explicitly seed-augmented large fixture:

```sh
node scripts/verify-standalone-addition-trial.ts
node scripts/verify-standalone-addition-trial.ts /private/eligible-native-scene.gil
node scripts/verify-standalone-addition-trial.ts /private/full-save.gil /private/eligible-native-scene.gil
```

These commands write no game files. The last form imports one seed only into an in-memory test ancestor and labels that construction in its report. Its success does not admit seed import through the production trial. The executed small and large cases, exact source hashes and remaining gates are recorded in the [checkpoint receipt](../validation/standalone-additions/2026-12-02.json).

No repeat of the completed decoration or historical scenery import is required. The new combined-file native acceptance check below has now passed. Browser and Windows validation remain separate. See the [validation checkpoint](validation.md), [structural planner](object-structure.md), [reference-index limits](resource-index.md) and [native rewrite policy](native-save-rewrites.md).

## Native return — December 2, 2026

The owner imported the exact 27,982-byte trial and supplied screenshots of both new static objects, with all displayed position, rotation and scale values matching. The returned file has the same length. Independent binary comparison verifies that all 41 entity records, all 31 known registry memberships, the complete entity and registry collections, and 44 of 45 root occurrences remain byte-identical. Only three bytes in root 40 changed; the full header and footer remain unchanged. No broader metadata merge permission follows from this observation.

The [native receipt](../validation/native-editor/standalone-addition-reexport.json) pins the input and returned hashes, and the [private archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/31a22a6a2973280a83ea6c13328d0cc6ee15f50f/generated/milisync/standalone-addition-2026-12-02/native-return) retains the exact returned GIL separately from the original trial. The screenshots establish the displayed models and transforms, not exhaustive whole-scene behavior. The editor version was not supplied. The controlled native gate has passed. The [ordinary workflow integration candidate](standalone-addition-integration.md) is implemented in source and awaits full validation; same-ID additions, allocation, remapping, deletion, other models and other record profiles remain outside the admitted scope.
