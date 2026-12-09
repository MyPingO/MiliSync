# Controlled graph merging and changed-resource review

This candidate extends **Independent imports** on `feature/independent-lua-source-merge`. It starts from the owner-validated primitive gameplay checkpoint recorded in [the December 8 receipt](../validation/project-preservation/expanded-gameplay-owner-validation-2026-12-08.json). Source validation is distinct from native editor acceptance and from an installed application update.

## Complete existing graphs

The current pipeline first extracts supported scalar/structured gameplay values and [existing-node presentation properties](graph-presentation-merging.md). Remaining changes promote their existing graph to a complete selectable unit in both contributors. This section describes that whole-graph fallback. Supported edits to different graphs combine with existing-object transforms, simple existing Lua sources, complete linked custom-variable groups and [UI layout properties](ui-property-merging.md). Identical concurrent graph edits appear once. Competing edits to a promoted graph require an explicit shared, local or incoming choice.

The bounded profile admits:

- Existing node layout and annotation changes while preserving other native bytes.
- Supported numeric and Boolean input values and primitive graph-variable defaults, with declarations unchanged.
- Ordinary server flow/data connection changes only when endpoints exist and their ports, directions and primitive data types are established by the unchanged node or its existing template.
- Node duplication and deletion only within the stricter ordinary-server profile. Every node must use verified basic built-in templates and primitive ports. An added node must match an existing template in the same graph. A removed node cannot leave a known connection or interface mapping dangling. Unknown metadata, dependencies, dynamic or reference-bearing pins, complex variables and entry-slot indexes block structural changes.

Graph identities, names and collection order stay unchanged. The selected graph in the untouched control must match the shared baseline exactly. No entire graph is created or deleted. New node types, variable declarations, interfaces and external references are not inferred. This does not establish complete dependency closure or runtime compatibility for arbitrary graph operations.

The review shows each graph's name and full typed identity, the node and connection counts in each version, and changed node/connection/value/annotation counts. Every conflict must be decided before export. Changing a source or control invalidates the previous review and all choices.

## Independent values and presentation alongside whole graphs

The planner first extracts supported gameplay-value edits and existing-node positions/annotations from both contributors. If graph differences remain, their complete typed identities determine which graphs switch to whole-graph handling in both contributors. Values and presentation in other graphs keep their independent adapters, including unchanged opaque dependency data. Linked custom-variable groups keep their own atomic choices.

Only standalone values and presentation outside the affected graph set are reversed before complete graph extraction. Values and presentation inside a selected graph stay with that graph. Consequently, a structural edit competing with a primitive edit in the same graph produces one complete graph decision, while unrelated graph properties retain separate choices. The strict whole-graph profile has not been broadened for structured values: combining a structural edit and a newly supported vector/list in the same graph can still be refused.

## Byte validation and private plans

`graph-structure-edits.ts` retains original tags, field order, unknown unchanged data and container framing. It copies complete selected graph records and rewrites only their enclosing lengths. Removing recognized graph edits must reconstruct the control graph, and reapplying them must reproduce the contributor bytes exactly. Export re-extracts the selected edits and reverses them to prove that unrelated output bytes match the resolved ordinary merge.

`graph-structure-plan.ts` owns cloned source decisions in private state. Displayed summaries cannot redirect export. Choices must be plain own data properties containing `base`, `local` or `incoming`. Missing choices, unknown graph identities, nonconflict overrides, accessors, inherited properties and foreign plans are rejected. The controlled resolver composes ordinary decisions, standalone gameplay decisions and complete graph decisions through their respective private plans.

The unchanged-root fast path avoids interpreting opaque graphs for unrelated source changes. Strict structural admission uses indexed template fingerprints. Gameplay inspection precomputes name/index multiplicities and owner reference groups without changing duplicate/ambiguous record handling.

Bounds include 64 MiB per graph input file, 4,096 graph records, 256 changed graphs, 20,000 inspected nodes, 100,000 connections and 1,000,000 parsed fields per comparison. Budget failures remain blockers. Existing controlled-input and gameplay limits also apply. The [pinned primary schema provenance](project-content.md#format-provenance) corroborates field paths; no external decoder or private source data is copied into the repository.

## Changed-resource reports

The background worker can attach read-only details to a blocked plan or failed comparison. Independent imports compares each edited copy with its own untouched control. Other modes compare both copies with the shared starting version.

The inspector recognizes separate identity domains for prefab definitions, placed objects, verified additional-scene records, interface controls and typed graphs. It reports changed root sections, uniquely attributable record changes and opaque component groups. Duplicate identities remain ambiguous. Unreadable identities or repeated roots withhold speculative matching within that domain. Scripts remain inert.

Reports disclose retained and omitted detail counts: at most 100 resources, 100 sections, 50 diagnostics, 64 changed field numbers per record and 20 component groups per record. Hard limits include 64 MiB per file, 2,000,000 parsed fields and 100,000 records. Counts describe observed changes only. Every report explicitly states partial identity coverage, no complete dependency closure and no merge permission. A report cannot enable export.

## Browser acceptance

`npm run test:browser` builds the frontend and starts `scripts/test-browser.ts`. The runner serves an immutable in-memory snapshot of `dist` on an ephemeral loopback port. It checks a random per-run token and the SHA-256 build fingerprint before starting Playwright; global setup repeats that check. The installed local Playwright CLI receives focused test arguments and returns its actual exit code.

The runner closes only its own server. It does not reuse, stop or bypass the lock of a Vite preview on port 1420. A regression keeps an unrelated listener on that port alive through the run. Missing builds, symbolic links, path traversal, mutation of the on-disk build after capture, ownership mismatches, child failure and interruption are covered by focused tests.

Set `MILISYNC_CHROMIUM_PATH` to an installed Chromium-compatible executable when required. Direct Playwright invocation without the runner's identity gives instructions to use the wrapper. A server startup check alone is not browser acceptance.

## Conquest validation and remaining gates

The existing command uses the same eight original files:

```sh
npm run validate:gameplay -- "<corpus-directory>"
```

It runs six gates: core regression, production build, original controlled Conquest replay, expanded gameplay Conquest replay, graph Conquest replay and browser acceptance. The consolidated report is saved under `local-evidence/gameplay-desktop-*/summary.json`. Original file lengths and SHA-256 fingerprints are verified before and after; source integrity is checked too.

On Windows, `npm run validate:windows -- "<corpus-directory>"` uses those same eight files and adds locked Rust storage/verifier tests, update/release-tooling checks and Windows desktop compilation. It selects an installed Edge browser and records all eleven gates in one summary, including failures. See the [one-run Windows guide](windows-build.md#validate-the-current-source-in-one-run). A Windows execution result is still required for the current source; the command does not build, publish or install an update.

The graph verifier admits 149 constructed layout edits across 167 native graph records: 75 edits in one contributor and 74 in the other. Seventeen layout probes are refused and one graph lacks an eligible coordinate. It retains all three previously accepted gameplay edits, including the custom value's three linked records, plus the scene and Lua edits. Both contributor orders and all three whole-graph conflict choices must match independently assembled wire replacements. The rebuilt stress fingerprint is `d7bd212f91dab5d97684a44400893c99ed1985e26f6d58de02d09a2f9a78a654`; this construction differs from the lost unpushed iteration and requires its own receipt.

**None of the native Conquest graphs qualifies for node duplication under this profile.** Node addition, deletion and connection-change acceptance tests therefore use synthetic fixtures. The corpus stress output is constructed in memory; no GIL candidate is written, and no new native import or gameplay acceptance is implied. Existing exact native-accepted scene and primitive outputs remain regression checks and do not need repeated owner trials.

Windows compilation/runtime, the new native graph acceptance and signed-upgrade checks remain separate delivery gates. Application delivery should use the existing signed updater after those gates; a corpus archive is not an application update. The original unpushed commits were removed by workspace maintenance. This rebuilt source is validated and recorded under replacement commits, without transferring the lost commits' test claims to it.
