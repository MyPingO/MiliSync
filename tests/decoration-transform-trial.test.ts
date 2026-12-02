import assert from 'node:assert/strict';
import test from 'node:test';
import { planDecorationTransformTrial, resolveDecorationTransformTrial } from '../src/core/decoration-transform-trial.ts';
import { parseDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import type { MergeResolutions, TransformProperty, Vector3 } from '../src/core/types.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer, syntheticGil } from './fixtures/gil-fixtures.ts';

const parentIdentity = 0x40400001n;
const firstIdentity = 0x40000001n;
const secondIdentity = firstIdentity + 1n;
const definitionIdentity = firstIdentity + 2n;
const modelIdentity = 20001219n;
const opaqueRoot = encodeBytesField(100, Uint8Array.from([0, 255, 128, 17]));
const unknownRecord = encodeUnsignedField(90, 18014398509481987n);

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function overlongLengthMessage(fieldNumber: number, payload: Uint8Array): Uint8Array {
  const tag = encodeUnsignedVarint(BigInt((fieldNumber << 3) | 2));
  const length = encodeUnsignedVarint(BigInt(payload.length));
  length[length.length - 1]! |= 0x80;
  return concatenateBytes([tag, length, Uint8Array.of(0), payload]);
}

function ownership(collection: number, members: bigint[], parent?: bigint): Uint8Array {
  return message(collection, encodeUnsignedField(1, 40n), message(50,
    ...(members.length ? [encodeBytesField(501, concatenateBytes(members.map(encodeUnsignedVarint)))] : []),
    ...(parent === undefined ? [] : [encodeUnsignedField(502, parent)])));
}

interface ChildOptions {
  identity?: bigint;
  parent?: bigint;
  model?: bigint;
  name?: string;
  position?: Partial<Vector3>;
  rotation?: Partial<Vector3>;
  scale?: Partial<Vector3>;
  rawVectors?: Partial<Record<TransformProperty, Uint8Array[]>>;
  vectorExtras?: Partial<Record<TransformProperty, Uint8Array[]>>;
  extraFields?: Uint8Array[];
  metadata?: Uint8Array | null;
  missingScale?: boolean;
  overlongLevels?: readonly ('record' | 'component' | 'transform')[];
}

function vector(property: TransformProperty, options: ChildOptions): Uint8Array {
  const values = { ...(property === 'position' ? { x: 2, y: 0, z: 0 }
    : property === 'rotation' ? { x: 0, y: 0, z: 0 } : { x: 1, y: 1, z: 1 }), ...options[property] };
  return concatenateBytes(options.rawVectors?.[property] ?? [
    ...(values.x === 0 ? [] : [encodeFloat32Field(1, values.x)]),
    ...(values.y === 0 ? [] : [encodeFloat32Field(2, values.y)]),
    ...(values.z === 0 ? [] : [encodeFloat32Field(3, values.z)]),
    ...(options.vectorExtras?.[property] ?? []),
  ]);
}

function childRecord(options: ChildOptions = {}): Uint8Array {
  function wrap(level: 'record' | 'component' | 'transform', fieldNumber: number, payload: Uint8Array): Uint8Array {
    return options.overlongLevels?.includes(level) ? overlongLengthMessage(fieldNumber, payload) : encodeBytesField(fieldNumber, payload);
  }
  const transform = concatenateBytes([
    encodeBytesField(1, vector('position', options)), encodeBytesField(2, vector('rotation', options)),
    ...(options.missingScale ? [] : [encodeBytesField(3, vector('scale', options))]),
    encodeUnsignedField(501, 4294967295n),
  ]);
  const component = concatenateBytes([encodeUnsignedField(1, 1n), wrap('transform', 11, transform)]);
  return wrap('record', 2, concatenateBytes([
    encodeUnsignedField(1, options.identity ?? firstIdentity), encodeUnsignedField(2, options.model ?? modelIdentity),
    message(4, encodeUnsignedField(1, 1n), message(11, encodeBytesField(1, new TextEncoder().encode(options.name ?? 'Artificial decoration')))),
    ownership(4, [], options.parent ?? parentIdentity), wrap('component', 5, component),
    ...(options.metadata === null ? [] : [encodeBytesField(12, options.metadata ?? new Uint8Array())]),
    unknownRecord, ...(options.extraFields ?? []),
  ]));
}

function definition(identity = definitionIdentity, extra = 1n): Uint8Array {
  return message(1, encodeUnsignedField(1, identity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(3, 1n), message(11), encodeUnsignedField(90, extra));
}

interface FixtureOptions {
  children?: ChildOptions[];
  members?: bigint[];
  definitions?: Uint8Array[];
  collectionExtras?: Uint8Array[];
  roots?: Uint8Array[];
  parentPosition?: Partial<Vector3>;
  parentExtraFields?: Uint8Array[];
  metadataFirst?: boolean;
  metadata?: { first: bigint; second: bigint };
  overlongCollection?: boolean;
}

function fixture(options: FixtureOptions = {}): Uint8Array {
  const children = options.children ?? [{}];
  const members = options.members ?? children.map(child => child.identity ?? firstIdentity);
  const collection = concatenateBytes([...(options.definitions ?? []), ...children.map(childRecord), ...(options.collectionExtras ?? [])]);
  const root = options.overlongCollection ? overlongLengthMessage(27, collection) : encodeBytesField(27, collection);
  return syntheticGil({
    entities: [{ identity: parentIdentity, position: options.parentPosition,
      extraFields: [ownership(5, members), unknownRecord, ...(options.parentExtraFields ?? [])] }],
    otherRoots: [root, ...(options.roots ?? [opaqueRoot])], metadata: options.metadata, metadataFirst: options.metadataFirst,
  });
}

function assertBlocked(base: Uint8Array, local: Uint8Array, incoming = base, code?: string): void {
  const plan = planDecorationTransformTrial(base, local, incoming);
  assert.equal(plan.status, 'blocked');
  if (code) assert.ok(plan.blockers.some(issue => issue.code === code), JSON.stringify(plan.blockers));
  assert.throws(() => resolveDecorationTransformTrial(plan, {}), /unsupported changes/);
}

test('trial merges independent whole vectors and preserves all unrelated bytes exactly', () => {
  const extras = { position: [encodeUnsignedField(91, 7n)], rotation: [encodeBytesField(92, Uint8Array.of(255, 0))] };
  const untouched = { identity: secondIdentity, metadata: encodeUnsignedField(1, 7n), position: { x: 12 } };
  const common = { definitions: [definition()] };
  const base = fixture({ ...common, children: [{ vectorExtras: extras }, untouched] });
  const local = fixture({ ...common, children: [{ vectorExtras: extras, position: { x: 6, z: 5 } }, untouched] });
  const incoming = fixture({ ...common, children: [{ vectorExtras: extras, rotation: { y: 15 }, scale: { x: 2, y: 2, z: 2 } }, untouched] });
  const expected = fixture({ ...common, children: [{ vectorExtras: extras, position: { x: 6, z: 5 }, rotation: { y: 15 }, scale: { x: 2, y: 2, z: 2 } }, untouched] });
  const originals = [base.slice(), local.slice(), incoming.slice()];
  const plan = planDecorationTransformTrial(base, local, incoming);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.nativeEditorValidation, 'pending');
  assert.deepEqual(plan.changes.map(change => [change.property, change.source]), [['position', 'local'], ['rotation', 'incoming'], ['scale', 'incoming']]);
  assert.deepEqual(resolveDecorationTransformTrial(plan, {}), expected);
  assert.deepEqual([base, local, incoming], originals);
});

test('trial merges different children and accepts identical concurrent vector edits once', () => {
  const base = fixture({ children: [{}, { identity: secondIdentity }] });
  const local = fixture({ children: [{ position: { x: 7 } }, { identity: secondIdentity, rotation: { y: 3 } }] });
  const incoming = fixture({ children: [{ position: { x: 7 } }, { identity: secondIdentity, scale: { x: 2 } }] });
  const expected = fixture({ children: [{ position: { x: 7 } }, { identity: secondIdentity, rotation: { y: 3 }, scale: { x: 2 } }] });
  const plan = planDecorationTransformTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.changes.length, 3);
  assert.equal(plan.changes[0]!.source, 'both');
  const output = resolveDecorationTransformTrial(plan, {});
  assert.deepEqual(output, expected);
  assert.deepEqual(parseDecorationTrialSource(output).decorations.map(child => child.decorationId), [firstIdentity.toString(), secondIdentity.toString()]);
});

test('same-vector axis edits conflict and every explicit choice selects the complete source vector', () => {
  const base = fixture();
  const local = fixture({ children: [{ position: { x: 7 } }] });
  const incoming = fixture({ children: [{ position: { y: 9 }, rotation: { z: 45 } }] });
  const plan = planDecorationTransformTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0]!.property, 'position');
  assert.throws(() => resolveDecorationTransformTrial(plan, {}), /Resolve/);
  const conflict = plan.conflicts[0]!.id;
  for (const source of ['base', 'local', 'incoming'] as const) {
    const position = source === 'local' ? { x: 7 } : source === 'incoming' ? { y: 9 } : {};
    assert.deepEqual(resolveDecorationTransformTrial(plan, { [conflict]: source }), fixture({ children: [{ position, rotation: { z: 45 } }] }));
  }
});

test('no-op trials retain noncanonical encodings and return independent buffers', () => {
  const axis = encodeFloat32Field(1, 2);
  const noncanonicalAxis = concatenateBytes([Uint8Array.of(0x8d, 0), axis.subarray(1)]);
  const base = fixture({ overlongCollection: true, children: [{ overlongLevels: ['record', 'component', 'transform'],
    rawVectors: { position: [noncanonicalAxis, encodeUnsignedField(91, 9n)] } }] });
  const plan = planDecorationTransformTrial(base, base, base);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.changes.length, 0);
  const first = resolveDecorationTransformTrial(plan, {});
  const second = resolveDecorationTransformTrial(plan, {});
  assert.deepEqual(first, base);
  assert.deepEqual(second, base);
  assert.notEqual(first.buffer, base.buffer);
  first.fill(0);
  assert.deepEqual(second, base);
  assert.deepEqual(resolveDecorationTransformTrial(plan, {}), base);
});

test('numeric no-ops with signed zero, explicit zero or noncanonical tags are blocked', () => {
  const base = fixture();
  const axis = encodeFloat32Field(1, 2);
  for (const position of [
    [axis, encodeFloat32Field(2, 0)], [axis, encodeFloat32Field(2, -0)],
    [concatenateBytes([Uint8Array.of(0x8d, 0), axis.subarray(1)])],
  ]) {
    const changed = fixture({ children: [{ rawVectors: { position } }] });
    assertBlocked(base, changed, base, 'transform-encoding');
    assertBlocked(base, changed, changed, 'transform-encoding');
  }
});

test('equal concurrent numeric edits require the same encoded vector', () => {
  const base = fixture();
  const local = fixture({ children: [{ position: { x: 7 } }] });
  const incoming = fixture({ children: [{ rawVectors: { position: [encodeFloat32Field(1, 7), encodeFloat32Field(2, -0)] } }] });
  assert.equal(planDecorationTransformTrial(base, local, base).status, 'ready');
  assert.equal(planDecorationTransformTrial(base, incoming, base).status, 'ready');
  assertBlocked(base, local, incoming, 'concurrent-transform-encoding');
});

test('unknown vector bytes cannot change alongside a numeric edit', () => {
  const base = fixture({ children: [{ vectorExtras: { position: [encodeUnsignedField(91, 7n)] } }] });
  for (const extras of [[encodeUnsignedField(91, 8n)], [], [encodeUnsignedField(91, 7n), encodeUnsignedField(92, 1n)]]) {
    const changed = fixture({ children: [{ position: { x: 7 }, vectorExtras: { position: extras } }] });
    assertBlocked(base, changed, base, 'decoration-structure');
  }
});

test('unknown vector field framing and order remain immutable during a numeric edit', () => {
  const unknown = encodeUnsignedField(91, 7n);
  const base = fixture({ children: [{ rawVectors: { position: [encodeFloat32Field(1, 2), unknown, encodeUnsignedField(92, 8n)] } }] });
  const reordered = fixture({ children: [{ rawVectors: { position: [encodeFloat32Field(1, 7), encodeUnsignedField(92, 8n), unknown] } }] });
  assertBlocked(base, reordered, base, 'decoration-structure');
  const noncanonicalUnknown = concatenateBytes([unknown.subarray(0, -1), Uint8Array.of(0x87, 0)]);
  const reframed = fixture({ children: [{ rawVectors: { position: [encodeFloat32Field(1, 7), noncanonicalUnknown, encodeUnsignedField(92, 8n)] } }] });
  assertBlocked(base, reframed, base, 'decoration-structure');
});

test('any changed source that loses instance eligibility blocks the trial', () => {
  const base = fixture();
  const validEdit = fixture({ children: [{ rotation: { y: 8 } }] });
  const cases: ChildOptions[] = [
    { metadata: null }, { metadata: encodeUnsignedField(1, 9n) },
    { extraFields: [message(12)] }, { extraFields: [encodeUnsignedField(3, 1n)] },
    { extraFields: [message(11)] }, { missingScale: true }, { parent: parentIdentity + 1n },
    { model: 30001219n }, { identity: parentIdentity },
  ];
  for (const child of cases) {
    const changed = fixture({ children: [{ position: { x: 7 }, ...child }], members: [firstIdentity] });
    assertBlocked(base, changed, validEdit);
    assertBlocked(base, validEdit, changed);
  }
});

test('names, native models and unknown record fields stay immutable', () => {
  const base = fixture();
  for (const child of [{ name: 'Renamed artificial decoration' }, { model: modelIdentity + 1n }, { extraFields: [encodeUnsignedField(91, 5n)] }]) {
    assertBlocked(base, fixture({ children: [{ position: { x: 7 }, ...child }] }), base, 'decoration-structure');
  }
});

test('all non-decoration roots remain exact, including parents and save metadata', () => {
  const base = fixture();
  for (const options of [
    { parentPosition: { x: 9 } }, { parentExtraFields: [encodeUnsignedField(91, 6n)] },
    { metadata: { first: 2n, second: 18014398509481991n } },
    { metadata: { first: 1n, second: 18014398509481992n } },
    { roots: [encodeBytesField(100, Uint8Array.of(255))] },
  ]) assertBlocked(base, fixture({ children: [{ position: { x: 7 } }], ...options }), base, 'immutable-root');
  assertBlocked(base, fixture({ children: [{ position: { x: 7 } }], metadataFirst: true }), base, 'root-layout');
  const plan = planDecorationTransformTrial(base, base, base);
  assert.throws(() => resolveDecorationTransformTrial(plan, { 'save-envelope': 'local' }), /Unknown trial merge choice/);
});

test('definitions and ineligible instance records cannot change or disappear', () => {
  const ineligible = { identity: secondIdentity, metadata: encodeUnsignedField(1, 7n) };
  const base = fixture({ definitions: [definition()], children: [{}, ineligible] });
  for (const changed of [
    fixture({ definitions: [definition(definitionIdentity, 2n)], children: [{}, ineligible] }),
    fixture({ definitions: [], children: [{}, ineligible] }),
    fixture({ definitions: [definition(), definition(definitionIdentity + 1n)], children: [{}, ineligible] }),
    fixture({ definitions: [definition()], children: [{}, { ...ineligible, rotation: { y: 3 } }] }),
  ]) assertBlocked(base, changed, changed);
});

test('instance creation, deletion and record reordering block even when both branches agree', () => {
  const base = fixture({ children: [{}, { identity: secondIdentity }], members: [firstIdentity, secondIdentity] });
  for (const children of [
    [{}, { identity: secondIdentity }, { identity: definitionIdentity }],
    [{}], [{ identity: secondIdentity }, {}],
  ]) {
    const changed = fixture({ children, members: [firstIdentity, secondIdentity] });
    assertBlocked(base, changed, changed);
  }
});

test('numeric edits cannot introduce unrelated record, component, transform or root framing', () => {
  const base = fixture();
  for (const level of ['record', 'component', 'transform'] as const) {
    assertBlocked(base, fixture({ children: [{ position: { x: 7 }, overlongLevels: [level] }] }), base, 'transform-framing');
  }
  assertBlocked(base, fixture({ children: [{ position: { x: 7 } }], overlongCollection: true }), base, 'transform-framing');
});

test('necessary length changes are allowed while same-length original framing is retained', () => {
  const noncanonical = { overlongLevels: ['record', 'component', 'transform'] as const };
  const base = fixture({ children: [noncanonical], overlongCollection: true });
  const sameLength = fixture({ children: [{ ...noncanonical, position: { x: 7 } }], overlongCollection: true });
  const sameLengthPlan = planDecorationTransformTrial(base, sameLength, base);
  assert.equal(sameLengthPlan.status, 'ready');
  assert.deepEqual(resolveDecorationTransformTrial(sameLengthPlan, {}), sameLength);
  const longer = fixture({ children: [{ position: { x: 2, y: 9 } }] });
  const longerPlan = planDecorationTransformTrial(base, longer, base);
  assert.equal(longerPlan.status, 'ready');
  assert.deepEqual(resolveDecorationTransformTrial(longerPlan, {}), longer);
});

test('duplicate decoration identities or ambiguous owners cannot be silently dropped', () => {
  for (const options of [
    { children: [{}, { identity: firstIdentity }], members: [firstIdentity] },
    { definitions: [definition(firstIdentity)] },
    { members: [firstIdentity, firstIdentity] },
    { parentExtraFields: [ownership(5, [firstIdentity])] },
  ]) {
    const base = fixture(options);
    const changedChildren = (options.children ?? [{}]).map(child => ({ ...child, position: { x: 7 } }));
    assertBlocked(base, fixture({ ...options, children: changedChildren }), base, 'ineligible-decoration');
  }
});

test('an incomplete identity inventory cannot admit edits to the known subset', () => {
  const collectionExtras = [encodeUnsignedField(90, 19n)];
  const base = fixture({ collectionExtras });
  const parsed = parseDecorationTrialSource(base);
  assert.deepEqual(parsed.summary.incompleteIdentityNamespaces, ['gil:decoration']);
  assert.equal(parsed.summary.eligibleDecorationCount, 0);
  assertBlocked(base, fixture({ collectionExtras, children: [{ position: { x: 7 } }] }), base, 'ineligible-decoration');
  assert.deepEqual(resolveDecorationTransformTrial(planDecorationTransformTrial(base, base, base), {}), base);
});

test('caller buffers and mutable public plan summaries cannot change export decisions', () => {
  const base = fixture();
  const local = fixture({ children: [{ position: { x: 7 } }] });
  const incoming = fixture({ children: [{ rotation: { y: 9 } }] });
  const expected = fixture({ children: [{ position: { x: 7 }, rotation: { y: 9 } }] });
  const plan = planDecorationTransformTrial(base, local, incoming);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.changes[0]!.source = 'incoming';
  plan.changes[0]!.result!.x = 999;
  plan.changes.splice(0);
  plan.base.eligibleDecorationCount = 0;
  plan.localChanges.splice(0);
  plan.status = 'blocked';
  plan.blockers.push({ id: 'fake', code: 'fake', message: 'Artificial public mutation' });
  assert.deepEqual(resolveDecorationTransformTrial(plan, {}), expected);
  assert.throws(() => resolveDecorationTransformTrial(structuredClone(plan), {}), /no longer available/);

  const blocked = planDecorationTransformTrial(fixture(), fixture({ children: [{ name: 'Changed' }] }), fixture());
  blocked.blockers.splice(0); blocked.status = 'ready';
  assert.throws(() => resolveDecorationTransformTrial(blocked, {}), /unsupported changes/);
});

test('conflict choices require explicit known data properties and cannot bypass private state', () => {
  const base = fixture();
  const plan = planDecorationTransformTrial(base, fixture({ children: [{ position: { x: 7 } }] }), fixture({ children: [{ position: { y: 9 } }] }));
  const identity = plan.conflicts[0]!.id;
  plan.conflicts.splice(0); plan.changes.splice(0); plan.status = 'ready';
  assert.throws(() => resolveDecorationTransformTrial(plan, {}), /Resolve/);
  let accessorCalls = 0;
  const getter = Object.defineProperty({}, identity, { get() { accessorCalls += 1; return 'local'; }, enumerable: true });
  const setter = Object.defineProperty({}, identity, { set(_value: unknown) { accessorCalls += 1; }, enumerable: true });
  for (const invalid of [
    [], null, Object.create({ [identity]: 'local' }), getter, setter,
    { [identity]: 'average' }, { [identity]: 'local', unknown: 'base' },
    { [identity]: 'local', [Symbol('choice')]: 'incoming' },
  ]) assert.throws(() => resolveDecorationTransformTrial(plan, invalid as MergeResolutions), /explicit source|Choose|Unknown trial merge choice/);
  assert.equal(accessorCalls, 0);
  const valid = Object.assign(Object.create(null), { [identity]: 'base' }) as MergeResolutions;
  assert.deepEqual(resolveDecorationTransformTrial(plan, valid), base);
});

test('ordinary and trial merges produce identical bytes while plan capabilities cannot cross APIs', () => {
  const base = fixture();
  const local = fixture({ children: [{ position: { x: 7 } }] });
  const ordinary = planMerge(base, local, base);
  assert.equal(ordinary.status, 'ready');
  assert.equal(ordinary.blockers.length, 0);
  const trial = planDecorationTransformTrial(base, local, base);
  assert.deepEqual(resolveMerge(ordinary, {}), resolveDecorationTransformTrial(trial, {}));
  assert.throws(() => resolveDecorationTransformTrial(ordinary as unknown as Parameters<typeof resolveDecorationTransformTrial>[0], {}), /no longer available/);
  assert.throws(() => resolveMerge(trial as unknown as Parameters<typeof resolveMerge>[0], {}), /no longer available/);
});

test('an absent decoration collection blocks and invalid container metadata is rejected', () => {
  const absent = syntheticGil();
  assertBlocked(absent, absent, absent, 'missing-decoration-collection');
  const base = fixture();
  for (const offset of [0, 4, 8, 12, 16, base.length - 1]) {
    const damaged = base.slice();
    damaged[offset]! ^= 1;
    assert.throws(() => planDecorationTransformTrial(base, damaged, base), /Container|container|GIL|marker|version|type/);
  }
  const fields = parseWireMessage(base.subarray(20, -4));
  const duplicateCollection = syntheticContainer(concatenateBytes([...fields.map(field => field.encoded), message(27)]));
  assert.throws(() => planDecorationTransformTrial(base, duplicateCollection, base), /duplicate|Duplicate|more than one/);
});
