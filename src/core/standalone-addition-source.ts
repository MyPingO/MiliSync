import type { ParsedGil } from './gil.ts';
import { observedExpandedStaticProfile } from './expanded-static-profile.ts';
import { bytesEqual, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { uniqueField } from './vendor/scene/fields.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { isNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

/**
 * Field guards adapted from MyPingO/Miliastra-Scene-Editor-Tool, revision
 * ca1432b3cf447b495967843afec0dca4177e5ab8:
 * src/scene/registry.ts: 73956c227ca7175522b6ce52da2835fffc4c988e177449183d7fc32a41e1123e
 * src/scene/seed-support.ts: 1f89eb26645ee853a7c5715fe6ed5154720d8c9dcb16fb090e4c8af5978c5aa6
 * Only the minimal static shape is admitted; no component-default payloads are included.
 */

const maximumRegistryParsedFields = 1_000_000;

export interface StandaloneRegistryGroup {
  identity: string;
  field: WireField;
  fields: readonly WireField[];
}

export interface StandaloneRegistryMembership {
  group: StandaloneRegistryGroup;
  field: WireField;
  fields: readonly WireField[];
  identityField: WireField;
}

export interface StandaloneAdditionSource {
  parsed: ParsedGil;
  registry: WireField;
  registryFields: readonly WireField[];
  tab: WireField;
  tabFields: readonly WireField[];
  groups: readonly StandaloneRegistryGroup[];
  membership: ReadonlyMap<string, StandaloneRegistryMembership>;
  entitiesByIdentity: ReadonlyMap<string, LocatedObject>;
}

export type StandaloneStaticProfile = 'minimal-static' | 'expanded-static';

export interface VerifiedStandaloneAddition {
  entityId: string;
  assetId: string;
  profile: StandaloneStaticProfile;
  templateKey: string;
  entity: LocatedObject;
  identityField: WireField;
  membership: StandaloneRegistryMembership;
}

function requiredField(fields: readonly WireField[], fieldNumber: number, wireType: WireField['wireType'], context: string): WireField {
  const field = uniqueField(fields, fieldNumber, wireType, context);
  if (!field) throw new SceneFormatError(`${context} requires field ${fieldNumber}.`);
  return field;
}

function requireOnlyFields(fields: readonly WireField[], allowedFields: readonly number[], context: string): void {
  if (fields.some(field => !allowedFields.includes(field.fieldNumber))) {
    throw new SceneFormatError(`${context} contains fields outside the verified standalone profile.`);
  }
}

function requireScalar(fields: readonly WireField[], fieldNumber: number, expectedValue: bigint, context: string): WireField {
  const field = requiredField(fields, fieldNumber, 0, context);
  if (readUnsignedValue(field) !== expectedValue) throw new SceneFormatError(`${context} has an unsupported field ${fieldNumber} value.`);
  return field;
}

function requireCanonicalIdentity(field: WireField, context: string): void {
  if (!bytesEqual(field.encoded, encodeUnsignedField(field.fieldNumber, readUnsignedValue(field)))) {
    throw new SceneFormatError(`${context} requires a canonical identity field encoding.`);
  }
}

/** Locates owned source spans. Other registry tabs and group fields remain opaque. */
export function locateStandaloneAdditionSource(parsed: ParsedGil): StandaloneAdditionSource {
  const collection = requiredField(parsed.rootFields, 5, 2, 'Standalone entity collection');
  if (collection !== parsed.collection || parsed.collectionFields.some(field => field.fieldNumber !== 1 || field.wireType !== 2)
    || parsed.collectionFields.length !== parsed.entities.length) {
    throw new SceneFormatError('Standalone additions require a complete initialized entity collection.');
  }
  const entitiesByIdentity = new Map<string, LocatedObject>();
  for (const entity of parsed.entities) {
    if (entitiesByIdentity.has(entity.object.entityId)) throw new SceneFormatError('Duplicate entity identities prevent standalone addition planning.');
    entitiesByIdentity.set(entity.object.entityId, entity);
  }
  let parsedFields = 0;
  function readMessage(field: WireField, context: string): readonly WireField[] {
    if (field.wireType !== 2) throw new SceneFormatError(`${context} must be a message.`);
    const fields = parseWireMessage(field.value);
    parsedFields += fields.length;
    if (parsedFields > maximumRegistryParsedFields) throw new RangeError('Standalone registry inspection field limit exceeded.');
    return fields;
  }
  const registry = requiredField(parsed.rootFields, 6, 2, 'Standalone editor registry');
  const registryFields = readMessage(registry, 'Standalone editor registry');
  const placedTabs: { field: WireField; fields: readonly WireField[] }[] = [];
  for (const field of registryFields.filter(entry => entry.fieldNumber === 1)) {
    const fields = readMessage(field, 'Editor registry tab');
    const kind = uniqueField(fields, 1, 0, 'Editor registry tab kind');
    if (kind && readUnsignedValue(kind) === 3n) placedTabs.push({ field, fields });
  }
  if (placedTabs.length !== 1) throw new SceneFormatError('Standalone additions require exactly one placed-entity registry tab.');
  const tab = placedTabs[0]!;
  const groups: StandaloneRegistryGroup[] = [];
  const groupIdentities = new Set<string>();
  const membership = new Map<string, StandaloneRegistryMembership>();
  for (const field of tab.fields.filter(entry => entry.fieldNumber === 3)) {
    const fields = readMessage(field, 'Placed-entity registry group');
    const identityField = requiredField(fields, 3, 0, 'Placed-entity registry group identity');
    const identity = readUnsignedValue(identityField).toString();
    if (groupIdentities.has(identity)) throw new SceneFormatError('Duplicate placed-entity registry group identities are ambiguous.');
    groupIdentities.add(identity);
    const group: StandaloneRegistryGroup = { identity, field, fields };
    groups.push(group);
    for (const entry of fields.filter(candidate => candidate.fieldNumber === 5)) {
      const entryFields = readMessage(entry, 'Placed-entity registry entry');
      const kind = uniqueField(entryFields, 1, 0, 'Placed-entity registry entry kind');
      if (!kind || readUnsignedValue(kind) !== 200n) continue;
      const memberIdentity = requiredField(entryFields, 2, 0, 'Placed-entity registry membership identity');
      const entityId = readUnsignedValue(memberIdentity).toString();
      if (membership.has(entityId)) throw new SceneFormatError('Duplicate placed-entity registry memberships are ambiguous.');
      membership.set(entityId, { group, field: entry, fields: entryFields, identityField: memberIdentity });
    }
  }
  if (groups.length === 0) throw new SceneFormatError('Standalone additions require an existing placed-entity registry group.');
  return { parsed, registry, registryFields, tab: tab.field, tabFields: tab.fields, groups, membership, entitiesByIdentity };
}

/**
 * Validates a shape and its membership, not an independent write authorization.
 * The trial must bind its model to a validated ancestor template and verify the full source delta.
 */
function requireStaticRecord(source: StandaloneAdditionSource, entityId: string, allowExpanded: boolean): VerifiedStandaloneAddition {
  const entity = source.entitiesByIdentity.get(entityId);
  if (!entity) throw new SceneFormatError('The standalone record is absent from the source entity collection.');
  requireOnlyFields(entity.fields, [1, 2, 5, 6, 8], 'Standalone static entity');
  let fields = entity.fields;
  let profile: StandaloneStaticProfile = 'minimal-static';
  let expandedFingerprint: string | null = null;
  if (allowExpanded && fields.length > 5) {
    const records = fields.map(field => {
      const key = field.fieldNumber === 5 || field.fieldNumber === 6
        ? field.fieldNumber + ':' + readUnsignedValue(requiredField(parseWireMessage(field.value), 1, 0, 'Expanded static component type')).toString()
        : field.fieldNumber.toString();
      return { key, encoded: field.encoded, field };
    });
    const assetId = entity.object.assetId;
    expandedFingerprint = assetId === null ? null : observedExpandedStaticProfile(assetId, records);
    if (!expandedFingerprint) throw new SceneFormatError('The complete expanded static component profile is not observed.');
    profile = 'expanded-static';
    // Validate the existing primary fields without altering the actual entity or its bytes.
    fields = records.filter(record => ['1', '2', '5:1', '6:1', '8'].includes(record.key)).map(record => record.field);
  }
  const identityField = requiredField(fields, 1, 0, 'Minimal static entity identity');
  const identity = readUnsignedValue(identityField);
  if (!isNativeObjectIdentity(identity) || identity.toString() !== entityId) {
    throw new SceneFormatError('Minimal static additions require a verified placed-object identity.');
  }
  requireCanonicalIdentity(identityField, 'Minimal static entity');
  const reference = requiredField(fields, 2, 2, 'Minimal static model reference');
  const referenceFields = parseWireMessage(reference.value);
  requireOnlyFields(referenceFields, [1, 2], 'Minimal static model reference');
  const modelIdentity = readUnsignedValue(requiredField(referenceFields, 1, 0, 'Minimal static model identity'));
  if (modelIdentity < 1n || modelIdentity >= 0x40000000n) {
    throw new SceneFormatError('Minimal static additions require a positive built-in model reference; saved prefabs are unsupported.');
  }
  requireScalar(referenceFields, 2, 1n, 'Minimal static model discriminator');
  requireScalar(fields, 8, modelIdentity, 'Minimal static model mirror');
  const name = requiredField(fields, 5, 2, 'Minimal static name component');
  const nameComponent = parseWireMessage(name.value);
  requireOnlyFields(nameComponent, [1, 11], 'Minimal static name component');
  requireScalar(nameComponent, 1, 1n, 'Minimal static name component type');
  const nameFields = parseWireMessage(requiredField(nameComponent, 11, 2, 'Minimal static name payload').value);
  requireOnlyFields(nameFields, [1, 2], 'Minimal static name payload');
  requiredField(nameFields, 1, 2, 'Minimal static display name');
  if (entity.object.name === null) throw new SceneFormatError('Minimal static additions require a valid display-name component.');
  requireScalar(nameFields, 2, 1n, 'Minimal static name flag');
  const transform = requiredField(fields, 6, 2, 'Minimal static transform component');
  const transformComponent = parseWireMessage(transform.value);
  requireOnlyFields(transformComponent, [1, 11], 'Minimal static transform component');
  requireScalar(transformComponent, 1, 1n, 'Minimal static transform component type');
  const transformFields = parseWireMessage(requiredField(transformComponent, 11, 2, 'Minimal static transform payload').value);
  requireOnlyFields(transformFields, [1, 2, 3, 501], 'Minimal static transform payload');
  requireScalar(transformFields, 501, 4294967295n, 'Minimal static transform sentinel');
  for (const vectorNumber of [1, 2, 3]) {
    const vector = requiredField(transformFields, vectorNumber, 2, 'Minimal static transform vector');
    const axes = parseWireMessage(vector.value);
    requireOnlyFields(axes, [1, 2, 3], 'Minimal static transform vector');
    for (const axisNumber of [1, 2, 3]) {
      const axis = uniqueField(axes, axisNumber, 5, 'Minimal static transform axis');
      if (axis && !Number.isFinite(readFloat32Value(axis))) {
        throw new SceneFormatError('Minimal static transform axes must be finite float32 values.');
      }
    }
  }
  if (!entity.transformLocation || !entity.object.transform) throw new SceneFormatError('Minimal static additions require complete transform vectors.');
  const membership = source.membership.get(entityId);
  if (!membership) throw new SceneFormatError('The minimal static entity has no verified placed-entity registry membership.');
  requireOnlyFields(membership.fields, [1, 2], 'Minimal static registry membership');
  requireScalar(membership.fields, 1, 200n, 'Minimal static registry membership kind');
  requireScalar(membership.fields, 2, identity, 'Minimal static registry membership identity');
  requireCanonicalIdentity(membership.identityField, 'Minimal static registry membership');
  const assetId = modelIdentity.toString();
  const templateKey = expandedFingerprint === null ? 'minimal-static:' + assetId : 'expanded-static:' + expandedFingerprint;
  return { entityId, assetId, profile, templateKey, entity, identityField, membership };
}

/** Retains the original strict minimal-only admission for existing evidence callers. */
export function requireMinimalStaticAddition(source: StandaloneAdditionSource, entityId: string): VerifiedStandaloneAddition {
  return requireStaticRecord(source, entityId, false);
}

/** Developer candidate: exact observed full profiles in addition to the minimal record. */
export function requireStandaloneStaticRecord(source: StandaloneAdditionSource, entityId: string): VerifiedStandaloneAddition {
  return requireStaticRecord(source, entityId, true);
}
