import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField } from '../../src/core/vendor/binary/wire.ts';
import type { TransformProperty, Vector3 } from '../../src/core/types.ts';

export interface SyntheticEntity {
  identity?: bigint;
  name?: string;
  assetIdentity?: bigint;
  position?: Partial<Vector3>;
  rotation?: Partial<Vector3>;
  scale?: Partial<Vector3>;
  extraFields?: Uint8Array[];
  vectorExtras?: Partial<Record<TransformProperty, Uint8Array[]>>;
  incompleteTransform?: boolean;
}

export interface SyntheticGilOptions {
  entities?: SyntheticEntity[];
  metadata?: { first: bigint; second: bigint };
  otherRoots?: Uint8Array[];
  collectionExtras?: Uint8Array[];
  collectionPresent?: boolean;
  metadataFirst?: boolean;
}

function vectorBytes(vector: Vector3, extras: Uint8Array[] = []): Uint8Array {
  return concatenateBytes([
    ...(vector.x === 0 ? [] : [encodeFloat32Field(1, vector.x)]),
    ...(vector.y === 0 ? [] : [encodeFloat32Field(2, vector.y)]),
    ...(vector.z === 0 ? [] : [encodeFloat32Field(3, vector.z)]),
    ...extras,
  ]);
}

export function syntheticEntity(options: SyntheticEntity = {}): Uint8Array {
  const position = { x: 0, y: 0, z: 2, ...options.position };
  const rotation = { x: 0, y: 0, z: 0, ...options.rotation };
  const scale = { x: 1, y: 1, z: 1, ...options.scale };
  return concatenateBytes([
    encodeUnsignedField(1, options.identity ?? 1077936130n),
    encodeBytesField(2, concatenateBytes([encodeUnsignedField(1, options.assetIdentity ?? 20001219n), encodeUnsignedField(2, 1n)])),
    encodeBytesField(5, concatenateBytes([
      encodeUnsignedField(1, 1n),
      encodeBytesField(11, encodeBytesField(1, new TextEncoder().encode(options.name ?? 'Synthetic torch'))),
    ])),
    encodeBytesField(6, concatenateBytes([
      encodeUnsignedField(1, 1n),
      encodeBytesField(11, concatenateBytes([
        encodeBytesField(1, vectorBytes(position, options.vectorExtras?.position)),
        encodeBytesField(2, vectorBytes(rotation, options.vectorExtras?.rotation)),
        ...(options.incompleteTransform ? [] : [encodeBytesField(3, vectorBytes(scale, options.vectorExtras?.scale))]),
        encodeUnsignedField(501, 4294967295n),
      ])),
    ])),
    ...(options.extraFields ?? [encodeUnsignedField(90, 18014398509481987n)]),
  ]);
}

export function syntheticContainer(payload: Uint8Array): Uint8Array {
  const header = new Uint8Array(20);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, payload.length + 20, false);
  headerView.setUint32(4, 1, false);
  headerView.setUint32(8, 0x326, false);
  headerView.setUint32(12, 2, false);
  headerView.setUint32(16, payload.length, false);
  const footer = new Uint8Array(4);
  new DataView(footer.buffer).setUint32(0, 0x679, false);
  return concatenateBytes([header, payload, footer]);
}

export function syntheticGil(options: SyntheticGilOptions = {}): Uint8Array {
  const entities = options.entities ?? [{}];
  const metadata = options.metadata ?? { first: 1n, second: 18014398509481991n };
  const metadataFields = [encodeUnsignedField(40, metadata.first), encodeBytesField(46, encodeUnsignedField(1, metadata.second))];
  return syntheticContainer(concatenateBytes([
    encodeBytesField(2, new TextEncoder().encode('MiliSync synthetic test save')),
    ...(options.metadataFirst ? metadataFields : []),
    ...(options.collectionPresent === false ? [] : [encodeBytesField(5, concatenateBytes([
      ...entities.map(entity => encodeBytesField(1, syntheticEntity(entity))),
      ...(options.collectionExtras ?? []),
    ]))]),
    encodeBytesField(6, encodeUnsignedField(99, 7n)),
    ...(options.otherRoots ?? [encodeBytesField(100, Uint8Array.from([0, 255, 128, 17, 42]))]),
    ...(options.metadataFirst ? [] : metadataFields),
  ]));
}
