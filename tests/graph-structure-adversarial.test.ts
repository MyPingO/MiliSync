import assert from 'node:assert/strict';
import test from 'node:test';
import { applyControlledGraphEdits, controlledGraphChangeIdentities, stripControlledGraphEdits, validateControlledGraphEdit } from '../src/core/graph-structure-edits.ts';
import { planGraphStructureEdits, resolveGraphStructureEdits } from '../src/core/graph-structure-plan.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { graphFixture, graphFixtureRecord, rewriteGraphFixture } from './fixtures/graph-structure-fixtures.ts';

function edits(baseline: Uint8Array, edited: Uint8Array) { return stripControlledGraphEdits(baseline, baseline, edited).edits; }
function rewriteNode(bytes: Uint8Array, identity: bigint, transform: (parts: readonly WireField[]) => readonly Uint8Array[]): Uint8Array {
  return rewriteGraphFixture(bytes, 0, parts => parts.map(part => {
    if (part.fieldNumber !== 3) return part.encoded;
    const fields = parseWireMessage(part.value), index = fields.find(field => field.fieldNumber === 1)!;
    return readUnsignedValue(index) === identity ? replaceLengthDelimitedPayload(part, concatenateBytes(transform(fields))) : part.encoded;
  }));
}
function rewriteFirstFlowConnection(bytes: Uint8Array, transform: (parts: readonly WireField[]) => readonly Uint8Array[]): Uint8Array {
  return rewriteNode(bytes, 1n, parts => parts.map(part => part.fieldNumber === 4
    ? replaceLengthDelimitedPayload(part, concatenateBytes(parseWireMessage(part.value).map(pinPart => pinPart.fieldNumber === 5
      ? replaceLengthDelimitedPayload(pinPart, concatenateBytes(transform(parseWireMessage(pinPart.value)))) : pinPart.encoded))) : part.encoded));
}
function rewriteGraphCollection(bytes: Uint8Array, transform: (parts: readonly WireField[]) => readonly Uint8Array[]): Uint8Array {
  const container = readContainer(bytes);
  return writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(root => root.fieldNumber === 10
    ? replaceLengthDelimitedPayload(root, concatenateBytes(transform(parseWireMessage(root.value)))) : root.encoded)));
}

test('forged plans, mutated public summaries and caller-owned bytes cannot redirect export', () => {
  const baseline = graphFixture(), local = graphFixture({ firstGraph: { addNode: true } }), incoming = graphFixture({ firstGraph: { moveFirstNode: 55 } });
  const firstEdits = edits(baseline, local), secondEdits = edits(baseline, incoming);
  const plan = planGraphStructureEdits(firstEdits, secondEdits), identity = plan.reviews[0]!.id;
  firstEdits[0]!.edited.fill(0);
  secondEdits[0]!.original.fill(0);
  plan.reviews[0]!.name = 'Changed summary';
  plan.reviews[0]!.source = 'local';
  plan.reviews.length = 0;
  assert.throws(() => resolveGraphStructureEdits(baseline, plan, {}), /Resolve every graph/);
  assert.deepEqual(resolveGraphStructureEdits(baseline, plan, { [identity]: 'local' }), local);
  assert.deepEqual(resolveGraphStructureEdits(baseline, plan, { [identity]: 'incoming' }), incoming);
  assert.throws(() => resolveGraphStructureEdits(baseline, { reviews: [] }, {}), /no longer available/);
});

test('graph choices reject accessors, inherited choices, symbols, unknown IDs and invalid values', () => {
  const baseline = graphFixture();
  const plan = planGraphStructureEdits(edits(baseline, graphFixture({ firstGraph: { addNode: true } })), edits(baseline, graphFixture({ firstGraph: { removeLastNode: true } })));
  const identity = plan.reviews[0]!.id;
  let accessorInvoked = false;
  const accessor = Object.defineProperty({}, identity, { get() { accessorInvoked = true; return 'local'; } });
  assert.throws(() => resolveGraphStructureEdits(baseline, plan, accessor), /explicit source/);
  assert.equal(accessorInvoked, false);
  for (const choices of [Object.create({ [identity]: 'local' }), { [identity]: 'other' }, { [identity]: 'local', [Symbol('choice')]: 'incoming' },
    { [identity]: 'local', 'graph-structure:unknown': 'local' }, []]) {
    assert.throws(() => resolveGraphStructureEdits(baseline, plan, choices as Record<string, 'local'>), /source|Unknown/);
  }
});

test('duplicate edit identities, conflicting baselines and stale contexts are refused', () => {
  const baseline = graphFixture(), localEdits = edits(baseline, graphFixture({ firstGraph: { addNode: true } }));
  assert.throws(() => planGraphStructureEdits([...localEdits, ...localEdits], []), /Duplicate graph/);
  assert.throws(() => applyControlledGraphEdits(baseline, [...localEdits, ...localEdits]), /Duplicate selected graph/);
  const differentBase = graphFixture({ firstGraph: { moveFirstNode: 11 } });
  const otherEdits = edits(differentBase, graphFixture({ firstGraph: { moveFirstNode: 12 } }));
  assert.throws(() => planGraphStructureEdits(localEdits, otherEdits), /shared graph/);
  assert.throws(() => applyControlledGraphEdits(differentBase, localEdits), /selected graph context/);
  assert.throws(() => validateControlledGraphEdit({ ...localEdits[0]!, identity: 'forged' }), /identity is inconsistent/);
});

test('graph creation, deletion, reorder, rename and identity changes remain blocked', () => {
  const baseline = graphFixture();
  const variants = [
    rewriteGraphCollection(baseline, fields => fields.slice(1).map(field => field.encoded)),
    rewriteGraphCollection(baseline, fields => [...fields.map(field => field.encoded), encodeBytesField(1, graphFixtureRecord(7n, 'New graph'))]),
    rewriteGraphCollection(baseline, fields => [...fields].reverse().map(field => field.encoded)),
    rewriteGraphFixture(baseline, 0, fields => fields.map(field => field.fieldNumber === 2 ? encodeBytesField(2, new TextEncoder().encode('Renamed')) : field.encoded)),
    rewriteGraphFixture(baseline, 0, fields => fields.map(field => field.fieldNumber === 1 ? replaceLengthDelimitedPayload(field,
      concatenateBytes(parseWireMessage(field.value).map(part => part.fieldNumber === 5 ? encodeUnsignedField(5, 9n) : part.encoded))) : field.encoded)),
  ];
  for (const variant of variants) assert.throws(() => edits(baseline, variant), /whole graphs|identity, name or collection order/);
});

test('duplicate node IDs, graph IDs and graph roots are refused when changed', () => {
  const baseline = graphFixture();
  const duplicateNode = rewriteGraphFixture(baseline, 0, fields => [...fields.map(field => field.encoded), fields.find(field => field.fieldNumber === 3)!.encoded]);
  assert.throws(() => edits(baseline, duplicateNode), /Duplicate graph node/);
  const duplicateGraph = rewriteGraphCollection(baseline, fields => [fields[0]!.encoded, fields[0]!.encoded]);
  assert.throws(() => controlledGraphChangeIdentities(baseline, duplicateGraph), /Duplicate graph identity/);
  const container = readContainer(baseline), roots = parseWireMessage(container.payload), root = roots.find(field => field.fieldNumber === 10)!;
  const duplicateRoot = writeContainer(container, concatenateBytes([...roots.map(field => field.encoded), root.encoded]));
  assert.throws(() => controlledGraphChangeIdentities(baseline, duplicateRoot), /Duplicate graph field 10/);
});

test('dangling targets, unobserved target ports, wrong directions and wrong types are refused', () => {
  const baseline = graphFixture();
  const dangling = rewriteFirstFlowConnection(baseline, parts => parts.map(part => part.fieldNumber === 1 ? encodeUnsignedField(1, 99n) : part.encoded));
  const unknownPort = rewriteFirstFlowConnection(baseline, parts => parts.map(part => part.fieldNumber === 2 || part.fieldNumber === 3
    ? replaceLengthDelimitedPayload(part, concatenateBytes([part.value, encodeUnsignedField(2, 99n)])) : part.encoded));
  const wrongDirection = rewriteFirstFlowConnection(baseline, parts => parts.map(part => part.fieldNumber === 2 || part.fieldNumber === 3
    ? encodeBytesField(part.fieldNumber, encodeUnsignedField(1, 2n)) : part.encoded));
  assert.throws(() => edits(baseline, dangling), /missing target/);
  assert.throws(() => edits(baseline, unknownPort), /unobserved port/);
  assert.throws(() => edits(baseline, wrongDirection), /direction/);
  const changedType = rewriteNode(graphFixture({ firstGraph: { reconnect: true } }), 1n, parts => parts.map(part => part.fieldNumber === 4
    ? replaceLengthDelimitedPayload(part, concatenateBytes(parseWireMessage(part.value).map(pinPart => pinPart.fieldNumber === 4 ? encodeUnsignedField(4, 3n) : pinPart.encoded))) : part.encoded));
  assert.throws(() => edits(baseline, changedType), /declarations|value/);
});

test('removed nodes cannot leave unchanged connections or interface mappings dangling', () => {
  const baseline = graphFixture();
  const removed = rewriteGraphFixture(baseline, 0, fields => fields.filter(field => field.fieldNumber !== 3 || readUnsignedValue(parseWireMessage(field.value)[0]!) !== 3n).map(field => field.encoded));
  assert.throws(() => edits(baseline, removed), /missing target/);
  const mapping = encodeBytesField(4, concatenateBytes([encodeBytesField(1, encodeUnsignedField(1, 1n)), encodeUnsignedField(2, 3n),
    encodeBytesField(3, encodeUnsignedField(1, 1n)), encodeBytesField(4, encodeUnsignedField(1, 1n))]));
  const mappedBaseline = rewriteGraphFixture(baseline, 0, fields => [...fields.map(field => field.encoded), mapping]);
  const mappedRemoved = rewriteGraphFixture(graphFixture({ firstGraph: { removeLastNode: true } }), 0, fields => [...fields.map(field => field.encoded), mapping]);
  assert.throws(() => edits(mappedBaseline, mappedRemoved), /mapping.*missing target/);
});

test('node dependency payloads and unknown node metadata block even layout edits', () => {
  const dependencyBaseline = graphFixture({ firstGraph: { nodeDependency: true } });
  assert.throws(() => edits(dependencyBaseline, graphFixture({ firstGraph: { nodeDependency: true, moveFirstNode: 9 } })), /Unsupported graph metadata/);
  const unknown = rewriteNode(graphFixture(), 1n, parts => [...parts.map(part => part.encoded), encodeUnsignedField(11, 3n)]);
  const changed = rewriteNode(unknown, 1n, parts => parts.map(part => part.fieldNumber === 5 ? encodeFloat32Field(5, 21) : part.encoded));
  assert.throws(() => edits(unknown, changed), /Unsupported graph metadata/);
});

test('unknown graph metadata and entry indices block node duplication', () => {
  const baseline = graphFixture();
  for (const extra of [encodeUnsignedField(7, 1n), encodeUnsignedField(100, 1n)]) {
    const original = rewriteGraphFixture(baseline, 0, fields => [...fields.map(field => field.encoded), extra]);
    const changed = rewriteGraphFixture(graphFixture({ firstGraph: { addNode: true } }), 0, fields => [...fields.map(field => field.encoded), extra]);
    assert.throws(() => edits(original, changed), /Unsupported graph metadata/);
  }
});

test('client and composite graph identities cannot authorize structural node changes', () => {
  for (const [fieldNumber, value] of [[2, 20001n], [3, 21002n]] as const) {
    const transform = (bytes: Uint8Array) => rewriteGraphFixture(bytes, 0, fields => fields.map(field => field.fieldNumber === 1
      ? replaceLengthDelimitedPayload(field, concatenateBytes(parseWireMessage(field.value).map(part => part.fieldNumber === fieldNumber ? encodeUnsignedField(fieldNumber, value) : part.encoded))) : field.encoded));
    const baseline = transform(graphFixture()), edited = transform(graphFixture({ firstGraph: { addNode: true } }));
    assert.throws(() => edits(baseline, edited), /ordinary server graph/);
    assert.doesNotThrow(() => edits(baseline, transform(graphFixture({ firstGraph: { moveFirstNode: 99 } }))));
  }
});

test('new node definitions and dynamic template metadata cannot masquerade as a duplicate', () => {
  const baseline = graphFixture();
  const changed = rewriteNode(graphFixture({ firstGraph: { addNode: true } }), 4n, fields => fields.map(field => field.fieldNumber === 2 || field.fieldNumber === 3
    ? replaceLengthDelimitedPayload(field, concatenateBytes(parseWireMessage(field.value).map(part => part.fieldNumber === 5 ? encodeUnsignedField(5, 777n) : part.encoded))) : field.encoded));
  assert.throws(() => edits(baseline, changed), /existing template/);
  const dynamic = rewriteNode(graphFixture({ firstGraph: { addNode: true } }), 4n, fields => [...fields.map(field => field.encoded), encodeUnsignedField(9, 1n)]);
  assert.throws(() => edits(baseline, dynamic), /Unsupported graph metadata/);
});

test('existing node order, port identity and persistent metadata remain immutable', () => {
  const baseline = graphFixture();
  const reordered = rewriteGraphFixture(baseline, 0, fields => {
    const nodes = fields.filter(field => field.fieldNumber === 3).reverse();
    let ordinal = 0;
    return fields.map(field => field.fieldNumber === 3 ? nodes[ordinal++]!.encoded : field.encoded);
  });
  assert.throws(() => edits(baseline, reordered), /node order/);
  const persistent = rewriteNode(graphFixture({ firstGraph: { inputValue: 55 } }), 2n, fields => fields.map(field => field.fieldNumber === 4
    ? replaceLengthDelimitedPayload(field, concatenateBytes([field.value, encodeUnsignedField(7, 3n)])) : field.encoded));
  assert.throws(() => edits(baseline, persistent), /declarations|bindings/);
});

test('nonfinite layout values and malformed UTF-8 annotation text are refused', () => {
  const baseline = graphFixture();
  const malformedCoordinate = rewriteNode(baseline, 1n, parts => parts.map(part => part.fieldNumber === 5 ? Uint8Array.from([45, 0, 0, 192, 127]) : part.encoded));
  const malformedText = rewriteNode(baseline, 1n, parts => [...parts.map(part => part.encoded), encodeBytesField(7, encodeBytesField(1, Uint8Array.from([255])))]);
  assert.throws(() => edits(baseline, malformedCoordinate), /Nonfinite/);
  assert.throws(() => edits(baseline, malformedText), /encoded data|encoding/);
});

test('wrapper metadata changes are retained as blockers rather than discarded', () => {
  const baseline = graphFixture(), changed = graphFixture({ firstGraph: { moveFirstNode: 33 } });
  const withMetadata = rewriteGraphCollection(changed, fields => fields.map((field, ordinal) => ordinal === 0
    ? replaceLengthDelimitedPayload(field, concatenateBytes([field.value, encodeUnsignedField(2, 1n)])) : field.encoded));
  assert.throws(() => edits(baseline, withMetadata), /wrapper metadata/);
  const withSibling = rewriteGraphCollection(changed, fields => [fields[0]!.encoded, encodeBytesField(2, encodeUnsignedField(1, 77n)), fields[1]!.encoded]);
  const extracted = stripControlledGraphEdits(baseline, baseline, withSibling);
  assert.equal(extracted.edits.length, 1);
  assert.notDeepEqual(extracted.stripped, baseline);
  assert.deepEqual(applyControlledGraphEdits(extracted.stripped, extracted.edits), withSibling);
});

test('graph limits reject oversized inputs, excessive graphs and excessive selected edits', () => {
  const baseline = graphFixture();
  assert.throws(() => controlledGraphChangeIdentities(new Uint8Array(64 * 1024 * 1024 + 1), baseline), /64 MiB/);
  const tooManyGraphs = rewriteGraphCollection(baseline, () => Array.from({ length: 4097 }, (_, ordinal) => encodeBytesField(1, graphFixtureRecord(BigInt(ordinal + 1), 'Graph ' + ordinal))));
  assert.throws(() => controlledGraphChangeIdentities(baseline, tooManyGraphs), /Too many graph records/);
  const change = edits(baseline, graphFixture({ firstGraph: { moveFirstNode: 90 } }))[0]!;
  assert.throws(() => applyControlledGraphEdits(baseline, Array.from({ length: 257 }, () => change)), /Too many combined graph/);
  assert.throws(() => planGraphStructureEdits(Array.from({ length: 257 }, () => change), []), /Too many graph edits/);
});

test('unchanged graph annotations cannot conceal dependencies during structural edits', () => {
  const annotation = encodeBytesField(5, concatenateBytes([encodeBytesField(1, new TextEncoder().encode('Comment')), encodeUnsignedField(77, 3n)]));
  const withAnnotation = (bytes: Uint8Array) => rewriteGraphFixture(bytes, 0, fields => [...fields.map(field => field.encoded), annotation]);
  const baseline = withAnnotation(graphFixture());
  for (const change of [{ addNode: true }, { removeLastNode: true }, { reconnect: true }])
    assert.throws(() => edits(baseline, withAnnotation(graphFixture({ firstGraph: change }))), /Unsupported graph metadata/);
  assert.doesNotThrow(() => edits(baseline, withAnnotation(graphFixture({ firstGraph: { moveFirstNode: 22 } }))));
});

test('stable persistent pin identities retain the existing primitive-value scope but cannot authorize node duplication', () => {
  const withPersistentIdentity = (bytes: Uint8Array, identity = 12n) => rewriteNode(bytes, 2n, fields => fields.map(field => {
    if (field.fieldNumber !== 4) return field.encoded;
    const parts = parseWireMessage(field.value);
    if (!parts.some(part => part.fieldNumber === 3)) return field.encoded;
    return replaceLengthDelimitedPayload(field, concatenateBytes([...parts.map(part => part.encoded), encodeUnsignedField(7, identity)]));
  }));
  const baseline = withPersistentIdentity(graphFixture());
  const changed = withPersistentIdentity(graphFixture({ firstGraph: { inputValue: 55, moveFirstNode: 11 } }));
  assert.deepEqual(applyControlledGraphEdits(baseline, edits(baseline, changed)), changed);
  assert.throws(() => edits(baseline, withPersistentIdentity(graphFixture({ firstGraph: { inputValue: 55 } }), 13n)), /declarations|bindings/);
  assert.throws(() => edits(baseline, withPersistentIdentity(graphFixture({ firstGraph: { addNode: true } }))), /Unsupported graph metadata/);
});

test('connections must preserve endpoint value types even when both declarations are individually supported', () => {
  const original = graphFixture();
  const boolValue = encodeBytesField(3, concatenateBytes([
    encodeUnsignedField(1, 6n), encodeUnsignedField(2, 1n),
    encodeBytesField(4, concatenateBytes([encodeUnsignedField(1, 1n), encodeBytesField(100, encodeUnsignedField(1, 4n))])),
    encodeBytesField(106, encodeUnsignedField(1, 1n)),
  ]));
  const booleanOutput = rewriteNode(original, 2n, fields => [...fields.map(field => field.encoded),
    encodeBytesField(4, concatenateBytes([encodeBytesField(1, encodeUnsignedField(1, 4n)), encodeBytesField(2, encodeUnsignedField(1, 4n)), boolValue, encodeUnsignedField(4, 4n)]))]);
  const changed = rewriteNode(booleanOutput, 3n, fields => fields.map(field => field.fieldNumber === 4
    ? replaceLengthDelimitedPayload(field, concatenateBytes(parseWireMessage(field.value).map(part => part.fieldNumber === 5
      ? replaceLengthDelimitedPayload(part, concatenateBytes(parseWireMessage(part.value).map(connectionPart => connectionPart.fieldNumber === 1 ? encodeUnsignedField(1, 2n) : connectionPart.encoded))) : part.encoded))) : field.encoded));
  assert.throws(() => edits(booleanOutput, changed), /connection value types disagree/);
});

test('duplicate flow edges and multiple input value sources are refused', () => {
  const baseline = graphFixture();
  const duplicateFlow = rewriteNode(baseline, 1n, fields => fields.map(field => {
    if (field.fieldNumber !== 4) return field.encoded;
    const parts = parseWireMessage(field.value), connection = parts.find(part => part.fieldNumber === 5);
    return connection ? replaceLengthDelimitedPayload(field, concatenateBytes([...parts.map(part => part.encoded), connection.encoded])) : field.encoded;
  }));
  assert.throws(() => edits(baseline, duplicateFlow), /Duplicate graph connection/);
  const extraOutput = rewriteNode(baseline, 2n, fields => [...fields.map(field => field.encoded), encodeBytesField(4, concatenateBytes([
    encodeBytesField(1, encodeUnsignedField(1, 4n)), encodeBytesField(2, encodeUnsignedField(1, 4n)), encodeUnsignedField(4, 5n),
  ]))]);
  const multipleSources = rewriteNode(extraOutput, 3n, fields => fields.map(field => {
    if (field.fieldNumber !== 4) return field.encoded;
    const parts = parseWireMessage(field.value), connection = parts.find(part => part.fieldNumber === 5);
    if (!connection) return field.encoded;
    const next = replaceLengthDelimitedPayload(connection, concatenateBytes(parseWireMessage(connection.value).map(part => part.fieldNumber === 1 ? encodeUnsignedField(1, 2n) : part.encoded)));
    return replaceLengthDelimitedPayload(field, concatenateBytes([...parts.map(part => part.encoded), next]));
  }));
  assert.throws(() => edits(extraOutput, multipleSources), /multiple sources/);
});
