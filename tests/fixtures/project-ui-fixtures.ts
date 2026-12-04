import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../../src/core/vendor/binary/wire.ts';
import { syntheticGil } from './gil-fixtures.ts';
import type { SyntheticEntity } from './gil-fixtures.ts';

export interface SyntheticProjectOptions {
  entities?: SyntheticEntity[];
  scriptSource?: string;
  interfaceText?: string;
  additionalRoots?: Uint8Array[];
}

const encoder = new TextEncoder();

function scriptRecord(identity: bigint, name: string, source: string): Uint8Array {
  return encodeBytesField(1, concatenateBytes([
    encodeUnsignedField(1, identity),
    encodeBytesField(2, encoder.encode(name)),
    encodeBytesField(3, encoder.encode(`${name}.lua`)),
    encodeBytesField(5, encoder.encode(source)),
    encodeBytesField(7, Uint8Array.from([0, 255, 128, 17])),
  ]));
}

function scriptBinding(identity: bigint): Uint8Array {
  return encodeBytesField(505, concatenateBytes([
    encodeUnsignedField(501, 63n),
    encodeUnsignedField(502, 83n),
    encodeBytesField(503, encodeBytesField(74, encodeBytesField(502,
      encodeBytesField(1, encodeUnsignedField(1, identity))))),
  ]));
}

function interfaceCollection(label: string): Uint8Array {
  return encodeBytesField(9, concatenateBytes([
    encodeBytesField(501, encodeUnsignedVarint(1001n)),
    encodeBytesField(502, concatenateBytes([
      encodeUnsignedField(501, 1001n),
      encodeBytesField(503, encodeUnsignedVarint(1002n)),
    ])),
    encodeBytesField(502, concatenateBytes([
      encodeUnsignedField(501, 1002n),
      encodeUnsignedField(504, 1001n),
      scriptBinding(901n),
      encodeBytesField(599, encoder.encode(label)),
    ])),
  ]));
}

function graphCollection(): Uint8Array {
  const identity = concatenateBytes([
    encodeUnsignedField(1, 1n), encodeUnsignedField(2, 2n),
    encodeUnsignedField(3, 3n), encodeUnsignedField(5, 5n),
  ]);
  const graph = concatenateBytes([
    encodeBytesField(1, identity),
    encodeBytesField(3, encodeUnsignedField(1, 21n)),
    encodeBytesField(3, encodeUnsignedField(1, 22n)),
    encodeBytesField(6, encodeUnsignedField(1, 31n)),
  ]);
  return encodeBytesField(10, encodeBytesField(1, encodeBytesField(1, graph)));
}

export function syntheticProjectGil(options: SyntheticProjectOptions = {}): Uint8Array {
  return syntheticGil({
    entities: options.entities ?? [{ name: 'Review platform' }],
    otherRoots: [
      interfaceCollection(options.interfaceText ?? 'Artificial interface'),
      graphCollection(),
      encodeBytesField(11, encodeUnsignedField(1, 12n)),
      encodeBytesField(15, encodeBytesField(1, concatenateBytes([
        encodeUnsignedField(1, 71n), encodeUnsignedField(2, 26n),
      ]))),
      encodeBytesField(50, concatenateBytes([
        scriptRecord(901n, 'ArtificialController', options.scriptSource ?? 'error("Inspection must not run scripts")\n'),
        scriptRecord(902n, 'ArtificialUtility', 'return 12\n'),
      ])),
      Uint8Array.from([0xa0, 0x06, 0x81, 0x00]),
      encodeUnsignedField(101, 18446744073709551615n),
      ...(options.additionalRoots ?? []),
    ],
  });
}
