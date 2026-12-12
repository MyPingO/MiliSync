# Experimental existing UI text and font merging

Controlled comparison can transfer the complete stored text or font size of existing UI TextBox controls. Text, font size and the already supported numeric layout properties are independent review units. Different authors can change a label and its font size on the same control, with both choices preserved in the exported bytes. Competing edits to the same property require an explicit base, local or incoming source. Complete [verified linked template-instance groups](ui-linked-controls.md) use one coherent choice per property; partial or divergent linked edits are refused. The grouping changes the number of review rows, not the number of physical saved fields.

The implementation requires an untouched import control for each contributor. The complete root-9 UI collection in that control must match the shared baseline before any content edit is extracted. This is a bounded experimental profile. Exact byte reconstruction and constructed corpus replay do not establish native import acceptance, correct rendered text, font availability, gameplay behavior or complete dependency closure.

## Admitted TextBox profile

The wire layout is taken from the pinned community format schema and checked against the retained native files. The schema explicitly identifies TextBox field 502 as `font_size` and message 505 as the wrapped `text` string. Other observed scalar fields do not have enough corroborated semantics to expose as writable colors, alignment or other style options.

| Layer | Required structure |
| --- | --- |
| UI collection | Root 9; repeated control field 502; unique nonzero control identity 501 |
| Content slot | Existing `(slot_id, slot_type) = (9, 25)`; exact field order 19, 501, 502, 503 |
| Slot placeholder | Empty message field 19 |
| Details | Message 503, with exact field order 19, 501, 502, 503, 504; selectors 501 = 10, 502 = 25, 503 = 1 |
| Self reference | Details message 504; exact scalar sequence 2 = 1, 3 = 8, 4 = this control identity |
| TextBox payload | Details message 19; ascending unique fields; existing font scalar 502 and existing text wrapper 505 are required |
| Other payload leaves | Observed scalar fields 501, 503, 504, 506–512, 514 and 515 remain opaque and exact |
| Text wrapper | Message 505 contains either no fields or one length-delimited string field 501 |

Text is strict UTF-8, limited to 65,536 encoded bytes per property. An empty wrapper means empty text. An explicit empty string and an empty wrapper remain distinct saved encodings even though their displayed values are equal. Each string is selected whole; the adapter does not combine partial strings or reinterpret markup. A leading Unicode byte-order mark is retained as part of the stored string. MiliSync treats the string as inert data and does not evaluate HTML, Lua or other embedded content.

Font size is a canonical integer from 1 through 512. The native observations include sizes from 10 through 512; this range is an admission bound, not a guarantee about the editor's acceptable or useful rendered size. Missing font fields, noncanonical integer encodings and values outside the bound are rejected. Existing unknown style fields are retained; their meaning is not inferred from their numeric values.

Names are labels only. Names come from the existing `(2, 15)` name slot, retain the 1,024-byte strict UTF-8 bound, and never identify a control. Two controls named alike remain distinct by their saved identity. Renaming remains unsupported because the retained format evidence describes name-based child lookup.

## Composition and exact preservation

The content inspector reuses the existing layout inspector's complete forest validation. Duplicate roots, control identities and slot identities, unresolved child or parent links, nonreciprocal links, cycles and undeclared parentless roots are refused. Unknown slot payloads remain inert.

Each admitted site carries a fingerprint of the entire root-9 collection. Only eligible text, font fields and the previously admitted numeric layout vectors are replaced by fixed placeholders for that fingerprint. All other bytes remain part of the context: control order, hierarchy, names, type descriptors, bindings, resources, other style scalars, unknown slots, unsupported profiles and opaque metadata. Matching a TextBox shape on one control does not make other controls or unknown fields writable.

The controlled pipeline strips UI content first, then numeric layout changes. Content stripping requires the resulting root to equal the untouched control after only the previously admitted layout vectors are normalized. This proves that any residual difference is a layout difference already understood by the existing adapter. The layout adapter then requires its own complete exact-root reconstruction. If an unsupported edit accompanies either domain, the comparison remains blocked.

Export applies selected numeric layouts first, then selected text and fonts. The content context intentionally normalizes eligible layouts so an accepted layout edit does not invalidate the independent text choice. The read-only `normalizeUiPropertyRoot` helper exposes the existing normalization without admitting new layout tuples or changing their bytes. The content adapter does not modify layout values.

The public core APIs are:

- `inspectUiContent(bytes)` inventories eligible existing fields and exact encodings.
- `stripUiContentEdits(baseline, control, edited)` extracts admitted content and reconstructs the edited file byte-for-byte when those fields are reapplied.
- `applyUiContentEdits(bytes, edits)` checks the current original values and preserved context, applies complete saved encodings, reinspects the result, and proves that reversing the selected changes restores the entire input GIL.
- `planUiContentEdits(local, incoming)` keeps export decisions in private state and exposes detached review values.
- `splitUiContentResolutions(plan, resolutions)` separates content choices from other merge choices while rejecting unknown content keys, getters, inherited choice objects and invalid source values.

Identical edits are deduplicated. Different encoded strings with the same displayed value remain an explicit encoding conflict. Mutating a displayed review or the caller's source edit objects cannot change an existing plan. A serialized clone of a plan has no private decision state and cannot export.

## Unsupported changes

The profile does not admit control creation, deletion, reparenting, sibling reordering, renaming, new content slots, resource substitutions, script bindings, new style fields, color or alignment changes, unknown metadata changes, or alternate TextBox payload shapes. These differences remain visible to the existing changed-resource report and block the controlled adapter. Exact field transfer is not a dependency-closure claim.

## Bounds

| Resource | Limit |
| --- | ---: |
| Each input or merged output | 64 MiB |
| Three standalone extraction inputs combined | 128 MiB |
| Parsed fields per inspector budget | 2,000,000 |
| Controls | 20,000 |
| Slots | 100,000 |
| Eligible content sites | 20,000 |
| Selected content edits | 2,048 |
| Control name | 1,024 UTF-8 bytes |
| Text property | 65,536 UTF-8 bytes |
| Total decoded TextBox text | 4 MiB |
| Font size | Integer 1–512 |

The reused layout inspector has its own bounded field and hierarchy budgets. Input byte limits bound the complete container independently of the number of selected fields. Unknown payloads are not recursively decoded.

## Retained corpus and verification

The eight pinned native files retain identical root-9 UI collections. The baseline has 356 matching TextBox slots, yielding 356 text and 356 font-size sites. Of the 356 text wrappers, 351 contain a string and five are empty. The longest observed text is 593 UTF-8 bytes. These are eligibility observations; the files do not contain independently authored native text or font changes.

`tests/ui-content-merge.test.ts` checks exact text and font reconstruction, Unicode and empty strings, both contributor orders, all three conflict choices, equal-value encoding conflicts, detached review state, exact same-control layout composition, mismatched controls, opaque style and binding preservation, unsupported profiles, malformed encodings, duplicate slots and byte limits. The existing numeric layout tests continue to cover all six vector kinds and their exact encodings.

`scripts/verify-ui-content-corpus.ts` constructs 712 content edits across all 356 observed TextBox controls and 32 numeric position changes on those same controls. One contributor changes text and the other changes font size; the layout changes are divided between them. The replay also retains the previously accepted scene and Lua changes and the three native-observed numeric gameplay edits. Expected bytes are built through a separate direct wire-replacement routine, without using the production content apply function or the controlled merge resolver.

The verifier checks both contributor orders, unresolved text-conflict blocking and all three complete text-source choices. It rereads all eight original files and checks their pinned sizes and hashes after the replay. All constructed branches and expected outputs stay in memory; it writes no GIL files. The [constructed replay receipt](../validation/project-preservation/ui-content-constructed-2026-12-09.json) records the passing run and pins the combined output at 21,838,195 bytes, SHA-256 `c08e435f9df12e8658a6446f13dd5cd0d632ca3d116324db6d3835cbfa38da4f`. That constructed run preceded the December 11 native combined diagnostic, whose UI root was preserved byte-for-byte by the official editor. The native result qualifies that exact diagnostic, not all UI profiles or production five-file merging. The later linked-group integration changes the corpus verifier to expect 710 logical reviews for 712 physical edits and a single conflict for the verified two-record text group; a fresh full run of that integrated source remains pending.

## Primary provenance

The implementation is original and uses MiliSync's retained wire and container helpers. No external implementation modules are copied into the project.

| Primary source | Pinned revision | SHA-256 |
| --- | --- | --- |
| [UI control schema](https://github.com/script-1024/genshin-miliastra-file-format/blob/48ffc9c79ca0b62039a89686c579482b55dff14b/proto/types/ui_control_group.proto) | `48ffc9c79ca0b62039a89686c579482b55dff14b` | `6c5bfe330a307eecd426c2fbfc866b0edc9c261404da54deca1505181d2b8cde` |
| [Independent GIL schema](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gil.proto) | `e41e6b9f053fbcc078458b4927c867a04e60cc9f` | `f9e04dd04e80c52c9ec897ebbef272abbd1792f956ebbad51fa9bb13f67680ec` |

The independent schema corroborates root identities, hierarchy and name lookup while leaving many payloads opaque. The first source identifies TextBox text and font fields. Both are community reverse-engineering evidence, not an official format guarantee. The observed native shapes justify the narrow experimental admission and the continued refusal of unproven structure and style changes.
