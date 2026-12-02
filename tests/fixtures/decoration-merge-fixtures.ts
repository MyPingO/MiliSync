import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint } from '../../src/core/vendor/binary/wire.ts';
import type { TransformProperty, Vector3 } from '../../src/core/types.ts';
import { syntheticContainer, syntheticEntity } from './gil-fixtures.ts';
import type { SyntheticEntity } from './gil-fixtures.ts';

export const decorationIdentity = 0x40000001n;
export const secondDecorationIdentity = decorationIdentity + 1n;
export const parentEntityIdentity = 0x40400001n;
export const independentEntityIdentity = parentEntityIdentity + 1n;
export const additionalParentIdentity = parentEntityIdentity + 2n;
const modelIdentity = 20001219n;

export function decorationMessage(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

export function overlongDecorationMessage(fieldNumber: number, payload: Uint8Array): Uint8Array {
  const tag = encodeUnsignedVarint(BigInt((fieldNumber << 3) | 2));
  const length = encodeUnsignedVarint(BigInt(payload.byteLength));
  length[length.length - 1]! |= 0x80;
  return concatenateBytes([tag, length, Uint8Array.of(0), payload]);
}

export function decorationOwnership(collectionNumber: number, members: bigint[], parent?: bigint): Uint8Array {
  return decorationMessage(collectionNumber, encodeUnsignedField(1, 40n), decorationMessage(50,
    ...(members.length ? [encodeBytesField(501, concatenateBytes(members.map(encodeUnsignedVarint)))] : []),
    ...(parent === undefined ? [] : [encodeUnsignedField(502, parent)])));
}

export interface MergeDecorationFixture {
  identity?: bigint;
  parent?: bigint;
  name?: string;
  model?: bigint;
  position?: Partial<Vector3>;
  rotation?: Partial<Vector3>;
  scale?: Partial<Vector3>;
  rawVectors?: Partial<Record<TransformProperty, Uint8Array[]>>;
  vectorExtras?: Partial<Record<TransformProperty, Uint8Array[]>>;
  metadata?: Uint8Array | null;
  extraFields?: Uint8Array[];
  overlongLevels?: readonly ('record' | 'component' | 'transform')[];
}

function vectorBytes(property: TransformProperty, options: MergeDecorationFixture): Uint8Array {
  const values = { ...(property === 'position' ? { x: 2, y: 0, z: 0 }
    : property === 'rotation' ? { x: 0, y: 0, z: 0 } : { x: 1, y: 1, z: 1 }), ...options[property] };
  return concatenateBytes(options.rawVectors?.[property] ?? [
    ...(values.x === 0 ? [] : [encodeFloat32Field(1, values.x)]),
    ...(values.y === 0 ? [] : [encodeFloat32Field(2, values.y)]),
    ...(values.z === 0 ? [] : [encodeFloat32Field(3, values.z)]),
    ...(options.vectorExtras?.[property] ?? []),
  ]);
}

export function decorationFixtureRecord(options: MergeDecorationFixture = {}): Uint8Array {
  function wrap(level: 'record' | 'component' | 'transform', fieldNumber: number, payload: Uint8Array): Uint8Array {
    return options.overlongLevels?.includes(level) ? overlongDecorationMessage(fieldNumber, payload) : encodeBytesField(fieldNumber, payload);
  }
  const transform = concatenateBytes([encodeBytesField(1, vectorBytes('position', options)),
    encodeBytesField(2, vectorBytes('rotation', options)), encodeBytesField(3, vectorBytes('scale', options)),
    encodeUnsignedField(501, 4294967295n)]);
  return wrap('record', 2, concatenateBytes([
    encodeUnsignedField(1, options.identity ?? decorationIdentity), encodeUnsignedField(2, options.model ?? modelIdentity),
    decorationMessage(4, encodeUnsignedField(1, 1n), decorationMessage(11,
      encodeBytesField(1, new TextEncoder().encode(options.name ?? 'Artificial decoration')))),
    decorationOwnership(4, [], options.parent ?? parentEntityIdentity),
    wrap('component', 5, concatenateBytes([encodeUnsignedField(1, 1n), wrap('transform', 11, transform)])),
    ...(options.metadata === null ? [] : [encodeBytesField(12, options.metadata ?? new Uint8Array())]),
    encodeUnsignedField(90, 18014398509481987n), ...(options.extraFields ?? []),
  ]));
}

export function decorationDefinitionFixture(identity = decorationIdentity + 2n, unknownValue = 1n): Uint8Array {
  return decorationMessage(1, encodeUnsignedField(1, identity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(3, 1n), decorationMessage(11), encodeUnsignedField(90, unknownValue));
}

export interface DecorationMergeFixtureOptions {
  children?: MergeDecorationFixture[];
  parent?: SyntheticEntity;
  independent?: SyntheticEntity;
  extraParents?: SyntheticEntity[];
  parentMembers?: bigint[];
  parentRecordOverlong?: boolean;
  definitions?: Uint8Array[];
  collectionExtras?: Uint8Array[];
  decorationRoots?: Uint8Array[];
  overlongCollection?: boolean;
  otherRoots?: Uint8Array[];
  metadata?: Uint8Array[];
  metadataPlacement?: 'first' | 'middle' | 'last';
}

export function decorationMergeFixture(options: DecorationMergeFixtureOptions = {}): Uint8Array {
  const children = options.children ?? [{}];
  const members = options.parentMembers ?? children.filter(child => (child.parent ?? parentEntityIdentity) === parentEntityIdentity)
    .map(child => child.identity ?? decorationIdentity);
  const parent = syntheticEntity({ identity: parentEntityIdentity, name: 'Artificial parent', ...options.parent,
    extraFields: [decorationOwnership(5, members), encodeUnsignedField(90, 5n), ...(options.parent?.extraFields ?? [])] });
  const parentRecord = options.parentRecordOverlong ? overlongDecorationMessage(1, parent) : encodeBytesField(1, parent);
  const collection = concatenateBytes([...(options.definitions ?? []), ...children.map(decorationFixtureRecord), ...(options.collectionExtras ?? [])]);
  const decorationRoot = options.overlongCollection ? overlongDecorationMessage(27, collection) : encodeBytesField(27, collection);
  const metadata = options.metadata ?? [encodeUnsignedField(40, 1n), decorationMessage(46, encodeUnsignedField(1, 11n))];
  return syntheticContainer(concatenateBytes([
    ...(options.metadataPlacement === 'first' ? metadata : []),
    encodeBytesField(2, new TextEncoder().encode('Artificial integration fixture')),
    decorationMessage(5, parentRecord,
      encodeBytesField(1, syntheticEntity({ identity: independentEntityIdentity, name: 'Artificial independent entity', ...options.independent })),
      ...(options.extraParents ?? []).map(parent => encodeBytesField(1, syntheticEntity(parent)))),
    encodeBytesField(6, encodeUnsignedField(99, 7n)),
    ...(options.metadataPlacement === 'middle' ? metadata : []),
    ...(options.decorationRoots ?? [decorationRoot]),
    ...(options.otherRoots ?? [encodeBytesField(100, Uint8Array.of(0, 255, 128, 17))]),
    ...(options.metadataPlacement === undefined || options.metadataPlacement === 'last' ? metadata : []),
  ]));
}
