# Complete Lua source choices

Independent imports now has an opt-in source conflict decision for an existing simple Lua script when both contributors change its source differently. The existing control verification still proves each individual script edit against the common baseline. Other independent modes retain their existing rules.

Each conflict shows the script name, filename, identity and byte lengths, with complete saved source text available on demand. The choices are shared starting version, my copy and teammate copy. Separate line edits can now combine through the bounded [automatic source text profile](lua-text-merging.md); overlapping or ambiguous edits retain these complete-source choices. Scripts are not executed by MiliSync. Other supported changes and other script edits remain independent. Identical concurrent source records deduplicate without a conflict.

The adapter does not admit script creation, deletion, rename, declarations, changed metadata or unverified complex script records. It retains the chosen complete raw record, collection metadata, source encoding and record order. All decisions use private owned record bytes. Public review mutation, missing or unrecognized choices, inherited properties, accessors and forged plans cannot authorize export. The existing exact-source reconstruction checks are unchanged. Conflict review is bounded to 512 KiB per source and 4 MiB of aggregate source text bytes; larger conflicts remain blocked rather than hiding parts of a source.

## Original isolated evidence

The actual published core and its wire/container dependencies were exercised locally with Node 22.16.0's type-stripping runtime and TypeScript 5.8.3 strict checking. The eleven focused tests passed. The original pinned application requires Node 24+ for its complete locked build; that build and browser suite were not available in this session.

The supplemental corpus command is:

```sh
node scripts/verify-lua-conflict-corpus.ts "<existing-eight-file-corpus>"
```

It verified the exact eight retained originals before and after. All thirteen eligible simple scripts were given distinct constructed source-only changes, including the largest 397,967-byte script. The three all-source choices and mixed individual choices match independent direct wire replacements, including reversed contributor order. All unrelated roots remain exact. The constructed output is 21,833,814 bytes with SHA-256 `3cc7cd0380b1547bfd2b9a2b8edba1451ea741d158902cad714b7a1669df8f7b`. No new GIL file is written. No native runtime or complete controlled-planner acceptance is implied by this root-level check.

## Integrated verification

The Node 24 locked application environment subsequently exercised the 81 mixed choices across Lua, gameplay, graph position and UI properties. The complete core suite and production build passed on the previously saved integration source. Browser coverage also checks that the source text stays inert and that script and gameplay conflicts both require decisions before export.

The retained verifier now exercises the full controlled planner for all thirteen eligible scripts, in both contributor orders, with the previously accepted three gameplay edits and scene movement. All-source and mixed complete choices match direct independent wire replacements. The full-pipeline constructed output is 21,833,788 bytes with SHA-256 `e0fe21259ff56e9ae137978b154a3a8f63edbc8b1337eb7535d9dc2339d13278`. The original root-only result remains separately pinned.

The same verifier also checks an automatic thirteen-script combination separately. Both earlier conflict scenarios and output hashes remain unchanged. The new scenario and its exact output receipt are described in [automatic Lua source text merging](lua-text-merging.md).

The full-planner verifier is included in `validate:gameplay` and `validate:windows`. Read [current validation](validation.md) for the exact tested source and final combined results. The previous accepted Windows source and later development-launch observation remain separately pinned. Native script runtime acceptance, a current installer and signed in-place upgrade remain open.
