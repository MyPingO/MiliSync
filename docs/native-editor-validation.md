# Native-editor merge validation

This page records the controlled torch case. The separate [decoration position/rotation/scale trial](decoration-transform-trial.md#native-return-result--december-2-2026) also passed its controlled import, displayed-transform and re-export checks on December 2, 2026; its scope and evidence are recorded separately.

## Result and scope

The owner imported the controlled torch merge into the official editor, returned its re-export, and reported that the result looked good. The re-export was verified on December 1, 2026 (America/New_York). Its **entire entity collection is byte-identical to the MiliSync output**, including all 12 object records and the combined torch position and rotation. This establishes successful native import and preservation for this one existing-object transform merge.

The editor version was not supplied, no screenshot was supplied, and the editor interaction was performed by the owner. The binary checks below were independently executed against the returned file. A successful result for this pair does not establish support for arbitrary projects, structural merges, gameplay behavior, or a Windows installer.

The public evidence is [the metadata receipt](../validation/native-editor/torch-merge-reexport.json). It contains lengths, SHA-256 hashes, field numbers, object IDs, equality checks, and the known torch transform. Private native saves and unknown payload text are not included. The merge was produced with core commit `2b4cd5ac18b9b72efba630ada1b2ed3ad86caa08`.

## File identity

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| MiliSync merged output | 22,830 | `7f05d114ec4cb136de52d7cc1d56f1456ce78afa03ba4ec3a5a18e59b984d7a4` |
| Official-editor re-export | 22,948 | `8ce62a5a97a4a6a3a5f8cd15c6235ffe7ad3a283a9630892992f7ac63339ca8c` |

Both inputs round-trip byte-for-byte through the container reader and writer. Both retain 45 root-field occurrences in identical order, with identical field numbers and wire types. The re-export grows by 118 bytes. Only the header's total-length and payload-length words change, at offsets 0 and 16; both increase by 118. Version, marker, container kind, and footer remain exact.

## Entity and transform preservation

Root 5, including its encoded field tag, length, collection framing, object order, names, references, components, unknown fields, and all object records, is unchanged. Its length is 3,856 bytes and its SHA-256 is:

```text
4653ce0980d18c8adb05532309e3683fe39fe0da8d0bf8c356b86788d79d1885
```

Every one of the 12 entity records is byte-identical. All 12 parsed summaries also match, including their numeric transforms. The Elemental Torch retains entity ID `1077936130` and asset ID `20001219`.

| Vector | X | Y | Z |
| --- | ---: | ---: | ---: |
| Position | 1.6616350412368774 | 1.649253487586975 | 4.65090799331665 |
| Rotation | 31.608354568481445 | -96.541259765625 | 42.825294494628906 |
| Scale | 1 | 1 | 1 |

These are the exact float32 values exposed as JavaScript numbers in both files. The test combined independently edited position and rotation. Scale was preserved; this was not an independent scale-edit import trial.

## Native changes outside the entity collection

Thirty-nine of the 45 root occurrences are byte-identical. The six changed roots are:

| Root | Expected encoded bytes | Returned encoded bytes | Direct observation |
| ---: | ---: | ---: | --- |
| 1 | 6 | 6 | Opaque value changed |
| 2 | 10 | 27 | Opaque value changed |
| 6 | 1,631 | 1,710 | Registry changes described below |
| 29 | 58 | 58 | Only nested child field 4 changed |
| 40 | 7 | 7 | Opaque save-envelope value changed |
| 46 | 25 | 47 | Opaque save-envelope value changed |

Root 6 has 42 entries before import and 44 afterward. Its first 41 entries remain byte-identical at the same ordinals. The kind-3 placed-object entry, at ordinal 16, is unchanged: 59 bytes, SHA-256 `a57afdce8eb878527153c520db111b54f72e8b54e813866a9040a6814afe38a9`. At ordinal 41, the kind-109 entry grows from 44 to 51 bytes. Two entries are appended: kind 36 at ordinal 42 (37 bytes), and an entry without an explicit kind field at ordinal 43 (35 bytes). These changes account for the registry's 79-byte increase. No default meaning is assigned to the absent kind.

Root 29 retains five length-delimited child fields numbered 1 through 5. Child 4 differs while retaining its 10-byte encoded length; children 1, 2, 3, and 5 remain exact. Its semantic purpose has not been established.

All other root content, including root 22, remains byte-identical. This is evidence of preservation, not a complete audit of every referenced resource or its behavior in the game.

### Consequence for future collaboration

The current merge core still blocks the returned re-export when compared with the pre-import merged output because opaque roots 1, 2, 6, and 29 changed. Roots 40 and 46 additionally require the existing complete-source envelope choice. This validation does not whitelist native rewrites or extend merge support.

Retain both original files. Begin the next controlled collaboration round from one explicitly selected copy of the returned export, with every participant using those identical baseline bytes. Subsequent exports still pass through the normal comparison and blocking rules; a common baseline does not guarantee that later editor actions will stay within the supported subset.

## Reproduce the binary checks

With Node 24 or later, run the verifier from the repository root. Quote paths containing spaces:

```sh
node scripts/verify-native-reexport.ts --expected "/private/merged.gil" --returned "/private/reexport.gil" --output "/private/new-report.json"
```

Omit `--output` to print JSON. The script only reads the input files. An output path is created exclusively and an existing file is never overwritten, including either input path. The generated report does not contain source paths, scene names, unknown text, or raw binary payloads. Review metadata before publishing evidence for a different project.

The script compares root occurrences by ordinal, so repeated field numbers and reordered entries cannot disappear into a field-number lookup. It also compares the complete entity collection and individual records by identity, retains an explicit entity-order check, and reports the existing core blockers. Registry and root-29 nested observations report counts, lengths, hashes, and field identities without assigning unknown semantics.

Exit code 0 means the full entity collection was preserved, its entity order was unchanged, at least one complete transform was present, root layout was preserved, and the stable header words and footer were unchanged. Opaque roots may still differ, and `coreCompatibility.blockedAgainstExpected` may still be true. Exit code 1 means those preservation conditions failed or the command could not complete. **The command does not certify official-editor acceptance.** The owner-operated import and visual observation are recorded separately in this case's receipt.

Run the reusable synthetic regression tests with:

```sh
node --test tests/native-reexport.test.ts
```

The retained native pair can additionally reproduce the complete public `binaryComparison` evidence. In PowerShell:

```powershell
$env:MILISYNC_NATIVE_MERGE_INPUT = "C:\private\merged.gil"
$env:MILISYNC_NATIVE_MERGE_REEXPORT = "C:\private\reexport.gil"
node --test tests/native-reexport.test.ts
```

The optional test is specific to the receipt's exact file hashes. It skips only when neither variable is supplied, and fails if only one is set. Use the CLI for a different pair rather than replacing this historical receipt. No native input is copied into the repository.

## Remaining gates

- Windows desktop execution, installation, dialogs, monitoring and filesystem behavior. Compilation and installer packaging are tracked separately in [the desktop validation checkpoint](validation.md).
- A broader set of projects and editor versions, plus independent placed-object scale-edit import trials. The separate decoration scale case does not establish placed-object scale compatibility.
- Gameplay and referenced-resource behavior beyond the owner's observed editor check.
- Creation, deletion, identity remapping, terrain, scripts, UI, node graphs, decorations and other structural merge support.

The native-editor gate is closed for this one move-and-rotation case. The desktop remains a development preview while its platform and broader compatibility gates remain open.
