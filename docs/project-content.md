# Whole-project content inspection

The 0.4.0 candidate adds **Project contents** to the project overview. Select a saved version and choose **Inspect project**. Inspection is read-only, runs in a dedicated worker, and returns counts and section fingerprints. It never executes saved Lua or returns its source text to the interface. Changing versions clears the previous result; refreshing reads the same immutable snapshot again.

Every history snapshot already contains the complete GIL file. This inventory explains what it contains without claiming every resource can be merged independently. The separate [game-copy merge preview](project-preservation.md) retains broader data together while transferring eligible object transforms.

## Observed coverage

| Content | Inspected structure | Deliberate boundary |
| --- | --- | --- |
| Scene | Root 5 entities, root 8 additional scene records, root 27 definition and instance decorations | Counts do not admit new structural operations |
| Prefabs | Root 4 definitions | Definition internals and changes are not merged |
| Interface | Root 9 node identities, declared roots, child/parent links, slots, known script bindings | Other slot and UI payloads remain opaque |
| Node graphs | Root 10 field-1 typed graph descriptors, node records and graph variables | Interface, composite and structure subcollections are counted as opaque; graph execution is not evaluated |
| Lua | Root 50 records, unique identities, UTF-8 source byte lengths and extra metadata | No code execution, text merging, source rewriting or metadata normalization |
| Environment | Root 15 class-26 environments and class-27 lights | Other resource classes remain opaque |
| Level settings | Root 11 section presence and size | No semantic setting decoder or writer |
| Other save data | Every remaining ordered root occurrence | Exact size and fingerprint, without guessed meaning |

UI identities remain distinct from graph and Lua identities. A known script binding resolves only against one valid script record in a complete inspected script collection. Duplicate identities, malformed records, unresolved roots/children/parents, nonreciprocal links, undeclared roots, roots with parents and cycles are reported. Unknown script metadata is retained and counted; it is not treated as disposable cache data.

The API is `inspectProjectContent(bytes)`. It emits all eight domains in a stable order. Each section retains its field number, occurrence, encoded length and SHA-256 fingerprint. Summaries contain no object names, identities, script names, filenames or script text. `referenceCoverage` is always `partial` and `completeDependencyClosure` is always `false`, including when the inspected relationships have no diagnostics.

Limits are 64 MiB of input, 100,000 inspected records, two million parsed fields, 500,000 inspected references and 200 displayed diagnostic examples. Exceeding a structural limit fails inspection; the diagnostic total separately records omitted examples. Unknown sections are not recursively decoded. The source bytes and original field order remain unchanged.

## Complete private-save checkpoint

The retained 21,832,332-byte save was verified against its archived SHA-256 and Git blob identity before use. The new inspector reports:

| Category | Count |
| --- | ---: |
| Placed entities | 531 |
| Additional scene records | 122 |
| Prefab definitions | 140 |
| Definition decorations | 5,596 |
| Instance decorations | 24,934 |
| UI nodes / declared roots | 3,740 / 362 |
| Reciprocal UI child-parent links | 3,378 |
| UI slots | 17,324 |
| Known UI script bindings / distinct bound scripts | 6 / 5 |
| Node graphs / nodes / graph variables | 167 / 3,568 / 85 |
| Lua scripts / UTF-8 source bytes | 16 / 632,974 |
| Scripts with additional opaque metadata | 3 |
| Environment configurations / other root-15 records | 5 / 116 |

The inspected UI and script relationships have zero diagnostics. This is a bounded inventory result, not complete game validation. The source stayed unchanged. The aggregate [content receipt](../validation/project-content/corpus-2026-12-04.json) records code hashes and provenance. Browser execution and platform qualifications are recorded in the [candidate validation](full-game-validation.md).

## Additional scene owners

The full save provides a reciprocal owner for all 2,776 previously unresolved decoration parents: 67 owners among the 122 root-8 records. The resource index now recognizes only the observed root-8 profile under a separate `gil:scene-owner` namespace. It does not classify these records as ordinary placed entities or infer a prefab relationship from a matching number.

The admitted read-only record shape has identity field 1, nested reference field 2, component collections 5/6 and optional 7, plus model mirror field 8. The reference contains one scalar field 1 and an optional scalar field 2 whose meaning remains unclassified. Ownership uses the existing component-type-40, payload-50, field-501 membership layout, corroborated by exactly one corresponding decoration parent field 502. Unknown profiles and duplicate collections keep the owner namespace incomplete. Duplicate identities, competing memberships and missing reciprocity remain unresolved.

The updated index retains 31,444 records, 237,822 components and 93,059 dependency edges. It resolves 62,054 known internal relationships, including all 30,530 decoration parents. Native model edges and 107 unclassified references remain separate. The root-15 resource namespace is still incomplete. These observations do not authorize deleting or remapping any additional resource.

Ordinary decoration-transform admission still requires the verified root-5 entity owner. A regression explicitly checks that recognizing a root-8 parent does not enable editing that decoration, even if a placed entity shares the same numeric identity. All nine GIA indices remain deeply identical to the previous source baseline. See the [owner index receipt](../validation/project-content/owner-index-2026-12-04.json) and [GIA invariance receipt](../validation/project-content/gia-invariance-2026-12-04.json).

## Format provenance

Primary schema corroboration comes from the source repository [QHY8IV/miliastra-ugc at e41e6b9f](https://github.com/QHY8IV/miliastra-ugc/tree/e41e6b9f053fbcc078458b4927c867a04e60cc9f). The implementation is original and uses MiliSync's existing pinned binary helpers; no external implementation or schema is copied into this repository.

| Source | SHA-256 |
| --- | --- |
| [gil.proto](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gil.proto) | `f9e04dd04e80c52c9ec897ebbef272abbd1792f956ebbad51fa9bb13f67680ec` |
| [gia.proto](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gia.proto) | `e6b9f6c331504a775d76b569a59a1086b30117b30d3a16925604bb3d5bdb1c38` |

The primary schema leaves root 8 uncertain. The additional-owner interpretation therefore rests on the narrowly checked private-save record profile and reciprocal evidence; its broader gameplay meaning is not asserted. Original saves, decoded scripts, identities, object names and derived game files remain outside the public checkout.
