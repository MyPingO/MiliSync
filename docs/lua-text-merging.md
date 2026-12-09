# Automatic Lua source text merging

Independent imports can combine separate line edits in the same existing eligible Lua source. This uses the existing verified controls and source-only record checks. The ordinary merge paths retain their previous behavior.

An automatic result contains contributions from both copies. Its review metadata includes the complete combined source, its exact UTF-8 byte count, and the number of admitted edit regions from each contributor. `source: 'both'` alone is insufficient to distinguish an automatic combination from identical concurrent edits; `LuaSourceEdit.combinedSource` identifies a newly combined result. The complete text stays inert. MiliSync does not run Lua.

This is a text operation, with no Lua parser, syntax validation, or runtime compatibility guarantee. Separate line edits can still affect each other through variables, control flow, function interfaces, strings, or comments. Review the complete combined source and test the exported project in the native editor.

## Admitted profile

The existing script must keep its identity, name, filename, metadata, position in the collection, and supported simple record shape. Script creation, deletion, rename, declarations, and changes to unverified complex records are outside this profile. Unchanged complex records remain exact.

Each contributor is compared against the shared starting source. The merger retains exact line tokens, including their original LF, CRLF, or CR ending. It preserves UTF-8 bytes, a leading BOM, blank lines, and the presence or absence of a final newline. It performs no whitespace or encoding normalization.

The comparison trims shared prefixes and suffixes, then uses uniquely occurring unchanged lines as ordered anchors. Crossing anchors, ambiguous repeated lines, and repeated lines that move across anchor regions refuse automatic combination. Each reconstructed contributor must equal its complete input before any union of edits is admitted. Equal-length replacement regions can be refined into separate line replacements after the ambiguity checks.

Non-overlapping edit regions combine. Exact identical edit regions deduplicate. Competing replacements, deletion versus an edit of the deleted lines, and different insertions at the same boundary remain complete-source conflicts. An insertion touching either boundary of the other contributor's replacement or deletion also remains a conflict. These conservative rules may require a complete-source choice even when a person could combine the changes.

The fallback retains the existing shared starting version, my copy, and teammate copy choices. Failed automatic comparison never emits partial source text or conflict markers. The existing review-size limits can still block an oversized conflict altogether.

## Work and review bounds

The automatic competing-source path has the following fixed limits:

| Limit | Maximum |
| --- | ---: |
| Each input and combined output | 512 KiB of UTF-8 |
| Each input and combined output | 32,768 exact line tokens |
| Changes per contributor and in the union | 2,048 |
| Inspected line visits across both comparisons | 500,000 |
| Inspected UTF-16 code units across both comparisons | 33,554,432 |
| Complete source text in the shared review budget | 4 MiB |

The comparison uses an explicit bounded work stack and line maps, without a quadratic line comparison table or recursive source traversal. The shared review budget counts complete combined output text for automatic results and all three complete texts for unresolved conflicts. Resource refusal returns to the existing complete-source path when that path fits its limits.

`combinedSource` is review data, not export authority. The adapter rebuilds only the source payload inside the original record and verifies that reconstruction using the same source-only checks. Export uses privately owned record copies, checks the resolved collection, and preserves unrelated bytes. Mutating displayed source text, public plans, or the original input buffers cannot change those saved export bytes.

## Retained verification

The focused tests cover separated replacements, insertions and removals, identical concurrent regions, overlapping edits, same-boundary additions, repeated or moved lines, mixed line endings, UTF-8 and BOM preservation, empty and missing-final-newline cases, malformed text, size and aggregate limits, and private-byte protection. An independent exhaustive alignment oracle checks admitted short sequences of repeated lines. Full controlled-planner tests combine automatic Lua changes with an existing scene edit and another script edit in both contributor orders.

Run the native-size replay with the existing private corpus:

```sh
node scripts/verify-lua-conflict-corpus.ts "<existing-eight-file-corpus>"
```

The replay verifies all eight pinned originals before and after. It retains the existing thirteen-script same-boundary conflict scenarios and both earlier output hashes. The additional automatic scenario inserts distinct comments at the beginning and end of each of the thirteen eligible native sources, including the 397,967-byte source. It independently constructs the complete expected records and complete container bytes, checks both contributor orders, and checks every combined review source against its expected bytes.

Both the root adapter and full controlled planner produce the same automatic candidate: **21,834,519 bytes**, SHA-256 **`cd1fff42e6c024cc9b50f9d109a39e9a64cdfa143bc486ebdf566efa806e0563`**. The full planner retains the previously accepted scene movement, three gameplay edits, and Lua source edit. All unrelated root fields remain exact. No GIL files are written and no private source text is logged.

This constructed replay demonstrates byte-preserving composition on the native-size records. It does not establish native import, Lua runtime behavior, or gameplay acceptance for the newly combined candidate. Current integrated build and browser evidence belongs in [validation](validation.md).
