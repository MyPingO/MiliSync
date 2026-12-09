import { gameplayFixture } from './gameplay-value-fixtures.ts';
import type { GameplayFixtureOptions } from './gameplay-value-fixtures.ts';
import type { GameplayValue, GameplayVectorValue } from '../../src/core/gameplay-values.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';
import type { WireField } from '../../src/core/vendor/binary/wire.ts';

type VectorComponents = GameplayVectorValue['components'];
export interface StructuredGameplayFixtureOptions extends GameplayFixtureOptions {
  vector?: VectorComponents;
  integerList?: number[];
  booleanList?: boolean[];
  floatList?: number[];
  stringList?: string[];
  vectorList?: VectorComponents[];
  nodeVector?: VectorComponents;
  nodeIntegerList?: number[];
  nodeBooleanList?: boolean[];
  nodeFloatList?: number[];
  nodeVectorList?: VectorComponents[];
  explicitZeroAxes?: boolean;
  includeValueSetFlag?: boolean;
}

export interface FixtureValueEncoding {
  explicitZeroAxes?: boolean;
  includeValueSetFlag?: boolean;
}

const text = (number: number, value: string) => encodeBytesField(number, new TextEncoder().encode(value));
const message = (number: number, fields: readonly Uint8Array[]) => encodeBytesField(number, concatenateBytes(fields));
const scalar = encodeUnsignedField;

export function fixtureGraphValue(number: number, type: number, value: GameplayValue, encoding: FixtureValueEncoding = {}): Uint8Array {
  let widget: number, payloadNumber: number, payload: Uint8Array;
  if (typeof value !== 'object') {
    widget = ({ 3: 2, 4: 6, 5: 4, 6: 5 } as Record<number, number>)[type]!;
    payloadNumber = ({ 3: 102, 4: 106, 5: 104, 6: 105 } as Record<number, number>)[type]!;
    payload = value === 0 || value === false || value === '' ? new Uint8Array()
      : type === 3 ? scalar(1, BigInt.asUintN(64, BigInt(value as number)))
        : type === 4 ? scalar(1, value ? 1n : 0n) : type === 5 ? encodeFloat32Field(1, value as number) : text(1, value as string);
  } else if (value.kind === 'vector') {
    widget = 7;
    payloadNumber = 107;
    payload = message(1, value.components.flatMap((component, index) => component !== 0 || encoding.explicitZeroAxes
      ? [encodeFloat32Field(index + 1, component)] : []));
  } else {
    widget = 10002;
    payloadNumber = 109;
    const elementType = { integer: 3, boolean: 4, float: 5, string: 6, vector: 12 }[value.elementType];
    payload = concatenateBytes(value.values.map(element => fixtureGraphValue(1, elementType, element, encoding)));
  }
  return message(number, [scalar(1, BigInt(widget)), ...(encoding.includeValueSetFlag === false ? [] : [scalar(2, 1n)]),
    message(4, [scalar(1, 1n), message(100, [scalar(1, BigInt(type))])]), encodeBytesField(payloadNumber, payload)]);
}

function variable(name: string, type: number, value: GameplayValue, encoding: FixtureValueEncoding): Uint8Array {
  return message(6, [text(2, name), scalar(3, BigInt(type)), fixtureGraphValue(4, type, value, encoding), scalar(7, 1n), scalar(8, 1n)]);
}

function pin(index: number, type: number, value: GameplayValue, encoding: FixtureValueEncoding): Uint8Array {
  const port = concatenateBytes([scalar(1, 3n), scalar(2, BigInt(index))]);
  return message(4, [encodeBytesField(1, port), encodeBytesField(2, port), fixtureGraphValue(3, type, value, encoding), scalar(4, BigInt(type))]);
}

export function rewriteFixturePath(bytes: Uint8Array, path: readonly number[], edit: (fields: readonly WireField[]) => Uint8Array): Uint8Array {
  const fields = parseWireMessage(bytes);
  if (!path.length) return edit(fields);
  const matching = fields.filter(field => field.fieldNumber === path[0]);
  if (matching.length !== 1) throw new Error('Fixture path is not unique.');
  return concatenateBytes(fields.map(field => field === matching[0]
    ? replaceLengthDelimitedPayload(field, rewriteFixturePath(field.value, path.slice(1), edit)) : field.encoded));
}

export function structuredGameplayFixture(options: StructuredGameplayFixtureOptions = {}): Uint8Array {
  const container = readContainer(gameplayFixture(options));
  const encoding = { includeValueSetFlag: options.includeValueSetFlag, explicitZeroAxes: options.explicitZeroAxes };
  const vector = (components: VectorComponents): GameplayVectorValue => ({ kind: 'vector', components });
  const payload = rewriteFixturePath(container.payload, [10, 1, 1], fields => concatenateBytes([
    ...fields.map(field => field.fieldNumber !== 3 ? field.encoded : replaceLengthDelimitedPayload(field, concatenateBytes([
      field.value,
      pin(3, 12, vector(options.nodeVector ?? [0, 2, 0]), encoding),
      pin(4, 8, { kind: 'list', elementType: 'integer', values: options.nodeIntegerList ?? [4, 5] }, encoding),
      pin(5, 9, { kind: 'list', elementType: 'boolean', values: options.nodeBooleanList ?? [false] }, encoding),
      pin(6, 10, { kind: 'list', elementType: 'float', values: options.nodeFloatList ?? [0, 1.5] }, encoding),
      pin(7, 15, { kind: 'list', elementType: 'vector', values: (options.nodeVectorList ?? [[1, 0, 0]]).map(vector) }, encoding),
    ]))),
    variable('Vector default', 12, vector(options.vector ?? [1, 0, 3]), encoding),
    variable('Integer list', 8, { kind: 'list', elementType: 'integer', values: options.integerList ?? [1, 2] }, encoding),
    variable('Boolean list', 9, { kind: 'list', elementType: 'boolean', values: options.booleanList ?? [true, false] }, encoding),
    variable('Float list', 10, { kind: 'list', elementType: 'float', values: options.floatList ?? [0, 1.5] }, encoding),
    variable('String list', 11, { kind: 'list', elementType: 'string', values: options.stringList ?? ['Original', '雪'] }, encoding),
    variable('Vector list', 15, { kind: 'list', elementType: 'vector', values: (options.vectorList ?? [[0, 0, 0], [1, 2, 3]]).map(vector) }, encoding),
  ]));
  return writeContainer(container, payload);
}
