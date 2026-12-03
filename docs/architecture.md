# Architecture

## Boundaries

The first milestone has three layers:

| Layer | Responsibility |
| --- | --- |
| React interface | Project selection, history, sharing, three-way review, explicit conflict choices |
| TypeScript GIL core | Lossless parsing, package parsing, supported semantic comparison, narrow writes, post-merge validation |
| Rust desktop/storage | Native dialogs, package import/export, immutable local snapshots, stable reads, file monitoring, verified reads and protected exports |

The renderer does not receive a general filesystem API. Native commands select files through dialogs and address stored data using project/revision IDs. The preview adapter is a separate in-memory implementation for browser QA; it does not imply desktop persistence or monitoring.

## A merge is a new artifact

A project retains an original source path and immutable snapshots. A teammate copy is another snapshot, rather than a replacement for the source. For plain GIL imports, the creator explicitly selects and confirms the common starting version. For sharing packages, the sender explicitly selects a base at export; the receiver validates the embedded bytes against a stored revision and initially selects that version. Changing the selected base invalidates the review and restores manual confirmation. Matching object IDs alone never establishes ancestry.

The package records declared ancestry, not authenticated edit history. A hash match proves that the stated base equals a retained snapshot. It cannot prove that the changed copy descended from it, that the receiver's chosen local copy shares it, or who authored the package. The interface says the starting version matched; it does not claim verified authorship or derivation. Creators remain responsible for selecting copies from the same starting point.

The engine compares supported position/rotation/scale vectors against that origin. Each complete vector is one conflict unit. It does not combine separate axes from competing position edits. Different supported fields may be combined; conflicting fields require a choice.

All unaccounted byte changes are surfaced. Unsupported structural edits block the merge. The only opaque exception is a deliberate choice of a single complete source envelope when the observed native roots 40/46 differ. Those values are not decoded as timestamps or identifiers, independently mixed across sources, or silently discarded. The output is reparsed and compared against the resolved plan before export.

The native exporter refuses the original working path and existing destinations. It writes a new file and records a merge revision after successful export. Restoring history also means exporting a separate copy; replacing a native active session is outside the application.

## Decoration transforms in the ordinary merger

The ordinary `compareGil`, `planMerge` and `resolveMerge` APIs admit the [verified decoration subset](decoration-merging.md). Entity and decoration changes retain distinct typed targets and conflict identities. Review receives a child's name and identity, its parent context and the explicit `parent-local` coordinate space. The existing revision, package and native export contracts are unchanged.

`decoration-merge.ts` owns collection-only eligibility comparisons, whole-vector planning, raw-vector replacement and preservation checks. The normal merger uses those checks directly. The strict developer trial uses the same checks and additionally requires every non-27 root and container detail to remain identical. No normal merge is enabled by suppressing a trial blocker.

The normal path first compares the raw root-27 occurrences. If they are identical in the relevant sources, it skips the decoration locator and resource index entirely; unchanged opaque or malformed decoration content retains the prior object-only behavior. Changed root-27 data must pass the bounded locator and index in every source. `locateDecorationTrialSource` reuses the already-owned GIL parse, avoiding a second `parseGil` pass; the resource index still performs its own bounded parse and copy. Import summaries do not build a decoration index merely to show a count.

A decoration's local values depend on its parent. If either branch numerically edits the child, the complete encoded parent entity record must equal the ancestor in both branches, including unknown fields and framing. This blocks cross-branch parent/child interactions even when a conflict choice selects the child's ancestor vector. An unrelated object's transform can still merge normally.

Resolution starts from the explicitly selected envelope source, rewrites both supported collections as needed, then reparses the actual combined file. It verifies selected raw vectors, every untouched record and field, identity order, containing lengths, root placement and container metadata. Decoration eligibility and reciprocal ownership are checked against that final file, and the parent invariant is checked again. Public plan summaries and caller buffers cannot alter privately retained authoritative decisions.

## Read-only structural analysis

`object-structure.ts` compares entity inventories from the resource index and reports additions, deletion, matching changes, add/add collisions and delete/modify conflicts. It keeps typed identity namespaces separate and distinguishes resolved dependency evidence from unresolved candidates. Unknown inventories cannot prove absence or retained order. Identical source bytes reuse one index analysis; summaries remain independent copies.

No structural plan can be passed to a writer. Its creation, deletion and remapping support flags are always false. Aggregate reporting excludes names, identities and resource paths, and exposes bounded-detail omissions. Normal transform merging only adds a specific competing-addition diagnostic using its existing parsed entity maps; it does not run this index-based planner on every comparison. See [the structural scope](object-structure.md).

The separate native rewrite classifier examines raw save sections and known registry structure without changing merge policy. Opaque shape matches, filename correlations and previously observed roots never grant discard or rewrite permission. Its [evidence guide](native-save-rewrites.md) distinguishes native edit exports from generated/native-return pairs.

## Persistence and monitoring

Snapshots are content-addressed by SHA-256. Manifests retain revision identity, provenance, label, creation time, size, and hash. Reads verify the stored content before returning it. An operating-system lock prevents multiple application instances from mutating one history concurrently; one process mutex serializes commands with the watcher.

Manifest generations are written as new files rather than replacing an existing file. This supports Windows without assuming POSIX rename-overwrite behavior. Incomplete writes are not published as the newest valid history. Corrupt published data is reported instead of silently reverting to an older view. After publishing a durable generation, redundant metadata is compacted to the three newest manifests; each contains the complete revision history.

File capture is bounded to 64 MiB and checks source stability. Monitoring runs on the native side while the application is open, rather than relying on browser timers. Unchanged exports are deduplicated. Incoming snapshots retain their role even if their bytes equal another revision. Source-read errors are visible in the interface.

No snapshot-retention pruning is implemented yet. Local storage grows with unique saved content, while redundant manifest copies are compacted. All saved revision records and snapshot bytes are retained. The history-size display describes revisions, not necessarily the deduplicated bytes on disk. A retention setting belongs in a later milestone with explicit recovery rules.

## Manual sharing

A `.milisync` package contains a bounded JSON manifest and two complete GIL files: the declared base and the changed revision. The native and TypeScript implementations use the same strict format, size limits, SHA-256 checks, and synthetic interoperability fixtures. There are no embedded filesystem paths, executable hooks, archive extraction, remote URLs, or account tokens.

Import requires an exact base already present in the selected project's history and rechecks its stored bytes. The imported revision retains paired `baseRevisionId` and `baseContentHash` fields that resolve within that project. Malformed packages and missing bases reject before adding history. Later I/O failure may leave an unreferenced immutable snapshot; imports do not rewrite the monitored source. Export is new-file-only and does not add a history revision. The sender's package timestamp is metadata, not the local history clock.

Package checks do not widen merge support. A valid package may still contain edits that the comparison engine blocks. The [format specification](change-packages.md) describes these boundaries.

## Online collaboration later

The eventual cloud transport should exchange immutable snapshots and explicit ancestry, with a server-checked project head. Uploading a blob and moving that head must be separate operations so competing uploads cannot overwrite history. Authentication, invite permissions, resumable transfers, and storage limits belong to that phase.

Cloud transport does not expand GIL merge correctness. Additions, deletion, identity remapping, and dependencies require their own native evidence and tests before being enabled. Native in-editor reload behavior remains unverified. The desktop application should continue to export reviewed new files until a supported reload workflow is demonstrated.

## Standalone-addition ordinary workflow candidate

The candidate's `standalone-addition-integration.ts` detects newly observed entity identities in the already parsed sources. Only then does it invoke the full standalone trial on owned snapshot bytes. A successful complete trial is represented by an ordinary merge plan with explicit addition entries, branch review labels and the same metadata conflict choice. The adapter retains the actual trial plan in a private WeakMap. Resolution delegates directly to the strict writer, including its final output verification. A failed trial retains its blockers and falls back to the normal unsupported-change review; it never filters diagnostics to allow partial writes. The ordinary transform-only path does not invoke the trial or parse its registry.

This first candidate deliberately does not combine additions with edits to existing objects/decorations. The extra parse for attempted addition merges remains a performance consideration. See [candidate status](standalone-addition-integration.md).
