export type WireType = 0 | 1 | 2 | 3 | 5;

/** Offsets are relative to the message passed to parseWireMessage. */
export interface WireField {
  readonly fieldNumber: number;
  readonly wireType: WireType;
  readonly start: number;
  readonly tagEnd: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly end: number;
  readonly encoded: Uint8Array;
  readonly value: Uint8Array;
}

export class BinaryFormatError extends Error {
  readonly offset: number | undefined;

  constructor(message: string, offset?: number) {
    super(offset === undefined ? message : `${message} at byte ${offset}`);
    this.name = "BinaryFormatError";
    this.offset = offset;
  }
}

const maximumUnsignedInteger = (1n << 64n) - 1n;
const maximumFieldNumber = 536_870_911;
const maximumGroupDepth = 64;
const maximumFieldsPerMessage = 100_000;

interface VarintResult {
  readonly value: bigint;
  readonly end: number;
}

function readVarint(bytes: Uint8Array, start: number): VarintResult {
  let result = 0n;
  for (let byteIndex = 0; byteIndex < 10; byteIndex += 1) {
    const offset = start + byteIndex;
    if (offset >= bytes.length) {
      throw new BinaryFormatError("Truncated varint", offset);
    }
    const byte = bytes[offset]!;
    if (byteIndex === 9 && byte > 1) {
      throw new BinaryFormatError("Varint exceeds unsigned 64-bit range", start);
    }
    result |= BigInt(byte & 0x7f) << BigInt(byteIndex * 7);
    if ((byte & 0x80) === 0) return { value: result, end: offset + 1 };
  }
  throw new BinaryFormatError("Unterminated varint", start);
}

export function encodeUnsignedVarint(value: bigint): Uint8Array {
  if (typeof value !== "bigint" || value < 0n || value > maximumUnsignedInteger) {
    throw new RangeError("Varint must be an unsigned 64-bit bigint");
  }
  const bytes: number[] = [];
  let remaining = value;
  do {
    const byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    bytes.push(remaining === 0n ? byte : byte | 0x80);
  } while (remaining !== 0n);
  return Uint8Array.from(bytes);
}

export function concatenateBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((length, chunk) => length + chunk.length, 0);
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export function bytesEqual(first: Uint8Array, second: Uint8Array): boolean {
  if (first.length !== second.length) return false;
  for (let offset = 0; offset < first.length; offset += 1) {
    if (first[offset] !== second[offset]) return false;
  }
  return true;
}

interface ParsedFields {
  readonly fields: readonly WireField[];
  readonly end: number;
  readonly closingTagStart?: number;
}

function parseFields(
  bytes: Uint8Array,
  start: number,
  expectedClosingField?: number,
  groupDepth = 0,
  fieldBudget = { remaining: maximumFieldsPerMessage },
): ParsedFields {
  const fields: WireField[] = [];
  let offset = start;
  while (offset < bytes.length) {
    const fieldStart = offset;
    const tag = readVarint(bytes, offset);
    if (tag.value > 0xffffffffn) {
      throw new BinaryFormatError("Field tag exceeds 32-bit range", fieldStart);
    }
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (fieldNumber < 1 || fieldNumber > maximumFieldNumber) {
      throw new BinaryFormatError("Invalid field number", fieldStart);
    }
    if (wireType === 4) {
      if (expectedClosingField !== fieldNumber) {
        throw new BinaryFormatError("Unexpected or mismatched end-group tag", fieldStart);
      }
      return { fields, end: tag.end, closingTagStart: fieldStart };
    }
    if (fieldBudget.remaining <= 0) {
      throw new BinaryFormatError("Message field count exceeds the supported limit", fieldStart);
    }
    fieldBudget.remaining -= 1;

    let valueStart = tag.end;
    let valueEnd: number;
    let fieldEnd: number;
    switch (wireType) {
      case 0:
        valueEnd = readVarint(bytes, valueStart).end;
        fieldEnd = valueEnd;
        break;
      case 1:
        valueEnd = valueStart + 8;
        fieldEnd = valueEnd;
        break;
      case 2: {
        const length = readVarint(bytes, valueStart);
        valueStart = length.end;
        if (length.value > BigInt(bytes.length - valueStart)) {
          throw new BinaryFormatError("Length-delimited field exceeds message boundary", fieldStart);
        }
        valueEnd = valueStart + Number(length.value);
        fieldEnd = valueEnd;
        break;
      }
      case 3: {
        if (groupDepth >= maximumGroupDepth) {
          throw new BinaryFormatError("Group nesting limit exceeded", fieldStart);
        }
        const group = parseFields(bytes, valueStart, fieldNumber, groupDepth + 1, fieldBudget);
        valueEnd = group.closingTagStart!;
        fieldEnd = group.end;
        break;
      }
      case 5:
        valueEnd = valueStart + 4;
        fieldEnd = valueEnd;
        break;
      default:
        throw new BinaryFormatError(`Unsupported wire type ${wireType}`, fieldStart);
    }
    if (fieldEnd > bytes.length) {
      throw new BinaryFormatError("Truncated fixed-width field", fieldStart);
    }
    fields.push({
      fieldNumber,
      wireType: wireType as WireType,
      start: fieldStart,
      tagEnd: tag.end,
      valueStart,
      valueEnd,
      end: fieldEnd,
      encoded: bytes.subarray(fieldStart, fieldEnd),
      value: bytes.subarray(valueStart, valueEnd),
    });
    offset = fieldEnd;
  }
  if (expectedClosingField !== undefined) {
    throw new BinaryFormatError("Unterminated group", start);
  }
  return { fields, end: offset };
}

/** Shallow wire decoding: length-delimited values remain opaque until requested. */
export function parseWireMessage(bytes: Uint8Array): readonly WireField[] {
  return parseFields(bytes, 0).fields;
}

/** Preserves original tags, lengths, ordering, repeated fields and opaque values. */
export function encodeWireMessage(fields: readonly WireField[]): Uint8Array {
  return concatenateBytes(fields.map((field) => field.encoded));
}

export function readUnsignedValue(field: WireField): bigint {
  if (field.wireType !== 0) {
    throw new BinaryFormatError(`Field ${field.fieldNumber} is not a varint`, field.start);
  }
  return readVarint(field.value, 0).value;
}

export function readFloat32Value(field: WireField): number {
  if (field.wireType !== 5 || field.value.length !== 4) {
    throw new BinaryFormatError(`Field ${field.fieldNumber} is not fixed32`, field.start);
  }
  return new DataView(field.value.buffer, field.value.byteOffset, 4).getFloat32(0, true);
}

function encodeTag(fieldNumber: number, wireType: WireType): Uint8Array {
  if (!Number.isInteger(fieldNumber) || fieldNumber < 1 || fieldNumber > maximumFieldNumber) {
    throw new RangeError("Field number must be an integer between 1 and 536870911");
  }
  return encodeUnsignedVarint((BigInt(fieldNumber) << 3n) | BigInt(wireType));
}

export function encodeUnsignedField(fieldNumber: number, value: bigint): Uint8Array {
  return concatenateBytes([encodeTag(fieldNumber, 0), encodeUnsignedVarint(value)]);
}

export function encodeFloat32Field(fieldNumber: number, value: number): Uint8Array {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
    throw new RangeError("Float32 field must be finite and representable as float32");
  }
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setFloat32(0, value, true);
  return concatenateBytes([encodeTag(fieldNumber, 5), payload]);
}

export function encodeBytesField(fieldNumber: number, payload: Uint8Array): Uint8Array {
  return concatenateBytes([
    encodeTag(fieldNumber, 2),
    encodeUnsignedVarint(BigInt(payload.length)),
    payload,
  ]);
}

/** Only an edited value and, when its size changes, its length prefix are replaced. */
export function replaceLengthDelimitedPayload(field: WireField, payload: Uint8Array): Uint8Array {
  if (field.wireType !== 2) {
    throw new BinaryFormatError(`Field ${field.fieldNumber} is not length-delimited`, field.start);
  }
  if (bytesEqual(field.value, payload)) return field.encoded.slice();
  if (field.value.length === payload.length) {
    return concatenateBytes([
      field.encoded.subarray(0, field.valueStart - field.start),
      payload,
    ]);
  }
  return concatenateBytes([
    field.encoded.subarray(0, field.tagEnd - field.start),
    encodeUnsignedVarint(BigInt(payload.length)),
    payload,
  ]);
}
