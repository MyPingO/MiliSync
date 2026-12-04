# Game copy plus object transforms — 0.4.0 preview

This mode supports a useful division of work: one creator changes gameplay, interface or scripts while another changes the transforms of existing placed objects. MiliSync retains the first creator's complete project and transfers only independently verified object transforms from the other copy. It does not merge individual graph, Lua, UI or environment records.

In **Merge copies**, choose **Game copy + object transforms**. The ordinary **Scene changes** mode stays the default and retains its existing admission rules. The new mode is visibly marked **Preview** because a new full-game import and gameplay check in Miliastra remain pending.

## User-visible behavior

1. Select the exact shared starting version and both edited copies.
2. Choose the game-copy mode and compare.
3. Review **Game changes kept together**, which identifies the complete source, the types of retained changes and the transform contribution from the other copy.
4. Resolve competing position, rotation or scale vectors explicitly. A choice keeps one complete vector; individual axes are not averaged.
5. Export a new GIL. All three original snapshots remain available in History.

The source is determined from checked content: precisely one branch must be eligible as the transform-only contribution. There is no arbitrary switch that discards a second branch's gameplay work. If both copies contain distinct broader edits, export is blocked. Byte-identical broader copies can be retained once; if the other branch is unchanged, the complete edited source can be copied exactly without inventing a merge.

## Admission and preservation

| Situation | Result |
| --- | --- |
| Existing scene planner already admits the inputs | Use that original planner and resolver |
| One copy changes Lua/UI/graphs/other project data; the other contains eligible object transforms | Retain the complete broader copy and transfer checked transforms |
| Both broader copies are byte-identical | Preserve that file exactly |
| One broader copy plus an unchanged branch | Preserve the edited file exactly |
| Both copies contain distinct broader changes | Block export; retain both originals |
| The transferred object disappears, changes model/name/component/reference data, or changes unsupported framing in the retained copy | Block export |
| Prefab definitions or decoration collections also change in the retained copy | Block a transform transfer |
| A transferred object's known registry membership changes | Block export |
| The contributing branch adds/deletes objects, edits decorations, or changes unsupported sections | Block this mode; the separate ordinary scene mode may support its narrower structural cases |
| A vector is edited differently in both copies | Require an explicit complete-vector choice |

The contribution must reconstruct exactly through the original transform planner. Its only permitted ancillary save metadata is the already supported roots 40/46 envelope. Changes to roots 1/2, root 29, unexplained registry data or other native rewrites are not newly ignored. In particular, a native scene export that changes those fields can still be rejected; the observed structural 1/2/40/46 exception is not generalized to this mode.

The retained project may contain broader changes because its file remains a coherent source. No independent selection of opaque root sections occurs. The final output keeps its header/footer metadata, all unrelated root occurrences, entity order, all unrelated entity records and every nonselected transform vector. Only selected vector bytes and the required enclosing lengths can differ. Registry changes in the retained project are permitted only when every transferred target still has its exact verified membership and group.

`planProjectMerge` and `resolveProjectMerge` are separate APIs. They retain private state in weak collections. Mutating the displayed plan, cloning it, adding an unknown choice, supplying accessor-backed choices, or removing displayed blockers cannot authorize an export. The contribution is projected onto the retained project's context and verified by the existing vector planner; the result is reparsed and checked again against the retained source.

The additional path accepts at most 64 MiB across all three input files and at most 4,096 transferred transform vectors. Existing ordinary-planner bounds remain unchanged. Unsupported profiles and incomplete context stay visible as blockers; there is no normalization or numeric-ID search-and-replace.

## Local execution on the complete save

The [corpus harness](../scripts/verify-project-corpus.ts) uses the retained 21,832,332-byte save. It appends one harmless Lua comment in memory and creates an independent existing-object position edit. These are constructed test branches; they are not evidence of independent native editing or gameplay compatibility.

The actual production API:

- retained the complete modified script section and all other project data;
- transferred the expected object vector;
- matched a separately constructed expected output byte for byte;
- preserved all 41 unrelated root sections and all 530 unrelated entity records;
- required an explicit choice for competing vectors;
- refused two distinct broader edits and their attempted export;
- left the original input bytes and source file unchanged.

The sanitized [corpus receipt](../validation/project-preservation/corpus-2026-12-04.json) binds exact source hashes and records time and process-memory measurements. Measurements include retained fixtures and independent expected-output copies; they are not the memory cost of the installed app. No modified private game is published.

Run the checks against an existing private file:

```powershell
node scripts/verify-project-corpus.ts "C:\private\game.gil" preservation
node scripts/verify-project-corpus.ts "C:\private\game.gil" conflict
node scripts/verify-project-corpus.ts "C:\private\game.gil" both-projects
```

The harness emits aggregate counts and hashes, never script text, object names, identities or output GIL files. Test-only constructed sources remain distinct from future official-editor evidence.

## Desktop responsiveness and remaining gates

Comparison and export run in a dedicated worker. Its private plan stays in that worker; the UI receives only the review data and returns explicit conflict choices. Selecting different inputs, changing modes, comparing again or closing the merge view terminates the previous worker and releases its plan. Worker failures invalidate that session; a new comparison is required. Project inspection uses a separate short-lived worker.

The candidate has local Node, browser and byte-preservation checks. Windows installation/runtime and a new full-game native import, re-export and gameplay check remain separate gates. Completed native scene trials should not be repeated. Concurrent independent gameplay edits, live synchronization, accounts and shared online workspaces remain future work.
