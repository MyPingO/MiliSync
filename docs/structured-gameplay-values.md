# Structured gameplay values

The independent-import adapter now recognizes direct server vectors and homogeneous lists of integers, Booleans, floats, strings and vectors. These are complete values on existing graph variables or eligible existing node inputs. A vector or list receives one shared/local/incoming decision; axes and list positions are never combined independently.

This extends `gameplay-values.ts` and `gameplay-value-plan.ts`. It does not expand the custom-variable component profile or the separate whole-graph structural adapter. Existing numeric, Boolean and string custom values still require the complete, byte-equal prefab/placed/additional owner group described in [expanded gameplay merging](expanded-gameplay-merge.md).

## Admitted profiles

| Value | Server type | Direct widget | Storage | Eligible location |
| --- | ---: | ---: | --- | --- |
| Vector | 12 | 7 | Field 107, one field-1 message containing optional float32 axes 1, 2 and 3 | Existing graph-variable default or unconnected data input |
| Integer list | 8 | 10002 | Field 109, repeated field-1 integer TypedValue messages of type 3 | Existing graph-variable default or unconnected data input |
| Boolean list | 9 | 10002 | Field 109, repeated field-1 Boolean TypedValue messages of type 4 | Existing graph-variable default or unconnected data input |
| Float list | 10 | 10002 | Field 109, repeated field-1 float TypedValue messages of type 5 | Existing graph-variable default or unconnected data input |
| String list | 11 | 10002 | Field 109, repeated field-1 string TypedValue messages of type 6 | Existing graph-variable default only |
| Vector list | 15 | 10002 | Field 109, repeated field-1 vector TypedValue messages of type 12 | Existing graph-variable default or unconnected data input |

Every value, including every list item, must carry the exact direct server descriptor: field 4 contains backend field 1 equal to 1 and field 100 contains only type field 1. The declared variable or pin type, the outer value descriptor, the list type and each item descriptor must agree. Optional value-set field 2 may be absent or exactly 1. The adapter accepts only canonical ordered tags and lengths, retains the accepted encoding exactly, and rejects extra descriptor or storage metadata.

The existing graph, node and pin identity checks remain in force. Both port signatures must be identical, the port must be a unique existing data input, no connection record may be present, and all non-value pin data must remain unchanged. Variable names must remain unique, declared types and record metadata must remain unchanged, and the untouched import must match the ancestor's complete contextual value encoding.

Arbitrary string inputs and string-list inputs remain blocked because their role can be a name or another indirect reference. Client type numbering, polymorphic field-110 wrappers, dynamic types, resource and entity references, maps, structures, nested lists and custom-component lists or vectors are outside this profile. Changing a declaration to make an unsupported value appear eligible remains a context change and is not extracted.

## Native observations and experimental coverage

The retained Conquest baseline is 21,833,440 bytes with SHA-256 `045c286a73fa8fb2f117d901b6f941d6edafe398031fb14973d945356fd48b6c`. Read-only inspection of that baseline, both untouched imports and both original edited branches finds the same **831 eligible value sites**, with identical encodings across all five copies:

| Eligible sites | Count |
| --- | ---: |
| Previously supported scalar values | 763 |
| Direct vector node inputs | 60 |
| Direct vector graph-variable defaults | 3 |
| Direct integer-list graph-variable defaults | 1 |
| Direct string-list graph-variable defaults | 4 |

The observed integer-list default contains five directly typed integer elements. The four observed string-list defaults are empty. Direct vectors include omitted zero axes and explicit nonzero float32 axes. Other raw vector or list records do not meet all existing pin, identity, descriptor and canonical encoding checks; their presence is not permission to merge them.

Boolean lists, float lists, vector lists and populated string-list default edits have schema corroboration and constructed fixture coverage. They have not received a separate native import/re-export acceptance test. The primary schema gives an unambiguous vector-list composition: server list type 15 contains the same complete vector TypedValue profile used for direct type-12 values. No reference-bearing subfields are admitted. These additional profiles are experimental beyond the specific native observations above.

No private game payload, node or object identity, graph name, string content or source script is included in the public fixtures. The existing accepted scalar merge and its 763-value stress remain separate regression evidence; the additional inventory does not change those historical expected bytes or hashes.

## Preservation and review

`GameplayValue` adds `{ kind: 'vector', components: [number, number, number] }` and a discriminated `{ kind: 'list', elementType, values }` union. Each `elementType` selects its corresponding scalar or vector array. `sameGameplayValue` compares contents using the existing scalar `Object.is` semantics. Object allocation therefore cannot turn an unchanged vector or list into an edit.

Semantic equality does not normalize native encodings. An encoding-only change is left unextracted, so it remains visible to the ordinary control projection. Two contributors choosing the same semantic value with different complete encodings produce an explicit encoding conflict. The selected source supplies the complete original value field, including zero omission, list order, duplicate elements and value-set flags. Equal values with identical contextual encodings deduplicate.

Extraction proves exact reconstruction of each edited branch. Applying selected values verifies their complete contextual encodings and proves that reversing the applied changes restores the ordinary result byte-for-byte. Private plan decisions hold deep copies, including nested vector arrays. Changes to public review objects or caller-owned edit objects cannot change an already prepared decision.

## Bounds

The existing 64 MiB input limit, 20,000 eligible-site limit and 2,048 combined-edit limit still apply. The typed graph-value decoder additionally enforces:

- At most 256 items in one list, with no nested lists.
- At most 16,384 UTF-8 bytes in one string and 65,536 string bytes across one list.
- At most 256 KiB in one encoded TypedValue payload.
- At most 100,000 decoded values, 500,000 parsed fields and 16 MiB of cumulative parsed message payload across one graph-value inspection. Nested messages are charged when read, so these are work limits rather than source-file size limits.
- Signed integer values from -1,000,000 through 1,000,000, matching the existing primitive profile.
- Finite float32 numbers; negative zero, NaN and infinities are refused. Vector axes must be unique and ordered, and an omitted axis means zero.

An unsupported individual profile is not admitted. Exceeding an aggregate work budget fails inspection instead of returning a partially admitted inventory. These typed-value limits do not imply a complete graph or project dependency analysis.

## Verification and provenance

The focused gameplay suite covers 22 passing tests: the original primitive/inventory regressions plus direct structured inventory, mixed scalar/structured/Lua/scene output in both contributor orders, atomic vector/list conflicts, equal-value encoding conflicts, encoding-only refusals, nested plan mutation, malformed descriptors and storage, mixed and nested lists, reference barriers, UTF-8 and size limits, pin-context changes and aggregate inspection bounds. Strict TypeScript checking also passes. Larger integrated corpus, browser and Windows checks are recorded with the enclosing iteration; this document does not assert a native acceptance or published installer.

Primary schema corroboration was read at commit `e41e6b9f053fbcc078458b4927c867a04e60cc9f` of QHY8IV/miliastra-ugc. The relevant definitions are `ServerTypeId`, `TypedValue`, `TypeDefinition`, `Vector`, `ListStorage` and `GraphVariable` in `gia.proto`; `gil.proto` corroborates the graph collection's surrounding save structure. Client enum values are different and are not substituted for server values. The implementation and synthetic fixtures are original; no external schema or implementation is copied into this repository.

| Primary source | Bytes | SHA-256 |
| --- | ---: | --- |
| [gia.proto](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gia.proto) | 31,625 | `e6b9f6c331504a775d76b569a59a1086b30117b30d3a16925604bb3d5bdb1c38` |
| [gil.proto](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gil.proto) | 7,970 | `f9e04dd04e80c52c9ec897ebbef272abbd1792f956ebbad51fa9bb13f67680ec` |
