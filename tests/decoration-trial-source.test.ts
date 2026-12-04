import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import { maximumGilBytes } from '../src/core/gil.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { rewritePaths } from '../src/core/vendor/scene/fields.ts';
import { patchLocatedTransform } from '../src/core/vendor/scene/transforms.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

const entityIdentity = 0x40400001n;
const decorationIdentity = 0x40000001n;
const modelIdentity = 20001219n;

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function ownership(collectionNumber: number, members: bigint[], parent?: bigint): Uint8Array {
  return message(collectionNumber, encodeUnsignedField(1, 40n), message(50,
    ...(members.length === 0 ? [] : [encodeBytesField(501, concatenateBytes(members.map(encodeUnsignedVarint)))]),
    ...(parent === undefined ? [] : [encodeUnsignedField(502, parent)])));
}

function entity(members = [decorationIdentity], parent?: bigint, identity = entityIdentity): Uint8Array {
  return concatenateBytes([encodeUnsignedField(1, identity), message(2, encodeUnsignedField(1, modelIdentity)),
    ownership(5, members, parent)]);
}

function prefab(members: bigint[] = [], identity = entityIdentity): Uint8Array {
  return concatenateBytes([encodeUnsignedField(1, identity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(10, 1n), ownership(6, members)]);
}

interface DecorationOptions {
  identity?: bigint;
  modelIdentity?: bigint;
  parentIdentity?: bigint;
  metadata?: Uint8Array | null;
  extraFields?: Uint8Array[];
  positionFields?: Uint8Array[];
  transformFields?: Uint8Array[];
  missingScale?: boolean;
}

function decoration(options: DecorationOptions = {}): Uint8Array {
  return concatenateBytes([
    encodeUnsignedField(1, options.identity ?? decorationIdentity),
    encodeUnsignedField(2, options.modelIdentity ?? modelIdentity),
    message(4, encodeUnsignedField(1, 1n), message(11, encodeBytesField(1, new TextEncoder().encode('Artificial decoration')))),
    ownership(4, [], options.parentIdentity ?? entityIdentity),
    message(5, encodeUnsignedField(1, 1n), message(11,
      ...(options.transformFields ?? [
        message(1, ...(options.positionFields ?? [encodeFloat32Field(1, 2)])),
        message(2),
        ...(options.missingScale ? [] : [message(3, encodeFloat32Field(1, 1), encodeFloat32Field(2, 1), encodeFloat32Field(3, 1))]),
      ]))),
    ...(options.metadata === null ? [] : [encodeBytesField(12, options.metadata ?? new Uint8Array())]),
    ...(options.extraFields ?? []),
  ]);
}

function gil(decorations = [decoration()], entities = [entity()], otherRoots: Uint8Array[] = [],
  decorationExtras: Uint8Array[] = []): Uint8Array {
  return syntheticContainer(concatenateBytes([
    message(5, ...entities.map(body => encodeBytesField(1, body))),
    message(27, ...decorations.map(body => encodeBytesField(2, body)), ...decorationExtras),
    ...otherRoots,
  ]));
}

test('trial locator owns exact bytes and exposes only aggregate summary data', () => {
  const bytes = gil();
  const original = bytes.slice();
  const parsed = parseDecorationTrialSource(bytes);
  const child = parsed.decorations[0]!;
  assert.equal(child.eligible, true);
  assert.deepEqual(child.reasons, []);
  assert.equal(child.decorationId, decorationIdentity.toString());
  assert.equal(child.parentEntityId, entityIdentity.toString());
  assert.deepEqual(child.transform, { position: { x: 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
  assert.equal(parsed.summary.fingerprint, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(parsed.summary.eligibleDecorationCount, 1);
  assert.equal(parsed.summary.completeDependencyClosure, false);
  assert.equal(parsed.summary.referenceCoverage, 'partial');
  const publicSummary = JSON.stringify(parsed.summary);
  assert.ok(!publicSummary.includes('Artificial decoration'));
  assert.ok(!publicSummary.includes(decorationIdentity.toString()));
  assert.ok(!publicSummary.includes(entityIdentity.toString()));
  assert.deepEqual(writeContainer(parsed.container), original);
  assert.deepEqual(bytes, original);
  bytes.fill(0);
  assert.deepEqual(parsed.bytes, original);
  assert.deepEqual(writeContainer(parsed.container), original);
});

test('indexed root-eight ownership does not enable ordinary decoration transform admission', () => {
  const additionalOwner = concatenateBytes([entity(), message(6, encodeUnsignedField(1, 1n)),
    encodeUnsignedField(8, modelIdentity)]);
  for (const entities of [[], [entity([])]]) {
    const bytes = gil([decoration()], entities, [message(8, encodeBytesField(1, additionalOwner))]);
    const parsed = parseDecorationTrialSource(bytes);
    assert.equal(parsed.decorations[0]!.eligible, false);
    assert.ok(parsed.decorations[0]!.reasons.includes('unverified-entity-parent'));
    assert.equal(parsed.summary.eligibleDecorationCount, 0);
    assert.deepEqual(writeContainer(parsed.container), bytes);
  }
});

test('trial locators preserve unknown bytes and noncanonical tags through targeted local writes', () => {
  const positionAxis = encodeFloat32Field(1, 2);
  const noncanonicalAxis = concatenateBytes([Uint8Array.from([0x8d, 0]), positionAxis.subarray(1)]);
  const unknownVector = encodeUnsignedField(91, 18014398509481987n);
  const unknownRecord = encodeBytesField(90, Uint8Array.from([0, 255, 17]));
  const unknownRoot = encodeBytesField(100, Uint8Array.from([255, 128, 0]));
  const definition = concatenateBytes([encodeUnsignedField(1, decorationIdentity + 1n), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(3, 1n), encodeBytesField(11, new Uint8Array())]);
  const bytes = gil([decoration({ positionFields: [noncanonicalAxis, unknownVector], extraFields: [unknownRecord] })],
    [entity()], [unknownRoot], [encodeBytesField(1, definition)]);
  const parsed = parseDecorationTrialSource(bytes);
  const child = parsed.decorations[0]!;
  assert.equal(child.eligible, true);
  const noChangePayload = patchLocatedTransform(child.fields, child.transformLocation!, { position: { x: 2 } });
  assert.deepEqual(writeContainer(parsed.container, rewritePaths(parsed.rootFields, [{ path: child.path, payload: noChangePayload }])), bytes);
  const changedPayload = patchLocatedTransform(child.fields, child.transformLocation!, { position: { x: 7 } });
  const changed = parseDecorationTrialSource(writeContainer(parsed.container,
    rewritePaths(parsed.rootFields, [{ path: child.path, payload: changedPayload }])));
  assert.equal(changed.decorations[0]!.transform!.position.x, 7);
  assert.deepEqual(changed.rootFields.filter(field => field.fieldNumber !== 27).map(field => field.encoded),
    parsed.rootFields.filter(field => field.fieldNumber !== 27).map(field => field.encoded));
  assert.deepEqual(changed.collectionFields.find(field => field.fieldNumber === 1)!.encoded,
    parsed.collectionFields.find(field => field.fieldNumber === 1)!.encoded);
  assert.deepEqual(changed.decorations[0]!.fields.find(field => field.fieldNumber === 90)!.encoded, unknownRecord);
  assert.deepEqual(changed.decorations[0]!.transformLocation!.vectors.position.value.subarray(0, 2), Uint8Array.from([0x8d, 0]));
  assert.ok(Buffer.from(changed.decorations[0]!.transformLocation!.vectors.position.value).includes(Buffer.from(unknownVector)));
});

test('trial scope requires a present empty metadata field and excludes definition markers', () => {
  for (const options of [
    { metadata: null }, { metadata: encodeUnsignedField(1, decorationIdentity) },
    { extraFields: [encodeBytesField(12, new Uint8Array())] },
    { metadata: null, extraFields: [encodeUnsignedField(12, 0n)] },
  ]) {
    const parsed = parseDecorationTrialSource(gil([decoration(options)]));
    assert.equal(parsed.decorations.length, 1);
    assert.equal(parsed.decorations[0]!.eligible, false);
    assert.ok(parsed.decorations[0]!.reasons.includes('unsupported-instance-metadata'));
  }
  for (const extra of [encodeUnsignedField(3, 1n), encodeUnsignedField(3, 0n), encodeBytesField(11, new Uint8Array())]) {
    const child = parseDecorationTrialSource(gil([decoration({ extraFields: [extra] })])).decorations[0]!;
    assert.equal(child.eligible, false);
    assert.ok(child.reasons.includes('unsupported-instance-profile'));
  }
});

test('decoration, model and parent identities use independent verified domains', () => {
  for (const identity of [0x40000000n, 0x40400000n, entityIdentity]) {
    const parsed = parseDecorationTrialSource(gil([decoration({ identity })], [entity([identity])]));
    assert.ok(parsed.decorations[0]!.reasons.includes('non-native-decoration-identity'));
  }
  for (const model of [0n, entityIdentity, 30001219n]) {
    const child = parseDecorationTrialSource(gil([decoration({ modelIdentity: model })])).decorations[0]!;
    assert.ok(child.reasons.includes('non-native-model-reference'));
  }
  const invalidParent = parseDecorationTrialSource(gil([decoration({ parentIdentity: decorationIdentity })],
    [entity([decorationIdentity], undefined, decorationIdentity)])).decorations[0]!;
  assert.ok(invalidParent.reasons.includes('non-native-parent-identity'));
});

test('only a unique reciprocal placed entity qualifies, with typed prefab collisions kept distinct', () => {
  const sameNumericPrefab = message(4, encodeBytesField(1, prefab()));
  assert.equal(parseDecorationTrialSource(gil([decoration()], [entity()], [sameNumericPrefab])).decorations[0]!.eligible, true);
  for (const bytes of [
    gil([decoration()], []),
    gil([decoration()], [entity([])]),
    gil([decoration()], [entity([decorationIdentity, decorationIdentity])]),
    gil([decoration()], [], [message(4, encodeBytesField(1, prefab([decorationIdentity])))]),
    gil([decoration()], [entity()], [message(4, encodeBytesField(1, prefab([decorationIdentity])))]),
    gil([decoration()], [entity(), entity([decorationIdentity], undefined, entityIdentity + 1n)]),
  ]) {
    const child = parseDecorationTrialSource(bytes).decorations[0]!;
    assert.equal(child.eligible, false);
    assert.ok(child.reasons.includes('unverified-entity-parent'));
  }
});

test('nested owners are excluded while absent and explicit zero parent markers remain eligible', () => {
  for (const parent of [undefined, 0n]) {
    assert.equal(parseDecorationTrialSource(gil([decoration()], [entity([decorationIdentity], parent)])).decorations[0]!.eligible, true);
  }
  const nested = parseDecorationTrialSource(gil([decoration()], [entity([decorationIdentity], entityIdentity + 1n)])).decorations[0]!;
  assert.equal(nested.eligible, false);
  assert.ok(nested.reasons.includes('nested-entity-parent'));
});

test('shared decoration namespace detects duplicates across instances and definition records', () => {
  const definition = concatenateBytes([encodeUnsignedField(1, decorationIdentity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(3, 1n), encodeBytesField(11, new Uint8Array())]);
  for (const bytes of [gil([decoration(), decoration()]), gil([decoration()], [entity()], [], [encodeBytesField(1, definition)])]) {
    const parsed = parseDecorationTrialSource(bytes);
    assert.equal(parsed.summary.eligibleDecorationCount, 0);
    assert.ok(parsed.decorations.every(child => child.reasons.includes('duplicate-decoration-identity')));
  }
});

test('unknown or malformed resource inventories cannot establish unique ownership', () => {
  const invalidDefinition = concatenateBytes([encodeUnsignedField(1, decorationIdentity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(3, 1n), encodeBytesField(11, Uint8Array.from([1]))]);
  const malformedPrefab = concatenateBytes([prefab(), encodeUnsignedField(1, entityIdentity)]);
  const malformedEntity = concatenateBytes([entity([], undefined, entityIdentity + 1n), encodeUnsignedField(8, modelIdentity), encodeUnsignedField(8, modelIdentity)]);
  for (const bytes of [
    gil([decoration()], [entity()], [], [encodeBytesField(1, invalidDefinition)]),
    gil([decoration()], [entity()], [], [message(3, encodeUnsignedField(1, decorationIdentity))]),
    gil([decoration()], [entity()], [message(4, encodeBytesField(1, malformedPrefab))]),
    gil([decoration()], [entity()], [message(4), message(4)]),
    gil([decoration()], [entity(), malformedEntity]),
  ]) {
    const child = parseDecorationTrialSource(bytes).decorations[0]!;
    assert.equal(child.eligible, false);
    assert.ok(child.reasons.includes('incomplete-resource-inventory'));
  }
});

test('complete local vectors are required, omitted zero axes are retained, and malformed floats are rejected', () => {
  const zero = parseDecorationTrialSource(gil([decoration({ positionFields: [] })])).decorations[0]!;
  assert.equal(zero.eligible, true);
  assert.deepEqual(zero.transform!.position, { x: 0, y: 0, z: 0 });
  const missing = parseDecorationTrialSource(gil([decoration({ missingScale: true })])).decorations[0]!;
  assert.ok(missing.reasons.includes('missing-transform'));
  const nonfinite = encodeFloat32Field(1, 1);
  new DataView(nonfinite.buffer, nonfinite.byteOffset, nonfinite.byteLength).setFloat32(nonfinite.length - 4, Infinity, true);
  for (const options of [
    { positionFields: [encodeFloat32Field(1, 1), encodeFloat32Field(1, 2)] },
    { positionFields: [encodeUnsignedField(1, 1n)] },
    { positionFields: [nonfinite] },
    { transformFields: [message(1), message(1), message(2), message(3)] },
    { extraFields: [message(5, encodeUnsignedField(1, 1n), message(11))] },
  ]) {
    const child = parseDecorationTrialSource(gil([decoration(options)])).decorations[0]!;
    assert.equal(child.eligible, false);
    assert.ok(child.reasons.includes('invalid-transform'));
  }
});

test('malformed record identities, duplicate roots, GIA input and oversized sources fail before a trial can proceed', () => {
  for (const bytes of [
    gil([concatenateBytes([decoration(), encodeUnsignedField(1, decorationIdentity)])]),
    gil([encodeUnsignedField(2, modelIdentity)]),
    gil([decoration()], [entity(), entity()]),
    gil([decoration()], [entity()], [message(27)]),
    syntheticContainer(message(27, encodeUnsignedField(2, decorationIdentity))),
  ]) assert.throws(() => parseDecorationTrialSource(bytes));
  const gia = gil();
  new DataView(gia.buffer, gia.byteOffset, gia.byteLength).setUint32(12, 3, false);
  assert.throws(() => parseDecorationTrialSource(gia));
  assert.throws(() => parseDecorationTrialSource(new Uint8Array(maximumGilBytes + 1)), /64 MiB/);
});
