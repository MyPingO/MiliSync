import { controlledFixture } from './controlled-project-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';

export interface GameplayFixtureOptions {
  projectIdentity?: bigint;
  position?: number;
  firstSource?: string;
  secondSource?: string;
  recovery?: number;
  countdown?: number;
  enabled?: boolean;
  message?: string;
  maximum?: number;
  customBoolean?: boolean;
  customString?: string;
  partialMaximum?: number;
  divergentMaximum?: number;
  extraOwner?: boolean;
  nodeInteger?: number;
  nodeBoolean?: boolean;
  graphExtra?: boolean;
}

const prefabIdentity = 1077936200n;
const text = (number: number, value: string) => encodeBytesField(number, new TextEncoder().encode(value));
const message = (number: number, fields: readonly Uint8Array[]) => encodeBytesField(number, concatenateBytes(fields));
const scalar = encodeUnsignedField;

function primitive(number: number, type: 3 | 4 | 5 | 6, value: number | boolean | string, graph: boolean): Uint8Array {
  const graphTypes = { 3: 2, 4: 6, 5: 4, 6: 5 };
  const graphPayloads = { 3: 102, 4: 106, 5: 104, 6: 105 };
  const leaf = value === false || value === 0 || value === '' ? new Uint8Array()
    : type === 3 ? scalar(1, BigInt.asUintN(64, BigInt(value as number)))
      : type === 4 ? scalar(1, 1n) : type === 5 ? encodeFloat32Field(1, value as number) : text(1, value as string);
  const descriptor = graph
    ? message(4, [scalar(1, 1n), message(100, [scalar(1, BigInt(type))])])
    : message(2, [scalar(1, BigInt(type)), message(2, [])]);
  return message(number, [
    scalar(1, BigInt(graph ? graphTypes[type] : type)),
    ...(graph && leaf.length ? [scalar(2, 1n)] : []),
    descriptor, encodeBytesField(graph ? graphPayloads[type] : type + 10, leaf),
  ]);
}

function graphVariable(name: string, type: 3 | 4 | 5 | 6, value: number | boolean | string): Uint8Array {
  return message(6, [text(2, name), scalar(3, BigInt(type)), primitive(4, type, value, true), scalar(7, 1n), scalar(8, 1n)]);
}

function nodePin(index: number, type: 3 | 4 | 5, value: number | boolean): Uint8Array {
  const port = concatenateBytes([scalar(1, 3n), scalar(2, BigInt(index))]);
  return message(4, [encodeBytesField(1, port), encodeBytesField(2, port), primitive(3, type, value, true), scalar(4, BigInt(type))]);
}

function graphRoot(options: GameplayFixtureOptions): Uint8Array {
  const identity = message(1, [scalar(1, 1n), scalar(2, 2n), scalar(3, 3n), scalar(5, 5n)]);
  const node = message(3, [scalar(1, 8n), message(2, [scalar(1, 1n)]), message(3, [scalar(1, 1n)]),
    nodePin(0, 5, options.recovery ?? 50), nodePin(1, 3, options.nodeInteger ?? 4), nodePin(2, 4, options.nodeBoolean ?? false)]);
  return message(10, [message(1, [message(1, [identity, text(2, 'Fixture graph'), node,
    graphVariable('Countdown', 3, options.countdown ?? 5),
    graphVariable('Enabled', 4, options.enabled ?? false),
    graphVariable('Message', 6, options.message ?? 'Original'),
    ...(options.graphExtra ? [scalar(99, 1n)] : []),
  ])])]);
}

function customVariable(name: string, type: 3 | 4 | 5 | 6, value: number | boolean | string): Uint8Array {
  return message(1, [text(2, name), scalar(3, BigInt(type)), primitive(4, type, value, false),
    scalar(5, 1n), message(6, [scalar(1, BigInt(type)), message(2, [])])]);
}

function customComponent(number: number, maximum: number, options: GameplayFixtureOptions): Uint8Array {
  return message(number, [scalar(1, 1n), scalar(2, 1n), message(11, [
    customVariable('Maximum', 3, maximum), customVariable('Captured', 4, options.customBoolean ?? false),
    customVariable('Label', 6, options.customString ?? 'Original label'),
  ])]);
}

export function gameplayFixture(options: GameplayFixtureOptions = {}): Uint8Array {
  const ordinary = readContainer(controlledFixture(options));
  const roots = parseWireMessage(ordinary.payload);
  const maximum = options.maximum ?? 100;
  const prefab = message(4, [message(1, [scalar(1, prefabIdentity), scalar(2, 20001219n), customComponent(8, maximum, options)])]);
  const additional = message(8, [
    message(1, [scalar(1, 1077936202n), message(2, [scalar(1, prefabIdentity)]), customComponent(7, options.divergentMaximum ?? maximum, options)]),
    ...(options.extraOwner ? [message(1, [scalar(1, 1077936203n), message(2, [scalar(1, prefabIdentity)]), customComponent(7, maximum, options)])] : []),
  ]);
  return writeContainer(ordinary, concatenateBytes(roots.flatMap(root => {
    if (root.fieldNumber === 4) return [prefab, additional, graphRoot(options)];
    if (root.fieldNumber !== 5) return [root.encoded];
    const records = parseWireMessage(root.value);
    return [replaceLengthDelimitedPayload(root, concatenateBytes(records.map(record => replaceLengthDelimitedPayload(record,
      concatenateBytes([...parseWireMessage(record.value).map(field => field.fieldNumber === 2 ? message(2, [scalar(1, prefabIdentity)]) : field.encoded),
        customComponent(7, options.partialMaximum ?? maximum, options)])))))]
  })));
}

export function gameplayFixtureInputs() {
  const local = { projectIdentity: 101n };
  const incoming = { projectIdentity: 102n };
  return {
    baseline: gameplayFixture(),
    localControl: gameplayFixture(local),
    localEdited: gameplayFixture({ ...local, position: 8, firstSource: 'return 11\n', recovery: 55, nodeInteger: -2, nodeBoolean: true }),
    incomingControl: gameplayFixture(incoming),
    incomingEdited: gameplayFixture({ ...incoming, secondSource: 'return 22\n', countdown: 0, enabled: true, message: '雪', maximum: 101, customBoolean: true, customString: '' }),
    confirmedUntouchedControls: true,
  };
}
