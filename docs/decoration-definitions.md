# Decoration definitions: verified read-only coverage

The previously opaque root-27 field-1 collection contains decoration records owned by prefab definitions in the retained complete save. The index now recognizes the verified layout, records its definition role, and checks reciprocal ownership. This adds read-only coverage; the merge engine still blocks decoration edits, object creation/deletion, ownership changes and ID remapping.

## Independent native evidence

The complete-save fingerprint is `13e00d7f8a71733e26ec7dd2937edc89059514653aff15e6100b6b7891f784a1`. Its 5,596 field-1 records each have a unique identity and exactly one reciprocal membership in the root-4 definition collection. None is owned by a root-5 entity in this sample. Their native model references are present, and no identity overlaps the 24,934 field-2 decoration records.

A separate native GIA package, fingerprint `c07a8363aee91fbfa30516c11fbf77e47bcaea4e780aef126abc59a446833792`, contains 23 decorations owned by one prefab. Each has a matching descriptor/body identity, one reciprocal prefab membership and one matching typed declaration. Their body layout independently matches the complete save's field-1 records:

| Field or path | Verified meaning or constraint |
| --- | --- |
| Body field 1 | Decoration identity |
| Body field 2 | Native model reference |
| Body field 3 | Singular unsigned marker with value 1 |
| Body field 11 | Singular empty length-delimited tail; not parsed as a nested message |
| Body field 12 | Absent from this supported definition profile |
| Component collection 4, type 40, payload 50, field 502 | Recorded owner identity |
| Prefab component collection 6, type 40, payload 50, repeated field 501 | Decoration membership, retaining packed/unpacked multiplicity |
| GIA wrapper | Descriptor namespace/type `1:14`, resource kind `28`, body at `21.1` |

The same GIA descriptor type covers these definition-owned records and ordinary exported decorations. The two GIL collections therefore retain one conservative `gil:decoration` identity namespace. A duplicate across fields 1 and 2 remains ambiguous. Their roles are recorded separately; disjoint IDs in one save do not establish independent allocation namespaces.

The native records also corroborate the existing component envelopes: collection 4 uses types 1, 40 and 111; collection 5 uses types 1, 5, 2 and 22. Only the verified ownership fields are interpreted. Names, transform payloads, render settings and other unknown component data remain outside this dependency decoder.

## Admission and ownership boundaries

The new field-1 profile requires its singular marker and empty tail, rejects a conflicting field-12 form, and validates the existing identity/model/component paths. Unsupported marker/tail variants remain opaque and keep the decoration identity namespace incomplete. Malformed known fields, duplicate identities, duplicate collections and hidden malformed records cannot establish unique relationships.

A definition-role decoration can resolve its parent only through a unique valid prefab definition and exactly one reciprocal membership. An entity with the same numeric identity is not a substitute. Existing field-2 and GIA ownership handling remains conservative; the package role preserves the already verified ability of a GIA decoration to belong to either a prefab or an entity.

Recognizing every decoration identity in this particular save does not establish every incoming reference. The index continues to report `referenceCoverage: "partial"` and `completeDependencyClosure: false`. No deletion, collision remapping or write operation is authorized by a resolved index edge.

## Remaining evidence gaps

Of the 24,934 field-2 records, 22,158 have exactly one reciprocal entity membership. The other 2,776 refer to 67 distinct owner values that do not appear in either indexed owner collection. They remain unresolved. This does not establish that they are corrupt, unused or safe to remove: another owner representation, external context or a native retention rule has not been excluded.

Field-2 metadata at body `12.1` also remains uninterpreted. In this save, 12,350 records carry that scalar; 11,458 values match field-1 decoration identities and 892 do not. These numeric matches are useful research leads, but do not establish a definition-instance link or justify ID rewriting. The decoder neither traverses nor rewrites this metadata.

Graph, UI, Lua, terrain and other component references remain outside complete coverage. Root-27 changes still trigger the merge engine's opaque-root blocker. The next write-capable stage needs verified transform/rewrite semantics and native import/re-export evidence; creation/deletion additionally needs dependencies for the affected operation.

## Public source corroboration

The native evidence above was checked directly with the retained binary parser. These pinned community sources corroborate the layout; no source implementation or schema file was copied into MiliSync:

- [Decoration export schema](https://github.com/Interverse/miliastra-3d-model-to-gia/blob/29932424a31e69104a109a94509f330e74866f01/engine/gia/gia-decoration.proto): Git blob `c37de562adfb34b7af2d1be102577b36279346d1`, SHA-256 `68896862cf0b99ad1fb41759561d57190064d962785804d31878bb2bca99b991`. It corroborates the GIA descriptor, marker, tail and ownership paths.
- [GIL decoration reader](https://github.com/Interverse/miliastra-decoration-splitter/blob/11f13de640d1b4cd1698e331cbfb23910a615091/js/gil/model.js): Git blob `5c83cb60ecb0871d3e67d2737185859029850e3f`, SHA-256 `b8af48454c1e6b8a6baba60c9ea8d0b762bdf3ab9f2396adda3c70b1e3ec4d65`. It supports field-2 component paths and leaves field 12 unknown; it does not establish field-1 ownership or field-12 semantics.

Original files remain in the [private reference archive](private-reference-corpus.md). Public validation contains only counts, fingerprints and source provenance.
