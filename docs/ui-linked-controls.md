# Read-only linked UI template/instance inventory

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

## Integration boundary

`inspectLinkedUiControlGroups` is not called by the production merger yet. This checkpoint does not introduce an automatic linked-content write or change the currently supported independent physical-site choices. Future integration must reuse baseline-verified context, account for every physical member, review complete coherent per-property source choices, and refuse ambiguous partial or divergent member edits rather than inventing instance overrides. The accepted native experiment establishes text/font propagation for one linked pair, not all style/layout edits or arbitrary linked UI mutation. Keep unrelated controls independent. Test same-property competing full-group edits, separate text and font changes, partial/override behavior, multiple instances, mixed layouts, both contributor orders and exact export reversal before admitting the profile. The existing source and Windows qualification belongs to the earlier application revision; this new helper has isolated tests only.
