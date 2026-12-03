# Native-expanded static records: component evidence

This is a read-only follow-up to the [deletion native-return receipt](../validation/native-editor/standalone-deletion-reexport.json). The original and returned GIL files are retained privately at the hashes in that receipt. No component writer or ordinary admission rule is changed here.

A direct wire comparison found 23 inserted component slots on each of 51 expanded objects. Sixteen other entities are unchanged. Cross-checking every inserted body against the earlier [Scene Editor default table](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/blob/5d8ac8b85e1ac0b192a9ae7e96689dd32458663a/src/scene/standalone-defaults.ts) establishes that 22 slots have identical bytes across all 51 expanded records and exactly match the earlier table. Twelve slots have empty nested payloads (the component record itself is still present). The remaining slot, 6:7, has six distinct bodies; seven of its observations match the earlier default exactly. Four models have multiple observed 6:7 bodies, so a model ID alone cannot establish its correct default.

Known or partially identified fields:

- 6:2: empty status preset component; see [paired status evidence](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/blob/5d8ac8b85e1ac0b192a9ae7e96689dd32458663a/docs/status-presets.md).
- 5:40: empty decoration membership; see [attachment evidence](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/blob/5d8ac8b85e1ac0b192a9ae7e96689dd32458663a/docs/file-format.md).
- 5:14: contains MPActionGroup text. Full action semantics are unresolved.
- 6:11: model node data with root-node and center-origin labels.
- 6:7: matches the battle-attribute layout. The HP, ATK and DEF locations are verified on a native Creation specimen by [earlier property research](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/blob/5d8ac8b85e1ac0b192a9ae7e96689dd32458663a/docs/creation-battle-properties.md). Runtime relevance for static scenery and remaining fields are not established.
- 5:38: float 1.0; exact meaning unknown.

The [aggregate slot audit](../validation/standalone-deletion/expanded-component-crosscheck-2026-12-03.json) records counts and source provenance, not private object payloads. This supports treating the expansion as observed native serialization data, rather than assuming it represents user-added gameplay components. It does not prove defaults can be stripped, why the editor performed the expansion, or that arbitrary expanded objects can be copied, deleted or remapped. The 6:7 variability must be preserved exactly, not synthesized based on model ID. Preserve the expanded exports and investigate operation-specific reference closure and native metadata changes before broadening structural writes.
