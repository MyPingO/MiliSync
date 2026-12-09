import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export type GameplayScalarValue = number | boolean | string;
export interface GameplayVectorValue {
  kind: 'vector';
  components: [number, number, number];
}
export type GameplayListValue =
  | { kind: 'list'; elementType: 'integer' | 'float'; values: number[] }
  | { kind: 'list'; elementType: 'boolean'; values: boolean[] }
  | { kind: 'list'; elementType: 'string'; values: string[] }
  | { kind: 'list'; elementType: 'vector'; values: GameplayVectorValue[] };
export type GameplayListElementType = GameplayListValue['elementType'];
export type GameplayValue = GameplayScalarValue | GameplayVectorValue | GameplayListValue;

export interface GameplayValueReadBudget {
  remainingValues: number;
  remainingFields: number;
  remainingBytes: number;
}

const maximumValueBytes = 256 * 1024;
const maximumListItems = 256;
const maximumStringBytes = 16_384;
const maximumListStringBytes = 64 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const scalarProfiles = new Map<bigint, { widget: bigint; payload: number; wire: number }>([
  [3n, { widget: 2n, payload: 102, wire: 0 }],
  [4n, { widget: 6n, payload: 106, wire: 0 }],
  [5n, { widget: 4n, payload: 104, wire: 5 }],
  [6n, { widget: 5n, payload: 105, wire: 2 }],
]);
const listProfiles = new Map<bigint, { elementType: GameplayListElementType; elementTag: bigint }>([
  [8n, { elementType: 'integer', elementTag: 3n }],
  [9n, { elementType: 'boolean', elementTag: 4n }],
  [10n, { elementType: 'float', elementTag: 5n }],
  [11n, { elementType: 'string', elementTag: 6n }],
  [15n, { elementType: 'vector', elementTag: 12n }],
]);

export function createGameplayValueReadBudget(): GameplayValueReadBudget {
  return { remainingValues: 100_000, remainingFields: 500_000, remainingBytes: 16 * 1024 * 1024 };
}

function readMessage(field: WireField, budget: GameplayValueReadBudget): readonly WireField[] {
  budget.remainingBytes -= field.value.length;
  if (budget.remainingBytes < 0) throw new Error('Gameplay value inspection exceeds its parsed-byte limit.');
  const fields = parseWireMessage(field.value);
  budget.remainingFields -= fields.length;
  if (budget.remainingFields < 0) throw new Error('Gameplay value inspection exceeds its parsed-field limit.');
  return fields;
}

function shape(fields: readonly WireField[], expected: string): boolean {
  return fields.map(field => field.fieldNumber + ':' + field.wireType).join(',') === expected;
}

function decodeScalar(payload: WireField, type: bigint, budget: GameplayValueReadBudget): GameplayScalarValue | undefined {
  const profile = scalarProfiles.get(type)!;
  const leaves = readMessage(payload, budget);
  if (!leaves.length) return type === 4n ? false : type === 6n ? '' : 0;
  if (!shape(leaves, '1:' + profile.wire)) return undefined;
  const leaf = leaves[0]!;
  if (type === 6n) {
    if (leaf.value.length > maximumStringBytes || !bytesEqual(leaf.encoded, encodeBytesField(1, leaf.value))) return undefined;
    try { return decoder.decode(leaf.value); } catch { return undefined; }
  }
  if (type === 5n) {
    const value = readFloat32Value(leaf);
    return Number.isFinite(value) && !Object.is(value, -0) && bytesEqual(leaf.encoded, encodeFloat32Field(1, value)) ? value : undefined;
  }
  const raw = readUnsignedValue(leaf);
  if (!bytesEqual(leaf.encoded, encodeUnsignedField(1, raw))) return undefined;
  if (type === 4n) return raw === 0n ? false : raw === 1n ? true : undefined;
  const value = BigInt.asIntN(64, raw);
  return value >= -1_000_000n && value <= 1_000_000n ? Number(value) : undefined;
}

function decodeVector(payload: WireField, budget: GameplayValueReadBudget): GameplayVectorValue | undefined {
  const storage = readMessage(payload, budget);
  if (!shape(storage, '1:2')) return undefined;
  const axes = readMessage(storage[0]!, budget);
  const components: [number, number, number] = [0, 0, 0];
  let previousAxis = 0;
  for (const axis of axes) {
    if (axis.fieldNumber <= previousAxis || axis.fieldNumber > 3 || axis.wireType !== 5) return undefined;
    const value = readFloat32Value(axis);
    if (!Number.isFinite(value) || Object.is(value, -0) || !bytesEqual(axis.encoded, encodeFloat32Field(axis.fieldNumber, value))) return undefined;
    components[axis.fieldNumber - 1] = value;
    previousAxis = axis.fieldNumber;
  }
  if (!bytesEqual(storage[0]!.encoded, encodeBytesField(1, concatenateBytes(axes.map(axis => axis.encoded))))) return undefined;
  return { kind: 'vector', components };
}

function decodeList(payload: WireField, type: bigint, budget: GameplayValueReadBudget): GameplayListValue | undefined {
  const profile = listProfiles.get(type)!;
  const items = readMessage(payload, budget);
  if (items.length > maximumListItems || items.some(item => item.fieldNumber !== 1 || item.wireType !== 2)) return undefined;
  const values: Array<GameplayScalarValue | GameplayVectorValue> = [];
  let stringBytes = 0;
  for (const item of items) {
    const decoded = decodeGameplayGraphValue(item, profile.elementTag, budget);
    if (decoded === undefined || (typeof decoded === 'object' && decoded.kind !== 'vector')) return undefined;
    if (typeof decoded === 'string') {
      stringBytes += new TextEncoder().encode(decoded).length;
      if (stringBytes > maximumListStringBytes) return undefined;
    }
    values.push(decoded);
  }
  switch (profile.elementType) {
    case 'integer': case 'float': return { kind: 'list', elementType: profile.elementType, values: values as number[] };
    case 'boolean': return { kind: 'list', elementType: 'boolean', values: values as boolean[] };
    case 'string': return { kind: 'list', elementType: 'string', values: values as string[] };
    case 'vector': return { kind: 'list', elementType: 'vector', values: values as GameplayVectorValue[] };
  }
}

/** Direct server TypedValue envelopes only; list items cannot contain another list. */
export function decodeGameplayGraphValue(field: WireField, type: bigint, budget: GameplayValueReadBudget): GameplayValue | undefined {
  const scalar = scalarProfiles.get(type), list = listProfiles.get(type);
  if ((!scalar && !list && type !== 12n) || field.wireType !== 2 || field.value.length > maximumValueBytes) return undefined;
  budget.remainingValues -= 1;
  if (budget.remainingValues < 0) throw new Error('Gameplay value inspection exceeds its decoded-value limit.');
  const widget = scalar?.widget ?? (list ? 10002n : 7n);
  const payloadNumber = scalar?.payload ?? (list ? 109 : 107);
  const parts = readMessage(field, budget);
  const hasFlag = shape(parts, '1:0,2:0,4:2,' + payloadNumber + ':2');
  if (!hasFlag && !shape(parts, '1:0,4:2,' + payloadNumber + ':2')) return undefined;
  if (readUnsignedValue(parts[0]!) !== widget || (hasFlag && readUnsignedValue(parts[1]!) !== 1n)) return undefined;
  const descriptorField = parts[hasFlag ? 2 : 1]!;
  const descriptor = readMessage(descriptorField, budget);
  if (!shape(descriptor, '1:0,100:2') || readUnsignedValue(descriptor[0]!) !== 1n) return undefined;
  const descriptorType = readMessage(descriptor[1]!, budget);
  if (!shape(descriptorType, '1:0') || readUnsignedValue(descriptorType[0]!) !== type) return undefined;
  const payload = parts[parts.length - 1]!;
  const canonicalDescriptor = encodeBytesField(4, concatenateBytes([
    encodeUnsignedField(1, 1n), encodeBytesField(100, encodeUnsignedField(1, type)),
  ]));
  const canonicalValue = encodeBytesField(field.fieldNumber, concatenateBytes([
    encodeUnsignedField(1, widget), ...(hasFlag ? [encodeUnsignedField(2, 1n)] : []),
    canonicalDescriptor, encodeBytesField(payloadNumber, payload.value),
  ]));
  if (!bytesEqual(field.encoded, canonicalValue)) return undefined;
  return scalar ? decodeScalar(payload, type, budget) : list ? decodeList(payload, type, budget) : decodeVector(payload, budget);
}

/** Semantic equality does not replace exact encoding and context verification. */
export function sameGameplayValue(first: GameplayValue, second: GameplayValue): boolean {
  if (Object.is(first, second)) return true;
  if (typeof first !== 'object' || typeof second !== 'object' || first.kind !== second.kind) return false;
  if (first.kind === 'vector' && second.kind === 'vector') {
    return first.components.length === second.components.length
      && first.components.every((value, index) => Object.is(value, second.components[index]));
  }
  return first.kind === 'list' && second.kind === 'list' && first.elementType === second.elementType
    && first.values.length === second.values.length
    && first.values.every((value, index) => sameGameplayValue(value, second.values[index]!));
}
