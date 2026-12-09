# Native existing data-connection edits

This profile is narrower than arbitrary graph editing. A changed graph may retarget already connected data inputs on basic built-in nodes in an ordinary server graph. The new destination must be an existing explicit output with the same integer, Boolean or float type, and its complete encoded connection must already be witnessed on a different supported input owner in the original graph. Both the original and selected destination are checked. Shell and kernel signatures must resolve uniquely and match their exact stored bytes. Dynamic bindings, persistent pin identities, unknown connected-value envelopes and unverified or implicit destinations do not qualify.

The same profile now admits creating a single connection on an existing unconnected input, using a separately witnessed explicit output, and removing a single existing connection when its input retains an explicit supported fallback literal. Removing a connection with no saved fallback remains blocked. Both direct typed primitives and the observed polymorphic primitive wrapper are eligible; no fallback or declaration is invented.

Only the connection field on each affected input may change. Node count, identities, order, declarations, values, other connections, and graph metadata must reconstruct exactly. A supported unchanged value may be absent for additions or retargets, a direct typed primitive, or an observed polymorphic selector containing a direct primitive. No type selector or literal is changed by this adapter. The graph's final visible data-edge dependency paths are checked for cycles involving any added or retargeted edge. Work is bounded; incomplete or malformed observations cannot establish a new profile. Unrelated opaque nodes and metadata remain byte-exact. This is not complete reference closure or proof of gameplay equivalence.

The adapter is attempted in the existing complete-graph comparison before its stricter legacy graph validator. The previous narrow structural profile remains unchanged as a fallback. A successful connection profile reports original and resulting connection counts, changed connections and affected nodes through existing whole-graph review. Two creators editing the same graph still choose one complete graph. Implicit flow rewiring, graph creation/deletion, and node duplication/deletion remain outside this expansion. Mixing connection edits with other changes inside the same graph may still require a stricter profile and be refused.

## Evidence

The retained native baseline contains 167 executable graphs, 3,568 nodes, and 4,887 recorded connection fields. All observed connections have target node, shell signature and kernel signature fields. Many destinations lack a separately stored pin; no implicit target is inferred. The primary schema corroborates PinSignature, PinInstance, NodeConnection and PolymorphicValue at QHY8IV/miliastra-ugc commit e41e6b9f053fbcc078458b4927c867a04e60cc9f, references/formats/schema/gia.proto.

The exact new core and its ten tests passed using Node 22.16.0 with type stripping, plus strict TypeScript 5.8.3 checking of the core, tests and verifier, with the repository's exact wire, container and typed-value decoder blobs. The following supplemental verifier is read-only:

```sh
node scripts/verify-native-rewire-corpus.ts "<existing-eight-file-corpus>"
```

It verifies all eight original file SHA-256 fingerprints before and after. It searches ordinary graphs for explicit primitive connections, constructs exact replacement trials from already observed connection fields, checks that selected graph records are unchanged across the shared baseline, both untouched imports and previously accepted corrected candidate, and retains only admitted trials. The executed result is 92 connection retargets across 17 graphs from 101 candidate attempts. The constructed combined file is 21,833,454 bytes, SHA-256 067e2c94326928246f998a45f288df8190c15096c7ec25b2492f9b244bdddf3e. All unrelated roots and unselected graph records remain exact. It writes no GIL files.

## Integrated verification

The restored Node 24 environment passed sixteen focused tests, including six full integration tests. The new artificial fixture deliberately contains unchanged opaque graph and node fields, so successful retargets must use the new profile. Coverage includes exact extraction/application, independent scene/Lua/gameplay composition, complete-graph conflicts, private decision state, changed output context, and refusal of unsupported targets, types, bindings, literal changes and visible cycles within that profile.

The corpus verifier now runs the complete controlled planner in both contributor orders and all three whole-graph conflict choices. Every output matches independently constructed bytes, retaining the three previous gameplay edits, scene movement and Lua edit. Its pinned output is unchanged. It is included in `validate:gameplay` and `validate:windows`; browser checks exercise the same profile through review and exact downloads.

Read [current validation](validation.md) for the exact tested source and combined results. The new profile's visible cycle checks do not establish a global cycle policy for the preexisting fallback. Native graph import and gameplay acceptance remain separate from source validation. No installer, release or signed upgrade is implied.
