import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inspectGameplayValues, sameGameplayEncoding, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import type { GameplayValue, GameplayValueEdit, GameplayValueSite } from '../src/core/gameplay-values.ts';
import { inspectUiProperties } from '../src/core/ui-property-edits.ts';
import type { UiPropertySite } from '../src/core/ui-property-edits.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-expanded-desktop-corpus.ts <directory-containing-the-Conquest-files>');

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
  Control_A: originalReceipt.local.control, Edited_A: originalReceipt.local.edited,
  Control_B: originalReceipt.incoming.control, Edited_B: originalReceipt.incoming.edited,
  Conquest_Control_Assisted_Merged: originalReceipt.candidate,
  Conquest_Gameplay_Scalar_Corrected: correctedReceipt.correction.correctedCandidate,
  'Conquest_Gameplay_Scalar_Corrected Re-Export': correctedReceipt.correction.nativeReturn,
};
const fingerprint = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function load(name: keyof typeof fingerprints): Uint8Array {
  const filename = join(directory!, name + '.gil'), expected = fingerprints[name];
  assert.equal(statSync(filename).size, expected.bytes, name + ': incorrect file length');
  const bytes = new Uint8Array(readFileSync(filename));
  assert.equal(fingerprint(bytes), expected.sha256, name + ': incorrect fingerprint');
  return bytes;
}
function exact(actual: Uint8Array, expected: Uint8Array, label: string): void {
  assert.equal(fingerprint(actual), fingerprint(expected), label + ': fingerprint differs');
  assert.ok(bytesEqual(actual, expected), label + ': bytes differ');
}
interface Replacement { path: number[]; encoded: Uint8Array }
interface RewriteTree extends Map<number, RewriteTree | Uint8Array> {}
function mutate(bytes: Uint8Array, replacements: readonly Replacement[]): Uint8Array {
  const container = readContainer(bytes), tree: RewriteTree = new Map();
  for (const replacement of replacements) {
    assert.ok(replacement.path.length > 0);
    let level = tree;
    for (const ordinal of replacement.path.slice(0, -1)) {
      if (!level.has(ordinal)) level.set(ordinal, new Map());
      const child = level.get(ordinal);
      assert.ok(child instanceof Map, 'Constructed replacements overlap');
      level = child;
    }
    const finalOrdinal = replacement.path.at(-1)!;
    assert.ok(!level.has(finalOrdinal), 'Constructed replacements overlap');
    level.set(finalOrdinal, replacement.encoded);
  }
  function rewrite(payload: Uint8Array, level: RewriteTree): Uint8Array {
    const fields = parseWireMessage(payload);
    assert.ok([...level.keys()].every(ordinal => ordinal >= 0 && ordinal < fields.length), 'Constructed replacement path is missing');
    return concatenateBytes(fields.map((field, ordinal) => {
      const replacement = level.get(ordinal);
      return replacement === undefined ? field.encoded : replacement instanceof Map
        ? replaceLengthDelimitedPayload(field, rewrite(field.value, replacement)) : replacement;
    }));
  }
  return writeContainer(container, rewrite(container.payload, tree));
}
function message(number: number, fields: readonly Uint8Array[]): Uint8Array { return encodeBytesField(number, concatenateBytes(fields)); }

function graphValueEncoding(number: number, value: GameplayValue): Uint8Array {
  let type: number, widget: number, payloadNumber: number, payload: Uint8Array;
  if (typeof value === 'object' && value.kind === 'vector') {
    type = 12; widget = 7; payloadNumber = 107;
    payload = message(1, value.components.flatMap((component, ordinal) => component === 0 ? [] : [encodeFloat32Field(ordinal + 1, component)]));
  } else if (typeof value === 'object') {
    type = { integer: 8, boolean: 9, float: 10, string: 11, vector: 15 }[value.elementType];
    widget = 10002; payloadNumber = 109;
    payload = concatenateBytes(value.values.map(element => graphValueEncoding(1, element)));
  } else if (typeof value === 'string') {
    type = 6; widget = 5; payloadNumber = 105;
    payload = value === '' ? new Uint8Array() : encodeBytesField(1, new TextEncoder().encode(value));
  } else if (typeof value === 'boolean') {
    type = 4; widget = 6; payloadNumber = 106;
    payload = value ? encodeUnsignedField(1, 1n) : new Uint8Array();
  } else {
    assert.ok(Number.isSafeInteger(value), 'This retained list fixture requires integer elements');
    type = 3; widget = 2; payloadNumber = 102;
    payload = value === 0 ? new Uint8Array() : encodeUnsignedField(1, BigInt.asUintN(64, BigInt(value)));
  }
  return message(number, [encodeUnsignedField(1, BigInt(widget)), encodeUnsignedField(2, 1n),
    message(4, [encodeUnsignedField(1, 1n), message(100, [encodeUnsignedField(1, BigInt(type))])]),
    encodeBytesField(payloadNumber, payload),
  ]);
}
function changeStructuredValue(site: GameplayValueSite): GameplayValue {
  assert.ok(typeof site.value === 'object');
  const value = site.value;
  if (value.kind === 'vector') return { kind: 'vector', components: [Math.fround(value.components[0] + 0.125), value.components[1], value.components[2]] };
  if (value.elementType === 'integer') return { ...value, values: value.values.length ? value.values.map((item, ordinal) => ordinal === 0 ? item === 1_000_000 ? item - 1 : item + 1 : item) : [1] };
  assert.equal(value.elementType, 'string', 'Unexpected retained structured-value profile');
  return { kind: 'list', elementType: 'string', values: value.values.length ? value.values.map((item, ordinal) => ordinal === 0 ? String(item) + ' [validation]' : String(item)) : ['Validation'] };
}
function gameplayReplacements(bytes: Uint8Array, selected: readonly GameplayValueSite[], native: readonly GameplayValueEdit[] = []): Replacement[] {
  const sites = new Map(inspectGameplayValues(bytes).map(site => [site.identity, site]));
  const replacements: Replacement[] = [];
  for (const original of selected) {
    const current = sites.get(original.identity);
    assert.ok(current && sameGameplayEncoding(current, original), 'Structured gameplay source context changed');
    for (const member of current.members) {
      const field = parseWireMessage(member.encoded);
      assert.equal(field.length, 1);
      replacements.push({ path: member.path, encoded: graphValueEncoding(field[0]!.fieldNumber, changeStructuredValue(original)) });
    }
  }
  for (const edit of native) {
    const current = sites.get(edit.original.identity);
    assert.ok(current && sameGameplayEncoding(current, edit.original), 'Native-observed value source context changed');
    assert.equal(current.members.length, edit.edited.members.length);
    current.members.forEach((member, ordinal) => replacements.push({ path: member.path, encoded: edit.edited.members[ordinal]!.encoded }));
  }
  return replacements;
}

interface UiMutation { identity: string; encoded: Uint8Array }
function uiMutation(site: UiPropertySite, increment = 0.125): UiMutation {
  const field = parseWireMessage(site.encoded)[0]!;
  const value = site.value.map((coordinate, ordinal) => ordinal === 0 ? Math.fround(coordinate + increment) : coordinate);
  assert.ok(value.some((coordinate, ordinal) => !Object.is(coordinate, site.value[ordinal])));
  return { identity: site.identity, encoded: message(field.fieldNumber, value.flatMap((coordinate, ordinal) => coordinate === 0 ? []
    : [encodeFloat32Field(site.kind === 'scale' ? ordinal + 1 : ordinal + 501, coordinate)])) };
}
function uiReplacements(bytes: Uint8Array, mutations: readonly UiMutation[]): Replacement[] {
  const roots = parseWireMessage(readContainer(bytes).payload), rootOrdinal = roots.findIndex(field => field.fieldNumber === 9);
  assert.ok(rootOrdinal >= 0);
  const sites = new Map(inspectUiProperties(bytes).map(site => [site.identity, site]));
  return mutations.map(mutation => {
    const site = sites.get(mutation.identity);
    assert.ok(site, 'Constructed UI target is missing');
    return { path: [rootOrdinal, ...site.path], encoded: mutation.encoded };
  });
}

interface GraphNode { graphIdentity: string; nodeIdentity: string; path: number[]; parts: readonly WireField[] }
interface LayoutMutation { graphIdentity: string; nodeIdentity: string; fieldNumber: number; encoded: Uint8Array }
function graphNodes(bytes: Uint8Array): GraphNode[] {
  const roots = parseWireMessage(readContainer(bytes).payload), rootOrdinal = roots.findIndex(field => field.fieldNumber === 10);
  assert.ok(rootOrdinal >= 0);
  const nodes: GraphNode[] = [];
  for (const [wrapperOrdinal, wrapper] of parseWireMessage(roots[rootOrdinal]!.value).entries()) {
    if (wrapper.fieldNumber !== 1) continue;
    const wrappers = parseWireMessage(wrapper.value), graphOrdinal = wrappers.findIndex(field => field.fieldNumber === 1);
    assert.ok(graphOrdinal >= 0);
    const fields = parseWireMessage(wrappers[graphOrdinal]!.value), descriptor = fields.filter(field => field.fieldNumber === 1);
    assert.equal(descriptor.length, 1);
    const graphIdentity = parseWireMessage(descriptor[0]!.value).map(field => field.fieldNumber + ':' + readUnsignedValue(field)).join('/');
    for (const [nodeOrdinal, field] of fields.entries()) {
      if (field.fieldNumber !== 3) continue;
      const parts = parseWireMessage(field.value), identity = parts.filter(part => part.fieldNumber === 1 && part.wireType === 0);
      assert.equal(identity.length, 1);
      nodes.push({ graphIdentity, nodeIdentity: String(readUnsignedValue(identity[0]!)), parts,
        path: [rootOrdinal, wrapperOrdinal, graphOrdinal, nodeOrdinal] });
    }
  }
  return nodes;
}
function layoutMutation(node: GraphNode): LayoutMutation | undefined {
  if (node.parts.some((field, ordinal) => ordinal > 0 && field.fieldNumber < node.parts[ordinal - 1]!.fieldNumber)) return undefined;
  const coordinate = node.parts.find(field => [5, 6].includes(field.fieldNumber) && field.wireType === 5);
  if (!coordinate || node.parts.filter(field => field.fieldNumber === coordinate.fieldNumber).length !== 1) return undefined;
  const value = readFloat32Value(coordinate), next = Math.fround(value + 1);
  if (!Number.isFinite(value) || !Number.isFinite(next) || Object.is(value, next)) return undefined;
  return { graphIdentity: node.graphIdentity, nodeIdentity: node.nodeIdentity, fieldNumber: coordinate.fieldNumber,
    encoded: encodeFloat32Field(coordinate.fieldNumber, next) };
}
function layoutReplacements(bytes: Uint8Array, mutations: readonly LayoutMutation[]): Replacement[] {
  const nodes = new Map(graphNodes(bytes).map(node => [JSON.stringify([node.graphIdentity, node.nodeIdentity]), node]));
  return mutations.map(mutation => {
    const node = nodes.get(JSON.stringify([mutation.graphIdentity, mutation.nodeIdentity]));
    assert.ok(node, 'Constructed graph node is missing');
    const ordinal = node.parts.findIndex(field => field.fieldNumber === mutation.fieldNumber);
    assert.ok(ordinal >= 0);
    return { path: [...node.path, ordinal], encoded: mutation.encoded };
  });
}

const baseline = load('Conquest_Baseline'), localControl = load('Control_A'), incomingControl = load('Control_B');
const localOrdinary = load('Edited_A'), incomingOrdinary = load('Edited_B');
const previous = load('Conquest_Control_Assisted_Merged'), corrected = load('Conquest_Gameplay_Scalar_Corrected');
const nativeReturn = load('Conquest_Gameplay_Scalar_Corrected Re-Export');
const nativeValues = stripGameplayValueEdits(baseline, baseline, corrected);
assert.equal(nativeValues.edits.length, 3);
exact(nativeValues.stripped, previous, 'Previously accepted gameplay reconstruction');
const returnedValues = new Map(inspectGameplayValues(nativeReturn).map(site => [site.identity, site]));
for (const edit of nativeValues.edits) assert.ok(returnedValues.has(edit.edited.identity) && sameGameplayEncoding(returnedValues.get(edit.edited.identity)!, edit.edited));
const structuredSites = inspectGameplayValues(baseline).filter(site => typeof site.value === 'object');
assert.equal(structuredSites.length, 68);
assert.equal(structuredSites.filter(site => typeof site.value === 'object' && site.value.kind === 'vector').length, 63);
assert.equal(structuredSites.filter(site => typeof site.value === 'object' && site.value.kind === 'list').length, 5);
const uiSites = inspectUiProperties(baseline);
assert.equal(uiSites.length, 87_456);
assert.equal(new Set(uiSites.map(site => site.nodeIdentity)).size, 3_644);
const selectedUiSites = uiSites.slice(0, 256), uiMutations = selectedUiSites.map(site => uiMutation(site));
const nodes = graphNodes(baseline), byGraph = new Map<string, GraphNode[]>();
for (const node of nodes) {
  const group = byGraph.get(node.graphIdentity) ?? [];
  group.push(node); byGraph.set(node.graphIdentity, group);
}
const layoutMutations: LayoutMutation[] = [], selectedGraphs = new Set<string>();
const structuredNodeKeys = new Set(structuredSites.filter(site => site.kind === 'node-input').map(site => {
  const identity = JSON.parse(site.identity) as string[];
  return JSON.stringify([identity[1], identity[2]]);
}));
for (const site of structuredSites.filter(site => site.kind === 'node-input')) {
  const identity = JSON.parse(site.identity) as string[];
  if (selectedGraphs.has(identity[1]!)) continue;
  const graph = byGraph.get(identity[1]!);
  const target = graph?.find(node => node.nodeIdentity === identity[2]);
  const targetMutation = target && layoutMutation(target);
  const companionMutation = graph?.filter(node => node !== target).map(layoutMutation).find(mutation => mutation !== undefined);
  if (!targetMutation || !companionMutation) continue;
  layoutMutations.push(targetMutation, companionMutation);
  selectedGraphs.add(identity[1]!);
  if (selectedGraphs.size === 8) break;
}
assert.equal(selectedGraphs.size, 8);
assert.equal(layoutMutations.length, 16);
const overlappingNodes = layoutMutations.filter(mutation => structuredNodeKeys.has(JSON.stringify([mutation.graphIdentity, mutation.nodeIdentity]))).length;
assert.ok(overlappingNodes >= 8, 'The combined case must overlap graph presentation and typed gameplay on the same existing nodes');
console.log(JSON.stringify({ phase: 'expanded-profile-selection', uiProperties: selectedUiSites.length,
  structuredGameplayValues: structuredSites.length, graphNodes: layoutMutations.length, sharedGraphs: selectedGraphs.size, sameNodeGameplayOverlaps: overlappingNodes }));

const localStructured = structuredSites.filter((_, ordinal) => ordinal % 2 === 0), incomingStructured = structuredSites.filter((_, ordinal) => ordinal % 2 === 1);
const localUi = uiMutations.filter((_, ordinal) => ordinal % 2 === 0), incomingUi = uiMutations.filter((_, ordinal) => ordinal % 2 === 1);
const localLayouts = layoutMutations.filter((_, ordinal) => ordinal % 2 === 0), incomingLayouts = layoutMutations.filter((_, ordinal) => ordinal % 2 === 1);
const localEdited = mutate(localOrdinary, [
  ...gameplayReplacements(localOrdinary, localStructured, nativeValues.edits.filter(edit => edit.original.kind === 'node-input')),
  ...uiReplacements(localOrdinary, localUi), ...layoutReplacements(localOrdinary, localLayouts),
]);
const incomingEdited = mutate(incomingOrdinary, [
  ...gameplayReplacements(incomingOrdinary, incomingStructured, nativeValues.edits.filter(edit => edit.original.kind !== 'node-input')),
  ...uiReplacements(incomingOrdinary, incomingUi), ...layoutReplacements(incomingOrdinary, incomingLayouts),
]);
const expected = mutate(corrected, [
  ...gameplayReplacements(corrected, structuredSites), ...uiReplacements(corrected, uiMutations), ...layoutReplacements(corrected, layoutMutations),
]);
const expectedFingerprint = fingerprint(expected);
assert.equal(expected.byteLength, 21_833_894);
assert.equal(expectedFingerprint, '90d64c6f48592a5680e585a9156181032c4b3a2cda1effa9674b0f95474de377');
console.log(JSON.stringify({ phase: 'expanded-independent-expected', bytes: expected.byteLength, sha256: expectedFingerprint }));
const inputs = { baseline, localControl, incomingControl, localEdited, incomingEdited, confirmedUntouchedControls: true };
const plan = planControlledProjectMerge(inputs);
assert.equal(plan.status, 'ready', 'Combined expanded plan must be ready');
assert.equal(plan.uiPropertyEdits?.length, 256);
assert.equal(plan.graphPresentationEdits?.length, 16);
assert.equal(plan.graphStructureEdits?.length, 0);
assert.equal(plan.gameplayValueEdits?.length, 71);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
const output = resolveControlledProjectMerge(plan, {});
exact(output, expected, 'Expanded combined desktop merge');
console.log(JSON.stringify({ phase: 'expanded-forward', result: 'passed' }));
const reverse = planControlledProjectMerge({ ...inputs, localControl: incomingControl, incomingControl: localControl,
  localEdited: incomingEdited, incomingEdited: localEdited });
assert.equal(reverse.status, 'ready', 'Reversed expanded plan must be ready');
exact(resolveControlledProjectMerge(reverse, {}), expected, 'Reversed expanded contributors');
const outputValues = new Map(inspectGameplayValues(output).map(site => [site.identity, site]));
for (const edit of nativeValues.edits) assert.ok(outputValues.has(edit.edited.identity) && sameGameplayEncoding(outputValues.get(edit.edited.identity)!, edit.edited));

const conflictSite = selectedUiSites[0]!, alternative = uiMutation(conflictSite, 0.25);
const incomingConflict = mutate(incomingEdited, uiReplacements(incomingEdited, [alternative]));
const conflictPlan = planControlledProjectMerge({ ...inputs, incomingEdited: incomingConflict });
assert.equal(conflictPlan.status, 'conflicts');
const conflicts = conflictPlan.uiPropertyEdits!.filter(review => review.source === 'conflict');
assert.equal(conflicts.length, 1);
assert.throws(() => resolveControlledProjectMerge(conflictPlan, {}), /UI property conflict/);
for (const source of ['base', 'local', 'incoming'] as const) {
  const mutations = uiMutations.filter(mutation => mutation.identity !== conflictSite.identity);
  if (source !== 'base') mutations.push(source === 'local' ? uiMutations[0]! : alternative);
  const selectedExpected = mutate(corrected, [
    ...gameplayReplacements(corrected, structuredSites), ...uiReplacements(corrected, mutations), ...layoutReplacements(corrected, layoutMutations),
  ]);
  exact(resolveControlledProjectMerge(conflictPlan, { [conflicts[0]!.id]: source }), selectedExpected, 'Expanded complete UI tuple choice ' + source);
}
for (const name of Object.keys(fingerprints) as (keyof typeof fingerprints)[]) load(name);
console.log(JSON.stringify({
  result: 'passed', inputFingerprintsVerified: 8, inputsUnchanged: true,
  eligibleUiControls: 3_644, eligibleUiPropertySites: 87_456, selectedUiProperties: 256,
  structuredGameplayEdits: 68, retainedNativeGameplayEdits: nativeValues.edits.length,
  retainedLinkedValueWrites: nativeValues.edits.find(edit => edit.original.kind === 'custom-variable')!.edited.members.length,
  movedGraphNodes: 16, sharedGraphs: 8, sameNodeGameplayOverlaps: overlappingNodes,
  retainedSceneEdits: 1, retainedLuaEdits: 1, completeGraphPromotions: 0,
  forwardAndReverseExact: true, explicitUiTupleChoicesVerified: 3,
  expectedBytesConstructedByDirectWireReplacement: true, stressOutputBytes: expected.byteLength, stressOutputFingerprint: expectedFingerprint,
  allAdditionalInputsConstructedInMemory: true, generatedGilFilesWritten: 0,
  nativeUiImportOrRenderedLayoutValidated: false, nativeExpandedGameplayValidated: false, completeDependencyClosure: false,
}, null, 2));
