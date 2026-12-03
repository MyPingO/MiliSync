# Ordinary standalone-addition integration candidate

**Candidate only.** The tested developer trial is unchanged. This branch contains ordinary workflow integration source and prepared regression coverage. It must pass the full repository checks before promotion to `develop`.

## Scope

New, disjoint minimal-static objects can use the existing merge workflow when their models have eligible ancestor templates, their memberships match the exact existing registry groups, and both branches satisfy the complete strict addition trial. The ordinary plan reports additions separately from transform changes; the review shows each name, object ID, model ID and source. Existing source-choice controls apply to the opaque roots 40/46 envelope.

No existing record edits, new model introduction, decoration additions, component or prefab changes, deletion, duplicate ID deduplication, or identity remapping are admitted. A rejected strict plan retains its diagnostics in ordinary review. No blocker is suppressed. A private WeakMap owns the strict plan; export delegates to the existing strict writer and its actual-output checks. The transform-only path skips the addition trial.

The accepted native file and returned GIL were rechecked independently: both are 27,982 bytes, both object and registry roots are identical, and only three bytes in root 40 differ. No new native import is required for that exact case. This is not a general compatibility guarantee.

## Validation status and resume

The [candidate receipt](../validation/standalone-addition-integration/candidate-2026-12-02.json) records 13 passing isolated adapter checks with mocked dependencies and an adapter-only TypeScript 5.8.3 check against reconstructed declarations. Neither is an execution of the production binary merger or locked repository build. The local clone failed because GitHub DNS resolution was unavailable; the connected GitHub API could retain source, but not provide a build environment.

A subsequent [focused binary replay](../validation/standalone-addition-integration/focused-binary-replay-2026-12-02.json) executed the pinned repository addition and ordinary object merge logic and passed all 22 checks. The ordinary writer produced the exact 27,982-byte accepted GIL, and both entity and registry collections matched the retained native return. All three metadata choices matched the strict writer, and same-ID additions, deletion, unsupported new models and mixed existing-record edits were rejected. The unchanged object-transform workflow also passed a two-vector merge. This was isolated V8 execution with a custom TypeScript type-erasure loader and UTF-8/clone compatibility helpers, not the locked Node/TypeScript suite. The decoration locator was guarded and never called; broader decoration and resource-index execution was not covered. The full repository validation gate remains open.

Before promotion, retrieve the [private trial folder](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/develop/generated/milisync/standalone-addition-2026-12-02), including reference-inputs and native-return, outside the public checkout. Set `MILISYNC_STANDALONE_ADDITION_DIRECTORY` to that folder. Also configure the retained torch and decoration native fixture environment variables described in [validation.md](validation.md). Run `npm ci`, `npm test`, `npm run build`, `npm run test:storage`, and the prepared browser suite. Exercise the updated standalone harness on the retained small native baseline and the explicitly seed-augmented complete save; compare the ordinary output with the strict trial output. Inspect desktop and compact layouts. The previous native acceptance is retained; no duplicate owner upload is necessary.

Keep this candidate isolated until the applicable checks pass. Do not release an installer or claim Windows acceptance based on source or mock checks alone. Preserve the existing branch history and do not modify main.
