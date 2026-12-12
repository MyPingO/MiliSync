# Find saved untouched imports

Independent imports still compares a common baseline, two actual untouched first exports, and two edited saves. No new data schema or inferred control is introduced.

1. Import the shared GIL into Miliastra and immediately export the untouched copy. Save that control in your MiliSync project History once, using the import control button or the existing raw GIL import.
2. Edit that same Miliastra project. Capture or import later saves into MiliSync as usual. Select the shared starting version, My copy, and Teammate copy.
3. Choose Independent imports and click **Find saved controls**. A unique compatible saved snapshot is selected for each contributor. If multiple distinct compatible snapshots exist, no one is chosen automatically. If the same unique candidate matches both creators, select their actual exports manually.
4. Confirm that each control came from its respective untouched import before comparing. The same complete five-input verification and conflict review still run.

The search uses exact saved project ID/title fields and the complete baseline root layout. Only the already observed native metadata and descriptor-only drift profile is recognized in this read-only suggestion path. Generated registry replacements are deliberately not recognized automatically; their genuine controls can still be chosen manually and are subject to the existing full validation. Missing project IDs, different titles, changed game content and unknown import differences cannot produce a suggestion. Matching bytes do not prove the actual chronological history.

Selected baseline and edited snapshots are excluded, as are byte-identical duplicates of them. Other identical snapshots share one candidate. Search is capped at 32 distinct candidate snapshots and 512 MiB of cumulative candidate bytes, with the existing 64 MiB per-file/per-contributor projection limit and a 128 MiB selected-input limit. An over-budget history returns no partial recommendations. A read failure or damaged root layout stops the search. Manual selectors remain available.

A separate worker retains owned copies of the selected files and checks one candidate at a time; input changes or leaving the merge view cancel the search. Previous comparisons and confirmations are cleared before searching or changing inputs. Neither searching nor selecting changes any GIL, creates a history entry or sends a file to a teammate.

The version-one .milisync package continues to carry a base and one edited revision. The version-two contributor package candidate can instead carry the baseline, actual untouched import and edited revision in one file. The sharing dialog and merge selectors are connected to this format in source. See [change packages](change-packages.md); full native and browser qualification is pending.

See the [native and isolated test receipt](../validation/project-preservation/control-discovery-2026-12-11.json). The two new browser tests and integrated Conquest corpus assertion are included for the next consolidated validation. This checkpoint is not a full browser or Windows qualification.
