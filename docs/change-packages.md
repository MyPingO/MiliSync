# Shareable change packages

A `.milisync` change package carries two complete, unchanged GIL snapshots: the starting version chosen by the sender and the version they want to share. A recipient can import it into a project that already contains that exact starting version. MiliSync verifies both files and links the incoming revision to the matching version in the recipient's history, so the merge review can select the common base automatically.

The package is a local file. Exporting it does not send it anywhere, create an account, or add a history revision. Send the file through your own preferred file sharing channel. It contains both complete saves, including their original embedded metadata.

## Workflow

1. Start from the same exported GIL save. Each creator should keep that starting save in their own MiliSync project history before editing their copy.
2. Capture the edited version in MiliSync. Choose the starting revision, the revision to share, and a label, then export a new `.milisync` file.
3. The recipient imports the package into their existing project. MiliSync validates the package and finds the earliest history revision whose SHA-256 and byte length match its starting save. The stored snapshot must also pass its integrity check and match the embedded bytes.
4. Review the incoming changes against that starting revision and the local version. Resolve supported conflicts and export the reviewed result to a new GIL file.

If the starting version is missing from the selected project's history, import stops without adding a revision or adopting the embedded base. Open the project that contains the shared starting version. Matching project names, filenames, or similar object layouts are not enough.

Raw `.gil` imports remain available and have no package base link. Reimporting a package creates a separate incoming history record, while identical snapshot content is stored only once. Importing a package does not change the monitored source file or its last captured fingerprint.

## What the base link establishes

The hashes and byte comparison establish that the package's declared starting save is identical to a saved revision in the selected project. The sender chooses that starting version. There is no signature, account identity, trusted author, or cryptographic proof that the edited revision actually descended from it. Package metadata is descriptive and untrusted.

Packaging does not expand the merge engine's supported changes. Its existing checks for identities, transforms, unknown fields, and unsupported differences still apply. A structurally valid GIL container is not proof that the official editor will accept its content or that every change can be merged safely. The successful native torch test remains evidence for that specific transform merge, not blanket native compatibility.

## Version 1 binary format

All offsets are byte offsets. The package has exactly four consecutive sections:

| Section | Length | Encoding |
| --- | --- | --- |
| Magic | 8 bytes | ASCII `MILISYNC` |
| Manifest length | 4 bytes | Unsigned 32-bit little-endian integer |
| Manifest | Declared length, at most 16 KiB | UTF-8 JSON without a byte-order mark |
| Base, then revision | Exact lengths from the manifest | Original GIL bytes |

Each embedded file must be a supported version-1 GIL container between 24 bytes and 64 MiB. The entire package is at most `12 + 16,384 + 2 × 67,108,864` bytes. There are no archives, compressed sections, embedded paths, executable entries, or additional payload sections. Truncated files and trailing bytes are rejected.

Writers produce compact JSON in this field order:

```json
{
  "format": "milisync-change-package",
  "version": 1,
  "projectName": "Synthetic sharing project",
  "label": "Synthetic revision",
  "createdAt": "2026-01-02T03:04:05.006Z",
  "base": {
    "contentHash": "lowercase 64-character SHA-256 hex of the entire base GIL",
    "byteLength": 26
  },
  "revision": {
    "contentHash": "lowercase 64-character SHA-256 hex of the entire revision GIL",
    "byteLength": 26
  }
}
```

The example above is formatted for reading and its hash descriptions are placeholders. Real hashes are lowercase hexadecimal strings. Readers validate the exact schema and reject unknown or missing fields, duplicate keys (including escaped equivalent spellings), malformed UTF-8, unsupported versions, and invalid descriptors. JSON property order is not significant when reading.

`projectName` and `label` must be nonblank valid Unicode strings of at most 512 UTF-8 bytes without null characters. `createdAt` must be a valid UTC timestamp in the exact `YYYY-MM-DDTHH:mm:ss.sssZ` format. Incoming history timestamps always use the recipient's local import time; the sender's timestamp does not control history order or source monitoring.

Each descriptor contains only `contentHash` and `byteLength`. SHA-256 covers every byte of its embedded GIL, including container headers, payload and footer. After hashing, MiliSync also checks the native container's kind, version, markers and declared lengths. Matching hashes cannot bypass container validation.

## Storage and export behavior

Native imports read the bounded file twice with a settling interval and compare contents and metadata before parsing it. Package validation, matching-base selection, stored-base verification and incoming-container verification all precede history publication. The published manifest adds one incoming revision with both `baseRevisionId` and `baseContentHash`. Older revisions without these fields remain valid.

Loading project history rejects incomplete base links, links on non-incoming revisions, and links that do not identify an earlier revision in the same project with the specified hash. The renderer cannot supply arbitrary lineage fields to native import commands.

Package export reads both selected snapshots through the existing integrity checks and requires them to belong to the selected project. It uses the same exclusive creation and destination protections as GIL export: an existing file, a monitored source path, or a location inside managed history cannot be overwritten. Package exports require `.milisync`; GIL exports continue to require `.gil`.

## Implementations and verification

The shell-independent TypeScript API is in `src/core/change-package.ts`:

```ts
writeChangePackage({ projectName, label, createdAt, baseBytes, revisionBytes });
readChangePackage(bytes); // { manifest, baseBytes, revisionBytes }
```

The Rust equivalent is in `crates/milisync-store/src/change_package.rs`. Native desktop commands expose `export_change_package(projectId, baseRevisionId, revisionId, label)` and the existing `import_revision(projectId)` picker accepts either file extension. Cancellation returns no result and creates no file or revision.

Both implementations read and reproduce `crates/milisync-store/tests/fixtures/change-package-v1.json` byte for byte, including its recorded full-package SHA-256. The fixture contains only two artificial 26-byte containers, generated with the same framing as the existing synthetic tests and a two-byte payload (`08 01` or `08 02`). It contains no native project content or assets.

Tests cover framing, bounded lengths, schema and Unicode validation, hash tampering, invalid native containers, duplicate JSON keys, interoperability, missing and wrong-project bases, damaged snapshots, repeat imports, source fingerprint preservation, lineage validation, protected exports and unchanged existing GIL behavior.

## Version 2 independent-import package (TypeScript codec checkpoint)

The new three-snapshot codec keeps the same eight-byte magic and 32-bit little-endian manifest length. The JSON manifest retains the version-one metadata and descriptor schema, sets `version` to `2`, and adds a required `control` descriptor between `base` and `revision` in the canonical writer order. Payload order is **base, control, revision**. All three complete GILs are stored unchanged, each at least 24 bytes, with an aggregate save-data limit of 64 MiB. The complete file limit is 12 + 16,384 + 67,108,864 bytes.

`writeIndependentChangePackage({ projectName, label, createdAt, baseBytes, controlBytes, revisionBytes })` and `readIndependentChangePackage(bytes)` are separate TypeScript APIs. A version-one reader rejects version two; a version-two reader rejects version one. This prevents an older import path from silently losing the control. Version-one packages remain byte-identical.

The control is sender-declared, not trusted chronological proof. Before accepting a contributor package for independent merge, the desktop must verify the exact base against local history, atomically retain the control and edited snapshots with explicit links, perform native identity and full five-input projection checks, and require the existing confirmation. Do not auto-admit a compatible package to merge or infer missing controls. The Rust codec, atomic storage transaction, bridge and desktop UI are not implemented by this checkpoint.

## Native codec and storage checkpoint

The Rust version-two codec mirrors the TypeScript framing, canonical field order, exact three-snapshot byte preservation and aggregate 64 MiB limit. A bounded version probe routes to the full strict reader; an invalid version-two package is never retried as version one. Both codecs use the independently assembled synthetic `change-package-v2.json` fixture.

Native storage verifies the complete package and the exact existing baseline before storing the control and edited snapshots. The pair is published together in one History generation, with `controlRevisionId` and `controlContentHash` on the incoming edited revision. A separately retained, immediately preceding incoming control is linked by ID and fingerprint, not filename. The sender's declared control remains untrusted; this is storage association, not proof of import ancestry. Unreferenced content-addressed objects can remain if disk writes fail before the History manifest is published; an incomplete pair is never published as a History generation. Source files and previous manifests are not overwritten.

History is upgraded to schema 2 only when a three-snapshot package is imported. New readers accept schema 1 and 2, and legacy two-snapshot packages still use their existing path. Old applications refuse schema 2 rather than silently discard its links; downgrade after a new package import is unsupported. No existing History is migrated simply by opening it.

The Rust methods and regression cases are present in source. The Rust toolchain and complete checkout are unavailable in the current environment, so native compilation, storage tests, desktop command/renderer integration and Windows acceptance have not been completed. No release is published.

## Sharing interface and linked-control selection

The sharing dialog now offers **Include untouched import (independently imported project)**. Select the baseline and edited save, then choose the actual untouched import or use **Find saved control** to search existing History. The control must be a separately retained revision; the three saves must total at most 64 MiB. Confirmation remains explicit. Sharing without the option continues to write version one.

Importing a version-two file retains both incoming snapshots and opens Independent imports when its declared control link is valid for the selected baseline. The control selector is populated from the exact linked revision and hash. Changing the baseline invalidates that association unless the original baseline is reselected. The existing worker search can discover the other creator's control, and the full five-input comparison and provenance confirmation remain mandatory. Package links are declarations, not native merge permission.

The native command, browser preview and renderer source are wired to both package formats. Seven isolated linked-control tests and strict TypeScript checking of that helper passed. Three full browser scenarios and two version-routing tests are added for consolidated qualification; they have not been executed in the complete checkout. Rust compilation, native storage tests and Windows qualification remain pending.

## Targeted qualification and consolidated validation

The version-one and version-two synthetic interoperability files match an independently assembled Python reference byte for byte. The package/association/preview tests passed 25/25 in an isolated Node execution, including one atomic notification for the complete imported pair. The temporary preview bridge test substitutes only the file-picker and download-anchor interfaces; it exercises the actual package codec and History bridge, not React rendering or Rust storage.

The next consolidated Windows validation uses the existing expanded eight-file Conquest corpus with `npm run validate:windows -- "<existing-corpus-directory>"`. Its controlled-corpus stage now round-trips both real contributor packages in memory, verifies the three payloads and merges the decoded snapshots to the exact previously accepted output. No new owner export is needed. Complete app build, rendered browser acceptance, Rust storage and Windows checks are still pending.
