# GIL merge scope and evidence

MiliSync merges the position, rotation and scale of existing placed objects and the verified [parent-local decoration subset](decoration-merging.md) in supported GIL saves. It compares three complete files: an explicitly chosen common ancestor, your copy, and an incoming copy. It does not establish ancestry from the binary alone.

The complete **vector** is the conflict unit. Moving an object in one copy and rotating it in another combines automatically. Different changes to the same position require a choice between the ancestor, your copy, and the incoming copy. The merger does not average values or independently combine coordinate axes.

## Source provenance

The binary foundation comes from the owner's [Miliastra Scene Editor](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool) at commit `8cb508d9c18f9358e8ed3b598594fc8fbbaf85ca`:

- `src/binary/wire.ts`, `container.ts`, and `fingerprint.ts`.
- `src/scene/types.ts`, `fields.ts`, `transforms.ts`, and `identifiers.ts`.
- The GIL-only entity locator in `src/core/gil.ts` adapts the source's private `readObject`, `readObjectName` and `locateObjects` functions from `src/scene/document.ts`.

Copied modules retain the owner's `UNLICENSED` designation. Their original SHA-256 hashes are recorded in `src/core/vendor/provenance.json`. Five files are unchanged; the fields helper only removes a trailing blank line. The wire scanner adds a shared 100,000-field budget per parsed message, including nested legacy groups, to bound allocation from malformed or hostile inputs; its destination hash and modification are recorded separately. The source has no external runtime dependency. No native game assets, account data, private projects, or third-party executable implementation were copied.

The original format work used controlled owner exports and the [Protocol Buffers encoding specification](https://protobuf.dev/programming-guides/encoding/), with public schema cross-checks documented in that repository's `docs/third-party.md`. The SHA-256 implementation follows [FIPS 180-4](https://doi.org/10.6028/NIST.FIPS.180-4).

## Verified paths used by this adapter

| Value | Wire location |
| --- | --- |
| GIL container | 20-byte header, protobuf payload, 4-byte footer |
| Container version | Big-endian word at byte 4; only `1` is admitted |
| Header / footer markers | `0x0326` / `0x0679` |
| Container type | Big-endian word at byte 12; GIL is `2` |
| Length words | Byte 0: total bytes minus 4; byte 16: payload bytes |
| Entity collection | Root `5`, repeated child `1` |
| Instance identity | Entity `1`, unsigned varint |
| Asset/prefab reference | Entity `2.1`; displayed, never rewritten |
| Name | Entity collection `5`, component type `1`, payload `11.1`; displayed, never rewritten |
| Transform | Entity collection `6`, component type `1`, payload `11` |
| Position / rotation / scale | Transform fields `1` / `2` / `3` |
| Vector axes | Vector fields `1` / `2` / `3`, little-endian float32 |

The entity adapter writes only the established placed-object identity range `0x40400001..0x407fffff`. The separate decoration adapter admits the narrower verified instance profile described in its [scope guide](decoration-merging.md). Identities remain decimal strings/bigints. An absent axis inside an existing vector represents zero in the controlled evidence. An absent complete vector is unsupported.

The application limits a file to 64 MiB, a message to 100,000 wire fields, and nested legacy groups to 64. These are application limits, not claimed native editor limits. GIA and other container formats are outside this workflow.

## Save envelope decision

Actual independent native transform exports also change root sections `40` and `46`. Their semantics remain unresolved; section `46` contains integers above JavaScript's safe-number range. MiliSync does not interpret them as timestamps or generate replacements.

Whenever these bytes or their placement differ, the user must select **one complete source for the save envelope**. The exporter starts with that source's complete file and replaces only the selected verified transform vectors. It never independently combines root `40` from one file with root `46` from another. The other sources' envelope changes are discarded from the output, and the interface must state this explicitly. All three original snapshots remain available.

This is a conservative copying policy for unresolved data, not a validated semantic metadata merge. It still requires official-editor import and re-export testing. A successful parse cannot establish that native runtime validation will accept every such combination.

## Blocking conditions

All changes outside the supported vectors and the explicitly selected envelope block export. This includes:

- Added or deleted objects, competing new IDs, changed entity order or collection structure.
- Names, asset/prefab references, other components and unknown object/vector fields.
- Changed registry entries, terrain, scripts, graphs, variables and every root outside the supported collections and envelope.
- Decoration definitions, unsupported instance profiles, names, models, ownership, nonempty or missing field-12 metadata, additions/deletions and other structural decoration changes.
- A change in either branch to the complete parent record of a numerically edited decoration, including parent framing-only changes.
- Numeric-equivalent but byte-different transform representations, including simultaneous equal numeric edits encoded differently by the two copies.
- Parent message framing changes that cannot be reproduced by copying the changed vectors and updating their required containing lengths.
- Duplicate identities, ambiguous singular fields/components, incomplete changed transforms, nonfinite values, invalid wire data, framing, markers or versions.

Unknown bytes that do not change are retained exactly. Protobuf field order, repeated fields, tags, unknown values, and noncanonical representations are preserved. Applying a merge copies each chosen complete vector's encoded bytes and rewrites only necessary containing lengths. No broad object reserialization or guessed reference remapping occurs.

Comparison also reconstructs each changed entity or decoration collection from the ancestor and the declared vector edits, then requires byte-for-byte equality with that branch. This detects otherwise equivalent framing changes that a normalized structural comparison could conceal. Unchanged noncanonical lengths remain valid; unrelated normalization is blocked, while length updates required by an actual vector edit are admitted.

## Public core API

`src/core/index.ts` exports synchronous, desktop-independent functions:

```typescript
inspectGil(bytes): GilSummary
compareGil(base, changed): GilComparison
planMerge(base, local, incoming): MergePlan
resolveMerge(plan, resolutions): Uint8Array
```

`MergePlan.status` is `ready`, `conflicts`, or `blocked`. A blocked plan cannot be exported. `resolutions` maps each conflict ID to `base`, `local`, or `incoming`. `save-envelope` is the single envelope conflict ID. Missing choices, unknown IDs, invalid sources and accessor/inherited choices are rejected.

Entity conflicts retain `kind: 'transform'`; decoration conflicts use `kind: 'decoration-transform'` and a typed decoration target containing the child and parent context. Both branch comparisons retain `kind: 'transform'` for supported numeric edits. A decoration is not represented as an entity. The strict trial APIs are separate and not exported through the normal barrel.

Plans own copies of their inputs. Internal source state is private to the returned plan object; changing its public summary cannot alter the authorized byte operations, remove blockers or substitute files. Serialized/cloned plans must be rebuilt from their three snapshots. Resolution reparses the output and verifies selected vector bytes, unchanged object structure, complete root order, all untouched sections, and untouched vectors before returning a new byte array. The desktop layer exports those bytes to a new file.

## Executed verification

The original entity implementation and independent-review fixes passed 19 focused Node tests, including an optional external native-fixture check enabled for local development. The tests cover independent object/vector changes, competing vector edits, identical edits, coherent envelope selection, unsupported changes, input mutation and plan tampering, malformed framing, duplicate IDs, hostile field/group counts, noncanonical opaque bytes, 64-bit values, equal numeric edits with differing encodings, and unaccounted containing-length changes. The current mixed entity/decoration checks and complete-suite result are recorded in [validation.md](validation.md).

The tracked fixtures under `tests/fixtures/` are **artificial native-format test data** generated by `gil-fixtures.ts`. Their hashes are in `manifest.json`. They contain no native save content and are not intended for official-editor import.

The optional check uses retained owner-provided native exports without adding them to this public repository:

```bash
MILISYNC_NATIVE_FIXTURE_DIRECTORY=/path/to/native/fixtures node --test tests/merge-core.test.ts
```

It reads the base torch export, independent position/rotation/scale edits and a two-torch export. The base is 22,805 bytes with SHA-256 `8199179cfd103708b0acc3cceede02b470bc1610473cea9c484d941d849b5489`. All five round-trip byte-for-byte. The native move and rotation branches produce two supported changes, one envelope choice and no blockers. The locally merged result retains both requested native vectors and every non-entity section from the selected envelope source exactly. The added-torch branch is correctly blocked.

**Completed native gate:** the owner imported the controlled MiliSync torch position-and-rotation merge, confirmed its appearance, and supplied a re-export. All twelve entity records and the complete entity collection were preserved exactly. The editor rewrote opaque roots 1, 2, 6, 29, 40 and 46; those unsupported changes remain blocked. See [the retained MiliSync-specific evidence](native-editor-validation.md). Do not repeat this completed trial as though it were still outstanding.

**Still unverified:** full-game native import of a combined edit, broader gameplay behavior, other editor versions, repeated collaboration rounds, native hot reload and concurrent changes to an open native editor. The [complete private-corpus regression](private-corpus-audit.md) exercises the production core locally and preserves its inputs; it does not close those native-runtime gates.

## Desktop structural candidate

The preceding sections describe the original transform/decoration API, which remains unchanged. On the separate unified desktop feature branch, the review calls the [desktop adapter](unified-desktop-merge.md) for supported structural identity changes. The adapter composes the strict structural trials and preserves their guards, validates exact complete branch reconstruction, exposes whole-object conflicts, and admits only the observed extended metadata envelope shape with explicit source selection. Unsupported profiles or changed opaque bytes remain blocked. This is source integration with local core validation, not a release or general metadata merge.
