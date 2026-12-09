# Experimental existing UI property merging

The controlled desktop comparison can transfer a narrow set of numeric layout properties on existing UI controls. Each contributor still supplies an untouched import control and an edited copy. The complete root-9 UI collection in each control must match the shared baseline exactly before any UI property edit is extracted.

This is experimental, exact property transfer. The byte-preserving implementation, synthetic regression and constructed private-corpus replay do not establish official-editor import, correct rendered layout, gameplay behavior or complete dependency closure. The accepted earlier scene and numeric gameplay trials do not cover these new UI writes.

## Admitted profile

The implementation inspects root 9, repeated node field 502, using node identity field 501. Names come only from the known `(slot_id, slot_type) = (2, 15)` name slot. Names do not identify controls: controls with the same label remain distinct by their numeric identity. Names are strict UTF-8, limited to 1,024 bytes, and never evaluated.

Layout admission is limited to the observed custom `(1, 12)` slot:

| Layer | Required structure |
| --- | --- |
| Slot placeholder | Field 11 contains an empty field-12 message and control-type scalar 501 = 2 |
| Slot details | Field 503 contains payload 13 and selectors 501 = 4, 502 = 12, 503 = 1 |
| Self-reference context | Details field 504 retains the observed scalar tuple 2 = 1, 3 = 8, 4 = this node identity |
| Custom transform | Details field 13 contains multi-platform message 12 and control type 501 = 2 |
| Platform collection | Exactly four field-501 messages, in platform order 0, 1, 2, 3; other admitted scalar metadata remains exact |
| Platform record | Optional scalar 501 selects the platform; omitted means 0; message 502 is the rectangle |
| Rectangle | Existing message fields 501–506 contain the six numeric properties; optional scalar 507 and message 508 remain opaque and exact |

The primary format source labels platforms 0–3 as keyboard, touchscreen, console controller and mobile controller. These labels are schema-derived; the independent corroborating source calls their meaning unconfirmed. The native corpus confirms distinct stored variants, not their runtime behavior.

| Rectangle field | Reviewed property | Coordinate fields | Review unit |
| --- | --- | --- | --- |
| 501 | Scale | 1, 2, 3 | Complete three-number tuple |
| 502 | Minimum anchor | 501, 502 | Complete two-number tuple |
| 503 | Maximum anchor | 501, 502 | Complete two-number tuple |
| 504 | Position offset | 501, 502 | Complete two-number tuple |
| 505 | Size delta | 501, 502 | Complete two-number tuple |
| 506 | Pivot | 501, 502 | Complete two-number tuple |

Each coordinate is a finite float32. A missing coordinate is its protobuf default, zero. The vector message itself must exist. Unknown vector leaves, duplicate coordinates, wrong wire types and noncanonical vector framing are refused. Existing explicit zero encodings are retained. Equal numeric tuples with different saved encodings require an explicit source when both contributors edited that property differently.

No inferred coordinate ranges are imposed. The retained save contains negative size deltas. Observed positive scales and normalized anchors do not establish universal restrictions. Independent properties can affect one another visually; complete-vector choices are not a proof that all combined properties will render as intended. Native visual acceptance remains necessary.

## Preserved context and refusal rules

Before offering any properties, the inspector validates the complete known UI forest: unique nonzero identities, unique declared roots, reciprocal child/parent links, one parent per child, declared parentless roots and absence of cycles. Packed and unpacked identity lists have bounded parsing. An omitted platform selector and an explicit zero selector are the same identity, so duplicate platform 0 is refused.

The complete root-9 context is normalized only by replacing eligible numeric vectors with fixed empty placeholders. It is built and hashed once per inspection. Every site shares that fingerprint. All other bytes participate in the context, including collection order, hierarchy, names, node information, script bindings, reference metadata, style data, unsupported slots, root siblings, and the opaque rectangle fields. A difference in this context blocks extraction. Unsupported layouts remain byte-exact opaque context; they do not become writable merely because another control qualifies.

Creation, deletion, reparenting, sibling reordering, renaming, script binding changes, style or resource substitutions, new platform variants, new properties and unknown metadata rewrites remain unsupported by this layout adapter. Existing TextBox text and font-size edits use the separately bounded [UI content adapter](ui-content-merging.md), which strips content before layout extraction and reapplies it after layout choices. The existing UI inventory and changed-resource report do not broaden either admission.

The public extraction API is `stripUiPropertyEdits(baseline, control, edited)`. It reverses the admitted fields and requires the resulting root-9 bytes to equal the entire untouched control. Reapplying those exact fields must reconstruct the complete edited GIL. Other root changes stay present for the existing controlled adapters to inspect.

The application API is `applyUiPropertyEdits(bytes, edits)`. It independently inspects the current file, verifies each original tuple and its shared context, applies the chosen encoded vectors, and reinspects the result. Reversing the selected vectors must reconstruct the complete input byte-for-byte. No source file is modified.

Review plans keep decisions in private state. Mutating displayed review objects cannot change the export. The conflict key includes the UI node identity, platform and property; two authors changing different axes of one vector must choose the entire base, local or incoming tuple. Different properties remain separate reviews. Unknown choices, getters, forged plans, duplicate paths and mismatched source contexts are rejected.

## Bounds

| Resource | Limit |
| --- | ---: |
| Input file | 64 MiB |
| Three standalone extraction inputs combined | 128 MiB |
| Parsed fields per inspection | 2,000,000 |
| UI nodes | 20,000 |
| UI slots | 100,000 |
| Known hierarchy references | 500,000 |
| Inventoried property sites | 100,000 |
| Extracted or combined property edits | 2,048 |
| Control name | 1,024 UTF-8 bytes |

The controlled desktop wrapper retains its own stricter combined-input limits. Inventory size and selected-edit count are separate limits. The hierarchy walk is iterative; deep trees do not consume the JavaScript call stack. Unknown payloads are never recursively decoded or executed.

## Retained-corpus observations

All eight pinned Conquest files have identical root-9 bytes: 2,641,813 encoded bytes, SHA-256 `60b16743d491af676c6f96064ba4e21946455dc1ca044d77c44574595da6a2e7`. The baseline has 3,740 UI controls; 3,644 match the custom layout profile, yielding 14,576 platform rectangles and 87,456 numeric property tuples. These are eligibility counts, not independently edited or native-accepted cases. Originals, names, identities and generated private payloads remain outside the public checkout.

Synthetic tests cover exact reversal of every admitted property, different contributor orders, complete-vector conflicts, explicit-zero encoding conflicts, immutable private review state, mismatched controls, preserved opaque and binding context, duplicate identity domains, malformed values, strict labels, deep hierarchy and bounds. The combined desktop corpus verifier constructs additional inputs in memory and compares against independent direct field replacement. Its receipt must state the executed source revision and keep constructed byte validation separate from native acceptance.

The expanded replay combines 256 UI property edits, all 68 newly supported vector/list gameplay values, and 16 existing-node graph positions across eight shared graphs. Eight node-position edits deliberately overlap gameplay changes on the same nodes. It also retains the previously accepted scene/Lua changes and three observed numeric gameplay changes. Both contributor orders and all three choices for an actual UI tuple conflict matched independent direct replacements exactly. The eight original fingerprints remained unchanged; no generated GIL was written. The pinned combined output is 21,833,894 bytes with SHA-256 `90d64c6f48592a5680e585a9156181032c4b3a2cda1effa9674b0f95474de377`.

## Primary provenance

The implementation is original and uses MiliSync's pinned wire/container helpers. External format modules are not copied into this repository.

| Primary source | Pinned revision | SHA-256 |
| --- | --- | --- |
| [UI control schema](https://github.com/script-1024/genshin-miliastra-file-format/blob/48ffc9c79ca0b62039a89686c579482b55dff14b/proto/types/ui_control_group.proto) | `48ffc9c79ca0b62039a89686c579482b55dff14b` | `6c5bfe330a307eecd426c2fbfc866b0edc9c261404da54deca1505181d2b8cde` |
| [Rectangle schema](https://github.com/script-1024/genshin-miliastra-file-format/blob/48ffc9c79ca0b62039a89686c579482b55dff14b/proto/types/rect_transform.proto) | same | `e11a18b740f2bf0052167e732e7e2614bfe47e064f21f9a5646f4db6e3cf74aa` |
| [Three-dimensional vector schema](https://github.com/script-1024/genshin-miliastra-file-format/blob/48ffc9c79ca0b62039a89686c579482b55dff14b/proto/basic/vector3.proto) | same | `b65e7076af65e5489db85499e7377058838bfde51ebf3cd1bfc0195470269ec3` |
| [Independent GIL schema](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gil.proto) | `e41e6b9f053fbcc078458b4927c867a04e60cc9f` | `f9e04dd04e80c52c9ec897ebbef272abbd1792f956ebbad51fa9bb13f67680ec` |
| [Independent layout evidence](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/lua-and-ui.md) | same | `f6fd2eb17b5b6cbe0a7a60cf779669f8850020399bd6e472cf34717520fbd8fe` |

The independent evidence explicitly qualifies layout semantics as reverse-engineered inference from official example shapes and uses them for read-only inspection/simulation. Agreement between these sources and the retained native bytes supports this bounded experimental profile; it does not promote the fields to officially documented semantics or establish full reference closure.
