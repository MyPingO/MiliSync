# Object additions, deletion and identity conflicts

MiliSync now has a read-only three-way structural planner for existing GIL saves. It compares an explicitly selected common ancestor, local copy and incoming copy, identifies entity-record additions, deletion and conflicts, and reports their known dependency and registry impacts. Prefabs, decorations and other indexed resources provide dependency context; their structural operations are not yet planned. It does not export added or deleted objects and does not allocate or rewrite identities.

The ordinary merger also identifies a specific collision when both copies introduce the same entity identity with different encoded records. That conflict appears through the existing unsupported-change review. Export remains blocked; resolving a transform choice cannot make a structural operation safe.

## What the planner distinguishes

| Situation relative to the common ancestor | Interpretation |
| --- | --- |
| An identity exists only in one changed copy | One-sided addition |
| Both copies introduce the same identity and identical record bytes | Matching concurrent addition; the bytes do not establish shared creation history |
| Both introduce the same identity with different records | Add/add identity collision |
| One copy removes a record and the other retains its exact ancestor bytes | One-sided deletion |
| Both copies remove an ancestor record | Concurrent deletion |
| One removes a record while the other changes it | Delete/modify conflict |
| Duplicate or incomplete relevant identity inventories | Ambiguous structural evidence |

Identity namespaces remain explicit. A model reference, prefab identity and placed-object identity are not interchangeable just because their numbers happen to match. The planner retains source fingerprints and the affected known relationships so a later writer can prove exactly which records and references it intends to change.

The core API is `planObjectStructureMerge(base, local, incoming)`, with `summarizeObjectStructurePlan(plan)` for aggregate reporting. Every proposed structural operation has `writeSupported: false`. Observation limits and omitted-result counts make truncation visible; detailed conflict and dependency counts refer to the reported operations. Identical source snapshots reuse one index analysis. Public summaries remain separate copies. The ordinary collision diagnostic uses the entity records already parsed by `planMerge`; it does not add resource-index work to transform-only merges.

For an aggregate report without private names, identities or paths:

```sh
node scripts/inspect-object-structure.ts /private/base.gil /private/local.gil /private/incoming.gil
```

The command reads stable bounded regular files and writes no game files. A successful inspection does not authorize export. Invalid containers fail; readable containers with incomplete entity inventories remain explicit diagnostics. Retained entity order is reported as unknown when the inventories cannot establish it.

## What the native evidence establishes

Retained small native examples show that adding a placed object can add both an entity record and a kind-200 registry membership. A decorated duplicate can also add two decoration records. A separate child-deletion example changes the parent's ownership record along with the decoration collection.

These examples establish that structural operations affect multiple related records. They are evidence of individual native editing and retained import cases, not proof that two independently edited projects can be combined by copying the new object record alone.

The private Scene Editor has narrower operation-specific guards, including initialized registry groups, supported standalone profiles, restrictions on children and references, and provenance requirements for deletion. Its ability to carry out a particular operation does not imply that MiliSync can safely remap every reference in an arbitrary save. The original private sources stay outside the public checkout.

## Why writes remain blocked

The resource index explicitly reports partial reference coverage and no complete dependency closure. Known ownership, model, prefab and registry relationships are useful evidence; unknown component bodies and opaque save sections can contain other references. The absence of an indexed relationship does not prove that a record is unused.

Before automatic remapping can be enabled for a specific profile, the implementation must establish its identity allocation range, required registry changes, every admitted incoming and outgoing reference path, and preservation of all unrelated bytes. It must then validate the combined output and pass a controlled native import/re-export case. Searching for matching integers and replacing them globally cannot establish those rules.

Deletion needs an equally explicit policy for dependents, parent membership, registry removal and conflicts with changes in the other branch. A matching concurrent addition still needs provenance and dependency handling; it is not automatically deduplicated. Unsupported forms remain visible and block the entire export instead of being silently omitted.

## Next write milestone

A separate [standalone-addition trial](standalone-addition-trial.md) now implements the first narrow writer: disjoint minimal-static copies whose model already has an eligible ancestor template, with exact existing-group registry handling. It copies raw branch records without allocating or remapping IDs. The planner described on this page remains read-only. The specific native gate passed. An isolated [ordinary integration candidate](standalone-addition-integration.md) now delegates only the complete strict addition profile; `develop` continues to block structural exports until candidate validation is complete.

Add/add collision resolution and deletion can follow only when the references affected by each operation are accounted for. Broader prefabs, gameplay components, decorations and model introduction require their own operation profiles.

See the [resource-index limits](resource-index.md), [ordinary decoration scope](decoration-merging.md), [source-hashed structural receipt](../validation/object-structure/2026-12-02.json), and [validation checkpoint](validation.md). The read-only planner is a foundation for those writes, not a claim that creation, deletion or collision remapping already merges.
