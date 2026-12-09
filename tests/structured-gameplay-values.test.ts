import assert from 'node:assert/strict';
import test from 'node:test';
import { applyGameplayValueEdits, inspectGameplayValues, sameGameplayValue, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import type { GameplayValue } from '../src/core/gameplay-values.ts';
import { planGameplayValueEdits, resolveGameplayValueEdits } from '../src/core/gameplay-value-plan.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { fixtureGraphValue, rewriteFixturePath, structuredGameplayFixture } from './fixtures/structured-gameplay-fixtures.ts';

const scalar = encodeUnsignedField;
const message = (number: number, fields: readonly Uint8Array[]) => encodeBytesField(number, concatenateBytes(fields));
const text = (number: number, value: string) => encodeBytesField(number, new TextEncoder().encode(value));
const vector = (components: [number, number, number]): GameplayValue => ({ kind: 'vector', components });

function editVariableValue(input: Uint8Array, name: string, edit: (value: WireField) => Uint8Array): Uint8Array {
  const container = readContainer(input);
  return writeContainer(container, rewriteFixturePath(container.payload, [10, 1, 1], fields => concatenateBytes(fields.map(field => {
    if (field.fieldNumber !== 6) return field.encoded;
    const parts = parseWireMessage(field.value);
    const label = parts.find(part => part.fieldNumber === 2);
    if (!label || new TextDecoder().decode(label.value) !== name) return field.encoded;
    return replaceLengthDelimitedPayload(field, concatenateBytes(parts.map(part => part.fieldNumber === 4 ? edit(part) : part.encoded)));
  }))));
}

function replacePayload(value: WireField, payloadNumber: number, payload: Uint8Array): Uint8Array {
  return replaceLengthDelimitedPayload(value, concatenateBytes(parseWireMessage(value.value).map(part => part.fieldNumber === payloadNumber
    ? encodeBytesField(payloadNumber, payload) : part.encoded)));
}

function editInput(input: Uint8Array, index: number, edit: (parts: readonly WireField[]) => Uint8Array): Uint8Array {
  const container = readContainer(input);
  return writeContainer(container, rewriteFixturePath(container.payload, [10, 1, 1, 3], fields => concatenateBytes(fields.map(field => {
    if (field.fieldNumber !== 4) return field.encoded;
    const parts = parseWireMessage(field.value);
    const expectedPort = concatenateBytes([scalar(1, 3n), scalar(2, BigInt(index))]);
    if (!parts[0] || !Buffer.from(parts[0].value).equals(expectedPort)) return field.encoded;
    return replaceLengthDelimitedPayload(field, edit(parts));
  }))));
}

function rawFloat(number: number, bits: number): Uint8Array {
  const field = encodeFloat32Field(number, 0);
  new DataView(field.buffer, field.byteOffset + field.length - 4, 4).setUint32(0, bits, true);
  return field;
}

test('direct structured inventory includes vectors and homogeneous lists without changing linked custom values', () => {
  const input = structuredGameplayFixture();
  const unchanged = input.slice();
  const sites = inspectGameplayValues(input);
  assert.equal(sites.length, 20);
  assert.equal(sites.filter(site => typeof site.value === 'object').length, 11);
  assert.deepEqual(sites.find(site => site.name === 'Vector default')?.value, vector([1, 0, 3]));
  assert.deepEqual(sites.find(site => site.name === 'Boolean list')?.value, { kind: 'list', elementType: 'boolean', values: [true, false] });
  assert.deepEqual(sites.find(site => site.name === 'String list')?.value, { kind: 'list', elementType: 'string', values: ['Original', '雪'] });
  assert.deepEqual(sites.filter(site => site.kind === 'custom-variable').map(site => [site.name, site.value, site.members.length]),
    [['Maximum', 100, 3], ['Captured', false, 3], ['Label', 'Original label', 3]]);
  assert.deepEqual(stripGameplayValueEdits(input, input, structuredGameplayFixture()).edits, []);
  assert.deepEqual(input, unchanged);
});

test('structured and scalar edits combine with scene and Lua changes in either contributor order', () => {
  const baseline = structuredGameplayFixture();
  const local = { position: 8, firstSource: 'return 11\n', recovery: 55, countdown: -2,
    nodeVector: [0, 9, -1] as [number, number, number], nodeIntegerList: [9, 9, -2], nodeBooleanList: [true, false],
    nodeFloatList: [-1.5], nodeVectorList: [[2, 3, 0], [0, 0, 0]] as [number, number, number][] };
  const incoming = { secondSource: 'return 22\n', maximum: 101, enabled: true,
    vector: [9, 0, -3] as [number, number, number], integerList: [], booleanList: [], floatList: [3.25, -2.5],
    stringList: ['雪', '', 'shared'], vectorList: [[4, 5, 6]] as [number, number, number][] };
  const inputs = {
    baseline, localControl: structuredGameplayFixture({ projectIdentity: 101n }),
    localEdited: structuredGameplayFixture({ ...local, projectIdentity: 101n }),
    incomingControl: structuredGameplayFixture({ projectIdentity: 102n }),
    incomingEdited: structuredGameplayFixture({ ...incoming, projectIdentity: 102n }), confirmedUntouchedControls: true,
  };
  const expected = structuredGameplayFixture({ ...local, ...incoming });
  for (const contributors of [inputs, { ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited }]) {
    const plan = planControlledProjectMerge(contributors);
    assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
    assert.equal(plan.gameplayValueEdits?.length, 15);
    assert.equal(plan.luaSourceEdits?.length, 2);
    assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  }
});

test('vector axes and list elements remain one atomic source choice per value', () => {
  const baseline = structuredGameplayFixture();
  const local = structuredGameplayFixture({ vector: [8, 0, 3], integerList: [1, 2, 3] });
  const incoming = structuredGameplayFixture({ vector: [1, 7, 3], integerList: [9, 2] });
  const plan = planGameplayValueEdits(stripGameplayValueEdits(baseline, baseline, local).edits,
    stripGameplayValueEdits(baseline, baseline, incoming).edits);
  assert.equal(plan.reviews.length, 2);
  assert.ok(plan.reviews.every(review => review.source === 'conflict' && !review.encodingConflict));
  assert.throws(() => resolveGameplayValueEdits(baseline, plan, {}), /Resolve every/);
  for (const [source, expected] of [['base', baseline], ['local', local], ['incoming', incoming]] as const) {
    assert.deepEqual(resolveGameplayValueEdits(baseline, plan, Object.fromEntries(plan.reviews.map(review => [review.id, source]))), expected);
  }
  const vectorReview = plan.reviews.find(review => review.name === 'Vector default')!;
  const listReview = plan.reviews.find(review => review.name === 'Integer list')!;
  assert.deepEqual(resolveGameplayValueEdits(baseline, plan, { [vectorReview.id]: 'local', [listReview.id]: 'incoming' }),
    structuredGameplayFixture({ vector: [8, 0, 3], integerList: [9, 2] }));
});

test('equal structured changes deduplicate only when their complete encodings agree', () => {
  const baseline = structuredGameplayFixture();
  const edited = structuredGameplayFixture({ vector: [8, 0, 3], integerList: [7, 8] });
  const originalEdits = stripGameplayValueEdits(baseline, baseline, edited).edits;
  const identical = planGameplayValueEdits(originalEdits, structuredClone(originalEdits));
  assert.ok(identical.reviews.every(review => review.source === 'both'));
  assert.deepEqual(resolveGameplayValueEdits(baseline, identical, {}), edited);
  const differentVectorEncoding = editVariableValue(edited, 'Vector default', () => fixtureGraphValue(4, 12, vector([8, 0, 3]), { explicitZeroAxes: true }));
  const differentEncodings = editVariableValue(differentVectorEncoding, 'Integer list', () => fixtureGraphValue(4, 8,
    { kind: 'list', elementType: 'integer', values: [7, 8] }, { includeValueSetFlag: false }));
  const concurrent = stripGameplayValueEdits(baseline, baseline, differentEncodings).edits;
  const conflict = planGameplayValueEdits(originalEdits, concurrent);
  assert.equal(conflict.reviews.length, 2);
  assert.ok(conflict.reviews.every(review => review.source === 'conflict' && review.encodingConflict));
  for (const [source, expected] of [['base', baseline], ['local', edited], ['incoming', differentEncodings]] as const) {
    assert.deepEqual(resolveGameplayValueEdits(baseline, conflict, Object.fromEntries(conflict.reviews.map(review => [review.id, source]))), expected);
  }
});

test('encoding-only changes remain unextracted and structured equality preserves numeric distinctions', () => {
  const baseline = structuredGameplayFixture();
  const changedEncoding = editVariableValue(baseline, 'Vector default', () => fixtureGraphValue(4, 12, vector([1, 0, 3]), { explicitZeroAxes: true }));
  const result = stripGameplayValueEdits(baseline, baseline, changedEncoding);
  assert.deepEqual(result.edits, []);
  assert.deepEqual(result.stripped, changedEncoding);
  assert.notDeepEqual(result.stripped, baseline);
  assert.equal(sameGameplayValue(vector([0, 1, 2]), vector([-0, 1, 2])), false);
  assert.equal(sameGameplayValue({ kind: 'list', elementType: 'integer', values: [1] }, { kind: 'list', elementType: 'float', values: [1] }), false);
  assert.equal(sameGameplayValue({ kind: 'list', elementType: 'vector', values: [{ kind: 'vector', components: [1, 2, 3] }] },
    { kind: 'list', elementType: 'vector', values: [{ kind: 'vector', components: [1, 2, 3] }] }), true);
});

test('nested public review and input edits cannot mutate private structured decisions', () => {
  const baseline = structuredGameplayFixture();
  const localBytes = structuredGameplayFixture({ vectorList: [[4, 5, 6]] });
  const local = stripGameplayValueEdits(baseline, baseline, localBytes).edits;
  const incoming = stripGameplayValueEdits(baseline, baseline, structuredGameplayFixture({ vectorList: [[7, 8, 9]] })).edits;
  const plan = planGameplayValueEdits(local, incoming);
  const review = plan.reviews[0]!;
  const identity = review.id;
  assert.ok(typeof review.local === 'object' && review.local.kind === 'list' && review.local.elementType === 'vector');
  review.local.values[0]!.components.fill(100);
  review.local.values.length = 0;
  const editValue = local[0]!.edited.value;
  assert.ok(typeof editValue === 'object' && editValue.kind === 'list' && editValue.elementType === 'vector');
  editValue.values[0]!.components.fill(200);
  local[0]!.edited.members[0]!.encoded.fill(0);
  plan.reviews.length = 0;
  assert.throws(() => resolveGameplayValueEdits(baseline, plan, {}), /Resolve every/);
  assert.deepEqual(resolveGameplayValueEdits(baseline, plan, { [identity]: 'local' }), localBytes);
});

test('unknown, duplicate, noncanonical and nonfinite vector payloads are not admitted', () => {
  const baseline = structuredGameplayFixture();
  const rejectedPayloads = [
    new Uint8Array(), message(2, []), message(1, [encodeFloat32Field(1, 1), encodeFloat32Field(1, 2)]),
    message(1, [encodeFloat32Field(2, 1), encodeFloat32Field(1, 2)]), message(1, [encodeFloat32Field(4, 1)]),
    message(1, [scalar(1, 1n)]), message(1, [rawFloat(1, 0x80000000)]), message(1, [rawFloat(1, 0x7f800000)]),
    message(1, [rawFloat(1, 0x7fc00000)]), concatenateBytes([message(1, []), scalar(5, 1n)]),
    Uint8Array.from([0x8a, 0x00, 0x00]),
  ];
  for (const payload of rejectedPayloads) {
    const changed = editVariableValue(baseline, 'Vector default', value => replacePayload(value, 107, payload));
    assert.equal(inspectGameplayValues(changed).some(site => site.name === 'Vector default'), false);
    assert.deepEqual(stripGameplayValueEdits(baseline, baseline, changed).edits, []);
  }
});

test('direct typed envelopes reject client or reference descriptors and unsupported metadata', () => {
  const baseline = structuredGameplayFixture();
  const descriptors = [
    message(4, [scalar(1, 2n), message(101, [scalar(2, 11n)])]),
    message(4, [scalar(1, 1n), message(100, [scalar(1, 1n)])]),
    message(4, [scalar(1, 1n), message(100, [scalar(1, 12n), scalar(1, 12n)])]),
    message(4, [scalar(1, 1n), message(100, [scalar(1, 12n), scalar(100, 100n)])]),
  ];
  const mutations: Array<(value: WireField) => Uint8Array> = descriptors.map(descriptor => value => replaceLengthDelimitedPayload(value,
    concatenateBytes(parseWireMessage(value.value).map(part => part.fieldNumber === 4 ? descriptor : part.encoded))));
  mutations.push(
    value => replaceLengthDelimitedPayload(value, concatenateBytes([value.value, scalar(5, 1n)])),
    value => replaceLengthDelimitedPayload(value, concatenateBytes([value.value, scalar(2, 1n)])),
    value => replaceLengthDelimitedPayload(value, concatenateBytes(parseWireMessage(value.value).map(part => part.fieldNumber === 2 ? scalar(2, 0n) : part.encoded))),
    value => message(4, [scalar(1, 10000n), message(110, [scalar(1, 0n), encodeBytesField(2, value.value)])]),
    value => concatenateBytes([Uint8Array.from([0xa2, 0x00]), value.encoded.subarray(1)]),
  );
  for (const mutation of mutations) {
    const changed = editVariableValue(baseline, 'Vector default', mutation);
    assert.equal(inspectGameplayValues(changed).some(site => site.name === 'Vector default'), false);
  }
});

test('lists reject mixed types, nested lists, references and unexpected storage records', () => {
  const baseline = structuredGameplayFixture();
  const payloads = [
    fixtureGraphValue(1, 6, 'unexpected'), fixtureGraphValue(1, 4, true),
    fixtureGraphValue(1, 8, { kind: 'list', elementType: 'integer', values: [1] }),
    message(1, [scalar(1, 1n), message(4, [scalar(1, 1n), message(100, [scalar(1, 1n)])]), message(101, [scalar(1, 44n)])]),
    fixtureGraphValue(2, 3, 1), scalar(1, 1n),
    concatenateBytes([fixtureGraphValue(1, 3, 1), message(2, [])]),
  ];
  for (const payload of payloads) {
    const changed = editVariableValue(baseline, 'Integer list', value => replacePayload(value, 109, payload));
    assert.equal(inspectGameplayValues(changed).some(site => site.name === 'Integer list'), false);
    assert.deepEqual(stripGameplayValueEdits(baseline, baseline, changed).edits, []);
  }
  const badVectorItem = editVariableValue(baseline, 'Vector list', value => replacePayload(value, 109, fixtureGraphValue(1, 5, 1)));
  assert.equal(inspectGameplayValues(badVectorItem).some(site => site.name === 'Vector list'), false);
});

test('list limits reject oversized items, invalid scalars and excess aggregate strings', () => {
  const baseline = structuredGameplayFixture();
  for (const [name, type, value] of [
    ['Integer list', 8, { kind: 'list', elementType: 'integer', values: Array.from({ length: 257 }, () => 1) }],
    ['Integer list', 8, { kind: 'list', elementType: 'integer', values: [1_000_001] }],
    ['String list', 11, { kind: 'list', elementType: 'string', values: ['x'.repeat(16_385)] }],
    ['String list', 11, { kind: 'list', elementType: 'string', values: Array.from({ length: 5 }, () => 'x'.repeat(16_384)) }],
  ] as Array<[string, number, GameplayValue]>) {
    const changed = editVariableValue(baseline, name, () => fixtureGraphValue(4, type, value));
    assert.equal(inspectGameplayValues(changed).some(site => site.name === name), false);
  }
  for (const [name, type, payloadNumber, leaf] of [
    ['Boolean list', 4, 106, scalar(1, 2n)], ['Float list', 5, 104, rawFloat(1, 0x80000000)],
    ['Float list', 5, 104, rawFloat(1, 0x7fc00000)], ['String list', 6, 105, encodeBytesField(1, Uint8Array.of(0xc3, 0x28))],
  ] as Array<[string, number, number, Uint8Array]>) {
    const element = parseWireMessage(fixtureGraphValue(1, type, type === 6 ? '' : 0))[0]!;
    const changed = editVariableValue(baseline, name, value => replacePayload(value, 109, replacePayload(element, payloadNumber, leaf)));
    assert.equal(inspectGameplayValues(changed).some(site => site.name === name), false);
  }
  const maximum = structuredGameplayFixture({ integerList: Array.from({ length: 256 }, (_, index) => index),
    stringList: Array.from({ length: 4 }, () => 'x'.repeat(16_384)) });
  assert.ok(inspectGameplayValues(maximum).some(site => site.name === 'Integer list'));
  assert.ok(inspectGameplayValues(maximum).some(site => site.name === 'String list'));
});

test('string input references, connected values and mismatched port signatures stay blocked', () => {
  const baseline = structuredGameplayFixture();
  const cases = [
    editInput(baseline, 4, parts => concatenateBytes(parts.map(part => part.fieldNumber === 3
      ? fixtureGraphValue(3, 11, { kind: 'list', elementType: 'string', values: ['Reference'] }) : part.fieldNumber === 4 ? scalar(4, 11n) : part.encoded))),
    editInput(baseline, 4, parts => concatenateBytes(parts.map(part => part.fieldNumber === 3
      ? fixtureGraphValue(3, 6, 'Reference') : part.fieldNumber === 4 ? scalar(4, 6n) : part.encoded))),
    editInput(baseline, 4, parts => concatenateBytes([...parts.map(part => part.encoded), message(5, [scalar(1, 8n)])])),
    editInput(baseline, 4, parts => concatenateBytes(parts.map(part => part.fieldNumber === 2
      ? message(2, [scalar(1, 3n), scalar(2, 99n)]) : part.encoded))),
  ];
  for (const changed of cases) {
    assert.equal(inspectGameplayValues(changed).some(site => site.kind === 'node-input' && site.name === 'Node 8, input 4'), false);
  }
});

test('changed pin context cannot be disguised as an independent vector value edit', () => {
  const baseline = structuredGameplayFixture();
  const changed = editInput(structuredGameplayFixture({ nodeVector: [8, 9, 10] }), 3,
    parts => concatenateBytes([...parts.map(part => part.encoded), scalar(7, 1n)]));
  assert.deepEqual(stripGameplayValueEdits(baseline, baseline, changed).edits, []);
  const edits = stripGameplayValueEdits(baseline, baseline, structuredGameplayFixture({ nodeVector: [8, 9, 10] })).edits;
  assert.throws(() => applyGameplayValueEdits(changed, edits), /context or linked group/);
});

test('many individually bounded lists fail the aggregate inspection budget instead of returning partial admission', () => {
  const container = readContainer(structuredGameplayFixture({ integerList: Array.from({ length: 256 }, (_, index) => index) }));
  const payload = rewriteFixturePath(container.payload, [10, 1, 1], fields => {
    const template = fields.filter(field => field.fieldNumber === 6).find(field =>
      parseWireMessage(field.value).some(part => part.fieldNumber === 2 && new TextDecoder().decode(part.value) === 'Integer list'))!;
    const parts = parseWireMessage(template.value);
    const variables = Array.from({ length: 400 }, (_, index) => replaceLengthDelimitedPayload(template,
      concatenateBytes(parts.map(part => part.fieldNumber === 2 ? text(2, `Bounded list ${index}`) : part.encoded))));
    return concatenateBytes([...fields.filter(field => field.fieldNumber !== 6).map(field => field.encoded), ...variables]);
  });
  const input = writeContainer(container, payload), unchanged = input.slice();
  assert.throws(() => inspectGameplayValues(input), /Gameplay value inspection exceeds its (parsed-field|parsed-byte|decoded-value) limit/);
  assert.deepEqual(input, unchanged);
});
