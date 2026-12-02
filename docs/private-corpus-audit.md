# Private full-game corpus: first structural audit

December 1, 2026. The owner supplied a current complete game and nine related GIA exports. All originals remain private. No source file, decoded game content, object name, object ID, or modified native project is tracked here.

## Independently executed binary audit

A read-only Python wire scanner inspected the supplied binary files, verified their GIL/GIA version-1 container framing and length fields, and parsed the relevant entity/resource records. This was not a run of the desktop program or its TypeScript merge engine.

| Corpus characteristic | Observation |
| --- | ---: |
| Complete save bytes | 21,832,332 |
| Root sections | 42 |
| Top-level entity records | 531 |
| Complete finite position/rotation/scale records | 531 |
| Records in the existing writable placed-object identity namespace | 519 |
| Duplicate top-level entity identities | 0 |
| Root-27 child records | 30,530 |
| Duplicate root-27 record identities | 0 |
| Original map primary entity records | 108 |
| Original map secondary decoration records | 10,621 |
| Revised map primary entity records | 12 |
| Revised map secondary decoration records | 10,680 |

The original map export includes lighting, sound, effects and invisible boundary walls. The revised export includes the replacement geometry; it is not a replacement for all systems in the original map.

All twelve revised map primary records had unique same-name counterparts in the complete save, with identical asset IDs and transforms. None retained the original GIA entity identity. The ordered decoration lists in the corresponding parent records contained 10,680 references on each side. All references resolved in the respective resource registries. Corresponding decoration records had the same asset IDs in all 10,680 slots, and none of those corresponding decoration identities were identical. This strongly supports import remapping; it does not establish globally safe matching by name, transform, ordering, or asset ID.

The other map samples contain separate environment and graph records and include cross-category package dependencies. In particular, one gameplay-object package includes two graph resource records, and one map package includes a graph and an additional resource record alongside decorations. Every explicitly declared descriptor reference resolved within its own supplied GIA package. This does not prove closure of every possible internal reference.

An independent controlled Python binary rewrite used two isolated transform edits on a map parent from the full game and combined them in memory. All 41 untouched root sections and all 530 other entity records were byte-identical; both expected vectors survived, and the input file was unchanged. No output was imported into the native editor. No modified game was written to disk or published.

## Production-core regression entry point

The optional read-only script scripts/verify-private-corpus.ts accepts an owner-provided complete GIL and optional GIA paths. It checks actual production parsing, fingerprinting, round trips, three-way merging of independent transform edits, same-vector conflict detection, opaque-root blocking, and preservation of untouched sections/entities. It also validates container framing and basic descriptors of provided GIA resources. The script emits counts only, does not write project files, and does not pretend to merge the GIA resources.

Run from the repository with Node 24 or later:

```powershell
node scripts/verify-private-corpus.ts "C:\private\game.gil" "C:\private\map.gia"
```

The production-core script is staged for execution on a build machine with the repository available. The current isolated audit environment had no GitHub network access or complete local source checkout, so the independent Python results must not be described as a pass of this TypeScript harness. The previously published desktop implementation is unchanged.

## Implications for the merge engine

- Treat top-level entities, decorations, prefab definitions, graphs, UI, environment and other save sections as separate resource categories with typed identity namespaces.
- Preserve every untouched opaque root. The size of one project is small enough for the existing 64 MiB save cap, but memory and IPC measurements are still needed for a three-file comparison.
- A GIA import can remap parent and decoration identifiers. Do not infer sameness or deletions from raw ID equality alone, and do not blindly rewrite every occurrence of a number.
- Map replacement needs explicit parent-to-decoration ownership and dependency checks; unrelated lighting, SFX, collision and gameplay references must not disappear.
- Test native no-change re-exports, independently edited copies from an identical baseline, competing creation identities, dependency-preserving deletion, and an official-editor re-export of merged copies before enabling broader merge categories.

The updater candidate remains separate and unbuilt. This audit does not resolve its dependency-lock, signing-key, and Windows-runtime gates.
