import { readContainer, writeContainer } from './vendor/binary/container.ts';
import type { MiliastraContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { findComponent, replaceFieldBytes, requireWireType, uniqueField } from './vendor/scene/fields.ts';
import type { LocatedObject, TransformLocation } from './vendor/scene/fields.ts';
import { readTransformVector } from './vendor/scene/transforms.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { GilSummary, TransformProperty, Vector3 } from './types.ts';

export const maximumGilBytes = 64 * 1024 * 1024;
export const transformProperties: readonly TransformProperty[] = ['position', 'rotation', 'scale'];
export const metadataRootFields: readonly number[] = [40, 46];

export interface ParsedGil {
  bytes: Uint8Array;
  container: MiliastraContainer;
  rootFields: readonly WireField[];
  collection: WireField | undefined;
  collectionFields: readonly WireField[];
  entities: readonly LocatedObject[];
  summary: GilSummary;
}

function readEntityName(fields: readonly WireField[], context: string): string | null {
  const component = findComponent(fields, 5, 1n, `${context} name`);
  if (!component) return null;
  const payload = uniqueField(component.fields, 11, 2, `${context} name`);
  if (!payload) return null;
  const name = uniqueField(parseWireMessage(payload.value), 1, 2, `${context} name`);
  if (!name) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(name.value);
  } catch {
    throw new SceneFormatError(`${context}: the display name is not valid UTF-8`);
  }
}

function readEntity(field: WireField, rootFields: readonly WireField[], collection: WireField,
  collectionFields: readonly WireField[]): LocatedObject {
  requireWireType(field, 2, 'Entity record');
  const fields = parseWireMessage(field.value);
  const identity = uniqueField(fields, 1, 0, 'Entity identity');
  if (!identity || readUnsignedValue(identity) === 0n) throw new SceneFormatError('An entity is missing a positive identity');
  const entityId = readUnsignedValue(identity).toString();
  const context = `Entity ${entityId}`;
  const reference = uniqueField(fields, 2, 2, `${context} reference`);
  const asset = reference ? uniqueField(parseWireMessage(reference.value), 1, 0, `${context} asset`) : undefined;
  const object: LocatedObject['object'] = {
    entityId,
    assetId: asset ? readUnsignedValue(asset).toString() : null,
    name: readEntityName(fields, context),
    transform: null,
  };
  let transformLocation: TransformLocation | null = null;
  const component = findComponent(fields, 6, 1n, `${context} transform`);
  if (component) {
    const transform = uniqueField(component.fields, 11, 2, `${context} transform`);
    if (transform) {
      const transformFields = parseWireMessage(transform.value);
      const position = uniqueField(transformFields, 1, 2, `${context} position`);
      const rotation = uniqueField(transformFields, 2, 2, `${context} rotation`);
      const scale = uniqueField(transformFields, 3, 2, `${context} scale`);
      const positionValue = position ? readTransformVector(position, `${context} position`) : null;
      const rotationValue = rotation ? readTransformVector(rotation, `${context} rotation`) : null;
      const scaleValue = scale ? readTransformVector(scale, `${context} scale`) : null;
      if (position && rotation && scale && positionValue && rotationValue && scaleValue) {
        object.transform = { position: positionValue, rotation: rotationValue, scale: scaleValue };
        transformLocation = { component, field: transform, fields: transformFields, vectors: { position, rotation, scale } };
      }
    }
  }
  return {
    object, fields, transformLocation,
    path: [{ fields: rootFields, field: collection }, { fields: collectionFields, field }],
  };
}

export function parseGil(input: Uint8Array): ParsedGil {
  if (!(input instanceof Uint8Array)) throw new TypeError('A GIL file must be supplied as bytes');
  if (input.byteLength > maximumGilBytes) throw new RangeError('This version supports GIL files up to 64 MiB');
  const container = readContainer(input);
  if (container.kind !== 'gil') throw new SceneFormatError('Choose a .gil save; GIA resources are not supported by this merge workflow');
  const rootFields = parseWireMessage(container.payload);
  const collection = uniqueField(rootFields, 5, 2, 'GIL entity collection');
  for (const fieldNumber of metadataRootFields) {
    if (rootFields.filter(field => field.fieldNumber === fieldNumber).length > 1) {
      throw new SceneFormatError(`Duplicate save metadata section ${fieldNumber} is ambiguous`);
    }
  }
  const collectionFields = collection ? parseWireMessage(collection.value) : [];
  const entities: LocatedObject[] = [];
  const identities = new Set<string>();
  for (const field of collectionFields) {
    if (field.fieldNumber !== 1) continue;
    if (entities.length >= 100_000) throw new RangeError('This version supports at most 100,000 entity records');
    const entity = readEntity(field, rootFields, collection!, collectionFields);
    if (identities.has(entity.object.entityId)) throw new SceneFormatError(`Duplicate entity ID ${entity.object.entityId} is ambiguous`);
    identities.add(entity.object.entityId);
    entities.push(entity);
  }
  if (!bytesEqual(writeContainer(container), input)) throw new SceneFormatError('The GIL container could not be preserved byte-for-byte');
  const bytes = new Uint8Array(container.header.buffer, container.header.byteOffset, input.byteLength);
  const summary: GilSummary = {
    format: 'gil', version: 1, byteLength: bytes.byteLength, fingerprint: sha256Fingerprint(bytes),
    entityCount: entities.length,
    transformEntityCount: entities.filter(entity => entity.transformLocation !== null).length,
    rootFields: rootFields.map(field => field.fieldNumber),
    entities: entities.map(entity => structuredClone(entity.object)),
    warnings: [
      'Merge support covers existing placed-object transforms, eligible parent-local decoration transforms with unchanged parents, and a separate restricted standalone static addition path.',
      'Local binary validation does not establish successful import into the native editor.',
      ...(!collection ? ['This save has no initialized entity collection.'] : []),
    ],
  };
  return { bytes, container, rootFields, collection, collectionFields, entities, summary };
}

export function inspectGil(bytes: Uint8Array): GilSummary {
  return parseGil(bytes).summary;
}

export function vectorsEqual(first: Vector3, second: Vector3): boolean {
  return first.x === second.x && first.y === second.y && first.z === second.z;
}

/** Removes only verified numeric axes so every other byte remains comparable. */
export function entityStructure(entity: LocatedObject): Uint8Array {
  const location = entity.transformLocation;
  if (!location) return entity.path.at(-1)!.field.value;
  const vectorReplacements = new Map<WireField, Uint8Array>();
  for (const property of transformProperties) {
    const vector = location.vectors[property];
    const opaqueFields = parseWireMessage(vector.value).filter(field => ![1, 2, 3].includes(field.fieldNumber));
    vectorReplacements.set(vector, replaceLengthDelimitedPayload(vector, concatenateBytes(opaqueFields.map(field => field.encoded))));
  }
  const transform = concatenateBytes(location.fields.map(field => vectorReplacements.get(field) ?? field.encoded));
  const component = replaceFieldBytes(location.component.fields, location.field, replaceLengthDelimitedPayload(location.field, transform));
  return replaceFieldBytes(entity.fields, location.component.field, replaceLengthDelimitedPayload(location.component.field, component));
}

export function collectionStructure(parsed: ParsedGil): Uint8Array {
  if (!parsed.collection) return new Uint8Array();
  const entitiesByStart = new Map(parsed.entities.map(entity => [entity.path.at(-1)!.field.start, entity]));
  const fields = parsed.collectionFields.map(field => {
    const entity = field.fieldNumber === 1 ? entitiesByStart.get(field.start) : undefined;
    return entity ? replaceLengthDelimitedPayload(field, entityStructure(entity)) : field.encoded;
  });
  return replaceLengthDelimitedPayload(parsed.collection, concatenateBytes(fields));
}

export function metadataBytes(parsed: ParsedGil): Uint8Array {
  return concatenateBytes(parsed.rootFields.filter(field => metadataRootFields.includes(field.fieldNumber)).map(field => field.encoded));
}

export function envelopesEqual(first: ParsedGil, second: ParsedGil): boolean {
  return bytesEqual(metadataBytes(first), metadataBytes(second)) && first.rootFields.length === second.rootFields.length
    && first.rootFields.every((field, index) => field.fieldNumber === second.rootFields[index]!.fieldNumber && field.wireType === second.rootFields[index]!.wireType);
}
