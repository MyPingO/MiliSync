# Complete Lua source choices

Independent imports now has an opt-in source conflict decision for an existing simple Lua script when both contributors change its source differently. The existing control verification still proves each individual script edit against the common baseline. Other independent modes retain their existing rules.

Each conflict shows the script name, filename, identity and byte lengths, with complete saved source text available on demand. The choices are shared starting version, my copy and teammate copy. No source lines are automatically combined; scripts are not executed by MiliSync. Other supported changes and other script edits remain independent. Identical concurrent source records deduplicate without a conflict.

The adapter does not admit script creation, deletion, rename, declarations, changed metadata or unverified complex script records. It retains the chosen complete raw record, collection metadata, source encoding and record order. All decisions use private owned record bytes. Public review mutation, missing or unrecognized choices, inherited properties, accessors and forged plans cannot authorize export. The existing exact-source reconstruction checks are unchanged. Conflict review is bounded to 512 KiB per source and 4 MiB of aggregate source text bytes; larger conflicts remain blocked rather than hiding parts of a source.

## Executed isolated evidence

The actual published core and its wire/container dependencies were exercised locally with Node 22.16.0's type-stripping runtime and TypeScript 5.8.3 strict checking. The eleven focused tests passed. The original pinned application requires Node 24+ for its complete locked build; that build and browser suite were not available in this session.

The supplemental corpus command is:

```sh
node scripts/verify-lua-conflict-corpus.ts "<existing-eight-file-corpus>"
```

It verified the exact eight retained originals before and after. All thirteen eligible simple scripts were given distinct constructed source-only changes, including the largest 397,967-byte script. The three all-source choices and mixed individual choices match independent direct wire replacements, including reversed contributor order. All unrelated roots remain exact. The constructed output is 21,833,814 bytes with SHA-256 `3cc7cd0380b1547bfd2b9a2b8edba1451ea741d158902cad714b7a1669df8f7b`. No new GIL file is written. No native runtime or complete controlled-planner acceptance is implied by this root-level check.

The integrated source adds a complete-script choice to the controlled project planner and browser review, including coexistence with gameplay, scene, graph and UI property decisions. The 81 mixed choices and new browser regression are prepared, not executed. Before delivery, run the complete locked application build, core and browser suite, all four existing corpus checks, and a full controlled-planner Lua-conflict corpus replay. The previous accepted source and Windows observation remain separately pinned. No release or installer has been created.
