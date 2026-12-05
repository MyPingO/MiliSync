# Independent-import desktop merge mode

The experimental desktop workflow is implemented on this branch, following the native control-assisted Conquest trial recorded in validation/project-preservation/native-independent-controls-2026-12-05.json.

## Workflow

Open the common GIL as a MiliSync project. Each contributor independently imports that common file in Miliastra and exports an untouched control before making changes. They then export the edited GIL from that same project without reimporting.

In Merge, select Independent imports. Choose the shared starting revision, each edited revision, and each corresponding untouched control. The four contributor slots can import GILs directly into existing immutable project History without replacing other selections. Selecting a different revision invalidates the plan and confirmation. Explicitly confirm the controls before comparing. Review the projected changes and normal transform conflicts, then export a separate GIL and verify it in Miliastra.

This development build uses the existing revision store. Controls are not automatically inferred from a filename, nor are they implicitly treated as unchanged just because an import succeeded. Role assignments are temporary UI selections, not a new persisted collaboration manifest or an automatic native-editor integration.

## Safety boundaries

The five input buffers are limited to 64 MiB each and 128 MiB combined; the existing projection engine additionally limits each baseline/control/edited triplet to 64 MiB. The common baseline supplies native-generated data and unrelated records. Only verified existing-object transforms and supported simple existing Lua sources are independently merged. The controlled planner refuses the existing broader-copy preservation fallback, checks all projected Lua edit identities/contributors, and retains existing conflict resolution. No global ID renumbering or general graph/variable/UI/structural admission is enabled. Reference closure remains unverified.

## Validation

The exact controlled-inputs module and its existing projection dependencies passed strict TypeScript 5.8.3 checking locally with Node 22.16.0. Twelve isolated real-corpus checks passed: both actual projections, descriptor summaries, independent disjoint-root assembly against the exact native-tested candidate, reversed contributors, unconfirmed controls, cross-paired controls, edited file substituted for control, missing input, combined and single-file budgets, no-op projection, and source-buffer preservation. The tested inputs total 109,167,046 bytes. The independently assembled output SHA-256 is 8ec2037810135edc64a509a839f889b92384489fe8bd542456953074dea20a7d.

The isolated checks do not execute the complete desktop planner or browser. Direct checkout and dependency installation are blocked by network access in the execution environment. Nine core regression tests and two browser acceptance tests were added, not executed. Run the following gates in a complete checkout using the repository-supported Node version:

```sh
npm run check
npm run test:browser
node scripts/verify-controlled-desktop-corpus.ts "/path/to/conquest-trial-files"
```

The corpus directory must contain Conquest_Baseline.gil, Control_A.gil, Edited_A.gil, Control_B.gil, Edited_B.gil, and Conquest_Control_Assisted_Merged.gil from the prior experiment. The script does not modify the inputs; it compares the complete planner output and reversed contributor order with the pinned native-tested candidate and checks refusal of incorrect controls.

Do not ship a new desktop installer until these gates pass. The earlier native re-export proves the controlled candidate round trip, not the complete desktop integration or general gameplay behavior. No main/develop merge, release, GitHub Actions run, or Build Manager channel update is included here.
