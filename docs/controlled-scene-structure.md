# Scene structure in Independent imports

Independent imports can project verified standalone static additions and deletions through each creator's untouched control. The adapter in `src/core/controlled-scene-structure.ts` uses the existing [unified desktop structural planner](unified-desktop-merge.md), including its complete branch reconstruction, template binding, registry checks, collision allocation and whole-object delete/modify decisions. It does not define a broader static-object profile.

## Admitted changes

An added or removed object must satisfy the existing minimal-static profile or one of the twelve exact observed expanded-static model/component fingerprints. An addition must use a matching eligible model/component template already present in the shared ancestor. Its complete branch record and canonical placed-object membership are retained; extra component data is never synthesized or removed. Existing registry groups are required.

Retained objects may have the existing supported position, rotation and scale edits. Each vector remains a complete choice. A deletion opposed by a modification requires an explicit complete-object choice: the shared object, the modified object, or the branch where it is absent. Two distinct additions using the same new identity go through the existing bounded allocation and full-source screening rules.

These limits remain inherited from the ordinary structural planner:

| Property | Bound or rule |
| --- | --- |
| Additions across both contributors | 128 |
| Colliding addition identities | 64 |
| Removed ancestor identities | 128 |
| Distinct identities in a complete screen | 256, including allocated replacements |
| Individual GIL | 64 MiB |
| One baseline/control/edit projection | 64 MiB combined |
| Five Independent-import files | 128 MiB combined |
| Registry edits | Exact corresponding memberships in existing groups |
| Component profiles | Existing minimal profile or exact observed expanded fingerprint |

These are simultaneous bounds. A batch fitting each individual operation count can still exceed the distinct-identity bound.

## Projection and exact reconstruction

The contributor adapter performs the following checks before returning normalized bytes:

1. Compare object identities in the untouched control and edited copy. Without an addition or deletion, use the existing native-control projection and return zero structural changes.
2. Require the untouched control to retain the shared baseline's object identities. Locate the complete entity collection and placed-object registry in every source.
3. Create a scene-only verification view containing the edited collection and registry in the control's unchanged surrounding context. The existing desktop planner must admit this one-contributor delta without a conflict and reproduce the complete view byte for byte.
4. Screen the complete baseline, control and edited input for every added or removed identity. References in Lua, other records, metadata or opaque sections remain visible to this screen.
5. Restore the control's original object structure and registry in a temporary projection. Retained edited records keep their vector changes; removed records are temporarily restored from the control; newly added records are omitted.
6. Pass that projection through the existing native-control validator. Only its already admitted import descriptors, corroborated generated references, metadata, transforms and Lua source changes can normalize to the common baseline.
7. Reapply the verified structural delta to the normalized source. Retained record order is preserved; additions retain branch order; registry insertion stays anchored at the ancestor group's final membership, including when that membership was removed.
8. Verify the normalized scene again against the actual shared baseline, including exact output reconstruction. Screen the complete projected output before returning it.

Roots 1 and 2 may differ between the shared baseline and a verified untouched import control under the existing metadata profile. A new change to either root after that control is not accepted by this adapter. Changed roots 40 and 46 retain the existing bounded save-metadata validation and normalize to the shared baseline. No metadata root is silently ignored to enable a structural operation.

## Composition with other changes

Gameplay, graph and UI adapters inspect their own complete inputs before reversing their accepted changes for scene projection. The scene adapter itself does not authorize or reinterpret those domains.

The central planner must screen **all five original files** with every structural operation identity, including both the original and allocated identities of colliding additions. It retains that identity list privately and screens the final fully composed output again after gameplay, graph, UI and Lua changes have been applied. This prevents another domain's temporary projection from hiding a known reference to an added, removed or remapped object. Public review fields cannot remove this obligation or alter the privately retained decisions.

`screenControlledSceneIdentities` accepts complete GIL buffers and the identities to screen. Only two canonical value spans are approved for a present object: its verified record identity and exact placed-registry membership identity. An absent identity has no approved span. Canonical and padded variable-width integers, both fixed-width byte orders, and decimal text are screened throughout the full file. This conservative check can refuse coincidental byte matches. It is not complete dependency or semantic-reference coverage, and `referenceClosureVerified` remains false.

## Executed verification

The artificial suite in `tests/controlled-scene-structure.test.ts` covers exact normalization through distinct project metadata and descriptor changes; simultaneous additions, deletion and vector edits; colliding additions; all three delete/modify choices; Lua composition and references; registry insertion after a removed anchor; missing or fabricated memberships; unsupported components and templates; reordered records; unexplained post-control metadata; and references in opaque or scripted content. Complete five-file tests combine the same scene operations with two Lua edits and UI text/font edits, verify private decisions after public review mutation, and refuse references hidden by UI content reversal. Original input buffers remain unchanged.

The optional native replay uses four immutable sources already retained in the [private reference corpus](private-reference-corpus.md). Retrieval checks their byte lengths, SHA-256 fingerprints and Git blob identities. The scene objects and registries are the actual accepted expanded-static ancestor and independently edited native branches.

The retained native control differs from its ancestor only in save metadata, while both edited branches also change project metadata roots 1 and 2. Passing that exact history to this adapter is deliberately refused. For the adapter regression, the test explicitly constructs separate import controls using each branch's project metadata and the retained control's exact other bytes. Those constructed controls are test fixtures; they are not claimed to be actual untouched owner exports. The edited native scene and registry bytes are never replaced with synthetic objects.

With those test controls, both projected contributors exactly equal independently reconstructed baseline-envelope branches. All three complete-object choices reproduce the previously pinned full-output hashes for the baseline envelope through both the direct scene planner and the complete five-file planner. This establishes the adapter's handling of the existing expanded-static records and its exact normalization boundary. It does not establish new native-editor acceptance of Independent imports, other metadata patterns, or arbitrary object profiles. Earlier completed native trials do not need to be repeated.

Run the focused checks with the existing private fixture setting:

```sh
MILISYNC_INDEPENDENT_NATIVE_DIRECTORY=/private/independent-native \
  node --test tests/controlled-scene-structure.test.ts tests/unified-standalone.test.ts
```

The December 9 focused run completed 24 tests with 24 passed, zero failed and zero skipped. Running the existing prefab-variable suite alongside those tests completed 36 passed with no failures or skips, including its unchanged malformed-input refusals. Type checking passed after the adapter was added. Full integrated build, browser and platform evidence is recorded separately for the final combined source revision.

## Current larger-project boundary

The retained larger gameplay baseline contains 531 placed objects. None satisfy the existing standalone profile: 361 have fields outside it, and 170 have expanded component sets outside the twelve exact observed fingerprints. The adapter therefore does not permit creating, deleting or remapping those objects merely because their names or models resemble static scenery.

Broader support needs an observed complete record profile, corresponding registry behavior, model/component provenance and reference evidence for that class of object. Existing gameplay, Lua, transform, graph and interface improvements can still be exercised on that project independently of unsupported structural changes.
