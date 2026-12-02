import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint } from '../../src/core/vendor/binary/wire.ts';
import type { TransformProperty, Vector3 } from '../../src/core/types.ts';
import { syntheticGil } from './gil-fixtures.ts';

export const decorationUiIdentities = Object.freeze({
  firstParent: 0x40400001n,
  secondParent: 0x40400002n,
  unrelatedObject: 0x40400003n,
  firstDecoration: 0x40000001n,
  secondDecoration: 0x40000002n,
});

export interface DecorationUiFixtureOptions {
  firstName?: string;
  secondName?: string;
  firstParentName?: string;
  secondParentName?: string;
  sharedParent?: boolean;
  firstPosition?: Partial<Vector3>;
  secondPosition?: Partial<Vector3>;
  firstRotation?: Partial<Vector3>;
  secondRotation?: Partial<Vector3>;
  firstScale?: Partial<Vector3>;
  secondScale?: Partial<Vector3>;
  firstMetadata?: Uint8Array;
  firstParentPosition?: Partial<Vector3>;
  unrelatedPosition?: Partial<Vector3>;
  metadata?: { first: bigint; second: bigint };
}

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function vectorBytes(property: TransformProperty, values?: Partial<Vector3>): Uint8Array {
  const vector = { ...(property === 'scale' ? { x: 1, y: 1, z: 1 } : { x: 0, y: 0, z: 0 }), ...values };
  return concatenateBytes([
    ...(vector.x === 0 ? [] : [encodeFloat32Field(1, vector.x)]),
    ...(vector.y === 0 ? [] : [encodeFloat32Field(2, vector.y)]),
    ...(vector.z === 0 ? [] : [encodeFloat32Field(3, vector.z)]),
  ]);
}

function decoration(identity: bigint, parent: bigint, name: string, position: Partial<Vector3>,
  rotation?: Partial<Vector3>, scale?: Partial<Vector3>, metadata: Uint8Array = new Uint8Array()): Uint8Array {
  return message(2,
    encodeUnsignedField(1, identity), encodeUnsignedField(2, 20001219n),
    message(4, encodeUnsignedField(1, 1n), message(11, encodeBytesField(1, new TextEncoder().encode(name)))),
    message(4, encodeUnsignedField(1, 40n), message(50, encodeUnsignedField(502, parent))),
    message(5, encodeUnsignedField(1, 1n), message(11,
      encodeBytesField(1, vectorBytes('position', position)), encodeBytesField(2, vectorBytes('rotation', rotation)),
      encodeBytesField(3, vectorBytes('scale', scale)))),
    encodeBytesField(12, metadata), encodeUnsignedField(90, 18014398509481987n));
}

function membership(identities: bigint[]): Uint8Array {
  return message(5, encodeUnsignedField(1, 40n), message(50,
    encodeBytesField(501, concatenateBytes(identities.map(encodeUnsignedVarint)))));
}

/** Artificial records for interface checks; no native project content is included. */
export function decorationUiFixture(options: DecorationUiFixtureOptions = {}): Uint8Array {
  return syntheticGil({
    entities: [
      { identity: decorationUiIdentities.firstParent, name: options.firstParentName ?? 'North platform',
        position: options.firstParentPosition, extraFields: [membership([decorationUiIdentities.firstDecoration,
          ...(options.sharedParent ? [decorationUiIdentities.secondDecoration] : [])])] },
      { identity: decorationUiIdentities.secondParent, name: options.secondParentName ?? 'South platform',
        extraFields: options.sharedParent ? [] : [membership([decorationUiIdentities.secondDecoration])] },
      { identity: decorationUiIdentities.unrelatedObject, name: 'Workshop torch', position: options.unrelatedPosition },
    ],
    metadata: options.metadata,
    otherRoots: [message(27,
      decoration(decorationUiIdentities.firstDecoration, decorationUiIdentities.firstParent, options.firstName ?? 'Lantern',
        { x: 2, ...options.firstPosition }, options.firstRotation, options.firstScale, options.firstMetadata),
      decoration(decorationUiIdentities.secondDecoration, options.sharedParent ? decorationUiIdentities.firstParent : decorationUiIdentities.secondParent, options.secondName ?? 'Lantern',
        { x: 4, ...options.secondPosition }, options.secondRotation, options.secondScale)),
    encodeBytesField(100, Uint8Array.from([0, 255, 128, 17]))],
  });
}
