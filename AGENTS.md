# MiliSync development

Build a Windows-first desktop companion for Miliastra Wonderland, with simple project history and reviewed collaboration. Use Tauri 2, React and TypeScript. The merge core must remain independent of the desktop shell.

## Workflow

- Work on `develop`. Do not push to `main` unless the owner explicitly requests it.
- Do not add or run GitHub Actions as part of this milestone. Use local validation and document Windows checks separately.
- Preserve existing user files. Capture immutable snapshots and export results to a new file. Never overwrite the native editor's active save.
- Keep project content local unless the user explicitly chooses a future sharing feature. No telemetry, account or cloud dependency in the first milestone.
- Use descriptive English names in code. Do not add fake controls, fake project activity, or invented collaborators to the normal application.

## GIL correctness

- Reuse evidence-backed binary parsing and retain unknown bytes, original field order and unmodified container metadata.
- Distinguish local byte validation from successful import into the native editor.
- Gate semantic merge support by verified field and identity rules. Unsupported changes must remain visible and must block unsafe export; never silently discard them.
- Keep source provenance and hashes for any copied format modules and fixtures. Never copy whole private projects, assets or secrets into this public repository.
- The owner-provided private corpus is retained on GitHub. Read `docs/private-reference-corpus.md` before requesting another copy of the game/reference files; retrieve and verify them through authorized private-repository access, outside this public checkout.
- The controlled torch import/re-export preserved the entire entity collection; its receipt is in `validation/native-editor`. The editor also changed opaque roots 1, 2, 6, 29, 40 and 46. Do not whitelist those rewrites or generalize the single successful trial.
- The controlled decoration-transform trial passed its native import/displayed-transform and re-export check; see `docs/decoration-transform-trial.md` and `validation/native-editor/decoration-merge-reexport.json`. Both decoration records, all six vectors, owner collections and the registry remained exact. The screenshot verifies inspector values, not a whole-scene review. Do not repeat this completed native case.
- The normal comparison, review and export source now admits only the verified decoration subset in `docs/decoration-merging.md`. Reuse the shared collection checks; never filter trial blockers to enable normal merging. Any edited decoration requires its complete parent record to remain byte-identical to the ancestor in both branches. Verify the actual combined output, including eligibility, both collections, vector encodings, order, framing and the selected envelope. Unchanged root-27 bytes must preserve the object-only fast path. The explicit trial API retains its stricter non-27 restrictions and private plan state.
- Native rewrites of roots 1, 2 and 29 remain normal-core blockers; roots 40/46 retain the explicit envelope choice, and the strict trial rejects all five rewrites. The current integration has separate browser and Windows validation gates recorded in `docs/validation.md`; source availability does not establish a validated installer.
- The structural planner in `src/core/object-structure.ts` is read-only. Keep creation, deletion and identity remapping disabled until an operation profile establishes every required reference and registry rewrite. Distinguish resolved references from unresolved typed candidates; matching numbers across namespaces are not identity equivalence. Counts of retained conflict/dependency details must disclose report limits.
- The separate standalone-addition trial admits only template-bound minimal static records and exact memberships in existing registry groups. The specific combined-file native gate passed on December 2: both collections and both added models survived, with only three bytes in root 40 changed. Keep the separate API outside normal merge admission until its integration and validation are implemented. Do not repeat this completed import test. Same-ID additions remain blocked even when identical; conservative raw-varint screening is not complete dependency closure. Preserve exact branch reconstruction, private plan state, output revalidation and all limits. See `docs/standalone-addition-trial.md`.
- The native rewrite classifier reports observations, not merge permission. Root 46 is not an append-only prefix in the retained returns; root-2 naming correlation does not establish a discard rule. The attachment return also changes root 22. See `docs/native-save-rewrites.md`; never turn the observed root set into an ignore list.
- Release tooling may validate a separate trusted updater candidate without enabling its runtime in `develop`. Hash consistency alone is not installer authentication; require the offline locked cryptographic verifier, keep private signing keys outside the repository, and retain browser/Windows acceptance as separate release gates. See `docs/releases.md`.
- Sharing package hashes establish integrity and an exact match for the declared base in local history. They do not prove edit ancestry or sender identity. Keep those claims distinct in code and product copy.
- Export only after conflict resolution and validation. Keep the common ancestor, local copy and incoming copy available for recovery.

## Verification

Run the merge and storage tests, TypeScript checks, production frontend build, and applicable native checks before pushing. Inspect the actual application layout at desktop and compact widths. Clearly record tests that require Windows or the official editor and have not been run.

## Independent native acceptance gate

Both independent native merge outcomes have passed official import/re-export; see `docs/independent-native-merge-trial.md` and `validation/native-editor/independent-native-merge-reexports.json`. Do not repeat these completed tests. The local metadata envelope (roots 1/2/40/46) is accepted for these two exact controlled cases, not a general ignore list or proof of metadata union. The new kind-109 registry append is observed, not authorized as ordinary normalization. Prioritize reusable unified structural planning and ordinary desktop review/export integration, preserving exact source reconstruction, reference screens, explicit choices and unknown-byte blockers.

## Unified desktop feature branch

On `feature/unified-desktop-merge`, the desktop adapter composes the existing verified standalone structural trials and is connected to review/export. This is the scoped candidate exception to the historical structural blockers above; the original transform-only planner remains unchanged. See `docs/unified-desktop-merge.md`. Do not expand beyond supported static profiles or treat metadata/registry rewrites as harmless. Require exact original-branch reconstruction, existing templates and memberships, complete-source identity screens, explicit choices, and final output revalidation. The focused actual-source replay matched all nine real native output hashes. The full locked tests, typecheck, browser and Windows validation remain gates before merging into develop or releasing. Do not request repeat native tests for the two previously accepted exact local-envelope outputs.

## Combined desktop 0.3 candidate

On `feature/desktop-0.3-candidate` only, the validated unified desktop merger, reversible archive UI/storage, and existing signed-updater candidate are combined. Preserve archive manifests, original GILs, and shared objects. Archive/restore must stop capture until explicitly resumed. Do not permanently delete history or introduce destructive migrations. The updater must remain disabled in unsigned development builds. Do not publish or merge into develop until the new locked tests, Windows build and signed upgrade checks pass. The owner must generate and retain the signing private key locally; only the public key may be committed. Do not copy any private GIL bytes into this public repository.
