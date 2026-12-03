# Standalone identity collision developer trial

**Candidate only.** This separate branch does not change ordinary desktop merge admission or enable general identity remapping.

## Scope and policy

The trial handles exactly one newly added minimal-static object per branch, with the same placed-object identity and different object values. Each branch must independently pass the existing strict single-addition trial and reproduce its exact source bytes. Both objects need the existing template-bound model and exact registry membership profile. Matching additions, disjoint additions, existing-record edits, unsupported models/components, deletion and multiple additions are refused.

The local ID is retained. The incoming ID is chosen deterministically above the highest observed native object or registry identity, within the verified placed-object range and a 32-attempt search. Every candidate is screened across all three source files. Exactly two canonical incoming scalar value spans are rewritten: the record's identity and its verified registry membership identity. Their byte widths must match. The original files stay unchanged.

The conservative screening checks canonical and zero-padded varints, both fixed-width byte orders, and decimal text; the only permitted occurrences are exact canonical values at the two approved spans. This is not a complete dependency index. Other reference encodings may exist, and innocent byte coincidences can block the trial. No global replacement or speculative rewriting of opaque data is performed. The helper permits at most 64 MiB per file and 1 GiB of charged screening work; the strict writer retains its separate bounds.

The rewritten incoming copy must pass the entire existing disjoint-addition planner with the original ancestor and local copy. Existing metadata choices are preserved. The strict resolver validates the final union, and the collision resolver repeats both identity screens on the actual output. The authoritative plan is held privately. Public plan mutation and cloned plans cannot change export authorization.

## Evidence

The [validation receipt](../validation/standalone-collisions/2026-12-02.json) records eight passing real Node identity-helper tests, a strict helper-only TypeScript check, and 33 passing supplementary actual-source collision checks. The latter used isolated V8 with custom type erasure and UTF-8/clone compatibility helpers, not the locked project build.

An independently reconstructed same-ID incoming fixture restores the previously accepted incoming file exactly. The complete collision trial produces the same 27,982-byte output as the accepted standalone-addition trial. All 41 entity records and the full registry match the retained native return. This is a constructed collision, not a newly observed independent native-edit history or a new native import. No duplicate test upload is required for the identical output.

## Resume validation

Keep this candidate separate from develop and the ordinary standalone-addition integration candidate. Retrieve the existing [private archive](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/31a22a6a2973280a83ea6c13328d0cc6ee15f50f/generated/milisync/standalone-addition-2026-12-02) outside the public checkout. Set MILISYNC_STANDALONE_ADDITION_DIRECTORY to its root to enable the native replay test, and configure the other retained native fixture variables described in validation.md. The optional helper-only native test uses a separately constructed private fixture directory; its role and exact hashes are documented in the receipt.

Run the normal Node 24 test suite, typecheck, production build and storage tests on the exact candidate. In particular, execute tests/standalone-collision-trial.test.ts under the normal Node test runner; the isolated replay is not that test suite. Investigate real independently created native branches and large-project costs before broadening the policy. Do not add remapping to the ordinary desktop workflow until the corresponding validation gates are satisfied. The existing standalone-addition integration candidate still needs its own full validation.
