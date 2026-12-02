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
- The isolated decoration-transform trial passed its controlled native import/displayed-transform and re-export check; see `docs/decoration-transform-trial.md` and `validation/native-editor/decoration-merge-reexport.json`. Both decoration records, all six vectors, owner collections and the registry remained exact. The screenshot verifies inspector values, not a whole-scene review. Native rewrites of roots 1, 2 and 29 remain normal-core blockers; roots 40/46 retain the explicit envelope choice, and the isolated trial rejects all five rewrites. Keep its explicit APIs separate from normal merge admission until the desktop integration is implemented and validated; do not repeat this completed native case.
- Sharing package hashes establish integrity and an exact match for the declared base in local history. They do not prove edit ancestry or sender identity. Keep those claims distinct in code and product copy.
- Export only after conflict resolution and validation. Keep the common ancestor, local copy and incoming copy available for recovery.

## Verification

Run the merge and storage tests, TypeScript checks, production frontend build, and applicable native checks before pushing. Inspect the actual application layout at desktop and compact widths. Clearly record tests that require Windows or the official editor and have not been run.
