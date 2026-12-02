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

### Executed production-core checkpoint — December 2, 2026

The TypeScript harness has now run successfully on the complete 21,832,332-byte save and all nine distinct GIA exports using Node.js 24.22.3 on Linux. The production parser found 531 entities across 42 root sections, with 519 entities in the supported placed-object transform namespace. The GIA files contain 190 primary and 23,148 secondary resource records in total.

The actual `planMerge` and `resolveMerge` implementation combined independent position and rotation edits, retained all 41 unrelated root spans and all 530 unrelated entity records byte-for-byte, detected a competing position edit, refused an unresolved conflict, and blocked an opaque-root edit. The original in-memory source and file remained unchanged. Every GIA container round-tripped exactly and every declared record had the basic descriptor required by this harness. This is a production-core regression pass; it does not enable GIA resource merging or prove complete dependency closure.

The first run exposed avoidable allocation: each parsed source retained both the container's owned file bytes and a second complete round-trip copy. The parser now retains a view of the already-owned container buffer after the same round-trip validation. Caller input remains independently owned, including nonzero-offset input views. A new regression checks that later caller mutations cannot affect parsed source bytes or exports. No merge admission or preservation rules changed.

Across single local runs of the same full regression, peak resident memory decreased from 991,224 KiB to 742,756 KiB, approximately 25%. Wall time was 6.42 seconds before and 6.77 seconds after; no speed improvement is claimed. These process measurements include several simultaneously retained merge plans and are not the memory cost of one comparison or a Windows/WebView guarantee. Further large-project work should reduce retained plans and measure the actual desktop workflow.

The sanitized [validation receipt](../validation/private-corpus/production-core-2026-12-02.json) records file hashes, exact source-file hashes, aggregate counts, executed checks and measurement methods. The Node test run also passed 38 tests with the five retained native torch fixtures enabled; one optional official-editor re-export-pair test was skipped because those two paths were not provided to that run. A new full-game native import, gameplay check, Windows launch and desktop UI measurement remain untested.

## Implications for the merge engine

The subsequent [production resource index](resource-index.md) retains all 30,530 root-27 entries but decodes only the 24,934 field-2 decorations supported by retained source evidence. The remaining 5,596 field-1 entries stay opaque. Earlier structural integer matches do not establish complete identity or ownership semantics; the production index therefore leaves all 52,688 full-save decoration membership/parent relationships unresolved. This does not diagnose corruption. All nine GIA packages have zero index diagnostics for their supported descriptor and ownership paths, while internal graph, UI, Lua and other unknown references remain outside coverage. See the [aggregate receipt](../validation/resource-index-corpus.json).

- Treat top-level entities, decorations, prefab definitions, graphs, UI, environment and other save sections as separate resource categories with typed identity namespaces.
- Preserve every untouched opaque root. The size of one project is small enough for the existing 64 MiB save cap, but memory and IPC measurements are still needed for a three-file comparison.
- A GIA import can remap parent and decoration identifiers. Do not infer sameness or deletions from raw ID equality alone, and do not blindly rewrite every occurrence of a number.
- Map replacement needs explicit parent-to-decoration ownership and dependency checks; unrelated lighting, SFX, collision and gameplay references must not disappear.
- Test native no-change re-exports, independently edited copies from an identical baseline, competing creation identities, dependency-preserving deletion, and an official-editor re-export of merged copies before enabling broader merge categories.

The updater candidate is developed separately on `feature/signed-updater`. This corpus audit does not establish updater readiness, release signing or Windows runtime acceptance; those checks have their own receipts and release gates.
