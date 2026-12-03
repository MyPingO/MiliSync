# Mixed standalone addition and transform developer trial

**Separate candidate; ordinary desktop admission is unchanged.** This trial composes the existing strict standalone-addition (or batch-collision) writer and ordinary existing-object transform merger. It does not grant new general reference or component merge support.

## Exact projection and reconstruction

Each input is parsed into owned bytes. Both branches must retain every ancestor entity in its original relative order. An addition-only projection substitutes exact ancestor records for retained records, preserving the complete source registry and other roots. A transform-only projection retains the source's existing records, removes new records and uses the exact ancestor registry. Both views retain the source envelope. They are recombined using ancestor collection framing and compared byte-for-byte with the complete source.

The strict addition or batch-collision planner validates the addition projections without removing blockers. The ordinary merger validates each transform projection and must reproduce it exactly when replayed against the ancestor. The normal three-way transform plan admits only the existing supported entity vector edits. Both planners must agree about the shared save-envelope choice. The mixed trial requires at least one addition and at least one supported existing transform edit. Deletion, reordering, names, components, new model profiles, changed decorations and other unsupported roots remain refused.

The final resolver validates the original explicit choices, delegates to the two retained authoritative plans, combines the selected raw records, and reparses the output. It checks the complete identity order, every selected record's bytes, complete registry, other roots, container metadata and ancestor-based collection framing. Both original and remapped new IDs are screened across the complete original files, including edited transform bytes, not only the projections. The actual final union is screened again. If a replacement chosen on the addition projection occurs in an original edited transform, the trial refuses the merge rather than searching again. The screen is conservative and does not establish complete dependency closure.

All strict writer limits remain in force, including 128 combined additions and 64 collisions. A new 64 MiB aggregate source limit bounds this multi-projection candidate; it is not a measured memory guarantee. This profile does not combine additions with decoration transforms. Existing ordinary transform support is not altered.

## Validation

Eight focused cases passed in isolated V8: seven pinned repository test callbacks and a maximum-batch case, executing the actual source after custom type erasure with compatibility helpers. The decoration locator was guarded and never invoked. The normal locked Node/TypeScript and desktop suite were not run. The maximum-batch regression has been retained in the test file for the normal runner.

The constructed native-derived replay uses the already accepted batch ancestor and the 32-addition inputs, with five existing-object vector changes across three records and one whole-position conflict. All three resolution choices matched the independently constructed Python expected output hashes exactly. The chosen incoming-position output contains 71 entities and 61 registry memberships. All 32 added records, including 12 remapped IDs, and the registry match the accepted batch exactly. Only three pre-existing entity records differ from that earlier batch. The new output still needs native-editor acceptance; the input histories are constructed, not genuine independent editor histories.

The [private archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/c122d5accad6a8ca3fd07a932eb3a313bd740225/generated/milisync/mixed-standalone-2026-12-03) retains all four exact GIL files and the complete private expectations. Do not publish these files publicly. The source-hashed [receipt](../validation/mixed-standalone/2026-12-03.json) records scope, fingerprints and outstanding gates. Set `MILISYNC_MIXED_STANDALONE_DIRECTORY` to the retained folder to enable the optional native-derived regression. The prepared native replay test still needs execution under the standard Node runner.

The local Git checkout and locked dependencies remain unavailable; full typechecking, Node suite, frontend build, storage, browser and Windows validation are pending. Keep the candidate separate from the ordinary integration and batch branches until the applicable gates are satisfied.
