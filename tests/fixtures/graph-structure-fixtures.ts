import { gameplayFixture } from './gameplay-value-fixtures.ts';
import type { GameplayFixtureOptions } from './gameplay-value-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage } from '../../src/core/vendor/binary/wire.ts';

export interface GraphFixtureGraphOptions {
  moveFirstNode?: number;
  inputValue?: number;
  variableValue?: number;
  addNode?: boolean;
  removeLastNode?: boolean;
  reconnect?: boolean;
  comment?: string;
  graphExtra?: boolean;
  nodeDependency?: boolean;
}
export interface GraphFixtureOptions extends GameplayFixtureOptions {
  firstGraph?: GraphFixtureGraphOptions;
  secondGraph?: GraphFixtureGraphOptions;
}
const scalarField = encodeUnsignedField;
function messageField(number: number, parts: readonly Uint8Array[]): Uint8Array { return encodeBytesField(number, concatenateBytes(parts)); }
function textField(number: number, text: string): Uint8Array { return encodeBytesField(number, new TextEncoder().encode(text)); }
function locator(number: number, runtime: bigint, node = false): Uint8Array {
  return messageField(number, [scalarField(1, node ? 10001n : 10000n), scalarField(2, 20000n), scalarField(3, node ? 22000n : 21001n), scalarField(5, runtime)]);
}
function port(number: number, kind: bigint): Uint8Array { return messageField(number, [scalarField(1, kind)]); }
function valueField(number: number, value: number, integer = false): Uint8Array {
  return messageField(number, [scalarField(1, integer ? 2n : 4n), scalarField(2, 1n),
    messageField(4, [scalarField(1, 1n), messageField(100, [scalarField(1, integer ? 3n : 5n)])]),
    messageField(integer ? 102 : 104, [integer ? scalarField(1, BigInt(value)) : encodeFloat32Field(1, value)]),
  ]);
}
function connection(target: bigint, kind: bigint): Uint8Array {
  return messageField(5, [scalarField(1, target), port(2, kind), port(3, kind)]);
}
function flowPin(kind: bigint, target?: bigint): Uint8Array {
  return messageField(4, [port(1, kind), port(2, kind), ...(target === undefined ? [] : [connection(target, 1n)])]);
}
function dataPin(kind: bigint, value: number, target?: bigint): Uint8Array {
  return messageField(4, [port(1, kind), port(2, kind), valueField(3, value), scalarField(4, 5n), ...(target === undefined ? [] : [connection(target, 4n)])]);
}
function graphNode(identity: bigint, template: bigint, pins: Uint8Array[], coordinate: number, options: { comment?: string; dependency?: boolean } = {}): Uint8Array {
  return messageField(3, [scalarField(1, identity), locator(2, template, true), locator(3, template, true), ...pins,
    encodeFloat32Field(5, coordinate), encodeFloat32Field(6, 20),
    ...(options.comment === undefined ? [] : [messageField(7, [textField(1, options.comment)])]),
    ...(options.dependency ? [messageField(10, [locator(1, 999n)])] : []),
  ]);
}
export function graphFixtureRecord(identity: bigint, name: string, options: GraphFixtureGraphOptions = {}): Uint8Array {
  const nodeParts = [
    graphNode(1n, 1n, [flowPin(2n, options.reconnect && !options.removeLastNode ? 3n : 2n), dataPin(4n, 1)], options.moveFirstNode ?? 10,
      { comment: options.comment, dependency: options.nodeDependency }),
    graphNode(2n, 2n, [flowPin(1n), flowPin(2n, options.removeLastNode ? undefined : options.addNode ? 4n : 3n), dataPin(3n, options.inputValue ?? 50)], 100),
    ...(options.addNode ? [graphNode(4n, 2n, [flowPin(1n), flowPin(2n, options.removeLastNode ? undefined : 3n), dataPin(3n, 50)], 150)] : []),
    ...(options.removeLastNode ? [] : [graphNode(3n, 3n, [flowPin(1n), dataPin(3n, 10, 1n)], 200)]),
  ];
  return messageField(1, [locator(1, identity), textField(2, name), ...nodeParts,
    messageField(6, [textField(2, 'Countdown'), scalarField(3, 3n), valueField(4, options.variableValue ?? 5, true), scalarField(7, 1n), scalarField(8, 1n)]),
    ...(options.graphExtra ? [scalarField(99, 1n)] : []),
  ]);
}
export function graphFixture(options: GraphFixtureOptions = {}): Uint8Array {
  const ordinary = readContainer(gameplayFixture(options));
  const graphRoot = messageField(10, [
    messageField(1, [graphFixtureRecord(5n, 'First graph', options.firstGraph)]),
    messageField(1, [graphFixtureRecord(6n, 'Second graph', options.secondGraph)]),
  ]);
  return writeContainer(ordinary, concatenateBytes(parseWireMessage(ordinary.payload).map(field => field.fieldNumber === 10 ? graphRoot : field.encoded)));
}
export function graphFixtureInputs() {
  return {
    baseline: graphFixture(),
    localControl: graphFixture({ projectIdentity: 101n }),
    localEdited: graphFixture({ projectIdentity: 101n, position: 8, firstSource: 'return 11\n', firstGraph: { addNode: true } }),
    incomingControl: graphFixture({ projectIdentity: 102n }),
    incomingEdited: graphFixture({ projectIdentity: 102n, maximum: 101, secondSource: 'return 22\n', secondGraph: { moveFirstNode: 20 } }),
    confirmedUntouchedControls: true,
  };
}

export function rewriteGraphFixture(bytes: Uint8Array, graphOrdinal: number,
  transform: (parts: readonly import('../../src/core/vendor/binary/wire.ts').WireField[]) => readonly Uint8Array[]): Uint8Array {
  const container = readContainer(bytes);
  return writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(root => {
    if (root.fieldNumber !== 10) return root.encoded;
    return messageField(10, parseWireMessage(root.value).map((wrapper, ordinal) => {
      if (ordinal !== graphOrdinal) return wrapper.encoded;
      return messageField(1, parseWireMessage(wrapper.value).map(graph =>
        graph.fieldNumber === 1 ? messageField(1, transform(parseWireMessage(graph.value))) : graph.encoded));
    }));
  })));
}
