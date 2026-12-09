import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUiPropertyEdits, inspectUiProperties, stripUiPropertyEdits, uiPropertyLimits } from '../src/core/ui-property-edits.ts';
import type { UiPropertyKind, UiPropertyTuple } from '../src/core/ui-property-edits.ts';
import { planUiPropertyEdits, resolveUiPropertyEdits, splitUiPropertyResolutions } from '../src/core/ui-property-plan.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import { rewriteUiFixture, uiPropertyFixture } from './fixtures/ui-property-fixtures.ts';
import type { UiFixtureNodeOptions } from './fixtures/ui-property-fixtures.ts';

function firstNode(properties: Partial<Record<UiPropertyKind, UiPropertyTuple>> = {}): UiFixtureNodeOptions {
  return { identity: 1001n, name: 'Panel', children: [1002n], platforms: { 0: properties } };
}
function secondNode(properties: Partial<Record<UiPropertyKind, UiPropertyTuple>> = {}): UiFixtureNodeOptions {
  return { identity: 1002n, name: 'Panel', parent: 1001n, platforms: { 1: properties } };
}
function changed(first: Partial<Record<UiPropertyKind, UiPropertyTuple>> = {}, second: Partial<Record<UiPropertyKind, UiPropertyTuple>> = {}): Uint8Array {
  return uiPropertyFixture({ uiNodes: [firstNode(first), secondNode(second)] });
}
function edits(baseline: Uint8Array, edited: Uint8Array) { return stripUiPropertyEdits(baseline, baseline, edited).edits; }
function rewriteParts(bytes: Uint8Array, path: readonly number[], transform: (parts: readonly import('../src/core/vendor/binary/wire.ts').WireField[]) => readonly Uint8Array[]): Uint8Array {
  return rewriteUiFixture(bytes, path, field => replaceLengthDelimitedPayload(field, concatenateBytes(transform(parseWireMessage(field.value)))));
}

test('UI inventory separates repeated names, platform identities and vector dimensions without executing payloads', () => {
  const baseline = uiPropertyFixture(), retained = baseline.slice();
  const sites = inspectUiProperties(baseline);
  assert.equal(sites.length, 48);
  assert.equal(new Set(sites.map(site => site.identity)).size, 48);
  assert.deepEqual([...new Set(sites.map(site => site.nodeName))], ['Panel']);
  assert.deepEqual([...new Set(sites.map(site => site.nodeIdentity))], ['1001', '1002']);
  assert.equal(new Set(sites.map(site => site.contextFingerprint)).size, 1);
  assert(sites.every(site => site.value.length === (site.kind === 'scale' ? 3 : 2)));
  assert.deepEqual(sites.find(site => site.kind === 'anchor-min')!.value, [0, 0]);
  assert.deepEqual(baseline, retained);
});

for (const [kind, value] of [
  ['scale', [2, 3, 4]], ['anchor-min', [0.2, 0.4]], ['anchor-max', [0.8, 0.6]],
  ['position', [-15, 0]], ['size', [240, 90]], ['pivot', [0.25, 0.75]],
] as const) test('exact existing UI ' + kind + ' extraction retains unrelated bytes and reverses the edit', () => {
  const baseline = uiPropertyFixture(), edited = changed({ [kind]: value });
  const before = baseline.slice(), after = edited.slice();
  const extracted = stripUiPropertyEdits(baseline, baseline, edited);
  assert.equal(extracted.edits.length, 1);
  assert.equal(extracted.edits[0]!.original.kind, kind);
  assert.deepEqual(extracted.stripped, baseline);
  assert.deepEqual(applyUiPropertyEdits(baseline, extracted.edits), edited);
  assert.deepEqual(applyUiPropertyEdits(edited, extracted.edits.map(edit => ({ original: edit.edited, edited: edit.original }))), baseline);
  assert.deepEqual(baseline, before);
  assert.deepEqual(edited, after);
});

test('different controls, platforms and properties combine in both contributor orders', () => {
  const baseline = uiPropertyFixture();
  const local = edits(baseline, changed({ position: [25, 40] }));
  const incoming = edits(baseline, changed({ size: [150, 75] }, { pivot: [0.3, 0.4] }));
  const expected = changed({ position: [25, 40], size: [150, 75] }, { pivot: [0.3, 0.4] });
  for (const [first, second] of [[local, incoming], [incoming, local]]) {
    const plan = planUiPropertyEdits(first!, second!);
    assert.equal(plan.reviews.length, 3);
    assert.deepEqual(resolveUiPropertyEdits(baseline, plan, {}), expected);
  }
});

test('conflicting axes require one complete vector source and preserve private plan state', () => {
  const baseline = uiPropertyFixture(), local = changed({ position: [25, 20] }), incoming = changed({ position: [10, 40] });
  const localEdits = edits(baseline, local), incomingEdits = edits(baseline, incoming);
  const plan = planUiPropertyEdits(localEdits, incomingEdits), identity = plan.reviews[0]!.id;
  assert.equal(plan.reviews[0]!.source, 'conflict');
  assert.throws(() => resolveUiPropertyEdits(baseline, plan, {}), /Resolve every UI/);
  plan.reviews[0]!.source = 'both';
  localEdits[0]!.edited.encoded.fill(0);
  for (const [source, expected] of [['base', baseline], ['local', local], ['incoming', incoming]] as const)
    assert.deepEqual(resolveUiPropertyEdits(baseline, plan, { [identity]: source }), expected);
  assert.throws(() => resolveUiPropertyEdits(baseline, structuredClone(plan), { [identity]: 'base' }), /no longer available/);
});

test('equal values with distinct exact zero encodings remain an explicit encoding conflict', () => {
  const baseline = uiPropertyFixture(), omittedZero = changed({ position: [0, 20] });
  const site = inspectUiProperties(omittedZero).find(candidate => candidate.nodeIdentity === '1001' && candidate.platform === 0 && candidate.kind === 'position')!;
  const explicitZero = rewriteUiFixture(omittedZero, site.path, field => encodeBytesField(field.fieldNumber,
    concatenateBytes([encodeFloat32Field(501, 0), encodeFloat32Field(502, 20)])));
  const plan = planUiPropertyEdits(edits(baseline, omittedZero), edits(baseline, explicitZero));
  assert.equal(plan.reviews[0]!.source, 'conflict');
  assert.equal(plan.reviews[0]!.encodingConflict, true);
  assert.deepEqual(resolveUiPropertyEdits(baseline, plan, { [plan.reviews[0]!.id]: 'incoming' }), explicitZero);
});

test('identical vectors are applied once and ordinary resolutions remain separate', () => {
  const baseline = uiPropertyFixture(), edited = changed({ position: [9, 0] }), extracted = edits(baseline, edited);
  const plan = planUiPropertyEdits(extracted, extracted);
  assert.equal(plan.reviews[0]!.source, 'both');
  assert.deepEqual(resolveUiPropertyEdits(baseline, plan, {}), edited);
  assert.throws(() => resolveUiPropertyEdits(baseline, plan, { [plan.reviews[0]!.id]: 'base' }), /Unknown UI/);
  const split = splitUiPropertyResolutions(plan, { 'ordinary-object:9': 'incoming' });
  assert.equal(split.ordinary['ordinary-object:9'], 'incoming');
  assert.equal(split.selected.length, 1);
  const hostile = Object.create(null);
  Object.defineProperty(hostile, 'anything', { get() { throw new Error('Getter must not run'); } });
  assert.throws(() => splitUiPropertyResolutions(plan, hostile), /explicit source/);
});

test('control UI must match the whole baseline while unrelated native roots stay intact', () => {
  const baseline = uiPropertyFixture(), control = uiPropertyFixture({ projectIdentity: 777n });
  const edited = uiPropertyFixture({ projectIdentity: 777n, uiNodes: [firstNode({ position: [50, 60] }), secondNode()] });
  const extracted = stripUiPropertyEdits(baseline, control, edited);
  assert.deepEqual(extracted.stripped, control);
  assert.deepEqual(applyUiPropertyEdits(baseline, extracted.edits), changed({ position: [50, 60] }));
  assert.throws(() => stripUiPropertyEdits(baseline, changed({}, { size: [1, 2] }), edited), /entire untouched-control UI/);
});

test('identity, name, hierarchy, binding, style and opaque metadata changes cannot accompany a vector', () => {
  const baseline = uiPropertyFixture(), edited = changed({ position: [50, 60] });
  const target = inspectUiProperties(edited)[0]!;
  const nodePath = target.path.slice(0, 1), layoutPath = target.path.slice(0, 2), rectanglePath = target.path.slice(0, -1);
  const variants = [
    uiPropertyFixture({ uiNodes: [{ ...firstNode({ position: [50, 60] }), name: 'Renamed' }, secondNode()] }),
    uiPropertyFixture({ uiNodes: [{ ...firstNode({ position: [50, 60] }), opaqueValue: 8n }, secondNode()] }),
    uiPropertyFixture({ uiNodes: [{ ...firstNode({ position: [50, 60] }), children: [] }, { ...secondNode(), parent: undefined }] }),
    rewriteParts(edited, nodePath, fields => fields.map(field => field.fieldNumber === 502 ? encodeBytesField(502, encodeUnsignedField(501, 88n)) : field.encoded)),
    rewriteParts(edited, layoutPath, fields => fields.map(field => field.fieldNumber === 11 ? encodeBytesField(11, encodeUnsignedField(501, 1n)) : field.encoded)),
    rewriteParts(edited, rectanglePath, fields => fields.map(field => field.fieldNumber === 508 ? encodeBytesField(508, encodeFloat32Field(3, 30)) : field.encoded)),
    rewriteParts(edited, nodePath, fields => fields.map((field, ordinal) => ordinal === 5 ? encodeBytesField(505, concatenateBytes([
      encodeBytesField(73, new Uint8Array()), encodeUnsignedField(501, 63n), encodeUnsignedField(502, 83n), encodeBytesField(503, encodeUnsignedField(999, 2n)),
    ])) : field.encoded)),
  ];
  for (const variant of variants) assert.throws(() => edits(baseline, variant), /Unsupported UI|No supported UI|Missing|Duplicate/);
});

test('duplicate roots, controls, slots and implicit or explicit platform zero are refused', () => {
  const baseline = uiPropertyFixture(), target = inspectUiProperties(baseline)[0]!;
  const duplicateSlot = rewriteParts(baseline, target.path.slice(0, 1), fields => [...fields.map(field => field.encoded), fields[target.path[1]!]!.encoded]);
  const duplicatePlatform = rewriteParts(baseline, target.path.slice(0, 5), fields => fields.map((field, ordinal) => ordinal !== 1 ? field.encoded
    : replaceLengthDelimitedPayload(field, concatenateBytes(parseWireMessage(field.value).map(part => part.fieldNumber === 501 ? encodeUnsignedField(501, 0n) : part.encoded)))));
  const duplicateRoot = (() => {
    const container = readContainer(baseline), roots = parseWireMessage(container.payload);
    return writeContainer(container, concatenateBytes([...roots.map(field => field.encoded), roots.find(field => field.fieldNumber === 9)!.encoded]));
  })();
  const duplicateIdentity = uiPropertyFixture({ uiNodes: [{ identity: 1001n }, { identity: 1001n }], uiRoots: [1001n] });
  for (const variant of [duplicateSlot, duplicatePlatform, duplicateRoot, duplicateIdentity])
    assert.throws(() => inspectUiProperties(variant), /Duplicate/);
});

test('malformed float coordinates, unknown vector leaves and nonfinite values are rejected', () => {
  const baseline = uiPropertyFixture(), target = inspectUiProperties(baseline).find(site => site.kind === 'position')!;
  const nonfinite = encodeFloat32Field(501, 1);
  new DataView(nonfinite.buffer, nonfinite.byteOffset + nonfinite.byteLength - 4, 4).setFloat32(0, Number.NaN, true);
  for (const payload of [
    concatenateBytes([encodeFloat32Field(501, 1), encodeFloat32Field(501, 2)]),
    encodeUnsignedField(501, 1n), encodeFloat32Field(503, 2), nonfinite,
  ]) {
    const malformed = rewriteUiFixture(baseline, target.path, field => encodeBytesField(field.fieldNumber, payload));
    assert.throws(() => inspectUiProperties(malformed), /coordinates|finite/);
  }
  const forged = edits(baseline, changed({ position: [1, 2] }));
  forged[0]!.edited.value = [3, 4];
  assert.throws(() => applyUiPropertyEdits(baseline, forged), /does not match/);
});

test('forest validation detects unresolved references and cycles without recursive depth assumptions', () => {
  const chainLength = 3_000;
  const nodes = Array.from({ length: chainLength }, (_, ordinal): UiFixtureNodeOptions => ({
    identity: BigInt(ordinal + 1), name: '', omitLayout: true,
    parent: ordinal === 0 ? undefined : BigInt(ordinal), children: ordinal + 1 < chainLength ? [BigInt(ordinal + 2)] : [],
  }));
  assert.deepEqual(inspectUiProperties(uiPropertyFixture({ uiNodes: nodes })), []);
  nodes[0]!.parent = BigInt(chainLength);
  nodes[chainLength - 1]!.children = [1n];
  assert.throws(() => inspectUiProperties(uiPropertyFixture({ uiNodes: nodes, uiRoots: [] })), /cycle/);
  assert.throws(() => inspectUiProperties(uiPropertyFixture({ uiNodes: [{ identity: 7n, children: [999n] }] })), /not reciprocal/);
});

test('UI name, input, node and selected-edit limits fail closed', () => {
  assert.throws(() => inspectUiProperties(new Uint8Array(uiPropertyLimits.inputBytes + 1)), /64 MiB/);
  assert.throws(() => inspectUiProperties(uiPropertyFixture({ uiNodes: [{ identity: 1n, name: '雪'.repeat(342) }] })), /1,024/);
  const tooManyNodes = Array.from({ length: uiPropertyLimits.nodes + 1 }, (_, ordinal): UiFixtureNodeOptions => ({ identity: BigInt(ordinal + 1), name: '', omitLayout: true }));
  assert.throws(() => inspectUiProperties(uiPropertyFixture({ uiNodes: tooManyNodes })), /control count/);
  const baseline = uiPropertyFixture(), extracted = edits(baseline, changed({ position: [1, 2] }));
  assert.throws(() => planUiPropertyEdits(Array.from({ length: uiPropertyLimits.edits + 1 }, () => extracted[0]!), []), /Too many/);
  const firstName = [1, 3, 0, 0];
  const malformedName = rewriteUiFixture(baseline, firstName, field => encodeBytesField(field.fieldNumber, Uint8Array.of(0xc3, 0x28)));
  assert.throws(() => inspectUiProperties(malformedName), /encoded data|UTF-8|encoding/);
});
