# Unified desktop merge candidate

Status: source integration on `feature/unified-desktop-merge`. The installed application and develop/main branches have not been changed by this checkpoint.

## Workflow

The existing desktop Merge view calls `planDesktopMerge` and `resolveDesktopMerge`. The source selection, immutable history, and export-to-a-new-file workflow remain unchanged. No new service or game integration is required.

The review lists added and removed objects, distinguishes automatic operations from conflicts, displays incoming ID replacements, and presents explicit whole-object choices for delete/modify conflicts. A deletion choice is displayed as “Delete object”; a retained choice displays the complete transform. Conflicts require explicit choices before export.

## Admission boundary

The original `planMerge` and `resolveMerge` remain available for the existing transform/decoration path. The desktop adapter delegates to them when no structural identity change is detected.

For structural changes, the new planner:
- Locates the original collections, exact registry memberships and supported minimal/observed expanded standalone static profiles using the existing validators.
- Proves each entire source branch reconstructs byte-for-byte, including framing and all unrelated fields. Separates addition and retained-object/deletion projections only after that verification.
- Composes the existing strict addition, batch collision, deletion and transform planners; it does not filter away their blockers.
- Requires ancestor templates, existing registry groups, complete profile preservation, and unique supported IDs. Matching concurrent additions with ambiguous provenance remain blocked. Unsupported names, components, prefabs, reference changes, decorations alongside structural edits, and unexplained registry rewrites remain blocked.
- Screens the complete original files and final output for known identity encodings. The combined source-size limit is 64 MiB; up to 128 additions, 64 collisions, 128 deletion targets and 256 distinct screened identities are supported, subject to the inherited bounds. These are conservative raw-byte refusal checks, not proof of complete dependency closure.
- Anchors added registry memberships relative to the original group fields, even when the last original membership is removed.
- Owns validated plans privately and requires plain-object explicit choices. Public summary tampering and mutated caller input buffers cannot authorize changes.
- Reparses and verifies output records, identities, membership counts and exact bytes, container framing, root layout and selected metadata before returning bytes.

## Save metadata

For structural merges only, the additional observed native roots 1 and 2 can be included in an explicit coherent envelope choice with 40 and 46. The candidate requires the observed scalar/name wire shapes, project scalar range, bounded valid UTF-8 name, canonical pair records and exactly one prepended history pair preserving the original suffix. Known encodings of the changed project scalars are screened against the complete sources and output. If the shape or references differ, the merge is blocked. This is a conservative copying policy, not a semantic interpretation of the fields. Roots are not combined individually or silently discarded. Nonselected metadata is excluded from the result; all originals remain in History.

The controlled native editor tests accepted the local envelope for both delete/modify outcomes. Other envelope selections have been reproduced locally but have not been separately tested in the editor. The observed kind-109 registry append remains an unsupported rewrite; no blanket normalization rule is introduced. The original nonstructural transform/decoration path keeps its existing metadata admission.

## Validation

The final implementation revision `868f06a096e4cf8f0b815c349f8c79781f40b43f` passed all nine callbacks (71 assertions) from `tests/unified-standalone.test.ts` in an isolated V8 compatibility runner executing the actual pinned TypeScript sources after syntactic type erasure. Twenty modules compiled in that runner. The native regression used the exact three archived ancestor/local/incoming GILs and matched all nine independently verified output hashes. Synthetic cases include maximum simultaneous structural counts, deletion of the last ancestor registry member, opaque reference refusal, unsupported edits, and plan immutability. The ordinary object-only transform path was compared with the original API. The decoration locator was excluded from this structural replay and was not invoked.

The native inputs and previously accepted candidate/return pairs are retained in the existing private archive; see [the completed native acceptance](independent-native-merge-trial.md). No repeated native import test is needed for the two byte-identical previously accepted outputs.

A React markup regression is added to `tests/merge-view.test.ts`, but has not been executed. The full locked Node 24 test suite, full TypeScript typecheck, production frontend build, Rust storage suite, browser layout/interaction checks and Windows runtime/installer verification remain outstanding. The current environment cannot check out GitHub over DNS and has Node 22 rather than the required Node 24. No new Windows installer has been built or published. Do not merge into develop or release the candidate until the outstanding gates have been reviewed.

To reproduce on a configured checkout, run `npm ci`, `npm test`, `npm run build`, `npm run test:storage` and `npm run test:browser`. Set `MILISYNC_INDEPENDENT_NATIVE_DIRECTORY` to the private archive directory containing the exact original `MiliSync_Independent_Base.gil`, `Native_Local.gil` and `Native_Incoming.gil` to include the native hash regression. Browser and Windows acceptance remain separate from binary correctness.

See the [validation receipt](../validation/unified-desktop-merge/2026-12-03.json) for counts and scope.

## Structural browser acceptance preparation — December 3, 2026

The desktop candidate now has five additional Playwright cases in `tests/browser/structural.spec.ts`: synthetic exact keep/delete outputs, complete-source opaque-reference refusal and review invalidation, and both exact previously accepted native output fingerprints through the browser file-import/review/export flow. The synthetic tests check 1440×900 and 900×650 layouts and capture screenshots. The two native cases require `MILISYNC_INDEPENDENT_NATIVE_DIRECTORY` and verify input and output SHA-256 values. Neither this browser suite nor the production build has run in the restricted environment. The local environment's DNS lookup for GitHub/npm fails; Node 22 is installed instead of 24, and Cargo/Rust is absent. Run the pinned candidate on a configured Windows build machine before release. No new native editor trial is required for the exact already-accepted outputs. No installer has been built or published in this checkpoint.

## Windows validation round three — automated gates passed

The owner closed Firefox and reran the original Round 3 validation package, without using the low-memory resume launcher. The pinned source `243af595cad9758d61288193f2fa13db9689a5a1` passed all 21 automated gates on Windows 10 with Node 24.15.0, isolated Rust 1.100.1 and two Cargo jobs. Logs confirm 287 unit tests passed (14 skipped), nine focused unified regression tests, 16 browser tests, two separately repeated native browser cases, 32 storage tests, and seven release-tooling tests (three skipped). The desktop library test command compiled successfully but ran zero individual tests. The compiler metadata probe passed, Windows desktop check passed, NSIS installer packaging completed and final source integrity passed. The installer receipt reports 1,336,206 bytes and SHA-256 `9bbd827361e109cd9b1ed080f4fc87f27f4f22fa3fba5a716f48453180528275`. The installer itself was not included in the evidence archive, so the artifact hash has not been independently checked. The [round-three receipt](../validation/unified-desktop-merge/windows-round3-2026-12-03.json) records the results. The unsigned local test candidate has not been installed or published. Next: verify the local artifact hash, install/launch, exercise the actual desktop history, review and export flow, and confirm persistence after restart. No repeated native-editor test or compilation is required for the already accepted exact merge bytes. Develop and main remain unchanged; signed updater acceptance is separate.

## Installed Windows merge acceptance — December 3, 2026

The owner installed the local candidate built from `243af595cad9758d61288193f2fa13db9689a5a1`, opened a test project and a disposable working copy, and supplied screenshots of initial capture, automatic capture, history, and structural merge review. The displayed initial and local version fingerprints match the archived native inputs. Replacing the working file generated an automatic version while retaining the original. Manual checkpoint of the same bytes reported already up to date. The review identified two decisions, four automatic operations, both new static objects, the correct incoming identity replacement and the whole-object deletion/modification conflict. Export was disabled before the choices were made.

The supplied `Desktop_Merge_Test.gil` (50,015 bytes) was compared directly with the retained previously native-accepted Keep candidate using binary comparison and SHA-256. The files are byte-for-byte identical, with SHA-256 `4dab38ef52ff448d35cc580b8c39d848f869bae4e689441ff7f191234adbcf73`. This passes the installed desktop merge/export gate for that exact native independent editing case. Do not request a repeat native import for these same bytes. The [smoke-test receipt](../validation/unified-desktop-merge/windows-desktop-smoke-2026-12-03.json) records the observation and comparison. Restart persistence, installed desktop sharing-package round trip, protected destination refusal, and uninstall are not yet confirmed by the owner. The installer hash remains reported rather than independently verified. UI follow-ups identified in the actual desktop review: safe project removal, display-only numeric rounding, clearer metadata-choice language, and updated overview capability copy. No new code changes, release publication or develop/main changes are included in this evidence checkpoint.

## Restart persistence and workspace quality follow-up

The owner completed the requested restart smoke check. The screenshot shows the baseline, automatic local revision, incoming revision, and merged revision, with the expected fingerprint prefixes. See [the installed smoke receipt](../validation/unified-desktop-merge/windows-desktop-smoke-2026-12-03.json). This completes the observed restart/history portion of the smoke test. Installed desktop sharing-package round trip, protected destination refusal, uninstall, and signed upgrade acceptance remain outstanding.

The next source candidate implements reversible project removal through a persisted manifest archive flag. Archived projects are excluded from active monitoring and normal history actions until restored. They retain their original source paths and every saved revision; reopening the same archived source path restores its existing project with monitoring paused. Archived paths remain protected from export. The review displays shortest float32-round-tripping decimal values, keeping full raw values in tooltips and preserving original merge bytes. The overview and metadata-choice copy reflect the actual supported subset. Storage, browser, and display regression tests are added; the new native storage code and browser flow still require execution in the configured Windows validation environment. No new installer or updater is included yet.

## Combined 0.3 candidate

The display formatter and both focused Node test files were verified against the exact committed Git blobs and executed with Node 22.16.0 using its experimental TypeScript type stripping. Both tests passed; a deterministic sample of 99,601 finite float32 patterns also round-tripped exactly. This is not the complete locked Node 24 suite. The signed updater branch's locked Rust dependency set, verifier, manifest utilities, native IPC and interface are now integrated on a separate 0.3 candidate branch; existing release-readiness tooling is retained. Full combined Windows build, archive/browser tests, signing-key provisioning, and a real upgrade acceptance trial remain pending. No release has been published.
