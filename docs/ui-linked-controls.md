# Linked UI template/instance inventory and content choices

The accepted December 11 combined native diagnostic exposed two saved TextBox records that change together when the owner edits a template's text or font size. The shared baseline and eight other relevant native files have the same verified grouping structure. A repeated control index alone does not establish a relationship.

## Observed wire profile

Root 9, repeated control 502, identity 501. Parent 504 and ordered child list 503 describe the hierarchy. The exact observed Info (502) shapes used by the detector are:

| Selectors 501 / 502 | Wrapper | Meaning in this observed profile |
| --- | --- | --- |
| 1 / 5 | 11 -> scalar 501 | Self GUID |
| 2 / 6 | 12 -> scalar 501 | Internal index |
| 3 / 3 | 13 -> scalar 501 | Instance's template GUID |
| 4 / 4 | 14 -> packed 501 | Template's related-instance GUIDs |

The pinned community [UI schema](https://github.com/script-1024/genshin-miliastra-file-format/blob/48ffc9c79ca0b62039a89686c579482b55dff14b/proto/types/ui_control_group.proto) identifies the GUID, index and related list; the reciprocal (3,3) slot and the descendant matching were corroborated directly from the native files, not assumed from that schema. This is an observed profile, not a complete native UI specification.

The detector requires a parentless template, an exact complete set of reciprocal instance references, existing instance parents containing those children, self GUID agreement, matching positive indices and ordered child rows across all trees. Child links must be reciprocal within the compared subtrees. Duplicate sibling indices, nested link metadata, repeated membership, overlapping families or missing links exclude the entire affected family. Duplicate identity or reference records and malformed wire input fail the inspection. No control is grouped solely by its name or index. All output is read-only.

The detector deliberately uses a narrow root/instance profile, bounded to 64 instances per family, 20,000 controls, two million parsed fields, 500,000 decoded references, 100,000 traversal visits and 64 MiB input. It does not validate complete reference closure, all root declarations or every unrecognized metadata shape. It must be used together with the existing complete UI forest/context validation before permitting writes.

## Native observations

The shared Conquest UI contains 3,740 saved controls. Eleven source templates and twelve reciprocal instance links produce nineteen corresponding control groups containing 39 physical records. Three instance references point to a missing template and are excluded. There is one TextBox group in these matched families. Its two physical records have identical text and font encodings in every one of the nine inspected exports, including the native text change, the native font change and the accepted combined re-export. Unrelated TextBoxes with repeated indices can have different names or text; 28 repeated nonmissing TextBox-index groups contain 75 records, and only 17 of those groups have identical saved text and font values.

The targeted [receipt](../validation/project-preservation/ui-link-audit-2026-12-11.json) records the independent native observations, the exact tested source blobs, eight synthetic tests, and nine input checks. No private project identities, source text or binary payloads are published.

## Integrated per-property content choices

The production Independent imports planner now supplies the baseline-derived inventory to the UI content planner, after its existing exact baseline/context and complete field extraction. For a detected group, any contributor changing its text or font must provide every physical member, and all original encodings and all edited encodings within that property must agree exactly. Missing members, partial edits, divergent saved values and instance-specific overrides in a detected group are refused. MiliSync does not synthesize an edit to an unchanged member. The existing physical-edit and input bounds continue to apply before grouping.

A complete property group has one review ID based on the template control, with its physical member count displayed. A local, incoming or base choice keeps all of that property's members together; a choice for a hidden individual member is invalid. Text and font size remain separate choices, so complementary changes combine. Identical complete group edits deduplicate. Unrelated controls retain independent choices. The detector's unmatched and unsupported families are not granted new grouping or write authority, and this is not a complete reference-closure guarantee.

The grouping helper and read-only detector passed sixteen isolated tests together. The independent nine-file native replay compared competing text edits against all three exact source roots and reproduced the combined diagnostic and native returned UI root in both contributor orders. See the [grouping receipt](../validation/project-preservation/ui-grouped-content-2026-12-11.json). The production planner, review UI, new multi-instance end-to-end tests and adjusted corpus verifier are integrated in the subsequent source checkpoint but have not yet run through the full application regression/build/browser or Windows gates. The new native verifier can run against the retained trial files with `node scripts/verify-linked-ui-native-corpus.mjs <directory>`. It checks UI root preservation independently of the production planner; it is not an end-to-end five-file acceptance claim.
