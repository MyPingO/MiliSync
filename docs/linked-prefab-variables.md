# Linked prefab variables

Independent imports can merge an existing primitive custom variable across a complete group of one prefab definition, multiple placed instances, and one additional scene record. Each value remains one review decision, and export applies its exact saved encoding to every verified member. This extends the earlier single-instance profile without enabling general prefab edits or per-instance overrides.

## Admission and preservation

The complete baseline, each untouched import, and its edited copy must agree about the ordered group membership. References must have the exact supported shape, identities must be unique within their collections, and there must be exactly one additional record. Every member must carry the same complete custom-variable component payload. For a group with multiple placed instances, each instance and the additional record must also carry the prefab's model value in its existing model field.

Only the existing canonical integer, Boolean, float and string profiles are eligible. Names, declarations, descriptors, membership, references and model encodings stay unchanged. The adapter checks those fields as context, extracts only supported value changes, reconstructs the contributor's original bytes exactly, and leaves every other difference for the ordinary controlled projection to accept or refuse. Changing one instance alone, introducing an override, or changing membership cannot become an automatic group update.

Two contributors can edit different variables in the same eligible group. Different values for one variable require an explicit shared, local or incoming choice for that variable's complete group. The review displays the number of linked records and, for multiple instances, the instance count. Changing a selected input invalidates the previous review and choices.

## Bounds

| Resource | Limit |
| --- | --- |
| Placed instances per eligible group | 256 |
| Linked records per variable | At most 258, including the prefab and additional record |
| Total custom-variable members inspected | 20,000 |
| Accounted copied custom-variable context and value bytes | 16 MiB |
| Physical value writes in a merge | 8,192 |
| Logical gameplay changes | 2,048 |

These limits complement the existing file, graph-value and combined-input limits. Exceeding a budget refuses the operation; it does not truncate the exported changes.

## Retained Conquest replay

The eight existing files expose nine additional eligible variables across 115 physical value records. The largest group has 33 placed instances and 35 total records. The original 25 single-instance variables remain eligible, and the original 763-value stress scenario retains its exact selected sites and output hash.

`scripts/verify-prefab-variable-corpus.ts` constructs changes through independent wire-field replacements. It checks the full controlled planner in both contributor orders, all three source choices for a competing string, refusal of an incomplete group, exact unrelated roots, and unchanged hashes for all eight original files. It also retains the previously accepted three gameplay edits, scene movement and Lua edit. The constructed merged result is 21,835,900 bytes with SHA-256 `290dc5aae5eb6e17e530766342603c733238e62553ca4cbfec85ccd17d15345b`.

The verifier writes no GIL files and is part of both `validate:gameplay` and `validate:windows`. This is constructed source validation. Native editor import, displayed values and gameplay behavior for these larger groups remain unverified. General prefab creation, deletion, membership changes, components, dictionaries, reference-valued variables and instance-specific overrides remain outside this profile.
