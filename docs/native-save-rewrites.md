# Native save rewrites: observations and limits

The read-only `classifyNativeRewrite` helper compares wire structure before and after a native edit or a retained native return. It reports root changes, field paths and ordinals, sizes, fingerprints, protected collection preservation and bounded observations about selected sections. It never grants merge permission or decides that a changed section may be discarded.

The [December 2, 2026 metadata receipt](../validation/native-save-rewrites/2026-12-02.json) records thirteen executed comparisons: eight independent native edit exports and five generated-file/native-return pairs. It includes input lengths and hashes, concise structural observations, exact classifier and test source hashes, and the pinned registry-schema provenance. These are different forms of evidence. Comparing two independently edited exports does not establish successful import of a generated merge, and no new native-editor interaction occurred during this pass.

## Executed observations

All five generated/native-return pairs preserve roots 4, 5 and 27 exactly wherever those optional collections are present, including their absence when absent on both sides. Their other changes differ:

| Retained generated/native-return case | Changed root sections |
| --- | --- |
| Object reposition | 40 |
| Object placement | 40 |
| Decorated cross-scene placement | 40 |
| Decoration attachment | 1, 2, 6, 22, 40, 46 |
| MiliSync decoration-transform merge | 1, 2, 29, 40, 46 |

The attachment case changes root 22, outside the earlier observed set of 1, 2, 6, 29, 40 and 46. A list of previously changed sections is therefore not a complete metadata schema or a safe ignore list.

Independent object position, rotation and scale exports change roots 5, 40 and 46. The single-to-two-object export also changes root 6. A decorated-parent duplication changes 5, 6, 27, 40 and 46; a child deletion changes 5, 27, 40 and 46. These are actual resource or ownership changes alongside opaque envelope differences. Two other transform control exports leave root 27 exact and change the parent entity collection, so their labels alone must not be treated as evidence of child-local transform edits.

### Section 6: a partially mapped registry

The private source establishes the placed-entity membership path `6.1[kind=3].3.5[kind=200]`. The classifier reports uniqueness, duplicate identities, group and membership counts for that known path while retaining other tabs as opaque. Source revision and file hash are embedded in each report.

In the attachment native return, the whole registry changes but the known placed-entity tab remains byte-identical, with four observed memberships before and after. These counts refer only to the supported kind-200 membership path, not all objects in root 5. This narrows where the rewrite occurred. It does not explain the other tabs or authorize dropping the changed registry bytes.

### Section 46: repeated integer pairs, not proven history semantics

The observed layout is repeated length-delimited field-1 records, each containing unsigned fields 1 and 2. Values can exceed JavaScript's safe-integer range, so inspection uses exact integer decoding and publishes only counts and hashes.

The MiliSync decoration return grows from two pair records to three, but both scalar fields in both original records also change. The original prefix is not preserved. The attachment return likewise changes the existing pair and adds another. These results reject an append-only-history interpretation for these samples. They do not establish that either scalar is a timestamp, an identity or a safe-to-regenerate value.

### Sections 2 and 29: limited structural evidence

In two of the five generated/native-return comparisons, the returned UTF-8 root-2 bytes equal the retained generated input filename stem. The other three preserve root 2 and do not match their generated filename stems. The filenames were taken from the retained input paths, not inferred from the returned payload, but the actual native file-picker names were not independently observed. This is a naming correlation; it does not establish a general rename rule or make root-2 changes disposable.

In the MiliSync decoration return, root 29 retains its five length-delimited child fields and changes child 4. No semantic meaning is established for those bytes. GIA export/version fields belong to a different container schema and must not be transferred to these GIL sections merely because field numbers coincide.

## Current merge policy

The ordinary merger still requires one explicit complete source for the opaque 40/46 envelope. Other changed opaque sections remain blockers. The strict decoration trial continues to require every non-27 section to stay exact. The classifier changes neither policy.

After an accepted native import, a further controlled collaboration round should start from identical copies of an explicitly selected returned baseline. Subsequent edits must still pass the normal comparison checks. That workflow avoids pretending that unexplained native rewrites are interchangeable; it does not establish repeated-round compatibility on its own.

## Reproduction and reporting

```sh
node scripts/classify-native-rewrite.ts --before /private/input.gil --after /private/returned.gil
```

Exit code zero means classification completed, not that a merge is safe. The CLI reads stable regular files of 24 bytes through 64 MiB and writes no files. Each comparison limits inspection to 1,000,000 field spans at the inspected paths and retains at most 2,000 difference examples, with complete counts and explicit omission totals. Reports omit input paths, filenames, text values, resource identities and payloads. Duplicate roots, unexpected wire types, malformed nested data, layout changes and truncated reports remain explicit. A wire-layout match is never promoted to semantic equivalence.

All fourteen focused classifier regressions passed, covering malformed and duplicate structures, repeated and reordered occurrences, noncanonical tags, privacy, input isolation, report truncation, oversized files and nonblocking FIFO refusal. TypeScript checking passed. All thirteen retained comparisons completed without report truncation, and input hashes were rechecked after execution. These checks exercise the read-only classifier; they do not add a native-import or gameplay validation claim.

The [validation checkpoint](validation.md) separates executed comparisons from the historical torch-merge receipt whose exact binary pair was not available in this pass. Original inputs remain in the [private reference repositories](private-reference-corpus.md); no replacement uploads are required for the cases examined here.

## Independent native edit/control follow-up — December 3, 2026

The [actual independent branch experiment](independent-native-branch-experiment.md) adds an untouched native control (only root 40 changed) and two owner-edited branches from the same supplied ancestor. Each edited branch changes roots 1/2/40/46 as well as the intended entity and placed-registry changes. Root 1 differs per project and its observed scalar was not found in other screened roots. Root 2 correlates with imported project naming. Root 46 retains the two complete ancestor pair records in an exact suffix and prepends one distinct pair per branch. This contrasts with earlier native-return examples that rewrote the existing pair records; neither general history concatenation nor discard semantics are established. No metadata permission changes are made. Exact full-file reconstruction preserves the branch's own metadata; it is not a merge of those fields.

## Independent native combined returns

Both local-envelope candidates passed controlled native import/re-export. Both returns prepend one new root-46 pair and preserve the preceding three as an exact suffix; root 2 correlates with the candidate filename stem. Root 6 gains one identical member in kind-109 tab (kind-3000 member); the placed registry is exact. This is a separate opaque registry observation, not permission to ignore all root-6 differences or merge history pairs. See [receipt](../validation/native-editor/independent-native-merge-reexports.json).
