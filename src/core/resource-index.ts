import { maximumGilBytes } from './gil.ts';
import { readContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { parseWireMessage, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { requireWireType, uniqueField } from './vendor/scene/fields.ts';
import { isNativeObjectIdentity } from './vendor/scene/identifiers.ts';

export type ResourceCategory = 'entity' | 'prefab' | 'decoration' | 'scene-owner' | 'environment' | 'light' | 'opaque-resource' | 'opaque-collection-entry';

export interface ResourceIdentity {
  namespace: string;
  value: string;
}

export interface IndexedResource {
  path: string;
  category: ResourceCategory;
  decorationRole: 'definition' | 'instance' | 'package' | null;
  identity: ResourceIdentity | null;
  source: 'gil' | 'gia-primary' | 'gia-dependency';
  encodedByteLength: number;
  fingerprint: string;
  bodyInspection: 'known-fields' | 'opaque' | 'invalid';
  resourceKind: string | null;
}

export interface IndexedComponent {
  path: string;
  resourcePath: string;
  collectionNumber: number;
  componentType: string | null;
  encodedByteLength: number;
  fingerprint: string;
  referenceCoverage: 'known-ownership-fields' | 'opaque';
}

export type ResourceDependencyKind = 'declared-resource' | 'decoration-member' | 'decoration-parent'
  | 'prefab-reference' | 'native-model' | 'unclassified-reference' | 'registry-entity' | 'registry-prefab';

export interface ResourceDependency {
  sourcePath: string;
  resourcePath: string | null;
  kind: ResourceDependencyKind;
  targets: ResourceIdentity[];
  resolution: 'resolved' | 'missing' | 'ambiguous' | 'external' | 'unclassified' | 'unresolved';
  resolvedPaths: string[];
}

export interface ResourceIndexDiagnostic {
  code: string;
  path: string;
  message: string;
}

export interface IndexedSection {
  path: string;
  fieldNumber: number;
  wireType: number;
  encodedByteLength: number;
  fingerprint: string;
  coverage: 'known-records' | 'resource-descriptors' | 'opaque';
}

export interface ResourceIndex {
  schemaVersion: 1;
  containerKind: 'gil' | 'gia';
  byteLength: number;
  fingerprint: string;
  sections: IndexedSection[];
  resources: IndexedResource[];
  components: IndexedComponent[];
  dependencies: ResourceDependency[];
  diagnostics: ResourceIndexDiagnostic[];
  diagnosticCount: number;
  diagnosticCodes: Record<string, number>;
  omittedDiagnosticCount: number;
  incompleteIdentityNamespaces: string[];
  referenceCoverage: 'partial';
  completeDependencyClosure: false;
}

export const resourceIndexLimits = Object.freeze({
  bytes: maximumGilBytes,
  resources: 100_000,
  components: 500_000,
  dependencies: 500_000,
  parsedFields: 5_000_000,
  diagnostics: 2_000,
  resolutionCandidates: 1_000_000,
});

interface LocatedField {
  field: WireField;
  path: string;
}

interface InspectionContext {
  result: ResourceIndex;
  parsedFields: number;
  prefabModels: Map<string, string>;
  entityModelMirrors: Map<string, string>;
  giaModelMirrors: Map<string, string>;
  incompleteNamespaces: Set<string>;
  resolutionCandidates: number;
}

class IndexLimitError extends RangeError {}

function identityKey(identity: ResourceIdentity): string {
  return `${identity.namespace}:${identity.value}`;
}

function report(context: InspectionContext, code: string, path: string, message: string): void {
  context.result.diagnosticCount += 1;
  context.result.diagnosticCodes[code] = (context.result.diagnosticCodes[code] ?? 0) + 1;
  if (context.result.diagnostics.length < resourceIndexLimits.diagnostics) {
    context.result.diagnostics.push({ code, path, message });
  } else context.result.omittedDiagnosticCount += 1;
}

function inspect(context: InspectionContext, path: string, action: () => void): boolean {
  try {
    action();
    return true;
  } catch (error) {
    if (error instanceof IndexLimitError) throw error;
    report(context, 'unreadable-known-structure', path,
      error instanceof Error ? error.message : 'The known structure could not be inspected.');
    return false;
  }
}

function parse(context: InspectionContext, bytes: Uint8Array): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  context.parsedFields += fields.length;
  if (context.parsedFields > resourceIndexLimits.parsedFields) {
    throw new IndexLimitError('Resource index parsed-field limit exceeded.');
  }
  return fields;
}

function children(fields: readonly WireField[], prefix: string, fieldNumber?: number): LocatedField[] {
  const occurrences = new Map<number, number>();
  const located: LocatedField[] = [];
  for (const field of fields) {
    const occurrence = occurrences.get(field.fieldNumber) ?? 0;
    occurrences.set(field.fieldNumber, occurrence + 1);
    if (fieldNumber === undefined || field.fieldNumber === fieldNumber) {
      located.push({ field, path: `${prefix}${prefix ? '/' : ''}${field.fieldNumber}[${occurrence}]` });
    }
  }
  return located;
}

function scalar(fields: readonly WireField[], fieldNumber: number, required = false): string | null {
  const field = uniqueField(fields, fieldNumber, 0, 'Resource index');
  if (!field && required) throw new Error(`Required identity/discriminator field ${fieldNumber} is absent.`);
  return field ? readUnsignedValue(field).toString() : null;
}

function nested(context: InspectionContext, fields: readonly WireField[], fieldNumber: number): readonly WireField[] | null {
  const field = uniqueField(fields, fieldNumber, 2, 'Resource index');
  return field ? parse(context, field.value) : null;
}

function requiredNested(context: InspectionContext, fields: readonly WireField[], fieldNumber: number): readonly WireField[] {
  const nestedFields = nested(context, fields, fieldNumber);
  if (!nestedFields) throw new Error(`Required message field ${fieldNumber} is absent.`);
  return nestedFields;
}

function addDependency(context: InspectionContext, dependency: Omit<ResourceDependency, 'resolvedPaths' | 'resolution'>,
  resolution: ResourceDependency['resolution'] = 'missing'): void {
  if (context.result.dependencies.length >= resourceIndexLimits.dependencies) {
    throw new IndexLimitError('Resource index dependency limit exceeded.');
  }
  context.result.dependencies.push({ ...dependency, resolution, resolvedPaths: [] });
}

function packedIdentities(field: WireField): string[] {
  if (field.wireType === 0) return [readUnsignedValue(field).toString()];
  requireWireType(field, 2, 'Decoration membership');
  const identities: string[] = [];
  let offset = 0;
  while (offset < field.value.length) {
    if (identities.length >= resourceIndexLimits.dependencies) {
      throw new IndexLimitError('Packed membership exceeds the dependency limit.');
    }
    let identity = 0n;
    let complete = false;
    for (let byteIndex = 0; byteIndex < 10; byteIndex += 1) {
      const byte = field.value[offset++];
      if (byte === undefined) throw new Error('Truncated packed decoration identity.');
      if (byteIndex === 9 && byte > 1) throw new Error('Packed decoration identity exceeds unsigned 64-bit range.');
      identity |= BigInt(byte & 0x7f) << BigInt(byteIndex * 7);
      if ((byte & 0x80) === 0) { complete = true; break; }
    }
    if (!complete) throw new Error('Unterminated packed decoration identity.');
    identities.push(identity.toString());
  }
  return identities;
}

function namespaceFor(context: InspectionContext, category: 'entity' | 'prefab' | 'decoration' | 'scene-owner'): string {
  if (context.result.containerKind === 'gil') return `gil:${category}`;
  if (category === 'scene-owner') throw new Error('Additional scene owners have no established GIA namespace.');
  return `gia:1:${category === 'entity' ? '2' : category === 'prefab' ? '1' : '14'}`;
}

function reference(context: InspectionContext, resource: IndexedResource, path: string, identity: string,
  prefabAllowed: boolean): void {
  if (/^(?:10|20)\d{6}$/.test(identity)) {
    addDependency(context, { sourcePath: path, resourcePath: resource.path, kind: 'native-model',
      targets: [{ namespace: 'native:model', value: identity }] }, 'external');
  } else if (prefabAllowed && isNativeObjectIdentity(BigInt(identity))) {
    addDependency(context, { sourcePath: path, resourcePath: resource.path, kind: 'prefab-reference',
      targets: [{ namespace: namespaceFor(context, 'prefab'), value: identity }] });
  } else {
    addDependency(context, { sourcePath: path, resourcePath: resource.path, kind: 'unclassified-reference',
      targets: [{ namespace: 'unclassified', value: identity }] }, 'unclassified');
  }
}

function inspectComponents(context: InspectionContext, resource: IndexedResource, fields: readonly WireField[],
  prefix: string, collections: number[]): void {
  const ownershipCollection = resource.category === 'entity' || resource.category === 'scene-owner' ? 5 : resource.category === 'prefab' ? 6 : 4;
  const ownershipComponents: { fields: readonly WireField[]; component: IndexedComponent }[] = [];
  for (const collectionNumber of collections) {
    for (const located of children(fields, prefix, collectionNumber)) {
      if (context.result.components.length >= resourceIndexLimits.components) {
        throw new IndexLimitError('Resource index component limit exceeded.');
      }
      const component: IndexedComponent = { path: located.path, resourcePath: resource.path, collectionNumber,
        componentType: null, encodedByteLength: located.field.encoded.length,
        fingerprint: sha256Fingerprint(located.field.encoded), referenceCoverage: 'opaque' };
      context.result.components.push(component);
      const valid = inspect(context, located.path, () => {
        requireWireType(located.field, 2, 'Component collection');
        const componentFields = parse(context, located.field.value);
        component.componentType = scalar(componentFields, 1);
        if (collectionNumber === ownershipCollection && component.componentType === '40'
          && ['entity', 'prefab', 'decoration', 'scene-owner'].includes(resource.category)) {
          ownershipComponents.push({ fields: componentFields, component });
        }
      });
      if (!valid) resource.bodyInspection = 'invalid';
    }
  }
  if (ownershipComponents.length > 1) {
    report(context, 'ambiguous-ownership-component', resource.path, 'Multiple ownership components cannot establish a unique relationship.');
    resource.bodyInspection = 'invalid';
    return;
  }
  const ownership = ownershipComponents[0];
  if (!ownership) return;
  const valid = inspect(context, ownership.component.path, () => {
    const payload = nested(context, ownership.fields, 50);
    if (!payload) return;
    const ownershipPath = `${ownership.component.path}/50[0]`;
    if (resource.category === 'entity' || resource.category === 'prefab' || resource.category === 'scene-owner') {
      for (const located of children(payload, ownershipPath, 501)) {
        for (const identity of packedIdentities(located.field)) {
          addDependency(context, { sourcePath: located.path, resourcePath: resource.path, kind: 'decoration-member',
            targets: [{ namespace: namespaceFor(context, 'decoration'), value: identity }] });
        }
      }
      if (scalar(payload, 502) !== null) {
        report(context, 'unclassified-nested-parent', ownershipPath, 'This parent record also has a parent field; its relationship is not inferred.');
      }
    } else {
      const parentIdentity = scalar(payload, 502);
      if (parentIdentity !== null) {
        const parentCategories = resource.decorationRole === 'definition' ? ['prefab'] as const
          : context.result.containerKind === 'gil' ? ['entity', 'prefab', 'scene-owner'] as const : ['entity', 'prefab'] as const;
        addDependency(context, { sourcePath: `${ownershipPath}/502[0]`, resourcePath: resource.path,
          kind: 'decoration-parent', targets: parentCategories.map(category => ({
            namespace: namespaceFor(context, category), value: parentIdentity,
          })) });
      }
    }
    ownership.component.referenceCoverage = 'known-ownership-fields';
  });
  if (!valid) resource.bodyInspection = 'invalid';
}

function inspectBody(context: InspectionContext, resource: IndexedResource, fields: readonly WireField[], prefix: string): void {
  if (scalar(fields, 1, true) !== resource.identity?.value) {
    report(context, 'descriptor-body-mismatch', resource.path, 'Resource descriptor and body identities differ.');
    resource.bodyInspection = 'invalid';
    return;
  }
  if (resource.category === 'entity' || resource.category === 'scene-owner') {
    const referenceValid = inspect(context, prefix, () => {
      const modelReference = nested(context, fields, 2);
      const modelIdentity = modelReference ? scalar(modelReference, 1) : null;
      if (modelIdentity !== null) reference(context, resource, `${prefix}/2[0]/1[0]`, modelIdentity,
        resource.category === 'entity' && modelReference?.length === 1 && isNativeObjectIdentity(BigInt(resource.identity!.value)));
      const modelMirror = scalar(fields, 8);
      if (modelMirror !== null) context.entityModelMirrors.set(resource.path, modelMirror);
    });
    if (!referenceValid) resource.bodyInspection = 'invalid';
    inspectComponents(context, resource, fields, prefix, [5, 6, 7]);
  } else if (resource.category === 'prefab' || resource.category === 'decoration') {
    const referenceValid = inspect(context, prefix, () => {
      const modelIdentity = scalar(fields, 2);
      if (modelIdentity !== null) reference(context, resource, `${prefix}/2[0]`, modelIdentity, false);
      if (resource.category === 'prefab' && scalar(fields, 10) === '1'
        && isNativeObjectIdentity(BigInt(resource.identity!.value)) && modelIdentity !== null
        && /^(?:10|20)\d{6}$/.test(modelIdentity)) context.prefabModels.set(resource.path, modelIdentity);
    });
    if (!referenceValid) resource.bodyInspection = 'invalid';
    inspectComponents(context, resource, fields, prefix, resource.category === 'prefab' ? [6, 7, 8] : [4, 5]);
  } else if (resource.category === 'environment' || resource.category === 'light') {
    inspectComponents(context, resource, fields, prefix, [4]);
  }
}

function addResource(context: InspectionContext, located: LocatedField, category: ResourceCategory,
  source: IndexedResource['source'], identity: ResourceIdentity | null, resourceKind: string | null = null): IndexedResource {
  if (context.result.resources.length >= resourceIndexLimits.resources) {
    throw new IndexLimitError('Resource index record limit exceeded.');
  }
  const resource: IndexedResource = { path: located.path, category, source, identity, resourceKind,
    decorationRole: category === 'decoration' ? source === 'gil' ? 'instance' : 'package' : null,
    encodedByteLength: located.field.encoded.length, fingerprint: sha256Fingerprint(located.field.encoded),
    bodyInspection: category.startsWith('opaque-') ? 'opaque' : 'known-fields' };
  context.result.resources.push(resource);
  return resource;
}

function inspectGilCollection(context: InspectionContext, located: LocatedField): void {
  requireWireType(located.field, 2, 'GIL resource collection');
  const collection = parse(context, located.field.value);
  const category: ResourceCategory = located.field.fieldNumber === 5 ? 'entity'
    : located.field.fieldNumber === 4 ? 'prefab' : located.field.fieldNumber === 27 ? 'decoration'
      : located.field.fieldNumber === 8 ? 'scene-owner' : 'opaque-resource';
  const recordFieldNumber = located.field.fieldNumber === 27 ? 2 : 1;
  const namespace = located.field.fieldNumber === 15 ? 'gil:resource' : `gil:${category}`;
  for (const entry of children(collection, located.path)) {
    const definitionDecoration = located.field.fieldNumber === 27 && entry.field.fieldNumber === 1;
    if (entry.field.fieldNumber !== recordFieldNumber && !definitionDecoration) {
      addResource(context, entry, 'opaque-collection-entry', 'gil', null);
      context.incompleteNamespaces.add(namespace);
      continue;
    }
    const resource = addResource(context, entry, definitionDecoration ? 'opaque-collection-entry' : category, 'gil', null);
    const valid = inspect(context, entry.path, () => {
      requireWireType(entry.field, 2, 'GIL resource record');
      const fields = parse(context, entry.field.value);
      if (category === 'scene-owner') {
        const allowedFields = new Map([[1, 0], [2, 2], [5, 2], [6, 2], [7, 2], [8, 0]]);
        const referenceField = uniqueField(fields, 2, 2, 'Additional scene owner model reference');
        const referenceFields = referenceField ? parse(context, referenceField.value) : [];
        if (fields.some(field => allowedFields.get(field.fieldNumber) !== field.wireType)
          || !fields.some(field => field.fieldNumber === 5) || !fields.some(field => field.fieldNumber === 6)
          || scalar(fields, 8) === null || referenceFields.length < 1 || referenceFields.length > 2
          || referenceFields.some(field => ![1, 2].includes(field.fieldNumber) || field.wireType !== 0)
          || scalar(referenceFields, 1) === null) {
          resource.category = 'opaque-collection-entry';
          resource.bodyInspection = 'opaque';
          report(context, 'unsupported-additional-owner-profile', entry.path,
            'This additional scene record does not match the observed ownership profile; its identity and relationships remain unclassified.');
          return;
        }
        scalar(referenceFields, 2);
      }
      if (definitionDecoration) {
        const definitionMarker = scalar(fields, 3);
        const definitionTail = uniqueField(fields, 11, 2, 'Decoration definition tail');
        if (definitionMarker !== '1' || !definitionTail || definitionTail.value.length !== 0
          || fields.some(field => field.fieldNumber === 12)) {
          report(context, 'unsupported-decoration-definition', entry.path,
            'This definition record does not match the observed marker and empty-tail profile; its bytes remain opaque.');
          return;
        }
        resource.category = 'decoration';
        resource.decorationRole = 'definition';
        scalar(fields, 2, true);
      }
      const identity = scalar(fields, 1, true)!;
      if (located.field.fieldNumber === 15) {
        const resourceClass = scalar(fields, 2);
        resource.resourceKind = resourceClass;
        resource.category = resourceClass === '26' ? 'environment' : resourceClass === '27' ? 'light' : 'opaque-resource';
        resource.identity = resource.category === 'opaque-resource' ? null : { namespace: 'gil:resource', value: identity };
      } else resource.identity = { namespace, value: identity };
      resource.bodyInspection = resource.category === 'opaque-resource' ? 'opaque' : 'known-fields';
      if (resource.category !== 'opaque-resource') inspectBody(context, resource, fields, entry.path);
    });
    if (!valid && resource.category !== 'opaque-collection-entry') resource.bodyInspection = 'invalid';
    if (resource.identity === null || resource.bodyInspection === 'invalid') context.incompleteNamespaces.add(namespace);
  }
}

function readDescriptor(context: InspectionContext, field: WireField): ResourceIdentity {
  requireWireType(field, 2, 'Resource descriptor');
  const fields = parse(context, field.value);
  if (fields.some(part => ![2, 3, 4].includes(part.fieldNumber))) {
    throw new Error('The resource descriptor contains unrecognized identity fields.');
  }
  const namespace = scalar(fields, 2);
  const type = scalar(fields, 3);
  const identity = scalar(fields, 4, true)!;
  return { namespace: `gia:${namespace ?? 'omitted'}:${type ?? 'omitted'}`, value: identity };
}

function inspectGiaResource(context: InspectionContext, located: LocatedField): void {
  const resource = addResource(context, located, 'opaque-resource',
    located.field.fieldNumber === 1 ? 'gia-primary' : 'gia-dependency', null);
  let dependenciesValid = true;
  const valid = inspect(context, located.path, () => {
    requireWireType(located.field, 2, 'GIA resource');
    const fields = parse(context, located.field.value);
    const descriptor = uniqueField(fields, 1, 2, 'GIA resource descriptor');
    if (!descriptor) throw new Error('The GIA resource descriptor is absent.');
    resource.identity = readDescriptor(context, descriptor);
    resource.resourceKind = scalar(fields, 5);
    for (const dependency of children(fields, located.path, 2)) {
      const validDependency = inspect(context, dependency.path, () => addDependency(context, { sourcePath: dependency.path,
        resourcePath: resource.path, kind: 'declared-resource', targets: [readDescriptor(context, dependency.field)] }));
      if (!validDependency) dependenciesValid = false;
    }
    const known = [
      { namespace: 'gia:1:2', kind: '3', category: 'entity', payload: 12 },
      { namespace: 'gia:1:1', kind: '1', category: 'prefab', payload: 11 },
      { namespace: 'gia:1:14', kind: '28', category: 'decoration', payload: 21 },
      { namespace: 'gia:1:3', kind: '49', category: 'environment', payload: 15 },
    ] as const;
    const profile = known.find(profile => profile.namespace === resource.identity!.namespace && profile.kind === resource.resourceKind);
    if (!profile) return;
    resource.category = profile.category;
    resource.decorationRole = profile.category === 'decoration' ? 'package' : null;
    resource.bodyInspection = 'known-fields';
    const payloadFields = requiredNested(context, fields, profile.payload);
    const body = requiredNested(context, payloadFields, 1);
    if (resource.category === 'entity') {
      const modelMirror = scalar(payloadFields, 4);
      if (modelMirror !== null) context.giaModelMirrors.set(resource.path, modelMirror);
    }
    if (resource.category === 'environment' && scalar(body, 2) !== '26') {
      throw new Error('The environment resource body has an unsupported class.');
    }
    inspectBody(context, resource, body, `${located.path}/${profile.payload}[0]/1[0]`);
  });
  if (!valid || !dependenciesValid || resource.bodyInspection === 'invalid') {
    resource.bodyInspection = 'invalid';
    context.incompleteNamespaces.add(resource.identity?.namespace ?? 'gia:*');
  }
}

function inspectRegistry(context: InspectionContext, located: LocatedField): void {
  requireWireType(located.field, 2, 'GIL registry');
  const fields = parse(context, located.field.value);
  const tabKinds = new Set<string>();
  for (const tab of children(fields, located.path, 1)) {
    inspect(context, tab.path, () => {
      requireWireType(tab.field, 2, 'Registry tab');
      const tabFields = parse(context, tab.field.value);
      const tabKind = scalar(tabFields, 1);
      if (tabKind !== '3' && tabKind !== '6') return;
      if (tabKinds.has(tabKind)) report(context, 'duplicate-registry-tab', tab.path, 'A known registry tab kind occurs more than once.');
      tabKinds.add(tabKind);
      const groupIdentities = new Set<string>();
      for (const group of children(tabFields, tab.path, 3)) {
        inspect(context, group.path, () => {
          requireWireType(group.field, 2, 'Registry group');
          const groupFields = parse(context, group.field.value);
          const groupIdentity = scalar(groupFields, 3, true)!;
          if (groupIdentities.has(groupIdentity)) report(context, 'duplicate-registry-group', group.path, 'A registry group identity occurs more than once in one tab.');
          groupIdentities.add(groupIdentity);
          for (const entry of children(groupFields, group.path, 5)) {
            inspect(context, entry.path, () => {
              requireWireType(entry.field, 2, 'Registry membership');
              const entryFields = parse(context, entry.field.value);
              const entryKind = scalar(entryFields, 1);
              if (entryKind !== '100' && !(tabKind === '3' && entryKind === '200')) return;
              const identity = scalar(entryFields, 2, true)!;
              addDependency(context, { sourcePath: entry.path, resourcePath: null,
                kind: entryKind === '100' ? 'registry-prefab' : 'registry-entity',
                targets: [{ namespace: entryKind === '100' ? 'gil:prefab' : 'gil:entity', value: identity }] });
            });
          }
        });
      }
    });
  }
}

function resolveDependencies(context: InspectionContext): void {
  const identities = new Map<string, IndexedResource[]>();
  const resourcesByPath = new Map(context.result.resources.map(resource => [resource.path, resource]));
  const declaredDependencyCounts = new Map<string, number>();
  const declaredPrefabCounts = new Map<string, number>();
  for (const dependency of context.result.dependencies) {
    if (dependency.kind !== 'declared-resource') continue;
    const key = `${dependency.resourcePath}:${identityKey(dependency.targets[0]!)}`;
    declaredDependencyCounts.set(key, (declaredDependencyCounts.get(key) ?? 0) + 1);
    if (dependency.targets[0]!.namespace.endsWith(':1')) {
      const sourcePath = dependency.resourcePath!;
      declaredPrefabCounts.set(sourcePath, (declaredPrefabCounts.get(sourcePath) ?? 0) + 1);
    }
  }
  for (const resource of context.result.resources) {
    if (!resource.identity) continue;
    const key = identityKey(resource.identity);
    const matching = identities.get(key) ?? [];
    matching.push(resource);
    identities.set(key, matching);
  }
  for (const matching of identities.values()) {
    if (matching.length > 1) report(context, 'duplicate-resource-identity', matching[0]!.path,
      'Multiple records share one typed identity; references to it are ambiguous.');
  }
  function candidates(targets: readonly ResourceIdentity[]): IndexedResource[] {
    const buckets = targets.map(target => identities.get(identityKey(target)) ?? []);
    const count = buckets.reduce((total, bucket) => total + bucket.length, 0);
    if (count > resourceIndexLimits.resolutionCandidates - context.resolutionCandidates) {
      throw new IndexLimitError('Resource index resolution-candidate limit exceeded.');
    }
    context.resolutionCandidates += count;
    return buckets.flat();
  }
  function namespaceIncomplete(namespace: string): boolean {
    return context.incompleteNamespaces.has(namespace)
      || (namespace.startsWith('gia:') && context.incompleteNamespaces.has('gia:*'));
  }
  function sourceIncomplete(resourcePath: string | null): boolean {
    if (!resourcePath) return false;
    const identity = resourcesByPath.get(resourcePath)?.identity;
    return identity === null || (identity !== undefined && namespaceIncomplete(identity.namespace));
  }
  for (const dependency of context.result.dependencies) {
    if (dependency.resolution === 'external' || dependency.resolution === 'unclassified') continue;
    const matching = candidates(dependency.targets);
    dependency.resolvedPaths = matching.map(resource => resource.path);
    dependency.resolution = matching.length === 0 ? 'missing' : matching.length === 1 ? 'resolved' : 'ambiguous';
    if (matching.some(resource => resource.bodyInspection === 'invalid')) dependency.resolution = 'unresolved';
    if (dependency.resourcePath && resourcesByPath.get(dependency.resourcePath)?.bodyInspection === 'invalid') dependency.resolution = 'unresolved';
    if (dependency.resolution !== 'ambiguous' && (sourceIncomplete(dependency.resourcePath)
      || dependency.targets.some(target => namespaceIncomplete(target.namespace)))) dependency.resolution = 'unresolved';
    if (dependency.kind === 'decoration-member' && matching.length === 1
      && matching[0]!.decorationRole === 'definition'
      && resourcesByPath.get(dependency.resourcePath!)?.category !== 'prefab') {
      dependency.resolution = 'unresolved';
      report(context, 'decoration-role-mismatch', dependency.sourcePath,
        'A definition decoration requires a definition owner; an entity membership cannot establish that relationship.');
    }
    if (dependency.kind === 'decoration-parent' || dependency.kind === 'prefab-reference') continue;
    if (dependency.resolution !== 'resolved') report(context, `${dependency.resolution}-reference`, dependency.sourcePath,
      dependency.resolution === 'missing' ? 'The referenced typed resource is absent from this indexed file.'
        : dependency.resolution === 'ambiguous' ? 'The reference matches multiple records or identity namespaces.'
          : 'Invalid known structure or an incomplete identity namespace prevents a resolved relationship.');
  }
  const memberships = new Map<string, ResourceDependency[]>();
  const membershipOwnerCounts = new Map<string, Map<string, number>>();
  const parents = new Map<string, ResourceDependency[]>();
  for (const dependency of context.result.dependencies) {
    if (dependency.kind === 'decoration-member' && dependency.resolution === 'resolved') {
      const childPath = dependency.resolvedPaths[0]!;
      const childMemberships = memberships.get(childPath) ?? [];
      childMemberships.push(dependency);
      memberships.set(childPath, childMemberships);
      const ownerCounts = membershipOwnerCounts.get(childPath) ?? new Map<string, number>();
      const ownerPath = dependency.resourcePath!;
      ownerCounts.set(ownerPath, (ownerCounts.get(ownerPath) ?? 0) + 1);
      membershipOwnerCounts.set(childPath, ownerCounts);
    } else if (dependency.kind === 'decoration-parent' && dependency.resourcePath) {
      const childParents = parents.get(dependency.resourcePath) ?? [];
      childParents.push(dependency);
      parents.set(dependency.resourcePath, childParents);
    }
  }
  for (const dependency of context.result.dependencies) {
    if (dependency.kind === 'prefab-reference') {
      const targetPath = dependency.resolvedPaths[0];
      const modelIdentity = targetPath ? context.prefabModels.get(targetPath) : undefined;
      const sourcePath = dependency.resourcePath!;
      const corroboratedModel = modelIdentity !== undefined && context.entityModelMirrors.get(sourcePath) === modelIdentity;
      const validSource = resourcesByPath.get(sourcePath)?.bodyInspection !== 'invalid';
      const completeDefinitions = !namespaceIncomplete(dependency.targets[0]!.namespace);
      const validTargetScope = context.result.containerKind === 'gil'
        || (targetPath && resourcesByPath.get(targetPath)?.source === 'gia-dependency');
      const declaredPrefab = context.result.containerKind === 'gil' || (
        context.giaModelMirrors.get(sourcePath) === modelIdentity
        && declaredPrefabCounts.get(sourcePath) === 1
        && declaredDependencyCounts.get(`${sourcePath}:${identityKey(dependency.targets[0]!)}`) === 1);
      if (dependency.resolution !== 'resolved' || !validSource || !completeDefinitions || !validTargetScope
        || !corroboratedModel || !declaredPrefab) {
        if (dependency.resolution !== 'ambiguous') dependency.resolution = 'unresolved';
        report(context, 'unresolved-prefab-reference', dependency.sourcePath,
          'A unique valid definition, matching model mirrors, and applicable GIA declaration are required to corroborate this prefab reference.');
      }
    }
    if (dependency.kind !== 'decoration-parent') continue;
    const declaredMemberships = memberships.get(dependency.resourcePath!) ?? [];
    const matching = candidates(dependency.targets);
    const sourceValid = resourcesByPath.get(dependency.resourcePath!)?.bodyInspection !== 'invalid'
      && !sourceIncomplete(dependency.resourcePath)
      && dependency.targets.every(target => !namespaceIncomplete(target.namespace));
    const ownerCounts = membershipOwnerCounts.get(dependency.resourcePath!);
    const corroborated = matching.filter(resource => resource.bodyInspection !== 'invalid'
      && (identities.get(identityKey(resource.identity!))?.length ?? 0) === 1
      && ownerCounts?.get(resource.path) === 1);
    if (sourceValid && corroborated.length === 1 && declaredMemberships.length === 1) {
      dependency.resolution = 'resolved';
      dependency.resolvedPaths = [corroborated[0]!.path];
    } else {
      dependency.resolution = matching.length > 1 ? 'ambiguous' : 'unresolved';
      report(context, 'unresolved-decoration-parent', dependency.sourcePath,
        'A single reciprocal ownership pair is not established; the parent may be a prefab, external, ambiguous, or unsupported.');
    }
  }
  for (const resource of context.result.resources) {
    if (resource.category !== 'decoration') continue;
    const declaredMemberships = memberships.get(resource.path) ?? [];
    const declaredParents = parents.get(resource.path) ?? [];
    if (sourceIncomplete(resource.path) || declaredParents.some(parent =>
      parent.targets.some(target => namespaceIncomplete(target.namespace)))) continue;
    if (declaredMemberships.length > 1) report(context, 'duplicate-decoration-membership', resource.path,
      'More than one parent membership targets this decoration.');
    if (declaredMemberships.length === 0 && declaredParents.length === 0) continue;
    if (declaredMemberships.length !== 1 || declaredParents.length !== 1
      || declaredParents[0]!.resolution !== 'resolved'
      || declaredParents[0]!.resolvedPaths[0] !== declaredMemberships[0]?.resourcePath) {
      report(context, 'nonreciprocal-decoration-ownership', resource.path,
        'The decoration parent and a single parent membership do not establish a reciprocal relationship.');
    }
  }
  const registryMemberships = new Set<string>();
  for (const dependency of context.result.dependencies) {
    if (!dependency.kind.startsWith('registry-')) continue;
    const tabPath = dependency.sourcePath.split('/').slice(0, 2).join('/');
    const membershipKey = `${tabPath}:${identityKey(dependency.targets[0]!)}`;
    if (registryMemberships.has(membershipKey)) report(context, 'duplicate-registry-membership', dependency.sourcePath,
      'The same typed resource occurs more than once in one registry tab.');
    registryMemberships.add(membershipKey);
  }
}

/** Read-only evidence inventory. It never authorizes deletion, remapping, or a wider merge. */
export function buildResourceIndex(bytes: Uint8Array): ResourceIndex {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > resourceIndexLimits.bytes) {
    throw new RangeError('Resource indexing requires a GIL/GIA byte array within the 64 MiB limit.');
  }
  const container = readContainer(bytes);
  const result: ResourceIndex = { schemaVersion: 1, containerKind: container.kind, byteLength: bytes.length,
    fingerprint: sha256Fingerprint(bytes), sections: [], resources: [], components: [], dependencies: [],
    diagnostics: [], diagnosticCount: 0, diagnosticCodes: Object.create(null), omittedDiagnosticCount: 0,
    incompleteIdentityNamespaces: [], referenceCoverage: 'partial', completeDependencyClosure: false };
  const context: InspectionContext = { result, parsedFields: 0, prefabModels: new Map(),
    entityModelMirrors: new Map(), giaModelMirrors: new Map(), incompleteNamespaces: new Set(), resolutionCandidates: 0 };
  const roots = parse(context, container.payload);
  const observedCollections = new Set<number>();
  for (const located of children(roots, '')) {
    const knownCollection = container.kind === 'gil' && [4, 5, 6, 8, 15, 27].includes(located.field.fieldNumber);
    const resourceDescriptor = container.kind === 'gia' && [1, 2].includes(located.field.fieldNumber);
    result.sections.push({ path: located.path, fieldNumber: located.field.fieldNumber, wireType: located.field.wireType,
      encodedByteLength: located.field.encoded.length, fingerprint: sha256Fingerprint(located.field.encoded),
      coverage: knownCollection ? 'known-records' : resourceDescriptor ? 'resource-descriptors' : 'opaque' });
    if (knownCollection) {
      const namespace = ({ 4: 'gil:prefab', 5: 'gil:entity', 8: 'gil:scene-owner', 15: 'gil:resource', 27: 'gil:decoration' } as Record<number, string>)[located.field.fieldNumber];
      if (observedCollections.has(located.field.fieldNumber)) {
        report(context, 'duplicate-root-collection', located.path, 'A known singular collection occurs more than once.');
        if (namespace) context.incompleteNamespaces.add(namespace);
      }
      observedCollections.add(located.field.fieldNumber);
      const valid = inspect(context, located.path, () => located.field.fieldNumber === 6
        ? inspectRegistry(context, located) : inspectGilCollection(context, located));
      if (!valid && namespace) context.incompleteNamespaces.add(namespace);
    } else if (resourceDescriptor) inspectGiaResource(context, located);
  }
  resolveDependencies(context);
  result.incompleteIdentityNamespaces = [...context.incompleteNamespaces].sort();
  return result;
}

/** Counts and hashes only; suitable for a public validation receipt without game content. */
export function summarizeResourceIndex(index: ResourceIndex) {
  const counts = (values: readonly string[]): Record<string, number> => {
    const result: Record<string, number> = Object.create(null);
    for (const value of values) result[value] = (result[value] ?? 0) + 1;
    return { ...result };
  };
  return {
    schemaVersion: index.schemaVersion,
    containerKind: index.containerKind,
    byteLength: index.byteLength,
    fingerprint: index.fingerprint,
    rootSections: index.sections.length,
    opaqueRootSections: index.sections.filter(section => section.coverage === 'opaque').length,
    resourceRecords: index.resources.length,
    knownResourceRecords: index.resources.filter(resource => !resource.category.startsWith('opaque-')).length,
    opaqueCollectionEntries: index.resources.filter(resource => resource.category === 'opaque-collection-entry').length,
    resourceCategories: counts(index.resources.map(resource => resource.category)),
    decorationRoles: counts(index.resources.filter(resource => resource.decorationRole !== null)
      .map(resource => resource.decorationRole!)),
    components: index.components.length,
    opaqueComponents: index.components.filter(component => component.referenceCoverage === 'opaque').length,
    dependencies: index.dependencies.length,
    dependencyKinds: counts(index.dependencies.map(dependency => dependency.kind)),
    dependencyResolutions: counts(index.dependencies.map(dependency => dependency.resolution)),
    diagnosticCount: index.diagnosticCount,
    diagnosticCodes: { ...index.diagnosticCodes },
    omittedDiagnosticCount: index.omittedDiagnosticCount,
    incompleteIdentityNamespaces: index.incompleteIdentityNamespaces,
    referenceCoverage: index.referenceCoverage,
    completeDependencyClosure: index.completeDependencyClosure,
  };
}
