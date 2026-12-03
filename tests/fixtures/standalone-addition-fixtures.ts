import type { TransformProperty, Vector3 } from '../../src/core/types.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField } from '../../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './gil-fixtures.ts';

export const standaloneFixtureIdentities = Object.freeze({
  template: 0x40400100n,
  local: 0x40400101n,
  incoming: 0x40400102n,
  model: 101n,
  otherModel: 102n,
});

function message(fieldNumber: number, fields: readonly Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

export interface SyntheticStandaloneEntity {
  identity?: bigint;
  assetId?: bigint;
  mirrorAssetId?: bigint;
  name?: string;
  staticFlag?: bigint | null;
  discriminator?: bigint;
  position?: Partial<Vector3>;
  rotation?: Partial<Vector3>;
  scale?: Partial<Vector3>;
  missingVector?: TransformProperty;
  vectorExtras?: Partial<Record<TransformProperty, Uint8Array[]>>;
  extraFields?: Uint8Array[];
}

/** Artificial, minimal static record; returns its complete root-5 field-1 encoding. */
export function syntheticStandaloneRecord(options: SyntheticStandaloneEntity = {}): Uint8Array {
  const assetId = options.assetId ?? standaloneFixtureIdentities.model;
  function vector(property: TransformProperty, fieldNumber: number): Uint8Array {
    const values = { ...(property === 'scale' ? { x: 1, y: 1, z: 1 } : { x: 0, y: 0, z: 0 }), ...options[property] };
    return message(fieldNumber, [
      ...(values.x === 0 ? [] : [encodeFloat32Field(1, values.x)]),
      ...(values.y === 0 ? [] : [encodeFloat32Field(2, values.y)]),
      ...(values.z === 0 ? [] : [encodeFloat32Field(3, values.z)]),
      ...(options.vectorExtras?.[property] ?? []),
    ]);
  }
  return message(1, [
    encodeUnsignedField(1, options.identity ?? standaloneFixtureIdentities.template),
    message(2, [encodeUnsignedField(1, assetId), encodeUnsignedField(2, options.discriminator ?? 1n)]),
    message(5, [
      encodeUnsignedField(1, 1n),
      message(11, [
        encodeBytesField(1, new TextEncoder().encode(options.name ?? 'Artificial static object')),
        ...(options.staticFlag === null ? [] : [encodeUnsignedField(2, options.staticFlag ?? 1n)]),
      ]),
    ]),
    message(6, [
      encodeUnsignedField(1, 1n),
      message(11, [
        ...(options.missingVector === 'position' ? [] : [vector('position', 1)]),
        ...(options.missingVector === 'rotation' ? [] : [vector('rotation', 2)]),
        ...(options.missingVector === 'scale' ? [] : [vector('scale', 3)]),
        encodeUnsignedField(501, 4294967295n),
      ]),
    ]),
    encodeUnsignedField(8, options.mirrorAssetId ?? assetId),
    ...(options.extraFields ?? []),
  ]);
}

export function syntheticRegistryMembership(identity: bigint, extraFields: readonly Uint8Array[] = []): Uint8Array {
  return message(5, [encodeUnsignedField(1, 200n), encodeUnsignedField(2, identity), ...extraFields]);
}

export interface SyntheticStandaloneGroup {
  identity: bigint;
  members?: bigint[];
  entries?: Uint8Array[];
  trailingFields?: Uint8Array[];
}

export interface SyntheticStandaloneSaveOptions {
  entities?: SyntheticStandaloneEntity[];
  records?: Uint8Array[];
  collectionExtras?: Uint8Array[];
  groups?: SyntheticStandaloneGroup[];
  groupTrailingFields?: Uint8Array[];
  tabTrailingFields?: Uint8Array[];
  registryTrailingFields?: Uint8Array[];
  registryExtraTabs?: Uint8Array[];
  otherRoots?: Uint8Array[];
  metadata?: { first: bigint; second: bigint };
  metadataFields?: Uint8Array[];
  metadataFirst?: boolean;
}

/** Builds test bytes directly, independently of the trial writer. */
export function syntheticStandaloneSave(options: SyntheticStandaloneSaveOptions = {}): Uint8Array {
  const entities = options.entities ?? [{}];
  const records = options.records ?? entities.map(syntheticStandaloneRecord);
  const groups = options.groups ?? [{
    identity: 2n,
    members: entities.map(entity => entity.identity ?? standaloneFixtureIdentities.template),
    trailingFields: options.groupTrailingFields,
  }];
  const tab = message(1, [
    encodeUnsignedField(1, 3n),
    ...groups.map(group => message(3, [
      encodeBytesField(1, new TextEncoder().encode('Artificial registry group')),
      encodeUnsignedField(3, group.identity),
      ...(group.entries ?? (group.members ?? []).map(identity => syntheticRegistryMembership(identity))),
      ...(group.trailingFields ?? []),
    ])),
    ...(options.tabTrailingFields ?? []),
  ]);
  const metadata = options.metadata ?? { first: 1n, second: 2n };
  const envelope = options.metadataFields ?? [
    encodeUnsignedField(40, metadata.first),
    message(46, [message(1, [encodeUnsignedField(1, metadata.second), encodeUnsignedField(2, 3n)])]),
  ];
  return syntheticContainer(concatenateBytes([
    encodeBytesField(2, new TextEncoder().encode('Artificial standalone addition scene')),
    encodeBytesField(4, new Uint8Array()),
    ...(options.metadataFirst ? envelope : []),
    message(5, [...records, ...(options.collectionExtras ?? [])]),
    message(6, [tab, ...(options.registryExtraTabs ?? []), ...(options.registryTrailingFields ?? [])]),
    ...(options.otherRoots ?? [encodeBytesField(100, Uint8Array.of(0, 255, 128, 17))]),
    ...(options.metadataFirst ? [] : envelope),
  ]));
}
