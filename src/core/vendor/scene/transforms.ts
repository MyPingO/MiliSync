import {
  concatenateBytes,
  encodeFloat32Field,
  parseWireMessage,
  readFloat32Value,
  replaceLengthDelimitedPayload,
} from "../binary/wire.ts";
import type { WireField } from "../binary/wire.ts";
import { replaceFieldBytes, uniqueField } from "./fields.ts";
import type { TransformLocation } from "./fields.ts";
import { SceneFormatError } from "./types.ts";
import type { ObjectTransform, ObjectTransformPatch, Vector3 } from "./types.ts";

const vectorAxes = [
  { name: "x", fieldNumber: 1 },
  { name: "y", fieldNumber: 2 },
  { name: "z", fieldNumber: 3 },
] as const;

export const transformVectorParts = [
  { name: "position", fieldNumber: 1 },
  { name: "rotation", fieldNumber: 2 },
  { name: "scale", fieldNumber: 3 },
] as const;

export function readTransformVector(field: WireField, context: string): Vector3 {
  const fields = parseWireMessage(field.value);
  const vector: Vector3 = { x: 0, y: 0, z: 0 };
  for (const axis of vectorAxes) {
    const axisField = uniqueField(fields, axis.fieldNumber, 5, context);
    const value = axisField ? readFloat32Value(axisField) : 0;
    if (!Number.isFinite(value)) throw new SceneFormatError(`${context}.${axis.name} is not finite`);
    vector[axis.name] = value;
  }
  return vector;
}

export function copyTransform(transform: ObjectTransform): ObjectTransform {
  return {
    position: { ...transform.position },
    rotation: { ...transform.rotation },
    scale: { ...transform.scale },
  };
}

export function validateTransformPatch(patch: ObjectTransformPatch): void {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new TypeError("Transform patch must be an object");
  }
  for (const partName of Object.keys(patch)) {
    if (!transformVectorParts.some((part) => part.name === partName)) {
      throw new TypeError(`Unknown transform property ${partName}`);
    }
    const vector = patch[partName as keyof ObjectTransformPatch];
    if (!vector || typeof vector !== "object" || Array.isArray(vector)) {
      throw new TypeError(`${partName} patch must be an object`);
    }
    for (const axisName of Object.keys(vector)) {
      if (!vectorAxes.some((axis) => axis.name === axisName)) {
        throw new TypeError(`Unknown vector property ${partName}.${axisName}`);
      }
      const value = vector[axisName as keyof Vector3];
      if (typeof value !== "number" || !Number.isFinite(value) || !Number.isFinite(Math.fround(value))) {
        throw new RangeError(`${partName}.${axisName} must be finite and representable as float32`);
      }
    }
  }
}

export function patchTransformVector(field: WireField, patch: Partial<Vector3>): Uint8Array {
  const fields = parseWireMessage(field.value);
  const entries = fields.map((entry) => ({ fieldNumber: entry.fieldNumber, encoded: entry.encoded }));
  for (const axis of vectorAxes) {
    if (!Object.hasOwn(patch, axis.name)) continue;
    const requestedValue = Math.fround(patch[axis.name]!);
    const existingField = uniqueField(fields, axis.fieldNumber, 5, "Transform vector");
    const currentValue = existingField ? readFloat32Value(existingField) : 0;
    if (currentValue === requestedValue) continue;
    const existingIndex = entries.findIndex((entry) => entry.fieldNumber === axis.fieldNumber);
    if (requestedValue === 0) {
      if (existingIndex >= 0) entries.splice(existingIndex, 1);
      continue;
    }
    const canonicalField = encodeFloat32Field(axis.fieldNumber, requestedValue);
    const encoded = existingField
      ? concatenateBytes([
        existingField.encoded.subarray(0, existingField.tagEnd - existingField.start),
        canonicalField.subarray(-4),
      ])
      : canonicalField;
    if (existingIndex >= 0) {
      entries[existingIndex] = { fieldNumber: axis.fieldNumber, encoded };
    } else {
      const insertionIndex = entries.findIndex((entry) => entry.fieldNumber > axis.fieldNumber);
      entries.splice(insertionIndex < 0 ? entries.length : insertionIndex, 0, { fieldNumber: axis.fieldNumber, encoded });
    }
  }
  return replaceLengthDelimitedPayload(field, concatenateBytes(entries.map((entry) => entry.encoded)));
}

export function patchLocatedTransform(
  fields: readonly WireField[],
  location: TransformLocation,
  patch: ObjectTransformPatch,
): Uint8Array {
  const replacements = new Map<WireField, Uint8Array>();
  for (const part of transformVectorParts) {
    if (!Object.hasOwn(patch, part.name)) continue;
    const vectorPatch = patch[part.name];
    if (vectorPatch) replacements.set(location.vectors[part.name], patchTransformVector(location.vectors[part.name], vectorPatch));
  }
  const transformPayload = concatenateBytes(location.fields.map((field) => replacements.get(field) ?? field.encoded));
  const componentPayload = replaceFieldBytes(location.component.fields, location.field, replaceLengthDelimitedPayload(location.field, transformPayload));
  return replaceFieldBytes(fields, location.component.field, replaceLengthDelimitedPayload(location.component.field, componentPayload));
}
