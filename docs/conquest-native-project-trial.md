# Full-project native editing experiment — December 5, 2026

The owner independently imported the same complete Conquest save into the official editor, moved one placed entity in one project and inserted a harmless Lua comment in the other. The original private archive and extracted save both matched their pinned SHA-256 fingerprints. Exact source recovery was independently verified before comparison.

## Findings

- All three files have the same ordered 42 root sections. The scene and game exports preserve all 531 entity identities/order and all 140 prefab identities/order. The decoration and UI roots are byte-identical. The game branch contains exactly the requested Lua source insertion; the scene branch contains one intended position vector edit.
- Both native exports also change roots 1/2/40/46 and the **same 409** descriptor value slots in roots 4/5/10 (5, 141, 263 respectively). These are scalar field-4 values within a strict two-field field-502 record directly under field 35, with field 2 = 28. 307 of those slots differ between the two branches. The 263 slots in root 10 are in 23 field-6 records; this is not a claim that 23 executable node graphs changed. The inventory found 1,156 such descriptors per input and all their values were distinct within each input. Their semantics and reference closure remain unverified.
- An independent local wire parser reconstructed both complete native branch files exactly from the ancestor using the observed descriptor differences, metadata selections and intended edit. This establishes the precise binary changes for these inputs, not a general rule that native rewrites can be ignored.

## Controlled candidate

Retain the entire game branch, including every generated descriptor and its save metadata. Transfer only the exact position-vector encoding of the intended scene entity. That entity's complete record before the edit matches the ancestor; after the transfer it matches the scene branch. All 41 other root sections and 530 other entity records remain byte-identical to the game export, and the script collection is unchanged from that export. The output also matches an independent direct byte replacement and differs from the game file by just three bytes. Its SHA-256 is `4da11b2bb54ec8ac7d8efa7ca83e673069308a98f8f351eb0509ab59dfe16614`.

This is an isolated controlled trial, not the ordinary desktop merger. Do not infer that descriptor rewriting is safe or expand admission from this receipt alone. Native editor import, gameplay check and re-export are required next. Inspect the native return against this exact candidate and record any additional changes. The current source candidate and Build Manager channel stay pinned. No private game bytes, IDs, script text, or recovered descriptor values are included in the public repository.

[Aggregate validation receipt](../validation/project-preservation/native-independent-2026-12-05.json)
