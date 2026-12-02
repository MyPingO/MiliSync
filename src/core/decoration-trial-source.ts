import { parseGil } from './gil.ts';
import type { ParsedGil } from './gil.ts';
import { buildResourceIndex } from './resource-index.ts';
import type { ResourceDependency } from './resource-index.ts';
import type { MiliastraContainer } from './vendor/binary/container.ts';
import { parseWireMessage, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { findComponent, requireWireType, uniqueField } from './vendor/scene/fields.ts';
import type { MessagePathEntry, TransformLocation } from './vendor/scene/fields.ts';
import { isNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import { readTransformVector } from './vendor/scene/transforms.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { ObjectTransform } from './vendor/scene/types.ts';

/*
 * Adapted under the existing owner-authorized, UNLICENSED source provenance:
 * MyPingO/Miliastra-Scene-Editor-Tool@8cb508d9c18f9358e8ed3b598594fc8fbbaf85ca
 * src/scene/decorations.ts (local transform and parent readers)
 * SHA-256: 5be8b16613c9458cb89e4404614a27a14e4f380fd3b0d8be814950f6438fd07f
 * src/scene/decoration-operations.ts (decoration identity bounds)
 * SHA-256: bdd689ebaefe8d04b4b0dca91779fbb52b830972abab31e7b59f7f22885e58de
 * The experimental eligibility policy is narrower than those source readers.
 */

export type DecorationTrialExclusion = 'incomplete-resource-inventory' | 'invalid-known-record'
  | 'duplicate-decoration-identity' | 'non-native-decoration-identity' | 'non-native-model-reference'
  | 'unsupported-instance-profile' | 'unsupported-instance-metadata' | 'invalid-name'
  | 'invalid-parent-reference' | 'non-native-parent-identity' | 'unverified-entity-parent'
  | 'nested-entity-parent' | 'missing-transform' | 'invalid-transform';

export interface LocatedTrialDecoration {
  decorationId: string;
  modelId: string | null;
  parentEntityId: string | null;
  name: string | null;
  fields: readonly WireField[];
  path: readonly MessagePathEntry[];
  transformLocation: TransformLocation | null;
  transform: ObjectTransform | null;
  eligible: boolean;
  reasons: DecorationTrialExclusion[];
}

export interface DecorationTrialSourceSummary {
  schemaVersion: 1;
  byteLength: number;
  fingerprint: string;
  instanceDecorationCount: number;
  definitionDecorationCount: number;
  eligibleDecorationCount: number;
  excludedDecorationCount: number;
  exclusionReasons: Partial<Record<DecorationTrialExclusion, number>>;
  incompleteIdentityNamespaces: string[];
  referenceCoverage: 'partial';
  completeDependencyClosure: false;
}

export interface ParsedDecorationTrialSource {
  bytes: Uint8Array;
  container: MiliastraContainer;
  rootFields: readonly WireField[];
  collection: WireField | undefined;
  collectionFields: readonly WireField[];
  decorations: readonly LocatedTrialDecoration[];
  summary: DecorationTrialSourceSummary;
}

function readDecorationName(fields: readonly WireField[]): string | null {
  const component = findComponent(fields, 4, 1n, 'Decoration name');
  const payload = component ? uniqueField(component.fields, 11, 2, 'Decoration name') : undefined;
  const name = payload ? uniqueField(parseWireMessage(payload.value), 1, 2, 'Decoration name') : undefined;
  return name ? new TextDecoder('utf-8', { fatal: true }).decode(name.value) : null;
}

function readOwnershipFields(fields: readonly WireField[], collectionNumber: number): readonly WireField[] {
  const component = findComponent(fields, collectionNumber, 40n, 'Decoration ownership');
  const payload = component ? uniqueField(component.fields, 50, 2, 'Decoration ownership') : undefined;
  return payload ? parseWireMessage(payload.value) : [];
}

function readCompleteTransform(fields: readonly WireField[]): {
  transform: ObjectTransform;
  location: TransformLocation;
} | null {
  const component = findComponent(fields, 5, 1n, 'Decoration local transform');
  const transformField = component ? uniqueField(component.fields, 11, 2, 'Decoration local transform') : undefined;
  if (!component || !transformField) return null;
  const transformFields = parseWireMessage(transformField.value);
  const position = uniqueField(transformFields, 1, 2, 'Decoration local position');
  const rotation = uniqueField(transformFields, 2, 2, 'Decoration local rotation');
  const scale = uniqueField(transformFields, 3, 2, 'Decoration local scale');
  if (!position || !rotation || !scale) return null;
  return {
    transform: {
      position: readTransformVector(position, 'Decoration local position'),
      rotation: readTransformVector(rotation, 'Decoration local rotation'),
      scale: readTransformVector(scale, 'Decoration local scale'),
    },
    location: { component, field: transformField, fields: transformFields, vectors: { position, rotation, scale } },
  };
}

/** Locates a bounded, experimental local-transform subset; it never writes or grants general merge support. */
export function parseDecorationTrialSource(input: Uint8Array): ParsedDecorationTrialSource {
  return locateDecorationTrialSource(parseGil(input));
}

/** Reuses the owned GIL parse; callers must keep the parsed source private and immutable. */
export function locateDecorationTrialSource(parsed: ParsedGil): ParsedDecorationTrialSource {
  const collection = uniqueField(parsed.rootFields, 27, 2, 'GIL decoration collection');
  const collectionFields = collection ? parseWireMessage(collection.value) : [];
  const index = buildResourceIndex(parsed.bytes);
  const resourcesByPath = new Map(index.resources.map(resource => [resource.path, resource]));
  const entityParents = new Map(parsed.entities.map(entity => [entity.object.entityId, entity]));
  const parentNesting = new Map<string, 'root' | 'nested' | 'invalid'>();
  const identityCounts = new Map<string, number>();
  for (const resource of index.resources) {
    if (resource.identity?.namespace !== 'gil:decoration') continue;
    const identity = resource.identity.value;
    identityCounts.set(identity, (identityCounts.get(identity) ?? 0) + 1);
  }
  const ownershipByDecoration = new Map<string, ResourceDependency[]>();
  for (const dependency of index.dependencies) {
    if (dependency.kind !== 'decoration-parent' || dependency.resourcePath === null) continue;
    const ownerships = ownershipByDecoration.get(dependency.resourcePath) ?? [];
    ownerships.push(dependency);
    ownershipByDecoration.set(dependency.resourcePath, ownerships);
  }
  const relevantIncompleteNamespaces = index.incompleteIdentityNamespaces.filter(namespace =>
    ['gil:entity', 'gil:prefab', 'gil:decoration'].includes(namespace));
  const decorations: LocatedTrialDecoration[] = [];
  let instanceOccurrence = 0;
  for (const field of collectionFields) {
    if (field.fieldNumber !== 2) continue;
    requireWireType(field, 2, 'Decoration instance record');
    const fields = parseWireMessage(field.value);
    const identityField = uniqueField(fields, 1, 0, 'Decoration identity');
    if (!identityField) throw new SceneFormatError('A decoration instance is missing its identity');
    const identity = readUnsignedValue(identityField);
    const decorationId = identity.toString();
    const resourcePath = `27[0]/2[${instanceOccurrence++}]`;
    const resource = resourcesByPath.get(resourcePath);
    const reasons = new Set<DecorationTrialExclusion>();
    if (relevantIncompleteNamespaces.length > 0) reasons.add('incomplete-resource-inventory');
    if (!resource || resource.category !== 'decoration' || resource.decorationRole !== 'instance'
      || resource.bodyInspection !== 'known-fields') reasons.add('invalid-known-record');
    if (identityCounts.get(decorationId) !== 1) reasons.add('duplicate-decoration-identity');
    if (identity < 0x40000001n || identity > 0x403fffffn) reasons.add('non-native-decoration-identity');
    if (fields.some(part => part.fieldNumber === 3 || part.fieldNumber === 11)) reasons.add('unsupported-instance-profile');
    try {
      const metadata = uniqueField(fields, 12, 2, 'Decoration instance metadata');
      if (!metadata || metadata.value.length !== 0) reasons.add('unsupported-instance-metadata');
    } catch {
      reasons.add('unsupported-instance-metadata');
    }
    let modelId: string | null = null;
    try {
      const model = uniqueField(fields, 2, 0, 'Decoration model reference');
      modelId = model ? readUnsignedValue(model).toString() : null;
      if (modelId === null || !/^(?:10|20)\d{6}$/.test(modelId)) reasons.add('non-native-model-reference');
    } catch {
      reasons.add('non-native-model-reference');
    }
    let name: string | null = null;
    try {
      name = readDecorationName(fields);
    } catch {
      reasons.add('invalid-name');
    }
    let parentEntityId: string | null = null;
    try {
      const parent = uniqueField(readOwnershipFields(fields, 4), 502, 0, 'Decoration parent');
      parentEntityId = parent ? readUnsignedValue(parent).toString() : null;
      if (parentEntityId === null || !isNativeObjectIdentity(BigInt(parentEntityId))) reasons.add('non-native-parent-identity');
    } catch {
      reasons.add('invalid-parent-reference');
    }
    const ownerships = ownershipByDecoration.get(resourcePath) ?? [];
    const ownership = ownerships.length === 1 ? ownerships[0] : undefined;
    const owner = ownership?.resolvedPaths.length === 1 ? resourcesByPath.get(ownership.resolvedPaths[0]!) : undefined;
    const parentEntity = parentEntityId === null ? undefined : entityParents.get(parentEntityId);
    if (ownership?.resolution !== 'resolved' || owner?.category !== 'entity' || !parentEntity
      || owner.identity?.namespace !== 'gil:entity' || owner.identity.value !== parentEntityId) {
      reasons.add('unverified-entity-parent');
    }
    if (parentEntity) {
      let nesting = parentNesting.get(parentEntity.object.entityId);
      if (nesting === undefined) {
        try {
          const nestedParent = uniqueField(readOwnershipFields(parentEntity.fields, 5), 502, 0, 'Entity parent');
          nesting = nestedParent && readUnsignedValue(nestedParent) !== 0n ? 'nested' : 'root';
        } catch {
          nesting = 'invalid';
        }
        parentNesting.set(parentEntity.object.entityId, nesting);
      }
      if (nesting === 'nested') reasons.add('nested-entity-parent');
      if (nesting === 'invalid') reasons.add('unverified-entity-parent');
    }
    let transform: ObjectTransform | null = null;
    let transformLocation: TransformLocation | null = null;
    try {
      const completeTransform = readCompleteTransform(fields);
      if (completeTransform) {
        transform = completeTransform.transform;
        transformLocation = completeTransform.location;
      } else reasons.add('missing-transform');
    } catch {
      reasons.add('invalid-transform');
    }
    decorations.push({ decorationId, modelId, parentEntityId, name, fields,
      path: [{ fields: parsed.rootFields, field: collection! }, { fields: collectionFields, field }],
      transformLocation, transform, eligible: reasons.size === 0, reasons: [...reasons] });
  }
  const exclusionReasons: DecorationTrialSourceSummary['exclusionReasons'] = {};
  for (const decoration of decorations) {
    for (const reason of decoration.reasons) exclusionReasons[reason] = (exclusionReasons[reason] ?? 0) + 1;
  }
  const eligibleDecorationCount = decorations.filter(decoration => decoration.eligible).length;
  return { bytes: parsed.bytes, container: parsed.container, rootFields: parsed.rootFields, collection, collectionFields,
    decorations,
    summary: { schemaVersion: 1, byteLength: parsed.bytes.byteLength, fingerprint: parsed.summary.fingerprint,
      instanceDecorationCount: decorations.length,
      definitionDecorationCount: index.resources.filter(resource => resource.decorationRole === 'definition').length,
      eligibleDecorationCount, excludedDecorationCount: decorations.length - eligibleDecorationCount, exclusionReasons,
      incompleteIdentityNamespaces: relevantIncompleteNamespaces, referenceCoverage: 'partial', completeDependencyClosure: false } };
}
