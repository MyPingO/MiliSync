import { gameplayFixture } from './gameplay-value-fixtures.ts';
import type { GameplayFixtureOptions } from './gameplay-value-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage } from '../../src/core/vendor/binary/wire.ts';

export interface NativeRewireGraphOptions {
  firstTarget?: bigint;
  secondTarget?: bigint;
  firstConnected?: boolean;
  secondConnected?: boolean;
  omitFirstLiteral?: boolean;
  firstInputType?: bigint;
  firstLiteral?: number;
  firstPosition?: number;
  boundInput?: boolean;
  metadata?: bigint;
}
export interface NativeRewireFixtureOptions extends GameplayFixtureOptions {
  firstGraph?: NativeRewireGraphOptions;
  secondGraph?: NativeRewireGraphOptions;
}

function messageField(number: number, fields: readonly Uint8Array[]): Uint8Array {
  return encodeBytesField(number, concatenateBytes(fields));
}
function descriptor(number: number, identity: bigint, graph = false): Uint8Array {
  return messageField(number, [encodeUnsignedField(1, graph ? 10000n : 10001n), encodeUnsignedField(2, 20000n),
    encodeUnsignedField(3, graph ? 21001n : 22000n), encodeUnsignedField(5, identity)]);
}
function portSignature(number: number, kind: bigint): Uint8Array {
  return messageField(number, [encodeUnsignedField(1, kind)]);
}
function outputPort(): Uint8Array {
  return messageField(4, [portSignature(1, 4n), portSignature(2, 4n), encodeUnsignedField(4, 5n)]);
}
function wrappedLiteral(amount: number): Uint8Array {
  return messageField(3, [encodeUnsignedField(1, 10000n), encodeUnsignedField(2, 1n), messageField(110, [
    encodeUnsignedField(1, 2n), messageField(2, [encodeUnsignedField(1, 4n), encodeUnsignedField(2, 1n),
      messageField(4, [encodeUnsignedField(1, 1n), messageField(100, [encodeUnsignedField(1, 5n)])]),
      messageField(104, [encodeFloat32Field(1, amount)]),
    ]),
  ])]);
}
function inputPort(target: bigint | undefined, type = 5n, literal?: number, bound = false): Uint8Array {
  return messageField(4, [portSignature(1, 3n), portSignature(2, 3n),
    ...(literal === undefined ? [] : [wrappedLiteral(literal)]), encodeUnsignedField(4, type),
    ...(target === undefined ? [] : [messageField(5, [encodeUnsignedField(1, target), portSignature(2, 4n), portSignature(3, 4n)])]),
    ...(bound ? [portSignature(6, 5n)] : []),
  ]);
}
function node(identity: bigint, ports: readonly Uint8Array[], extras: readonly Uint8Array[] = [], position = 10): Uint8Array {
  return messageField(3, [encodeUnsignedField(1, identity), descriptor(2, 1n), descriptor(3, 1n), ...ports,
    encodeFloat32Field(5, position), encodeFloat32Field(6, 20), ...extras]);
}
function graphRecord(identity: bigint, options: NativeRewireGraphOptions): Uint8Array {
  return messageField(1, [descriptor(1, identity, true), encodeBytesField(2, new TextEncoder().encode('Rewire graph ' + identity)),
    node(1n, [outputPort()]), node(2n, [outputPort()]),
    node(3n, [outputPort(), inputPort(options.firstConnected === false ? undefined : options.firstTarget ?? 1n,
      options.firstInputType ?? 5n, options.omitFirstLiteral ? undefined : options.firstLiteral ?? 1, options.boundInput)], [], options.firstPosition ?? 10),
    node(4n, [outputPort(), inputPort(options.secondConnected === false ? undefined : options.secondTarget ?? 2n)]), node(5n, [outputPort()]),
    node(6n, [], [messageField(10, [encodeUnsignedField(1, 99n)])]),
    node(7n, [inputPort(3n)]), node(8n, [inputPort(4n)]), node(9n, [inputPort(5n)]),
    encodeUnsignedField(100, options.metadata ?? 5n),
  ]);
}

export function nativeRewireFixture(options: NativeRewireFixtureOptions = {}): Uint8Array {
  const ordinary = readContainer(gameplayFixture(options));
  const graphRoot = messageField(10, [messageField(1, [graphRecord(5n, options.firstGraph ?? {})]),
    messageField(1, [graphRecord(6n, options.secondGraph ?? {})])]);
  return writeContainer(ordinary, concatenateBytes(parseWireMessage(ordinary.payload)
    .map(root => root.fieldNumber === 10 ? graphRoot : root.encoded)));
}

export function nativeRewireFixtureInputs() {
  return {
    baseline: nativeRewireFixture(),
    localControl: nativeRewireFixture({ projectIdentity: 101n }),
    localEdited: nativeRewireFixture({ projectIdentity: 101n, position: 8, firstSource: 'return 11\n', firstGraph: { firstTarget: 2n } }),
    incomingControl: nativeRewireFixture({ projectIdentity: 102n }),
    incomingEdited: nativeRewireFixture({ projectIdentity: 102n, maximum: 101, secondSource: 'return 22\n', secondGraph: { firstTarget: 5n } }),
    confirmedUntouchedControls: true,
  };
}
