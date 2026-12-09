# Independent node positions and annotations

Independent imports can combine presentation edits to different existing nodes in the same graph. A node's complete horizontal/vertical position is one selectable property. Its complete attached annotation is another. Position and annotation edits on the same node can therefore combine with each other and with a separately supported gameplay value on that node.

This adapter handles explicit presentation fields while preserving every other node field exactly. It does not change the admission rules for node creation, deletion, connections, graph interfaces or external dependencies. Remaining changes use the existing [complete graph fallback](controlled-graph-merge.md).

## Supported properties

| Property | Native fields | One review decision retains |
| --- | --- | --- |
| Existing node position | Node fields 5 and 6 | Both coordinates, their exact float32 encodings and whether each field is present |
| Existing attached annotation | Node field 7; annotation text 1 and coordinates 2 and 3 | The complete annotation record, including text, both coordinates and field presence, or its absence |

Stored coordinates must be finite float32 values. An absent coordinate is shown as absent, not replaced with an invented stored zero. The exact representation, including negative zero, is retained. Annotation text must be valid UTF-8 and at most 16,384 bytes. Extra or duplicated annotation fields are outside this profile.

The node identity and its existing definition must be present and unique. Node fields must remain in the observed native field-number order. In particular, all repeated pin fields 4 precede position fields 5 and 6 and annotation field 7. Adding or removing a presentation field therefore cannot move the existing positional path to a gameplay input. Reordering node fields, duplicating presentation fields or changing the non-presentation node body prevents independent extraction.

Graph-level annotations remain complete graph changes because the inspected field-5 records do not provide a stable independent identity. Unsupported attached annotation data also remains visible to the complete graph adapter; it is never silently discarded.

## Comparison and composition

The controlled pipeline extracts supported gameplay values before inspecting presentation. This leaves the original pin data in each candidate node while its explicit position or annotation can still differ. For every selected graph, the untouched control's complete graph record must equal the shared baseline. Typed graph identities, names and graph order remain unchanged.

Presentation extraction compares the existing node identity sequence in both graph copies. A changed node count or order leaves that entire graph untouched for the complete graph adapter. For stable node sequences, a property is extracted only when every non-presentation field in that node is byte-identical. Unknown node fields can stay present and opaque, but cannot change under a presentation decision.

Extraction can leave other changes visible elsewhere in the same graph. If either contributor has a remaining graph change after independent extraction, that graph is promoted to one complete graph decision in both contributors. All its values and presentation changes then stay with the selected complete graph. Standalone properties in other graphs keep their independent decisions.

Export applies ordinary scene and Lua changes, then standalone presentation, gameplay values, interface properties and complete graphs. Standalone contributor reversal uses the opposite relevant order: restore gameplay values before restoring presentation. This order is required because presentation validates its reviewed original node body, while gameplay validates the existing pin path and value context after presentation. Position or annotation edits cannot shift that path.

The adapter checks only the selected standalone node contexts during reversal. A different graph retained for complete graph handling may still contain its original contributor values or structure. Those unrelated bytes remain untouched.

## Exact bytes and explicit choices

Every extracted property stores a complete original node and a complete node containing only that property's chosen source edit. Graph identity and name bytes and a fingerprint of all non-node graph fields accompany the edit. Applying a batch checks those contexts, each selected node body and the exact reviewed source property before writing. Sibling node edits are assembled once per node, so selecting a position and annotation from opposite contributors produces one exact combined node.

Only selected presentation fields and the necessary enclosing message lengths are rewritten. The extraction round trip must reconstruct the original contributor exactly. Public application and reversal must also round-trip to their complete starting file. These checks account for unrelated bytes without interpreting their meaning or claiming complete dependency closure.

The planner gives each property a `graph-presentation:` decision keyed by the complete typed graph identity, node identity and property. Equal concurrent encodings deduplicate. Competing position edits require choosing one complete coordinate tuple, even when one contributor changed only the horizontal coordinate and the other changed only the vertical coordinate. Competing annotations select the entire attached record or its absence. The choices are shared, local and incoming.

Two encodings that display the same value can still differ, such as an empty annotation message versus an explicitly stored empty string. Those differences produce an encoding conflict with explicit source selection. An intentional annotation deletion is displayed as absent and remains selectable.

Private plan state retains validated copies of source bytes and decisions. Mutating public review rows, original caller-owned edits or a previously returned selected batch cannot redirect a prepared export. Missing decisions, foreign plans, accessors, inherited choices, symbol keys, unknown presentation identities and decisions for nonconflicts are rejected.

## Bounds

The adapter enforces these limits in addition to the enclosing controlled-merge limits:

- 64 MiB per input or resulting GIL.
- 4,096 graph records and 4,096 combined presentation edits.
- 40,000 inspected node records and 1,000,000 parsed fields per bounded extraction or rewrite operation. Repeated verification contributes to these work counters.
- 16,384 UTF-8 bytes per annotation text or graph name.

Budget exhaustion blocks the operation. There is no partial result on a budget failure. Unchanged graph roots use the existing equality fast path, so unrelated object or script changes do not require admitting opaque graph presentation data.

## Native observations and verification

Read-only inspection of the pinned Conquest baseline and its two untouched imports found all 167 complete graphs identical across those three files. All 3,568 nodes have ordered fields and an existing definition. Their coordinate presence is:

| Native node profile | Count |
| --- | ---: |
| Both coordinate fields present | 3,521 |
| One coordinate field present | 19 |
| Both coordinate fields absent | 28 |
| Attached annotations matching the supported profile | 226 |
| Nodes with additional opaque fields beyond field 9 | 35 |

An independent in-memory construction changed the complete position tuple on all 3,568 nodes and the text of all 226 existing attached annotations. All 3,794 edits across all 167 graphs extracted, applied and reversed exactly. The same presentation construction over the accepted scene/Lua result, followed by the three previously accepted gameplay edits, matched independently replaced bytes in the pinned corrected candidate. Its constructed result was 21,833,838 bytes with SHA-256 `b731ce8a85c3ca2658bb451a7f24f677e55cde3effa87855a511594dfa120f6d`. No candidate GIL was written and no private graph names, identities, text or scripts are included in public fixtures.

The retained [presentation corpus verifier](../scripts/verify-graph-presentation-desktop-corpus.ts) reproduces this construction from the same eight original corpus files. It verifies every original length and SHA-256 before and after, pins the expected counts and combined output fingerprint, and reports only aggregate evidence. Run it separately from the standard validator gates:

```sh
node scripts/verify-graph-presentation-desktop-corpus.ts "<corpus-directory>"
```

The focused synthetic suite covers ten tests: independent same-graph nodes and properties in both contributor orders; all three full-position and annotation conflict choices; annotation deletion display; same-node gameplay with presentation field addition/removal; unchanged opaque node data; residual whole-graph fallback; preservation of unrelated whole graphs; duplicate and reordered presentation fields; encoding conflicts; private-state mutation and malformed choices; forged extra changes; nonfinite values; and control or graph-context mismatches. Strict TypeScript checking also passes. The enclosing iteration records the larger combined corpus, browser and Windows results separately.

The in-memory constructions establish byte accounting and adapter composition. The new independent presentation profile remains experimental until native editor import/re-export and runtime checks are completed. It does not transfer native acceptance from the existing scene or primitive gameplay changes to new presentation behavior, and it does not establish an installed application update.

## Primary format provenance

The inspected `NodeInstance` and `Annotation` definitions in the pinned [gia.proto](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gia.proto) corroborate the explicit node-position and attached-annotation fields. The file's SHA-256 is `e6b9f6c331504a775d76b569a59a1086b30117b30d3a16925604bb3d5bdb1c38`. The surrounding graph collection is corroborated by the same revision's [gil.proto](https://github.com/QHY8IV/miliastra-ugc/blob/e41e6b9f053fbcc078458b4927c867a04e60cc9f/references/formats/schema/gil.proto), SHA-256 `f9e04dd04e80c52c9ec897ebbef272abbd1792f956ebbad51fa9bb13f67680ec`. See [project-content provenance](project-content.md#format-provenance) for the retained schema reference. The implementation and synthetic fixtures are original; no external schema source is copied into the repository.
