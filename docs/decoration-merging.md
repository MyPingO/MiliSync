# Decoration transforms in normal merges

The current `develop` source integrates the verified decoration-transform subset into ordinary comparison, conflict review and export. It uses the same `compareGil`, `planMerge` and `resolveMerge` APIs as placed-object transforms. No developer-only control or separate import format is required.

The controlled native-editor trial already passed its documented import/displayed-transform and re-export checks. The ordinary API reproduces that exact accepted output. The current integration also has local mixed-edit and full-save regressions; browser interaction/layout and Windows runtime validation remain separate open gates. See the [current checkpoint](validation.md) and [aggregate receipt](../validation/decoration-integration/2026-12-02.json). This source change is not a new installer or an update to an installed application.

## Supported records and edits

Every edited decoration must satisfy these checks in the ancestor and both changed copies:

- An existing root-27 field-2 instance with a unique identity in the established decoration range and a native model reference.
- The verified instance profile: a present, singular, empty length-delimited field 12, without definition marker 3 or definition tail 11. Missing and empty metadata are distinct; nonempty mapping metadata stays unsupported.
- Complete finite position, rotation and scale vectors at collection 5, component type 1, payload 11. Numeric axes use the established float32 representation.
- A unique reciprocal ownership relationship with an existing placed entity, corroborated by the resource index. The placed parent must not itself have unsupported nested ownership.
- Complete relevant identity inventories. Definitions and instances share the decoration namespace for collision checks.

Only complete stored **parent-local** position, rotation and scale vectors may change. Names, models, membership, identities, unknown fields and other record content remain immutable. The merger performs no world-coordinate conversion or parent/child transform composition.

| Changes from the shared version | Result |
| --- | --- |
| Local position in one copy; local rotation or scale in the other | Combine the independent complete vectors |
| Transforms of different eligible decorations | Combine the supported edits |
| An eligible decoration and an unrelated placed object | Combine the supported edits |
| The same numeric vector and identical encoding in both copies | Keep it once |
| Different edits to the same vector | Require an explicit shared/local/incoming choice |
| Any change in either copy to an edited decoration's complete parent record | Block export |
| Definitions, inherited metadata, unsupported owners, additions/deletions or structural changes | Block export |
| Save-envelope fields 40/46 differ | Require the existing complete-source envelope choice |

The parent check compares the entire encoded entity record against the ancestor in **both** branches, including unknown bytes and framing. It catches an interaction split across copies as well as changes made together. Choosing the ancestor for a child conflict does not remove this blocker. Independent parent/child composition needs its own evidence and implementation before it can be admitted.

## Review and conflict choices

Changes appear in the existing two-copy comparison. Each decoration shows its name, stable identity, parent and local-coordinate context. The identity remains visible even when only one of several same-name siblings changes. Duplicate parent names receive parent identities as well. Missing names use readable identity fallbacks.

Decoration conflicts show the full three-component vector from **Shared version**, **My copy** and **Teammate copy**. Selecting a source keeps that entire vector; axes are not averaged or combined independently. Existing object conflicts and the opaque save-envelope choice keep their existing controls. Unsupported changes remain visible and disable export. Changing any input selection invalidates the review and its choices.

The reviewed-decoration count comes from the existing plan. Merely importing a save does not run the resource index to produce a decorative count.

## Preservation and API boundaries

`src/core/decoration-merge.ts` contains the shared collection comparison, planning, raw-vector replacement and verification rules. The normal merger calls these rules directly. The explicit [controlled-trial APIs](decoration-transform-trial.md) reuse them but retain the additional requirement that every non-27 section remain exact; their plans and private state remain separate.

Before admitting a branch, the merger reconstructs the changed collection using only its declared numeric edits and necessary containing-length updates. The reconstructed bytes must equal the source collection exactly. This catches structural edits, unknown-byte changes, representation-only changes and unexplained framing normalization.

Resolution starts from the selected source envelope and copies the chosen complete encoded vectors. It then reparses the actual combined output and verifies both collections, record order, selected vectors, unselected records and fields, containing framing, root layout and container metadata. Decoration eligibility, reciprocal ownership and unchanged parents must still hold in that final file. Caller-buffer changes, altered public plan summaries and cloned plans cannot override the authoritative checks.

When root 27 is byte-identical across the relevant sources, ordinary object merging skips the decoration locator and index. This retains existing behavior for unchanged opaque or malformed decoration content. Changed root-27 data must parse and validate; failures produce visible unsupported-data blockers.

## Reproducible local checks

The checked-in fixtures are artificial format data. Private native inputs remain outside the public checkout; the [reference guide](private-reference-corpus.md) identifies the retained sources.

```sh
npm run check
node scripts/verify-decoration-trial.ts /private/complete-save.gil
node scripts/verify-decoration-integration.ts /private/complete-save.gil
node scripts/verify-private-corpus.ts /private/complete-save.gil /private/resource.gia
```

The trial harness now emits schema version 2. It checks strict-trial and ordinary output equivalence, unresolved conflicts, all three conflict choices, opaque-root refusal and loss of eligibility. Historical schema-version-1 receipts remain unchanged as evidence of their original runs.

The integration harness uses the ordinary API and the real `.milisync` sharing format. It combines one unrelated object's position with one decoration's independent position, rotation and scale edits, compares the complete output against independently constructed expected writes, and checks that adding a parent edit is rejected. It requires a source containing an eligible decoration and an unrelated placed object. Reports contain only counts and hashes; the command writes no game files and performs no native-editor import.

The configured native-return regression pins the previously accepted output and owner-returned export. The full-save checks establish local binary behavior; they do not establish full-scene native acceptance or acceptable interactive performance. The resource index still reports partial reference coverage and does not certify safe deletion or identity remapping.

Seven server-rendered component checks cover review semantics without opening a browser. Five new browser scenarios are prepared alongside the six existing workflows. Current browser execution and visual inspection were blocked by the environment's browser policy and were not retried through alternate routes. Windows smoke testing, broader decoration profiles, repeated native rounds and updater build/signing requirements remain open.
