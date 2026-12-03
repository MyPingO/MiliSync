# Private reference corpus

The owner-provided complete game and nine related GIA exports are retained in the private **MyPingO/Miliastra-Scene-Editor-Tool** repository. Future work should retrieve this collection there instead of asking the owner to upload the same files again.

- [Private reference index](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/develop/references/milisync/2026-12-02)
- [Pinned archive commit](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/commit/3f8bd9ce6ecff984615768c0e084da6e7feedee5)
- [Exact original filenames, purposes and checksums](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/blob/3f8bd9ce6ecff984615768c0e084da6e7feedee5/references/milisync/2026-12-02/manifest.json)

The index covers **ten unique files**. An identical duplicate upload is recorded as a filename alias. Eight originals remain at their existing immutable reference paths. Two additional files are retained in the indexed folder; the complete save is stored in a lossless ZIP. The private manifest checks both archive bytes and the extracted original, including SHA-256, length and Git blob identity.

## Retrieve for local development

Use the owner's authorized access to the private repository and check out the pinned commit or a later `develop` revision that retains the index. Keep that checkout and any extracted originals outside this public MiliSync checkout.

From the private repository root:

```sh
python references/milisync/2026-12-02/verify.py
python references/milisync/2026-12-02/verify.py --extract-to /private/milisync-corpus
```

The first command verifies every source. The second recovers the original filenames into a separate private folder after verification. A different existing destination file is never overwritten. Replace the example destination with an appropriate local folder on Windows.

When using GitHub tools instead of a local checkout, begin with the private README and manifest. Use their exact repository paths and blob hashes. Access failure is not evidence that the corpus is missing. Do not copy credentials or bypass repository permissions.

## Controlled decoration trial

The private repository also retains the [controlled decoration-transform test package](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/develop/references/milisync/trials/decoration-transform-2026-12-02). Its README and manifest identify the public implementation commit, the retained native baseline, exact generated file hashes, private target details and expected owner checks. The ZIP contains the single merged import file, instructions, and the ancestor/local/incoming inputs for later verification.

This package is generated test evidence, separate from the ten original corpus files. The merged file is 23,278 bytes with SHA-256 `02f07916a3b6d88eaf2cd13bf9c3fc89dedc48ef54a58c7d78a8627dc5870f90`. The owner-returned 23,323-byte native export has SHA-256 `0e437b8c759ff447082a8005fc1c231e2b4f26707cfa0bb956f2681ab63c3036`; it and the original inspector screenshot are retained separately under that folder's `native-return/` directory. The manifest records exact hashes and the narrowly verified result. The original ZIP and branch inputs remain immutable.

Retrieve and verify this evidence before requesting the same files again. The controlled import/displayed-transform and re-export check passed. Normal comparison/review/export integration is implemented in source; browser/Windows checks and broader native compatibility remain separate. See the [current decoration scope](decoration-merging.md), [public trial verifier](decoration-transform-trial.md) and [aggregate native receipt](../validation/native-editor/decoration-merge-reexport.json).

## Controlled standalone-addition trial

The new [standalone scenery addition package](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/974aa7860c09eef3c60e4171813fd6d3c975464c/generated/milisync/standalone-addition-2026-12-02) is retained under `generated/milisync/standalone-addition-2026-12-02/` at private commit `974aa7860c09eef3c60e4171813fd6d3c975464c`. Its README explains the owner check; its manifest binds the public base revision and exact new implementation hashes, the retained native baseline, all four GIL hashes, and the two private target details. All six package files were read back from that commit and compared with the uploaded bytes.

The single merged import file is 27,982 bytes, SHA-256 `be18e4e03ce2b0dfcae855a644234580ebc566cca381d5eb0d3b3db8b0a4e51a`. The ancestor, local and incoming files remain separately available in `reference-inputs/`. This case combines two constructed additions on the accepted 39-entity scenery baseline and preserves every pre-existing entity and membership. Its native import/re-export acceptance check has now passed. The [exact returned file and private receipt](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/31a22a6a2973280a83ea6c13328d0cc6ee15f50f/generated/milisync/standalone-addition-2026-12-02/native-return) are archived separately, with SHA-256 `040c4a072aa245715efdbd9c55de6c4ddbd4e341d50eb3beea4b32ce6813fd60`. The screenshots remain in the conversation; both added objects and their displayed transforms matched. Do not ask the owner to repeat this completed native test. Keep any future returned GIL separate from these immutable inputs and retain its original bytes and fingerprint.

The package is separate from the ten originals and the completed decoration trial. Future work should retrieve it instead of reconstructing the same owner test. See the [standalone trial guide](standalone-addition-trial.md) and [aggregate receipt](../validation/standalone-additions/2026-12-02.json).

## Public/private boundary

MiliSync may contain retrieval instructions, artificial fixtures, source provenance, and aggregate verification receipts. Original saves, extracted resources, decoded scripts, object names, object identities and modified private projects must not be committed here or published in releases or hosted app source.

Read [the production corpus audit](private-corpus-audit.md) for the executed scope. Byte-preserving local regression does not establish official-editor import or full resource/dependency closure. The original and revised map packages have different scope; their private notes must be retained when testing replacement or migration.

## Controlled batch collision trial

The [original batch inputs and output](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/2a961a3f6cc3109463270a1b4b1237d37f779e8e/generated/milisync/standalone-batch-collision-2026-12-03) and [accepted native return](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/90c024621f02656925e8001bdc2c523f9434ba6e/generated/milisync/standalone-batch-collision-2026-12-03/native-return) are retained separately. The exact returned SHA-256 is `6d753b2a5d5bb5669cabdbb1ad6757de965872bc258f70d1be478b7f78d26afb`. All 32 expected added objects, 12 remapped identities, 71 total entity records and 61 memberships survived unchanged. Only root 40 changed (three bytes). Do not request a repeat of this completed import/re-export. See the [native receipt](../validation/native-editor/batch-collision-reexport.json).

## Controlled mixed standalone trial

The [original mixed trial inputs and output](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/c122d5accad6a8ca3fd07a932eb3a313bd740225/generated/milisync/mixed-standalone-2026-12-03) and [accepted native return](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/4566bdd99bca43284604f3fbde0b35ddea2ebc0c/generated/milisync/mixed-standalone-2026-12-03/native-return) are archived separately. The exact native return SHA-256 is `04c52adad3b7e37c64a6a22ef3fbf92be365e033fe95c4884e4a62bcbb26aa0d`. All 32 new objects, twelve remapped IDs, the three edited existing records, 71 total entity records and 61 known memberships survived exactly. Only three bytes in root 40 changed. See [native receipt](../validation/native-editor/mixed-standalone-reexport.json). Do not request a repeat of the completed import/re-export.

## Controlled standalone deletion trial

The [private deletion trial archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/fe0c8fa1cef445c0005340ffa6eb26d2e586a70f/generated/milisync/standalone-deletion-2026-12-03) retains the accepted mixed native re-export ancestor, both constructed branches, exact selected output and private expected values. The selected output SHA-256 is `dff3619f43bf2b80df3e26837e61c4cb2b683c2ed3960a7ff89a23b776f351ac`. New native import/re-export remains pending. This is a new fixture; do not ask the owner to repeat the completed addition, batch or mixed trials.

## Standalone deletion native return

The owner-provided [expanded native return](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/5d8ac8b85e1ac0b192a9ae7e96689dd32458663a/generated/milisync/standalone-deletion-2026-12-03/native-return) is archived separately from the four original deletion trial files. The returned SHA-256 is `c41ed244fa85d463b631d92a31452f901990571e369f47ac5a690ed66066e351` (48,189 bytes). All expected deletions and surviving model/name/transform values and known memberships survived; 51 surviving records acquired 23 extra component fields each. Preserve this file exactly. It is a valuable actual native-expanded profile example for subsequent comparison and structural support; do not normalize it or request a duplicate deletion trial. See [native receipt](../validation/native-editor/standalone-deletion-reexport.json).

## Expanded-static successive merge trial

The [private archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/558ae3cb43f11d50fbe00977ed2be2b38b42e2cf/generated/milisync/expanded-static-2026-12-03) retains the actual expanded native return, four constructed branch inputs, and both exact expected merged outputs. The final SHA-256 is `95f5a09347093e9d09d04e51df730947bf4ea3847f2ecda637b1a1863dfd34ad` (49,107 bytes). Both outputs matched the isolated actual source and independent Python reconstruction. The controlled native gate passed; the exact [native return](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/7b9a4aac6d0cb40f3af4140c98f1deb9e696a380/generated/milisync/expanded-static-2026-12-03/native-return) is retained separately. Its SHA-256 is `ece008b4146c6973ecc48aab0fe27fe1723286d137a33f54cfc07cd52a26c2a7`. All 69 entity records, 53 expanded records and 59 known memberships remain exact. Only two bytes in root 40 changed. Do not request a duplicate of this completed test. Do not request repetition of the earlier completed trials.

## Independent native branch experiment

The [private independent branch archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/40faf0df7d90e9ff3d72054c439900de7b45ec54/generated/milisync/independent-native-2026-12-03) contains the exact expanded ancestor, untouched native control and both actual owner-edited native branches, with private names, IDs, transforms and metadata observations. All four file blob identities and lengths were verified after publication. The experiment's three complete branch reconstructions matched exactly. Retrieve these genuine branches for the unified structural and metadata milestone instead of requesting the files again. See the [aggregate receipt](../validation/independent-native/2026-12-03.json).

## Independent native combined returns

The [private combined archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/0cb5897dc948d9fb50b162c28f913ffebf432192/generated/milisync/independent-native-2026-12-03/merge-returns) contains both candidates and both exact native returns. All four blob identities match the mounted files; both return hashes also match independently reconstructed bytes. See [native receipt](../validation/native-editor/independent-native-merge-reexports.json). Retrieve these archived files for regression; do not request another upload or repeat this completed native test.
