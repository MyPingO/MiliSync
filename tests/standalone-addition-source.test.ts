import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource, requireMinimalStaticAddition } from '../src/core/standalone-addition-source.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

const entityIdentity = 0x40400101n;
const secondIdentity = entityIdentity + 1n;
const artificialModel = 17n;

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function transformPayload(positionFields: Uint8Array[] = [], extraFields: Uint8Array[] = []): Uint8Array {
  return concatenateBytes([message(1, ...positionFields), message(2), message(3,
    encodeFloat32Field(1, 1), encodeFloat32Field(2, 1), encodeFloat32Field(3, 1)),
  encodeUnsignedField(501, 4294967295n), ...extraFields]);
}

function namePayload(flag: bigint | null = 1n): Uint8Array {
  return concatenateBytes([encodeBytesField(1, new TextEncoder().encode('Artificial static object')),
    ...(flag === null ? [] : [encodeUnsignedField(2, flag)])]);
}

interface EntityOptions {
  identity?: bigint;
  identityField?: Uint8Array;
  model?: bigint;
  reference?: Uint8Array;
  mirror?: bigint | null;
  name?: Uint8Array;
  nameComponent?: Uint8Array;
  transform?: Uint8Array;
  transformComponent?: Uint8Array;
  extraFields?: Uint8Array[];
}

function minimalEntity(options: EntityOptions = {}): Uint8Array {
  const model = options.model ?? artificialModel;
  return concatenateBytes([
    options.identityField ?? encodeUnsignedField(1, options.identity ?? entityIdentity),
    encodeBytesField(2, options.reference ?? concatenateBytes([encodeUnsignedField(1, model), encodeUnsignedField(2, 1n)])),
    options.nameComponent ?? message(5, encodeUnsignedField(1, 1n), encodeBytesField(11, options.name ?? namePayload())),
    options.transformComponent ?? message(6, encodeUnsignedField(1, 1n), encodeBytesField(11, options.transform ?? transformPayload())),
    ...(options.mirror === null ? [] : [encodeUnsignedField(8, options.mirror ?? model)]),
    ...(options.extraFields ?? []),
  ]);
}

function membership(identity = entityIdentity, extraFields: Uint8Array[] = [], identityField?: Uint8Array): Uint8Array {
  return message(5, encodeUnsignedField(1, 200n), identityField ?? encodeUnsignedField(2, identity), ...extraFields);
}

function group(identity = 2n, entries = [membership()], extraFields: Uint8Array[] = []): Uint8Array {
  return message(3, encodeUnsignedField(3, identity), ...entries, ...extraFields);
}

function tab(groups = [group()]): Uint8Array {
  return message(1, encodeUnsignedField(1, 3n), ...groups);
}

function fixture(options: { entities?: Uint8Array[]; registry?: Uint8Array | null; entityCollection?: boolean;
  entityExtras?: Uint8Array[]; otherRoots?: Uint8Array[] } = {}): Uint8Array {
  return syntheticContainer(concatenateBytes([
    encodeBytesField(2, new TextEncoder().encode('Artificial source fixture')),
    ...(options.entityCollection === false ? [] : [message(5,
      ...(options.entities ?? [minimalEntity()]).map(entity => encodeBytesField(1, entity)), ...(options.entityExtras ?? []))]),
    ...(options.registry === null ? [] : [options.registry ?? message(6, tab())]),
    ...(options.otherRoots ?? []),
  ]));
}

function inspect(bytes: Uint8Array) {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function requireEntity(bytes: Uint8Array, identity = entityIdentity) {
  return requireMinimalStaticAddition(inspect(bytes), identity.toString());
}

function paddedIdentity(fieldNumber: number, identity = entityIdentity): Uint8Array {
  const encoded = encodeUnsignedVarint(identity);
  return concatenateBytes([Uint8Array.of(fieldNumber << 3), encoded.subarray(0, -1),
    Uint8Array.of(encoded.at(-1)! | 128, 0)]);
}

test('minimal static records expose exact owned identity and registry spans', () => {
  const bytes = fixture();
  const original = bytes.slice();
  const source = inspect(bytes);
  const verified = requireMinimalStaticAddition(source, entityIdentity.toString());
  assert.equal(verified.profile, 'minimal-static');
  assert.equal(verified.assetId, artificialModel.toString());
  assert.equal(verified.entityId, entityIdentity.toString());
  assert.equal(source.groups.length, 1);
  assert.equal(source.membership.size, 1);
  assert.equal(verified.membership.group, source.groups[0]);
  assert.equal(verified.entity, source.entitiesByIdentity.get(entityIdentity.toString()));
  assert.deepEqual(verified.entity.object.transform, { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
  for (const field of [verified.identityField, verified.membership.identityField]) {
    assert.equal(field.encoded.buffer, source.parsed.container.payload.buffer);
    assert.ok(field.encoded.byteOffset >= source.parsed.container.payload.byteOffset);
    assert.ok(field.encoded.byteOffset + field.encoded.length <= source.parsed.container.payload.byteOffset + source.parsed.container.payload.length);
  }
  assert.deepEqual(verified.identityField.encoded, encodeUnsignedField(1, entityIdentity));
  assert.deepEqual(verified.membership.identityField.encoded, encodeUnsignedField(2, entityIdentity));
  assert.deepEqual(bytes, original);
  bytes.fill(0);
  assert.deepEqual(source.parsed.bytes, original);
  assert.equal(requireMinimalStaticAddition(source, entityIdentity.toString()).assetId, artificialModel.toString());
});

test('shape validation does not infer model categories or an ancestor binding', () => {
  for (const model of [1n, artificialModel, 0x3fffffffn]) {
    assert.equal(requireEntity(fixture({ entities: [minimalEntity({ model })] })).assetId, model.toString());
  }
  for (const model of [0n, 0x40000000n, entityIdentity]) {
    assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ model })] })), /built-in model reference/);
  }
});

test('unknown body fields, ownership and additional components are outside the minimal profile', () => {
  for (const extraFields of [
    [encodeUnsignedField(99, 1n)],
    [message(5, encodeUnsignedField(1, 40n), message(50))],
    [message(6, encodeUnsignedField(1, 2n), message(12))],
    [message(7, encodeUnsignedField(1, 1n), message(11))],
  ]) {
    assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ extraFields })] })));
  }
});

test('a direct model discriminator and matching mandatory mirror are required', () => {
  const references = [
    concatenateBytes([encodeUnsignedField(1, artificialModel)]),
    concatenateBytes([encodeUnsignedField(1, artificialModel), encodeUnsignedField(2, 0n)]),
    concatenateBytes([encodeUnsignedField(1, artificialModel), encodeUnsignedField(2, 1n), encodeUnsignedField(3, 1n)]),
    concatenateBytes([encodeUnsignedField(1, artificialModel), encodeUnsignedField(1, artificialModel), encodeUnsignedField(2, 1n)]),
  ];
  for (const reference of references) assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ reference })] })));
  for (const mirror of [null, artificialModel + 1n]) assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ mirror })] })));
});

test('the static name flag and complete name component cannot be inferred', () => {
  for (const flag of [null, 0n, 2n]) {
    assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ name: namePayload(flag) })] })), /name flag/);
  }
  for (const name of [encodeUnsignedField(2, 1n), concatenateBytes([namePayload(), encodeUnsignedField(3, 1n)]),
    concatenateBytes([namePayload(), encodeUnsignedField(2, 1n)])]) {
    assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ name })] })));
  }
  const unknownComponentField = message(5, encodeUnsignedField(1, 1n), encodeBytesField(11, namePayload()), encodeUnsignedField(99, 7n));
  assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ nameComponent: unknownComponentField })] })));
});

test('only complete finite transforms with the verified sentinel and axis fields are admitted', () => {
  const incomplete = concatenateBytes([message(1), message(2), encodeUnsignedField(501, 4294967295n)]);
  const wrongSentinel = concatenateBytes([message(1), message(2), message(3), encodeUnsignedField(501, 1n)]);
  for (const transform of [incomplete, wrongSentinel, transformPayload([], [encodeUnsignedField(502, 1n)]),
    transformPayload([encodeFloat32Field(4, 1)]), transformPayload([encodeUnsignedField(1, 1n)]),
    transformPayload([encodeFloat32Field(1, 1), encodeFloat32Field(1, 2)]), transformPayload([Uint8Array.of(13, 0, 0, 128, 127)])]) {
    assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ transform })] })));
  }
  const extraComponent = message(6, encodeUnsignedField(1, 1n), encodeBytesField(11, transformPayload()), encodeUnsignedField(2, 1n));
  assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ transformComponent: extraComponent })] })));
});

test('new identity and membership encodings must be canonical and in the placed-object range', () => {
  for (const identity of [1n, 0x40400000n, 0x40800000n]) {
    assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ identity })], registry: message(6, tab([group(2n, [membership(identity)])])) }), identity), /placed-object identity/);
  }
  const paddedEntity = fixture({ entities: [minimalEntity({ identityField: paddedIdentity(1) })] });
  assert.throws(() => requireEntity(paddedEntity), /canonical identity/);
  const extendedTag = concatenateBytes([Uint8Array.of(136, 0), encodeUnsignedVarint(entityIdentity)]);
  assert.throws(() => requireEntity(fixture({ entities: [minimalEntity({ identityField: extendedTag })] })), /canonical identity/);
  const paddedMembership = fixture({ registry: message(6, tab([group(2n, [membership(entityIdentity, [], paddedIdentity(2))])])) });
  assert.throws(() => requireEntity(paddedMembership), /canonical identity/);
});

test('an initialized unambiguous entity collection is required', () => {
  for (const bytes of [fixture({ entityCollection: false }), fixture({ entityExtras: [encodeUnsignedField(99, 1n)] }),
    fixture({ otherRoots: [message(5)] }), fixture({ entities: [minimalEntity(), minimalEntity()] })]) {
    assert.throws(() => inspect(bytes));
  }
  const empty = inspect(fixture({ entities: [], registry: message(6, tab([group(2n, [])])) }));
  assert.equal(empty.entitiesByIdentity.size, 0);
  assert.throws(() => requireMinimalStaticAddition(empty, entityIdentity.toString()), /absent/);
});

test('missing, duplicate or unreadable placed tabs and groups are refused', () => {
  const variants = [null, message(6), message(6, tab(), tab()),
    message(6, tab(), message(1, encodeUnsignedField(1, 3n), encodeUnsignedField(1, 109n))),
    message(6, tab(), encodeBytesField(1, Uint8Array.of(255))),
    message(6, tab([])), message(6, tab([message(3)])),
    message(6, tab([group(), group()])), message(6, tab([group(), message(3, encodeBytesField(3, new Uint8Array()))]))];
  for (const registry of variants) assert.throws(() => inspect(fixture({ registry })));
  assert.throws(() => inspect(fixture({ otherRoots: [message(6, tab())] })));
});

test('known membership uniqueness spans all groups and targets require the exact entry shape', () => {
  const duplicateInGroup = message(6, tab([group(2n, [membership(), membership()])]));
  const duplicateAcrossGroups = message(6, tab([group(), group(3n)]));
  const missingIdentity = message(6, tab([group(2n, [message(5, encodeUnsignedField(1, 200n))])]));
  const duplicateKind = message(6, tab([group(2n, [membership(entityIdentity, [encodeUnsignedField(1, 100n)])])]));
  for (const registry of [duplicateInGroup, duplicateAcrossGroups, missingIdentity, duplicateKind]) assert.throws(() => inspect(fixture({ registry })));
  const extended = inspect(fixture({ registry: message(6, tab([group(2n, [membership(entityIdentity, [encodeUnsignedField(99, 7n)])])])) }));
  assert.throws(() => requireMinimalStaticAddition(extended, entityIdentity.toString()), /outside the verified standalone profile/);
  const missing = inspect(fixture({ registry: message(6, tab([group(2n, [])])) }));
  assert.throws(() => requireMinimalStaticAddition(missing, entityIdentity.toString()), /no verified.*membership/);
});

test('opaque registry siblings retain their exact spans and missing kinds are not guessed', () => {
  const tail = encodeBytesField(99, Uint8Array.of(0, 255, 128, 17));
  const opaqueTab = message(1, encodeUnsignedField(1, 109n), tail);
  const kindlessTab = message(1, encodeUnsignedField(8, 7n));
  const otherMembership = message(5, encodeUnsignedField(1, 100n), encodeUnsignedField(2, secondIdentity));
  const bytes = fixture({ registry: message(6, opaqueTab, tab([group(2n, [membership(), otherMembership], [tail])]), kindlessTab, tail) });
  const source = inspect(bytes);
  assert.equal(source.membership.size, 1);
  assert.equal(source.registryFields.length, 4);
  assert.equal(source.tab, source.registryFields[1]);
  assert.ok(bytesEqual(source.groups[0]!.fields.at(-1)!.encoded, tail));
  assert.ok(bytesEqual(source.registryFields[0]!.encoded, opaqueTab));
  assert.ok(bytesEqual(source.registryFields[2]!.encoded, kindlessTab));
  assert.equal(requireMinimalStaticAddition(source, entityIdentity.toString()).membership.group, source.groups[0]);
});

test('dangling registry identities remain occupied observations rather than invented entities', () => {
  const source = inspect(fixture({ registry: message(6, tab([group(2n, [membership(), membership(secondIdentity)])])) }));
  assert.equal(source.entitiesByIdentity.size, 1);
  assert.equal(source.membership.size, 2);
  assert.ok(source.membership.has(secondIdentity.toString()));
  assert.throws(() => requireMinimalStaticAddition(source, secondIdentity.toString()), /absent/);
});
