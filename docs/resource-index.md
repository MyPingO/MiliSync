# Read-only resource and dependency index

`buildResourceIndex(bytes)` inventories a version-1 GIL or GIA without changing its bytes. It records typed identities, exact root/record/component fingerprints, supported relationships, ambiguous identities, and unknown coverage. `summarizeResourceIndex(index)` produces counts and fingerprints suitable for a public regression receipt. The full index includes private identities and paths inside the binary and should remain local with the corresponding save.

This is a read-only foundation for broader merge work. Indexing alone does not authorize object creation, deletion, ID rewriting or any new merge category. The separate [decoration-transform adapter](decoration-merging.md) uses a narrow set of these verified relationships with its own profile, parent and raw-byte checks. Every index result explicitly contains `referenceCoverage: "partial"` and `completeDependencyClosure: false`. A resolved relationship means the indexed evidence establishes that particular relationship; it does not certify that all incoming references have been discovered or that an object is safe to delete.

## Evidence-backed coverage

| Container | Structure | Indexed information |
| --- | --- | --- |
| Both | Every root field, retaining occurrence and order | Encoded size, SHA-256, wire type, and whether known records or only opaque bytes are inspected |
| GIL | Root 5, repeated child 1 | Entity identity and model/prefab reference; component collections 5/6/7 |
| GIL | Root 8, repeated child 1 | Observed additional scene-owner profile in a distinct namespace; component collections 5/6/7 and reciprocal decoration membership |
| GIL | Root 4, repeated child 1 | Definition identity and model reference; component collections 6/7/8 |
| GIL | Root 27, repeated child 1 | Verified definition-decoration profile: identity, model, components 4/5 and prefab ownership; marker 3 = 1, empty tail 11, no field 12 |
| GIL | Root 27, repeated child 2 | Instance-decoration identity, model reference, components 4/5, and recorded parent |
| GIL | Other entries within known collections | Opaque entry size, exact fingerprint and path; no guessed identity or nested decoder |
| GIL | Root 6, tab kinds 3/6 | Group identities and known kind-200 entity / kind-100 prefab memberships; unrelated registry kinds remain opaque |
| GIL | Root 15, repeated child 1 | Class-26 environment / class-27 light identities and component inventory; other resource classes remain opaque |
| GIA | Every primary/dependency wrapper at roots 1/2 | Full typed descriptor fields 2/3/4 and explicit repeated dependency descriptors at wrapper field 2 |
| GIA | Known descriptor/kind combinations | Entity `1:2 / 3 / 12.1`, prefab `1:1 / 1 / 11.1`, decoration `1:14 / 28 / 21.1`, environment `1:3 / 49 / 15.1` |

Unknown component payloads, GIL graph/UI/Lua internals, terrain internals, environment settings and lighting links are not traversed. An unknown GIA resource can still have an indexed descriptor and declared dependencies while its body remains opaque. This distinction preserves useful package relationships without inventing the resource's internal schema.

The separate [whole-project inspector](project-content.md) now counts and checks selected UI, graph and Lua structures without expanding this index's write permissions. Its root-8 follow-up closes the previously unresolved decoration-parent observations in the retained full save through reciprocal membership evidence. The new owner namespace is not an alias for placed entities or prefabs, and normal decoration-transform admission remains restricted to its existing root-5 owner profile.

Identity keys include a namespace. An entity and a prefab may legitimately have the same numeric identity; neither is silently substituted for the other. GIA namespace and resource-type fields are retained separately, including whether a discriminator is omitted. The index does not assume an omitted discriminator equals an explicitly encoded zero.

Both GIL decoration collections share the conservative `gil:decoration` namespace, so a duplicate across fields 1 and 2 remains ambiguous. `decorationRole` distinguishes `definition`, `instance` and GIA `package` records; other categories use `null`. The summary includes role counts. The [definition-profile evidence](decoration-definitions.md) combines reciprocal ownership in the complete save with the same layout in a native GIA export. Field 11 is an empty raw tail in the admitted profile, not a nested message; field-12 contents remain uninterpreted.

## Relationship checks

Parent membership uses the known type-40 component, payload 50, repeated field 501. The verified entity collection is 5; definition components use collection 6. Both packed and unpacked membership values retain their full multiplicity. A decoration's parent comes from collection 4, type 40, payload 50, field 502. A parent reference becomes resolved only when a unique indexed entity or definition and exactly one reciprocal membership corroborate the association. A numerically matching parent alone is insufficient.

A parent missing from the indexed entities may instead be a definition, external parent, or unsupported form. Such cases are reported as unresolved. Duplicate ownership and nonreciprocal evidence are visible diagnostics, not claims that an otherwise valid native project is damaged.

Newly decoded GIL definition decorations require a prefab parent. An entity with the same numeric identity cannot satisfy either the parent relationship or the corresponding membership. Existing field-2 and GIA parent handling is retained. Unsupported definition marker/tail variants remain opaque and keep the shared decoration namespace incomplete.

Entity-to-prefab references additionally require the established object identity range, the exact reference-only field shape, a unique valid definition with the supported model/class fields, and an identical model mirror. GIA requires the definition to be a dependency resource, a matching wrapper mirror, and exactly one applicable prefab declaration. Invalid source records, incomplete definition inventories and ambiguous definitions cannot establish a corroborated prefab relationship.

Declared GIA references resolve by the complete typed descriptor. Duplicate typed definitions produce ambiguity. Known records whose bodies fail validation remain invalid targets. When a relevant source or target identity namespace is incomplete, an internal relationship stays unresolved even if one currently decoded record matches: an opaque or malformed record might conceal another matching identity. An absent target in that namespace is also unresolved rather than definitely missing. No raw-byte search or blanket integer replacement is used to infer a relationship.

## Bounds and privacy

The index accepts at most 64 MiB, 100,000 resources/entries, 500,000 components, 500,000 dependencies, 5,000,000 parsed fields and 1,000,000 total reference-resolution candidates. Candidate counts are checked before expanding duplicate-identity buckets, and membership corroboration uses indexed counts. Exceeding a limit throws; it does not return an apparently complete truncated index. The existing wire parser's per-message and nesting limits remain in effect.

Diagnostic examples are capped at 2,000. `diagnosticCount` and `diagnosticCodes` count every observed diagnostic, with the omitted example count reported separately. The corpus receipt therefore retains complete aggregate counts even when the example list is capped.

The optional CLI checks regular-file size before a bounded read, verifies stable file metadata around that read, and emits no filenames, object names, identities, component contents, Lua, or game exports:

```powershell
node scripts/inspect-resource-index.ts "C:\private\game.gil" "C:\private\map.gia"
```

The CLI writes JSON to standard output only. Inputs are distinguished by ordinal and content fingerprint. Inspection issues remain observations in its report; framing, file-read and resource-limit failures set a failing exit status. It does not silently interpret a zero-diagnostic report as complete dependency closure.

## Executed corpus validation — December 2, 2026

The extended production index ran on the current complete save and all nine related GIA exports. Each original was SHA-256 checked before and after the run and remained unchanged. The current aggregate receipt is [the decoration-definition checkpoint](../validation/resource-index/decoration-definitions-2026-12-02.json). The [initial inventory receipt](../validation/resource-index-corpus.json) preserves the earlier incomplete-field-1 baseline. No generated private game file was saved, imported into the native editor, or published.

The complete 21,832,332-byte save has 42 root fields. The index retains 31,322 records: 531 entities, 140 definitions, 30,530 decoded decorations, five environments and 116 opaque root-15 resources. The decoration roles are 5,596 definitions and 24,934 instances. All root-27 entries in this sample now have a supported identity layout, and no opaque collection entries remain. The index inventories 233,909 components and 90,161 dependency edges.

All 5,596 definition decorations have exactly one reciprocal prefab membership. Another 22,158 instance decorations have exactly one reciprocal entity membership. Across the whole index, 56,502 internal relationships resolve, while 2,776 decoration-parent edges remain unresolved. Those records refer to 67 owner values absent from the indexed owner collections. Each produces an unresolved-parent and a nonreciprocal-ownership observation: the 5,552 diagnostic count is two observations per relationship, not 5,552 broken objects. The index does not establish that these records are corrupt or safe to remove.

The decoration identity namespace is no longer incomplete in this sample; the separate `gil:resource` namespace remains incomplete. The other 37 root sections, field-12 metadata and unknown component internals remain outside complete dependency coverage. No deletion, remapping or broader merge is enabled.

All nine GIA packages completed with zero index diagnostics. The original map contains 108 entity and 10,621 decoration descriptors; its 31,863 indexed internal relationships resolve. The revised map contains 12 entity and 10,680 decoration descriptors; its 32,040 indexed internal relationships resolve. The package collection also exercises explicit descriptors for resource kinds whose bodies stay opaque. These results establish the checked descriptor/ownership relationships only, not graph, UI or script merge support.

The full-save index took approximately three seconds in the recorded environment. This is a headless indexing observation, not desktop UI latency or a Windows benchmark. All 29 focused index tests passed, including seven new definition-profile cases. The complete Node suite passed 67 tests with one optional native re-export-pair skip; TypeScript and the production build passed. No UI was changed.

## Source provenance

The index is newly implemented against retained format evidence, using MiliSync's existing pinned binary helpers. Field paths and the bounded packed-varint reader are adapted from the owner's private `MyPingO/Miliastra-Scene-Editor-Tool` source at commit `8cb508d9c18f9358e8ed3b598594fc8fbbaf85ca`. The local source blobs below were verified against that commit before use. No private save bytes, resource names, identifiers or native payloads were copied into this repository.

| Source path | SHA-256 |
| --- | --- |
| `src/scene/registry.ts` | `73956c227ca7175522b6ce52da2835fffc4c988e177449183d7fc32a41e1123e` |
| `src/scene/decorations.ts` | `5be8b16613c9458cb89e4404614a27a14e4f380fd3b0d8be814950f6438fd07f` |
| `src/scene/decorated-gia.ts` | `70da11f7f2076643e81ed0d29efa7577dd08575c671e32db7641ab0f59627497` |
| `src/scene/prefab-references.ts` | `b73bd5997c8f36ca239da28a6765e5a76a88cadbd8edc9fba471d8950a937ffe` |
| `src/scene/environment.ts` | `0600e662c93fc5b0dda691ae132fe34c3c9f4141d43b53cfccbf7cc528d7f513` |
| `docs/native-unit-placement.md` | `842dd606768ff8bdd15dbe02ad396459d5912ba04fc18098f314253a8316b279` |
| `docs/environment-inspection.md` | `35b81d01afe4d2b8ece2cb69c2cc98105f2101fc50af90f8d0925ce6c57d29f1` |

Additional pinned community-schema corroboration and direct native evidence for the field-1 profile are recorded in [decoration-definitions.md](decoration-definitions.md). No external implementation or schema file was copied. The owner's existing `UNLICENSED` designation is retained. Broader merge support still requires source-backed identity rules, complete dependencies for each admitted operation, native import/re-export evidence, and production regression tests.
