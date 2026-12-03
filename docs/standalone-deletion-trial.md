# Standalone deletion developer trial

**Separate candidate. Ordinary desktop merge admission is unchanged.** This trial removes only ancestor objects with the already verified minimal-static standalone profile and a canonical placed-entity membership. It does not introduce new models, arbitrary object deletion, general dependency rewrites, combined addition/deletion or decoration edits.

## Admission and conflict policy

The ancestor and both branches are parsed into owned byte buffers. The candidate accepts one to 128 distinct deletion targets, with aggregate input bytes bounded at 64 MiB. Each source is screened against every target identity using the existing batch matcher for canonical and padded varints, fixed-width values in both byte orders, and decimal text. Only the two exact verified object and membership identity spans are exempt for a present target. An absent target must have no matching occurrence. This is a conservative refusal guard, not complete dependency closure.

Each branch must contain exactly the ancestor identities minus its deletions, in ancestor order. The registry must equal the ancestor registry with only the matching membership fields removed. Empty groups and unrelated fields, tabs, order and original framing are preserved. Non-envelope roots other than entities and registry must remain byte-identical and in order; the two container length words may change. Unknown data changes fail before any projection can hide them.

Removed records are restored only in a private transform projection, using the complete ancestor registry. The existing ordinary transform planner must admit this projection and reproduce its exact bytes when replayed. Removing the branch's deleted records and memberships from that result must reproduce the complete original branch exactly. The original three-way transform planner then handles independent existing-vector edits and explicit metadata/vector conflicts.

- A deletion against an unchanged record is automatic.
- Matching deletions remove the object once.
- Delete versus modify requires an explicit whole-record choice: original, local record or absence, incoming record or absence.

The resolver uses privately retained plans and validates every choice. No renumbering or global byte replacement occurs. It verifies every surviving raw record, identity order, exact registry and group membership counts, root layout, envelope and framing. The final output is screened again for every proposed deletion target.

## Validation

Seven repository regression callbacks passed on the final guard revision in isolated V8 after custom syntactic type erasure, using compatibility assertion, test, UTF-8 and clone functions. Actual pinned deletion and existing-object transform code executed; the excluded decoration locator was never called on the final revision. Tests include 128 targets, nine deletion-choice outcomes, 27 combined vector/envelope/deletion selections, empty group preservation, unsupported edits and reference refusal, and private-plan immutability. This does not replace the locked Node suite, full TypeScript typecheck, frontend build or platform testing.

The native-derived fixture starts from the previously accepted 71-entity mixed native re-export. Both changed branches are constructed, not observed independent editor histories. It proposes five deletions, three automatic and two requiring choices. All nine choices reproduce independently constructed Python expected output hashes. The selected incoming choices remove four objects, retain a modified conflicting object, and merge two independent transforms on another retained object. The selected 31,021-byte output has 67 entities, 57 memberships, 65 unchanged surviving entity records, two modified records, and 43 unrelated root occurrences unchanged. All retained memberships are exact.

The [private archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/fe0c8fa1cef445c0005340ffa6eb26d2e586a70f/generated/milisync/standalone-deletion-2026-12-03) retains the four exact GIL files and private expected values. The new native-editor import/re-export is pending. Set `MILISYNC_STANDALONE_DELETION_DIRECTORY` to that retained folder for the optional prepared replay test. That test file still needs execution under the standard Node runner.

See the [receipt](../validation/standalone-deletion/2026-12-03.json). The normal Git checkout still fails DNS resolution, local Node is 22 rather than the required 24, and locked dependencies/full build, storage, browser and Windows checks remain unavailable. Keep the candidate separate from develop and the existing integration branches. Next structural research after native acceptance: one combined addition, collision, deletion and existing-transform workflow with exact full-source validation.
