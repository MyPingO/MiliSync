import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectNativeDataRewire } from '../src/core/native-graph-rewires.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const scalar = encodeUnsignedField;
const message = (number: number, fields: readonly Uint8Array[]) => encodeBytesField(number, concatenateBytes(fields));
const descriptor = (number: number, graph = false, category = 20000n) => message(number, [scalar(1, graph ? 10000n : 10001n), scalar(2, category), scalar(3, graph ? 21001n : 22000n), scalar(5, 1n)]);
const signature = (number: number, kind: bigint, index?: bigint) => message(number, [scalar(1, kind), ...(index === undefined ? [] : [scalar(2, index)])]);
const connection = (identity: bigint, kind = 4n, index?: bigint) => message(5, [scalar(1, identity), signature(2, kind, index), signature(3, kind, index)]);
function value(type: bigint, wrapped = false, chosen = 2n, amount = 1): Uint8Array {
  const widget = type === 3n ? 2n : type === 4n ? 6n : 4n;
  const payload = type === 3n ? 102 : type === 4n ? 106 : 104;
  const direct = message(wrapped ? 2 : 3, [scalar(1, widget), scalar(2, 1n), message(4, [scalar(1, 1n), message(100, [scalar(1, type)])]),
    message(payload, [type === 5n ? encodeFloat32Field(1, amount) : scalar(1, BigInt(amount))])]);
  return wrapped ? message(3, [scalar(1, 10000n), scalar(2, 1n), message(110, [scalar(1, chosen), direct])]) : direct;
}
function port(kind: bigint, type: bigint, edge?: Uint8Array, literal?: Uint8Array, extras: Uint8Array[] = [], index?: bigint): Uint8Array {
  return message(4, [signature(1, kind, index), signature(2, kind, index), ...(literal ? [literal] : []), scalar(4, type), ...(edge ? [edge] : []), ...extras]);
}
function node(identity: bigint, ports: Uint8Array[], extras: Uint8Array[] = [], category = 20000n): Uint8Array {
  return message(3, [scalar(1, identity), descriptor(2, false, category), descriptor(3, false, category), ...ports, encodeFloat32Field(5, 10), encodeFloat32Field(6, 20), ...extras]);
}
function graph(nodes: Uint8Array[], extras: Uint8Array[] = [scalar(100, 5n)], category = 20000n): Uint8Array {
  return message(1, [descriptor(1, true, category), encodeBytesField(2, new TextEncoder().encode('Fixture graph')), ...nodes, ...extras]);
}
interface FixtureOptions {
  target?: bigint; witnessTarget?: bigint; type?: bigint; witnessType?: bigint;
  connected?: boolean;
  literal?: Uint8Array; sourceExtras?: Uint8Array[]; outputExtras?: Uint8Array[];
  witnessExtras?: Uint8Array[]; nodeExtras?: Uint8Array[]; extraNodes?: Uint8Array[];
  sourceIndex?: bigint; targetIndex?: bigint; category?: bigint; metadata?: bigint;
}
function fixture(options: FixtureOptions = {}): Uint8Array {
  const type = options.type ?? 5n;
  return graph([
    node(1n, [port(4n, type)]), node(2n, [port(4n, type, undefined, undefined, options.outputExtras, options.targetIndex)]),
    node(3n, [port(3n, type, options.connected === false ? undefined : connection(options.target ?? 1n), options.literal, options.sourceExtras, options.sourceIndex)], options.nodeExtras),
    node(4n, [port(3n, options.witnessType ?? type, connection(options.witnessTarget ?? 2n), undefined, options.witnessExtras)]),
    node(5n, [port(4n, type)]), node(6n, [], [message(10, [scalar(1, 99n)])]), ...(options.extraNodes ?? []),
  ], [scalar(100, options.metadata ?? 5n)], options.category);
}
function inspect(original: Uint8Array, edited: Uint8Array, budget = { fields: 0, nodes: 0, connections: 0 }) {
  return inspectNativeDataRewire(parseWireMessage(original)[0]!, parseWireMessage(edited)[0]!, budget);
}
function mutate(bytes: Uint8Array, transform: (fields: readonly WireField[]) => Uint8Array[]): Uint8Array {
  const graphField = parseWireMessage(bytes)[0]!;
  return replaceLengthDelimitedPayload(graphField, concatenateBytes(transform(parseWireMessage(graphField.value))));
}

test('native graph rewire keeps exact graph records and accepts observed primitive destinations', () => {
  for (const type of [3n, 4n, 5n]) for (const literal of [undefined, value(type), value(type, true)]) {
    const base = fixture({ type, literal }), edited = fixture({ type, literal, target: 2n });
    const original = base.slice(), revised = edited.slice();
    assert.deepEqual(inspect(base, edited), { nodes: 6, connections: 2, changedNodes: 1, changedConnections: 1 });
    assert.deepEqual(base, original); assert.deepEqual(edited, revised);
  }
});

test('new destinations must be existing explicit typed ports witnessed by a different input owner', () => {
  const base = fixture();
  assert.equal(inspect(base, fixture({ target: 5n })), undefined);
  assert.equal(inspect(base, fixture({ target: 999n })), undefined);
  assert.equal(inspect(fixture({ witnessType: 3n }), fixture({ witnessType: 3n, target: 2n })), undefined);
  const implicit = fixture({ targetIndex: 1n });
  assert.equal(inspect(implicit, fixture({ targetIndex: 1n, target: 2n })), undefined);
  const withoutWitness = graph([node(1n, [port(4n, 5n)]), node(2n, [port(4n, 5n)]), node(3n, [port(3n, 5n, connection(1n)), port(3n, 5n, connection(2n), undefined, [], 1n)])]);
  const sameOwnerEdit = graph([node(1n, [port(4n, 5n)]), node(2n, [port(4n, 5n)]), node(3n, [port(3n, 5n, connection(2n)), port(3n, 5n, connection(2n), undefined, [], 1n)])]);
  assert.equal(inspect(withoutWitness, sameOwnerEdit), undefined);
});

test('persistent and bound pins, unsupported graph or node descriptors and duplicate identities stay blocked', () => {
  for (const options of [
    { sourceExtras: [scalar(7, 9n)] }, { outputExtras: [scalar(7, 9n)] }, { witnessExtras: [scalar(7, 9n)] },
    { sourceExtras: [signature(6, 5n)] }, { nodeExtras: [message(10, [scalar(1, 1n)])] }, { category: 20001n },
    { extraNodes: [node(3n, [])] }, { extraNodes: [node(2n, [port(4n, 5n)])] },
  ]) assert.equal(inspect(fixture(options), fixture({ ...options, target: 2n })), undefined);
});

test('duplicate implicit and explicit zero pin identities cannot supply a target', () => {
  const source = (target: bigint) => graph([node(1n, [port(4n, 5n)]), node(2n, [port(4n, 5n), port(4n, 5n, undefined, undefined, [], 0n)]),
    node(3n, [port(3n, 5n, connection(target))]), node(4n, [port(3n, 5n, connection(2n))])]);
  assert.equal(inspect(source(1n), source(2n)), undefined);
});

test('retargeting cannot conceal a literal, declaration, graph metadata or collection change', () => {
  const original = fixture({ literal: value(5n) });
  for (const edited of [fixture({ target: 2n, literal: value(5n, false, 2n, 2) }), fixture({ target: 2n, metadata: 6n, literal: value(5n) }),
    fixture({ target: 2n, sourceIndex: 1n, literal: value(5n) }), fixture({ target: 2n, literal: value(5n), extraNodes: [node(7n, [])] }),
    mutate(fixture({ target: 2n, literal: value(5n) }), fields => [...fields].reverse().map(field => field.encoded))]) {
    assert.equal(inspect(original, edited), undefined);
  }
});

test('retargeting refuses unknown or mismatched connected-value wrappers', () => {
  for (const literal of [value(3n), value(5n, true, 99n), message(3, [scalar(1, 10000n), scalar(2, 1n), message(110, [scalar(1, 2n), scalar(5, 9n)])])]) {
    assert.equal(inspect(fixture({ literal }), fixture({ literal, target: 2n })), undefined);
  }
});

function cyclicFixture(firstTarget = 1n, secondTarget = 2n): Uint8Array {
  return graph([node(1n, [port(4n, 5n)]), node(2n, [port(4n, 5n)]),
    node(3n, [port(4n, 5n), port(3n, 5n, connection(firstTarget))]), node(4n, [port(4n, 5n), port(3n, 5n, connection(secondTarget))]),
    node(5n, [port(3n, 5n, connection(3n))]), node(6n, [port(3n, 5n, connection(4n))])]);
}
test('multiple rewires are checked against the final dependency graph, not only individual edits', () => {
  const base = cyclicFixture();
  assert.equal(inspect(base, cyclicFixture(4n, 2n))?.changedConnections, 1);
  assert.equal(inspect(base, cyclicFixture(1n, 3n))?.changedConnections, 1);
  assert.equal(inspect(base, cyclicFixture(4n, 3n)), undefined);
  assert.equal(inspect(base, cyclicFixture(3n, 2n)), undefined);
});

test('independent retargets to a shared witnessed output retain distinct node counts', () => {
  const make = (first: bigint, second: bigint) => graph([node(1n, [port(4n, 5n)]), node(2n, [port(4n, 5n)]),
    node(3n, [port(3n, 5n, connection(first)), port(3n, 5n, connection(second), undefined, [], 1n)]), node(4n, [port(3n, 5n, connection(2n))])]);
  assert.deepEqual(inspect(make(1n, 1n), make(2n, 2n)), { nodes: 4, connections: 3, changedNodes: 1, changedConnections: 2 });
});

test('no-op, unwitnessed connection additions, removals without literals and flow changes stay outside the profile', () => {
  assert.equal(inspect(fixture(), fixture()), undefined);
  const make = (edge?: Uint8Array) => graph([node(1n, [port(4n, 5n)]), node(2n, [port(3n, 5n, edge)])]);
  assert.equal(inspect(make(), make(connection(1n))), undefined);
  assert.equal(inspect(make(connection(1n)), make()), undefined);
  const flow = (target: bigint) => graph([node(1n, [message(4, [signature(1, 2n), signature(2, 2n), connection(target, 1n)])]), node(2n, []), node(3n, [])]);
  assert.equal(inspect(flow(2n), flow(3n)), undefined);
});

test('an existing primitive input can connect to a separately witnessed explicit output', () => {
  for (const type of [3n, 4n, 5n]) for (const literal of [undefined, value(type), value(type, true)]) {
    const baseline = fixture({ type, literal, connected: false });
    const edited = fixture({ type, literal, target: 2n });
    assert.deepEqual(inspect(baseline, edited), { nodes: 6, connections: 1, nextConnections: 2, changedNodes: 1, changedConnections: 1 });
  }
  const baseline = fixture({ connected: false });
  assert.equal(inspect(baseline, fixture({ target: 1n })), undefined);
  assert.equal(inspect(baseline, fixture({ target: 5n })), undefined);
  assert.equal(inspect(baseline, fixture({ target: 999n })), undefined);
});

test('connection deletion retains an explicit primitive fallback and cannot introduce a default or literal edit', () => {
  for (const type of [3n, 4n, 5n]) for (const literal of [value(type), value(type, true)]) {
    const baseline = fixture({ type, literal });
    const edited = fixture({ type, literal, connected: false });
    assert.deepEqual(inspect(baseline, edited), { nodes: 6, connections: 2, nextConnections: 1, changedNodes: 1, changedConnections: 1 });
  }
  assert.equal(inspect(fixture(), fixture({ connected: false })), undefined);
  assert.equal(inspect(fixture(), fixture({ connected: false, literal: value(5n) })), undefined);
  assert.equal(inspect(fixture({ literal: value(5n) }), fixture({ connected: false, literal: value(5n, false, 2n, 2) })), undefined);
  assert.equal(inspect(fixture({ literal: value(3n) }), fixture({ connected: false, literal: value(3n) })), undefined);
});

test('connection creation and removal cannot conceal bindings, persistent pins or opaque changes', () => {
  for (const options of [
    { sourceExtras: [scalar(7, 9n)] }, { sourceExtras: [signature(6, 5n)] },
    { sourceExtras: [scalar(90, 1n)] }, { outputExtras: [scalar(7, 9n)] },
    { nodeExtras: [message(10, [scalar(1, 1n)])] }, { literal: value(5n, true, 99n) },
  ]) {
    assert.equal(inspect(fixture({ literal: value(5n), ...options, connected: false }),
      fixture({ literal: value(5n), ...options, target: 2n })), undefined);
    assert.equal(inspect(fixture({ literal: value(5n), ...options, target: 2n }),
      fixture({ literal: value(5n), ...options, connected: false })), undefined);
  }
  assert.equal(inspect(fixture({ connected: false }), fixture({ target: 2n, metadata: 6n })), undefined);
});

test('new connections check self-reference and cycles in the complete final dependency graph', () => {
  const create = (firstTarget?: bigint, secondTarget?: bigint) => graph([
    node(1n, [port(4n, 5n)]), node(2n, [port(4n, 5n)]),
    node(3n, [port(4n, 5n), port(3n, 5n, firstTarget === undefined ? undefined : connection(firstTarget))]),
    node(4n, [port(4n, 5n), port(3n, 5n, secondTarget === undefined ? undefined : connection(secondTarget))]),
    node(5n, [port(3n, 5n, connection(3n))]), node(6n, [port(3n, 5n, connection(4n))]),
  ]);
  const baseline = create();
  assert.equal(inspect(baseline, create(4n))?.nextConnections, 3);
  assert.equal(inspect(baseline, create(undefined, 3n))?.nextConnections, 3);
  assert.equal(inspect(baseline, create(4n, 3n)), undefined);
  assert.equal(inspect(baseline, create(3n)), undefined);
});

test('hard graph limits do not silently fall back to a partial successful profile', () => {
  assert.throws(() => inspect(fixture(), fixture({ target: 2n }), { fields: 1_000_000, nodes: 0, connections: 0 }), /field budget/);
  assert.throws(() => inspect(fixture(), fixture({ target: 2n }), { fields: 0, nodes: 20_000, connections: 0 }), /node inspection/);
  assert.throws(() => inspect(fixture(), fixture({ target: 2n }), { fields: 0, nodes: 0, connections: 100_000 }), /connection inspection/);
});
