import { concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from "../binary/wire.ts";
import type { WireField, WireType } from "../binary/wire.ts";
import { SceneFormatError } from "./types.ts";
import type { ObjectTransform, SceneObject } from "./types.ts";

export interface MessagePathEntry {
  fields: readonly WireField[];
  field: WireField;
}

export interface ComponentLocation {
  field: WireField;
  fields: readonly WireField[];
}

export interface TransformLocation {
  component: ComponentLocation;
  field: WireField;
  fields: readonly WireField[];
  vectors: Record<keyof ObjectTransform, WireField>;
}

export interface LocatedObject {
  object: SceneObject;
  fields: readonly WireField[];
  path: readonly MessagePathEntry[];
  transformLocation: TransformLocation | null;
}

export function requireWireType(field: WireField, wireType: WireType, context: string): void {
  if (field.wireType !== wireType) {
    throw new SceneFormatError(`${context}: field ${field.fieldNumber} has wire type ${field.wireType}; expected ${wireType}`);
  }
}

export function uniqueField(
  fields: readonly WireField[],
  fieldNumber: number,
  wireType: WireType,
  context: string,
): WireField | undefined {
  const matches = fields.filter((field) => field.fieldNumber === fieldNumber);
  if (matches.length > 1) {
    throw new SceneFormatError(`${context}: duplicate field ${fieldNumber} is ambiguous`);
  }
  const field = matches[0];
  if (field) requireWireType(field, wireType, context);
  return field;
}

export function findComponent(
  fields: readonly WireField[],
  collectionNumber: number,
  componentType: bigint,
  context: string,
): ComponentLocation | null {
  let match: ComponentLocation | null = null;
  for (const field of fields.filter((candidate) => candidate.fieldNumber === collectionNumber)) {
    requireWireType(field, 2, context);
    const componentFields = parseWireMessage(field.value);
    const typeField = uniqueField(componentFields, 1, 0, context);
    if (!typeField || readUnsignedValue(typeField) !== componentType) continue;
    if (match) throw new SceneFormatError(`${context}: duplicate component type ${componentType} is ambiguous`);
    match = { field, fields: componentFields };
  }
  return match;
}

export function replaceFieldBytes(fields: readonly WireField[], target: WireField, replacement: Uint8Array): Uint8Array {
  return concatenateBytes(fields.map((field) => field === target ? replacement : field.encoded));
}

export function rewritePath(path: readonly MessagePathEntry[], payload: Uint8Array): Uint8Array {
  let updatedPayload = payload;
  for (let pathIndex = path.length - 1; pathIndex >= 0; pathIndex -= 1) {
    const entry = path[pathIndex]!;
    updatedPayload = replaceFieldBytes(entry.fields, entry.field, replaceLengthDelimitedPayload(entry.field, updatedPayload));
  }
  return updatedPayload;
}

interface MessageRewrite {
  fields: readonly WireField[];
  replacements: Map<number, { field: WireField; payload?: Uint8Array; children?: MessageRewrite }>;
}

export function rewritePaths(
  rootFields: readonly WireField[],
  changes: readonly { path: readonly MessagePathEntry[]; payload: Uint8Array }[],
): Uint8Array {
  const root: MessageRewrite = { fields: rootFields, replacements: new Map() };
  for (const change of changes) {
    if (change.path.length === 0) throw new SceneFormatError("A batch rewrite requires a nonempty message path");
    let message = root;
    for (let pathIndex = 0; pathIndex < change.path.length; pathIndex += 1) {
      const entry = change.path[pathIndex]!;
      const original = message.fields.find((field) => field.start === entry.field.start);
      if (!original || original.end !== entry.field.end || original.fieldNumber !== entry.field.fieldNumber || original.wireType !== 2) {
        throw new SceneFormatError("A batch rewrite path does not match its source message");
      }
      let replacement = message.replacements.get(entry.field.start);
      if (!replacement) {
        replacement = { field: original };
        message.replacements.set(entry.field.start, replacement);
      }
      if (pathIndex === change.path.length - 1) {
        if (replacement.payload !== undefined || replacement.children) throw new SceneFormatError("Duplicate or overlapping batch rewrite paths are ambiguous");
        replacement.payload = change.payload;
      } else {
        if (replacement.payload !== undefined) throw new SceneFormatError("Duplicate or overlapping batch rewrite paths are ambiguous");
        replacement.children ??= { fields: change.path[pathIndex + 1]!.fields, replacements: new Map() };
        message = replacement.children;
      }
    }
  }
  function serialize(message: MessageRewrite): Uint8Array {
    return concatenateBytes(message.fields.map((field) => {
      const replacement = message.replacements.get(field.start);
      if (!replacement) return field.encoded;
      const payload = replacement.payload ?? serialize(replacement.children!);
      return replaceLengthDelimitedPayload(field, payload);
    }));
  }
  return serialize(root);
}
