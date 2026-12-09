import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { applyGameplayValueEdits, inspectGameplayValues, sameGameplayEncoding, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import { stripControlledGraphEdits } from '../src/core/graph-structure-edits.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-graph-desktop-corpus.ts <directory-containing-the-Conquest-files>');

interface Fingerprint { bytes: number; sha256: string }
const originalReceipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/native-independent-controls-2026-12-05.json', import.meta.url), 'utf8')) as {
  baseline: Fingerprint; local: { control: Fingerprint; edited: Fingerprint };
  incoming: { control: Fingerprint; edited: Fingerprint }; candidate: Fingerprint;
};
const correctedReceipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/gameplay-native-scalar-candidate-2026-12-06.json', import.meta.url), 'utf8')) as {
  correction: { correctedCandidate: Fingerprint; nativeReturn: Fingerprint };
};
const fingerprints = {
  Conquest_Baseline: originalReceipt.baseline,
  Control_A: originalReceipt.local.control,
  Edited_A: originalReceipt.local.edited,
  Control_B: originalReceipt.incoming.control,
  Edited_B: originalReceipt.incoming.edited,
  Conquest_Control_Assisted_Merged: originalReceipt.candidate,
  Conquest_Gameplay_Scalar_Corrected: correctedReceipt.correction.correctedCandidate,
  'Conquest_Gameplay_Scalar_Corrected Re-Export': correctedReceipt.correction.nativeReturn,
};
const fingerprint = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function load(name: keyof typeof fingerprints): Uint8Array {
  const path = join(directory!, name + '.gil');
  const expected = fingerprints[name];
  assert.equal(statSync(path).size, expected.bytes, name + ': incorrect file length');
  const bytes = new Uint8Array(readFileSync(path));
  assert.equal(fingerprint(bytes), expected.sha256, name + ': incorrect fingerprint');
  return bytes;
}
function exact(actual: Uint8Array, expected: Uint8Array, label: string): void {
  assert.equal(fingerprint(actual), fingerprint(expected), label + ': fingerprint differs');
  assert.ok(bytesEqual(actual, expected), label + ': bytes differ');
}

interface GraphRecord { field: WireField; path: number[]; parts: readonly WireField[]; identity: string }
interface Replacement { path: number[]; encoded: Uint8Array }
interface RewriteTree extends Map<number, RewriteTree | Uint8Array> {}
interface LayoutMutation { identity: string; nodeIdentity: bigint; original: Uint8Array; edited: Uint8Array }

function graphs(bytes: Uint8Array): GraphRecord[] {
  const roots = parseWireMessage(readContainer(bytes).payload);
  const rootOrdinal = roots.findIndex(field => field.fieldNumber === 10);
  assert.ok(rootOrdinal >= 0);
  const root = roots[rootOrdinal]!;
  assert.equal(roots.filter(field => field.fieldNumber === 10).length, 1);
  const records: GraphRecord[] = [];
  for (const [wrapperOrdinal, wrapper] of parseWireMessage(root.value).entries()) {
    if (wrapper.fieldNumber !== 1) continue;
    const wrapped = parseWireMessage(wrapper.value);
    assert.equal(wrapped.length, 1);
    assert.equal(wrapped[0]!.fieldNumber, 1);
    const field = wrapped[0]!;
    const parts = parseWireMessage(field.value);
    const descriptor = parts.filter(part => part.fieldNumber === 1);
    assert.equal(descriptor.length, 1);
    const identity = parseWireMessage(descriptor[0]!.value).map(part => part.fieldNumber + ':' + readUnsignedValue(part)).join('/');
    records.push({ field, parts, identity, path: [rootOrdinal, wrapperOrdinal, 0] });
  }
  assert.equal(new Set(records.map(record => record.identity)).size, records.length);
  return records;
}

function mutate(bytes: Uint8Array, replacements: readonly Replacement[]): Uint8Array {
  const container = readContainer(bytes);
  const tree: RewriteTree = new Map();
  for (const { path, encoded } of replacements) {
    let level = tree;
    for (const ordinal of path.slice(0, -1)) {
      if (!level.has(ordinal)) level.set(ordinal, new Map());
      const child = level.get(ordinal);
      assert.ok(child instanceof Map);
      level = child;
    }
    assert.ok(!level.has(path.at(-1)!));
    level.set(path.at(-1)!, encoded);
  }
  function rewrite(payload: Uint8Array, level: RewriteTree): Uint8Array {
    return concatenateBytes(parseWireMessage(payload).map((field, ordinal) => {
      const next = level.get(ordinal);
      return next === undefined ? field.encoded : next instanceof Map
        ? replaceLengthDelimitedPayload(field, rewrite(field.value, next)) : next;
    }));
  }
  return writeContainer(container, rewrite(container.payload, tree));
}

function layoutMutation(graph: GraphRecord, offset = 1): LayoutMutation | undefined {
  for (const node of graph.parts.filter(field => field.fieldNumber === 3)) {
    const fields = parseWireMessage(node.value);
    const identity = fields.find(field => field.fieldNumber === 1 && field.wireType === 0);
    const coordinate = fields.find(field => field.fieldNumber === 5 && field.wireType === 5);
    if (!identity || !coordinate) continue;
    const value = readFloat32Value(coordinate);
    const updated = Math.fround(value + offset);
    if (!Number.isFinite(value) || !Number.isFinite(updated) || value === updated) continue;
    return { identity: graph.identity, nodeIdentity: readUnsignedValue(identity), original: coordinate.encoded.slice(), edited: encodeFloat32Field(5, updated) };
  }
  return undefined;
}

function mutateLayouts(bytes: Uint8Array, mutations: readonly LayoutMutation[]): Uint8Array {
  const records = new Map(graphs(bytes).map(graph => [graph.identity, graph]));
  const replacements: Replacement[] = mutations.map(mutation => {
    const graph = records.get(mutation.identity);
    assert.ok(graph);
    const matching = graph.parts.map((field, ordinal) => ({ field, ordinal })).filter(({ field }) => field.fieldNumber === 3)
      .map(node => ({ ...node, parts: parseWireMessage(node.field.value) })).filter(node => {
        const identity = node.parts.find(field => field.fieldNumber === 1 && field.wireType === 0);
        return identity && readUnsignedValue(identity) === mutation.nodeIdentity;
      });
    assert.equal(matching.length, 1);
    const node = matching[0]!;
    const coordinateOrdinal = node.parts.findIndex(field => field.fieldNumber === 5 && field.wireType === 5);
    assert.ok(coordinateOrdinal >= 0);
    assert.ok(bytesEqual(node.parts[coordinateOrdinal]!.encoded, mutation.original));
    return { path: [...graph.path, node.ordinal, coordinateOrdinal], encoded: mutation.edited };
  });
  return mutate(bytes, replacements);
}

function duplicateFirstNode(bytes: Uint8Array, graph: GraphRecord): Uint8Array {
  const nodes = graph.parts.filter(field => field.fieldNumber === 3);
  assert.ok(nodes.length);
  const identities = nodes.map(node => {
    const identity = parseWireMessage(node.value).find(field => field.fieldNumber === 1 && field.wireType === 0);
    assert.ok(identity);
    return readUnsignedValue(identity);
  });
  const nextIdentity = identities.reduce((largest, identity) => identity > largest ? identity : largest, 0n) + 1n;
  const template = nodes[0]!;
  const duplicated = replaceLengthDelimitedPayload(template, concatenateBytes(parseWireMessage(template.value).map(field =>
    field.fieldNumber === 1 ? encodeUnsignedField(1, nextIdentity) : field.encoded)));
  const finalNodeOrdinal = graph.parts.map(field => field.fieldNumber).lastIndexOf(3);
  const payload = concatenateBytes(graph.parts.flatMap((field, ordinal) => ordinal === finalNodeOrdinal ? [field.encoded, duplicated] : [field.encoded]));
  return mutate(bytes, [{ path: graph.path, encoded: replaceLengthDelimitedPayload(graph.field, payload) }]);
}

const baseline = load('Conquest_Baseline');
const localControl = load('Control_A'), incomingControl = load('Control_B');
const localOrdinary = load('Edited_A'), incomingOrdinary = load('Edited_B');
const previous = load('Conquest_Control_Assisted_Merged');
const corrected = load('Conquest_Gameplay_Scalar_Corrected');
const nativeReturn = load('Conquest_Gameplay_Scalar_Corrected Re-Export');
const sample = stripGameplayValueEdits(baseline, baseline, corrected);
assert.equal(sample.edits.length, 3);
exact(sample.stripped, previous, 'Native gameplay changes stripped');
const returnedValues = new Map(inspectGameplayValues(nativeReturn).map(site => [site.identity, site]));
for (const edit of sample.edits) assert.ok(returnedValues.has(edit.edited.identity) && sameGameplayEncoding(returnedValues.get(edit.edited.identity)!, edit.edited));
const baselineGraphs = graphs(baseline);
assert.equal(baselineGraphs.length, 167);
const admitted: LayoutMutation[] = [];
let rejectedLayouts = 0, missingCoordinates = 0, acceptedDuplications = 0, rejectedDuplications = 0;
for (const graph of baselineGraphs) {
  const duplicated = duplicateFirstNode(baseline, graph);
  let duplicateInspection: ReturnType<typeof stripControlledGraphEdits> | undefined;
  try {
    duplicateInspection = stripControlledGraphEdits(baseline, baseline, duplicated);
  } catch {
    rejectedDuplications += 1;
  }
  if (duplicateInspection) {
    assert.equal(duplicateInspection.edits.length, 1);
    acceptedDuplications += 1;
  }
  const mutation = layoutMutation(graph);
  if (!mutation) { missingCoordinates += 1; continue; }
  const moved = mutateLayouts(baseline, [mutation]);
  let inspected: ReturnType<typeof stripControlledGraphEdits> | undefined;
  try {
    inspected = stripControlledGraphEdits(baseline, baseline, moved);
  } catch {
    rejectedLayouts += 1;
  }
  if (inspected) {
    assert.equal(inspected.edits.length, 1);
    assert.equal(inspected.edits[0]!.identity, graph.identity);
    exact(inspected.stripped, baseline, 'Single native graph layout reversal');
    admitted.push(mutation);
  }
}
console.log(JSON.stringify({ phase: 'profile-probes', graphCount: baselineGraphs.length, acceptedGraphs: admitted.length,
  addedNodes: acceptedDuplications, layoutChanges: admitted.length, rejectedDuplications, rejectedLayouts, missingCoordinates }));
assert.equal(acceptedDuplications, 0);
assert.equal(rejectedDuplications, 167);
assert.equal(admitted.length, 149);
assert.equal(rejectedLayouts, 17);
assert.equal(missingCoordinates, 1);

const localMutations = admitted.filter((_, ordinal) => ordinal % 2 === 0);
const incomingMutations = admitted.filter((_, ordinal) => ordinal % 2 === 1);
const localGameplay = applyGameplayValueEdits(localOrdinary, sample.edits.filter(edit => edit.original.kind === 'node-input'));
const incomingGameplay = applyGameplayValueEdits(incomingOrdinary, sample.edits.filter(edit => edit.original.kind !== 'node-input'));
const localEdited = mutateLayouts(localGameplay, localMutations);
const incomingEdited = mutateLayouts(incomingGameplay, incomingMutations);
const expected = mutateLayouts(corrected, admitted);
const expectedFingerprint = fingerprint(expected);
console.log(JSON.stringify({ phase: 'independent-expected-output', sha256: expectedFingerprint }));
assert.equal(expectedFingerprint, 'd7bd212f91dab5d97684a44400893c99ed1985e26f6d58de02d09a2f9a78a654');
const inputs = { baseline, localControl, incomingControl, localEdited, incomingEdited, confirmedUntouchedControls: true };
const plan = planControlledProjectMerge(inputs);
assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
assert.equal(plan.graphStructureEdits?.length, 0);
assert.equal(plan.graphPresentationEdits?.length, 149);
assert.equal(plan.controlledProject?.local.graphPresentationChanges, 75);
assert.equal(plan.controlledProject?.incoming.graphPresentationChanges, 74);
assert.equal(plan.gameplayValueEdits?.length, 3);
assert.equal(plan.gameplayValueEdits?.find(edit => edit.kind === 'custom-variable')?.memberCount, 3);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
const output = resolveControlledProjectMerge(plan, {});
exact(output, expected, 'Combined graphs, gameplay, scene and Lua');
const outputValues = new Map(inspectGameplayValues(output).map(site => [site.identity, site]));
for (const edit of sample.edits) assert.ok(outputValues.has(edit.edited.identity) && sameGameplayEncoding(outputValues.get(edit.edited.identity)!, edit.edited));
const reverse = planControlledProjectMerge({ ...inputs, localControl: incomingControl, incomingControl: localControl,
  localEdited: incomingEdited, incomingEdited: localEdited });
assert.equal(reverse.status, 'ready', JSON.stringify(reverse.blockers));
exact(resolveControlledProjectMerge(reverse, {}), expected, 'Reversed graph contributor order');

const nativeValueGraphs = new Set(sample.edits.filter(edit => edit.original.kind !== 'custom-variable').map(edit => JSON.parse(edit.original.identity)[1] as string));
const conflictMutation = localMutations.find(mutation => !nativeValueGraphs.has(mutation.identity));
assert.ok(conflictMutation);
const conflictGraph = baselineGraphs.find(graph => graph.identity === conflictMutation.identity);
assert.ok(conflictGraph);
const alternative = layoutMutation(conflictGraph, 2);
assert.ok(alternative);
const conflictPlan = planControlledProjectMerge({ ...inputs, incomingEdited: mutateLayouts(incomingEdited, [alternative]) });
assert.equal(conflictPlan.status, 'conflicts');
const conflicts = conflictPlan.graphPresentationEdits!.filter(review => review.source === 'conflict');
assert.equal(conflicts.length, 1);
assert.equal(conflicts[0]!.graphIdentity, conflictMutation.identity);
assert.throws(() => resolveControlledProjectMerge(conflictPlan, {}), /graph presentation conflict/i);
for (const source of ['base', 'local', 'incoming'] as const) {
  const mutations = admitted.filter(mutation => mutation.identity !== conflictMutation.identity);
  if (source !== 'base') mutations.push(source === 'local' ? conflictMutation : alternative);
  exact(resolveControlledProjectMerge(conflictPlan, { [conflicts[0]!.id]: source }), mutateLayouts(corrected, mutations), 'Node position choice ' + source);
}
for (const name of Object.keys(fingerprints) as (keyof typeof fingerprints)[]) load(name);
console.log(JSON.stringify({
  result: 'passed', inputFingerprintsVerified: 8, inputsUnchanged: true,
  graphEdits: admitted.length, graphPresentationReviews: plan.graphPresentationEdits!.length, completeGraphReviews: 0,
  localGraphMutations: localMutations.length, incomingGraphMutations: incomingMutations.length,
  standaloneGameplayValueReviews: plan.gameplayValueEdits!.length, duplicatedNodes: acceptedDuplications, movedNodes: admitted.length,
  retainedNativeGameplayEdits: sample.edits.length, retainedLinkedValueWrites: sample.edits.find(edit => edit.original.kind === 'custom-variable')!.edited.members.length,
  retainedSceneEdits: 1, retainedLuaEdits: 1, forwardAndReverseExact: true, explicitNodePositionChoicesVerified: 3,
  expectedBytesConstructedByDirectWireReplacement: true, stressOutputFingerprint: expectedFingerprint,
  allGraphInputsConstructedInMemory: true, generatedGilFilesWritten: 0, nativeGraphImportOrGameplayValidated: false,
}, null, 2));
