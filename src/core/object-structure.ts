import { maximumGilBytes } from './gil.ts';
import { buildResourceIndex } from './resource-index.ts';
import type { IndexedResource, ResourceDependency, ResourceIdentity, ResourceIndex } from './resource-index.ts';
import { bytesEqual } from './vendor/binary/wire.ts';
import { isNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import type { MergeSource } from './types.ts';

export const objectStructureLimits = Object.freeze({ operations: 10_000, dependencyImpacts: 20_000, issues: 2_000 });
const sources: readonly MergeSource[] = ['base', 'local', 'incoming'];
const operationKinds = ['addition', 'matching-additions', 'addition-collision', 'deletion', 'matching-deletions', 'delete-modify', 'unresolved'] as const;
export type ObjectStructureOperationKind = typeof operationKinds[number];
export type ObjectRecordPresence = 'present' | 'absent' | 'ambiguous' | 'unknown';
export type ObjectRecordChange = 'unchanged' | 'added' | 'removed' | 'modified' | 'unresolved';

export interface ObjectRecordObservation {
  presence: ObjectRecordPresence;
  observedRecordCount: number;
  record: { path: string; fingerprint: string; encodedByteLength: number } | null;
}

export interface ObjectDependencySummary {
  incomingReferences: number;
  resolvedIncomingReferences: number;
  candidateIncomingReferences: number;
  outgoingReferences: number;
  registryMemberships: number;
  resolvedRegistryMemberships: number;
  uncertainReferences: number;
}

export interface ObjectStructureOperation {
  id: string;
  identity: ResourceIdentity & { namespace: 'gil:entity' };
  nativePlacedObject: boolean;
  kind: ObjectStructureOperationKind;
  localChange: ObjectRecordChange;
  incomingChange: ObjectRecordChange;
  records: Record<MergeSource, ObjectRecordObservation>;
  dependencies: Record<MergeSource, ObjectDependencySummary>;
  numericNamespaceOverlaps: { source: MergeSource; namespaces: string[] }[];
  writeSupported: false;
}

export interface ObjectStructureConflict {
  operationId: string;
  identity: ResourceIdentity;
  kind: 'addition-id-collision' | 'delete-modify' | 'ambiguous-identity';
}

export interface ObjectStructureDependencyImpact {
  operationId: string;
  source: MergeSource;
  direction: 'incoming' | 'outgoing' | 'registry-membership';
  evidence: 'resolved-target' | 'typed-candidate' | 'source-resource';
  kind: ResourceDependency['kind'];
  resolution: ResourceDependency['resolution'];
  sourcePath: string;
  resourcePath: string | null;
  targets: ResourceIdentity[];
}

export interface ObjectStructureIssue {
  code: string;
  message: string;
  source?: MergeSource;
  operationId?: string;
}

export interface ObjectStructureSourceSummary {
  byteLength: number;
  fingerprint: string;
  validGil: boolean;
  entityInventoryComplete: boolean;
  observedEntityRecords: number;
  unidentifiedEntityRecords: number;
  ambiguousEntityIdentities: number;
  entityCollectionCount: number;
  registryCollectionCount: number;
  knownRegistryMemberships: number;
  opaqueSections: number;
  opaqueComponents: number;
  indexDiagnosticCount: number;
  incompleteIdentityNamespaces: string[];
  referenceCoverage: 'partial';
  completeDependencyClosure: false;
}

export interface ObjectStructurePlan {
  schemaVersion: 1;
  readOnly: true;
  status: 'no-structural-changes' | 'review-required' | 'conflicts' | 'incomplete';
  sources: Record<MergeSource, ObjectStructureSourceSummary>;
  analyzedSourceCount: number;
  operations: ObjectStructureOperation[];
  operationCounts: Record<ObjectStructureOperationKind, number>;
  omittedOperationCount: number;
  conflicts: ObjectStructureConflict[];
  conflictScope: 'reported-operations';
  dependencyImpacts: ObjectStructureDependencyImpact[];
  omittedDependencyImpactCount: number;
  dependencyImpactScope: 'reported-operations';
  issues: ObjectStructureIssue[];
  issueCount: number;
  omittedIssueCount: number;
  retainedEntityOrderChanged: Record<'local' | 'incoming', boolean | null>;
  registryBytesChanged: Record<'local' | 'incoming', boolean>;
  referenceCoverage: 'partial';
  completeDependencyClosure: false;
  writeSupport: { creation: false; deletion: false; identityRemapping: false };
}

interface SourceInspection {
  index: ResourceIndex | null;
  entities: Map<string, IndexedResource[]>;
  resourcesByPath: Map<string, IndexedResource>;
  otherNamespacesByValue: Map<string, Set<string>>;
  summary: ObjectStructureSourceSummary;
}

function ownSource(bytes: Uint8Array): Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > maximumGilBytes) {
    throw new RangeError('Structural planning requires byte arrays within the 64 MiB GIL limit.');
  }
  return new Uint8Array(bytes);
}

function inspectSource(bytes: Uint8Array): SourceInspection {
  const index = buildResourceIndex(bytes);
  if (index.containerKind !== 'gil') throw new TypeError('Structural planning requires GIL saves.');
  const summary: ObjectStructureSourceSummary = {
    byteLength: bytes.length, fingerprint: index.fingerprint, validGil: true, entityInventoryComplete: false,
    observedEntityRecords: 0, unidentifiedEntityRecords: 0, ambiguousEntityIdentities: 0, entityCollectionCount: 0, registryCollectionCount: 0,
    knownRegistryMemberships: 0, opaqueSections: 0, opaqueComponents: 0, indexDiagnosticCount: 0,
    incompleteIdentityNamespaces: ['gil:entity'], referenceCoverage: 'partial', completeDependencyClosure: false,
  };
  const inspection: SourceInspection = { index, entities: new Map(), resourcesByPath: new Map(), otherNamespacesByValue: new Map(), summary };
  const entityCollections = index.sections.filter(section => section.fieldNumber === 5);
  summary.entityCollectionCount = entityCollections.length;
  summary.entityInventoryComplete = entityCollections.length === 1 && entityCollections[0]!.wireType === 2
    && !index.incompleteIdentityNamespaces.includes('gil:entity');
  summary.registryCollectionCount = index.sections.filter(section => section.fieldNumber === 6).length;
  summary.knownRegistryMemberships = index.dependencies.filter(dependency => dependency.kind === 'registry-entity').length;
  summary.opaqueSections = index.sections.filter(section => section.coverage === 'opaque').length;
  summary.opaqueComponents = index.components.filter(component => component.referenceCoverage === 'opaque').length;
  summary.indexDiagnosticCount = index.diagnosticCount;
  summary.incompleteIdentityNamespaces = [...index.incompleteIdentityNamespaces];
  for (const resource of index.resources) {
    inspection.resourcesByPath.set(resource.path, resource);
    if (resource.category === 'entity') {
      summary.observedEntityRecords += 1;
      if (!resource.identity) summary.unidentifiedEntityRecords += 1;
    }
    if (!resource.identity) continue;
    if (resource.identity.namespace === 'gil:entity') {
      const entries = inspection.entities.get(resource.identity.value) ?? [];
      entries.push(resource);
      inspection.entities.set(resource.identity.value, entries);
    } else {
      const namespaces = inspection.otherNamespacesByValue.get(resource.identity.value) ?? new Set<string>();
      namespaces.add(resource.identity.namespace);
      inspection.otherNamespacesByValue.set(resource.identity.value, namespaces);
    }
  }
  summary.ambiguousEntityIdentities = [...inspection.entities.values()].filter(records => records.length > 1).length;
  return inspection;
}

function recordObservation(source: SourceInspection, identity: string): ObjectRecordObservation {
  const records = source.entities.get(identity) ?? [];
  const presence: ObjectRecordPresence = records.length > 1 ? 'ambiguous' : !source.summary.entityInventoryComplete ? 'unknown'
    : records.length === 1 ? 'present' : 'absent';
  const record = records.length === 1 ? records[0]! : null;
  return { presence, observedRecordCount: records.length,
    record: record ? { path: record.path, fingerprint: record.fingerprint, encodedByteLength: record.encodedByteLength } : null };
}

function recordChange(base: ObjectRecordObservation, changed: ObjectRecordObservation): ObjectRecordChange {
  if ([base.presence, changed.presence].some(presence => presence === 'ambiguous' || presence === 'unknown')) return 'unresolved';
  if (base.presence === 'absent') return changed.presence === 'present' ? 'added' : 'unchanged';
  if (changed.presence === 'absent') return 'removed';
  return base.record!.fingerprint === changed.record!.fingerprint && base.record!.encodedByteLength === changed.record!.encodedByteLength
    ? 'unchanged' : 'modified';
}

function observedRecordsEqual(first: IndexedResource[] = [], second: IndexedResource[] = []): boolean {
  return first.length === second.length && first.every((record, ordinal) => record.fingerprint === second[ordinal]!.fingerprint
    && record.encodedByteLength === second[ordinal]!.encodedByteLength);
}

function classify(records: Record<MergeSource, ObjectRecordObservation>, local: ObjectRecordChange,
  incoming: ObjectRecordChange): ObjectStructureOperationKind | null {
  if (local === 'unresolved' || incoming === 'unresolved') return 'unresolved';
  if (local === 'added' && incoming === 'added') {
    return recordChange(records.local, records.incoming) === 'unchanged' ? 'matching-additions' : 'addition-collision';
  }
  if (local === 'added' || incoming === 'added') return 'addition';
  if (local === 'removed' && incoming === 'removed') return 'matching-deletions';
  if ((local === 'removed' && incoming === 'modified') || (incoming === 'removed' && local === 'modified')) return 'delete-modify';
  return local === 'removed' || incoming === 'removed' ? 'deletion' : null;
}

function dependencySummary(): ObjectDependencySummary {
  return { incomingReferences: 0, resolvedIncomingReferences: 0, candidateIncomingReferences: 0,
    outgoingReferences: 0, registryMemberships: 0, resolvedRegistryMemberships: 0, uncertainReferences: 0 };
}

function rootFingerprints(source: SourceInspection, fieldNumber: number): string[] {
  return source.index?.sections.filter(section => section.fieldNumber === fieldNumber).map(section => section.fingerprint) ?? [];
}

function registryEqual(first: SourceInspection, second: SourceInspection): boolean {
  if (!first.summary.validGil || !second.summary.validGil) return false;
  const original = rootFingerprints(first, 6);
  const current = rootFingerprints(second, 6);
  return original.length === current.length && original.every((fingerprint, ordinal) => fingerprint === current[ordinal]);
}

function retainedOrderChanged(first: SourceInspection, second: SourceInspection): boolean | null {
  if (!first.summary.entityInventoryComplete || !second.summary.entityInventoryComplete
    || first.summary.ambiguousEntityIdentities > 0 || second.summary.ambiguousEntityIdentities > 0) return null;
  const original = [...first.entities.keys()].filter(identity => second.entities.has(identity));
  const current = [...second.entities.keys()].filter(identity => first.entities.has(identity));
  return original.length !== current.length || original.some((identity, ordinal) => identity !== current[ordinal]);
}

/** Snapshot diagnostics only. It never creates, removes, allocates, remaps or exports native records. */
export function planObjectStructureMerge(baseBytes: Uint8Array, localBytes: Uint8Array, incomingBytes: Uint8Array): ObjectStructurePlan {
  const snapshots = { base: ownSource(baseBytes), local: ownSource(localBytes), incoming: ownSource(incomingBytes) };
  const original = inspectSource(snapshots.base);
  const local = bytesEqual(snapshots.base, snapshots.local) ? original : inspectSource(snapshots.local);
  const incoming = bytesEqual(snapshots.base, snapshots.incoming) ? original
    : bytesEqual(snapshots.local, snapshots.incoming) ? local : inspectSource(snapshots.incoming);
  const inspections = { base: original, local, incoming };
  const plan: ObjectStructurePlan = {
    schemaVersion: 1, readOnly: true, status: 'no-structural-changes',
    sources: { base: structuredClone(original.summary), local: structuredClone(local.summary), incoming: structuredClone(incoming.summary) },
    analyzedSourceCount: new Set([original, local, incoming]).size,
    operations: [], operationCounts: Object.fromEntries(operationKinds.map(kind => [kind, 0])) as Record<ObjectStructureOperationKind, number>,
    omittedOperationCount: 0, conflicts: [], conflictScope: 'reported-operations', dependencyImpacts: [], omittedDependencyImpactCount: 0,
    dependencyImpactScope: 'reported-operations', issues: [], issueCount: 0, omittedIssueCount: 0,
    retainedEntityOrderChanged: { local: retainedOrderChanged(inspections.base, inspections.local), incoming: retainedOrderChanged(inspections.base, inspections.incoming) },
    registryBytesChanged: { local: !registryEqual(inspections.base, inspections.local), incoming: !registryEqual(inspections.base, inspections.incoming) },
    referenceCoverage: 'partial', completeDependencyClosure: false,
    writeSupport: { creation: false, deletion: false, identityRemapping: false },
  };
  function issue(value: ObjectStructureIssue): void {
    plan.issueCount += 1;
    if (plan.issues.length < objectStructureLimits.issues) plan.issues.push(value);
    else plan.omittedIssueCount += 1;
  }
  issue({ code: 'partial-reference-coverage', message: 'Known references are only a partial inventory. No observed references is not proof that an object can be deleted or remapped.' });
  for (const source of sources) {
    const summary = inspections[source].summary;
    if (!summary.validGil) issue({ code: 'unreadable-source', source, message: 'The source could not be inspected as a bounded GIL save.' });
    else if (!summary.entityInventoryComplete) issue({ code: 'incomplete-entity-inventory', source,
      message: 'Unknown or malformed entity records prevent definite absence and identity-uniqueness conclusions.' });
    if (summary.ambiguousEntityIdentities) issue({ code: 'ambiguous-entity-identity', source, message: 'More than one entity record has the same typed identity.' });
    if (summary.registryCollectionCount !== 1) issue({ code: 'unverified-registry-collection', source, message: 'Exactly one supported registry collection was not established.' });
    if (summary.indexDiagnosticCount) issue({ code: 'resource-index-diagnostics', source, message: 'The resource inventory contains unresolved, ambiguous or unreadable known structures.' });
  }
  for (const source of ['local', 'incoming'] as const) {
    if (plan.retainedEntityOrderChanged[source]) issue({ code: 'entity-order-changed', source, message: 'Retained entity records changed order; this planner does not normalize their layout.' });
    if (plan.registryBytesChanged[source]) issue({ code: 'registry-bytes-changed', source, message: 'Registry bytes differ. Known membership observations do not validate all registry changes.' });
  }
  const identities = new Set(sources.flatMap(source => [...inspections[source].entities.keys()]));
  const operationsByIdentity = new Map<string, ObjectStructureOperation>();
  for (const identity of identities) {
    const records = { base: recordObservation(inspections.base, identity), local: recordObservation(inspections.local, identity),
      incoming: recordObservation(inspections.incoming, identity) };
    const localChange = recordChange(records.base, records.local);
    const incomingChange = recordChange(records.base, records.incoming);
    const kind = classify(records, localChange, incomingChange);
    if (!kind) continue;
    if (kind === 'unresolved' && observedRecordsEqual(inspections.base.entities.get(identity), inspections.local.entities.get(identity))
      && observedRecordsEqual(inspections.base.entities.get(identity), inspections.incoming.entities.get(identity))) continue;
    plan.operationCounts[kind] += 1;
    if (plan.operations.length >= objectStructureLimits.operations) { plan.omittedOperationCount += 1; continue; }
    const operation: ObjectStructureOperation = {
      id: `object-structure:gil:entity:${identity}`, identity: { namespace: 'gil:entity', value: identity },
      nativePlacedObject: isNativeObjectIdentity(BigInt(identity)), kind, localChange, incomingChange, records,
      dependencies: { base: dependencySummary(), local: dependencySummary(), incoming: dependencySummary() },
      numericNamespaceOverlaps: sources.flatMap(source => {
        const namespaces = inspections[source].otherNamespacesByValue.get(identity);
        return namespaces ? [{ source, namespaces: [...namespaces].sort() }] : [];
      }), writeSupported: false,
    };
    plan.operations.push(operation);
    operationsByIdentity.set(identity, operation);
    const conflict = kind === 'addition-collision' ? 'addition-id-collision' : kind === 'delete-modify' ? 'delete-modify'
      : sources.some(source => records[source].presence === 'ambiguous') ? 'ambiguous-identity' : null;
    if (conflict) plan.conflicts.push({ operationId: operation.id, identity: { ...operation.identity }, kind: conflict });
    if (!operation.nativePlacedObject) issue({ code: 'non-placed-entity', operationId: operation.id, message: 'This identity is outside the verified placed-object namespace.' });
  }
  function impact(operation: ObjectStructureOperation, source: MergeSource, dependency: ResourceDependency,
    direction: ObjectStructureDependencyImpact['direction'], evidence: ObjectStructureDependencyImpact['evidence']): void {
    const counts = operation.dependencies[source];
    if (direction === 'incoming') {
      counts.incomingReferences += 1;
      if (evidence === 'resolved-target') counts.resolvedIncomingReferences += 1;
      else counts.candidateIncomingReferences += 1;
    }
    if (direction === 'outgoing') counts.outgoingReferences += 1;
    if (direction === 'registry-membership') {
      counts.registryMemberships += 1;
      if (dependency.resolution === 'resolved') counts.resolvedRegistryMemberships += 1;
    }
    if (!['resolved', 'external'].includes(dependency.resolution)) counts.uncertainReferences += 1;
    if (plan.dependencyImpacts.length < objectStructureLimits.dependencyImpacts) {
      plan.dependencyImpacts.push({ operationId: operation.id, source, direction, evidence, kind: dependency.kind,
        resolution: dependency.resolution, sourcePath: dependency.sourcePath, resourcePath: dependency.resourcePath,
        targets: dependency.targets.map(target => ({ ...target })) });
    } else plan.omittedDependencyImpactCount += 1;
  }
  for (const source of sources) {
    const inspection = inspections[source];
    for (const dependency of inspection.index?.dependencies ?? []) {
      const owner = dependency.resourcePath === null ? undefined : inspection.resourcesByPath.get(dependency.resourcePath)?.identity;
      if (owner?.namespace === 'gil:entity') {
        const operation = operationsByIdentity.get(owner.value);
        if (operation) impact(operation, source, dependency, 'outgoing', 'source-resource');
      }
      const targets = dependency.resolution === 'resolved'
        ? dependency.resolvedPaths.flatMap(path => {
          const identity = inspection.resourcesByPath.get(path)?.identity;
          return identity ? [identity] : [];
        }) : dependency.targets;
      const matchingIdentities = new Set(targets.filter(target => target.namespace === 'gil:entity').map(target => target.value));
      for (const identity of matchingIdentities) {
        const operation = operationsByIdentity.get(identity);
        if (operation) impact(operation, source, dependency, dependency.kind === 'registry-entity' ? 'registry-membership' : 'incoming',
          dependency.resolution === 'resolved' ? 'resolved-target' : 'typed-candidate');
      }
    }
  }
  for (const operation of plan.operations) {
    for (const source of sources) {
      const observation = operation.records[source];
      const counts = operation.dependencies[source];
      if (observation.presence === 'present' && counts.registryMemberships === 0) {
        issue({ code: 'no-known-registry-membership', source, operationId: operation.id, message: 'No supported kind-200 membership was observed for this entity.' });
      }
      if (counts.registryMemberships > 1) issue({ code: 'multiple-known-registry-memberships', source, operationId: operation.id,
        message: 'Multiple known registry memberships target this entity.' });
      if (observation.presence === 'absent' && counts.registryMemberships > 0) issue({ code: 'retained-known-registry-membership', source,
        operationId: operation.id, message: 'A known registry membership still targets an entity absent from the complete entity inventory.' });
      if (observation.presence === 'absent' && counts.resolvedIncomingReferences > 0) issue({ code: 'retained-known-reference', source,
        operationId: operation.id, message: 'A known typed reference still targets an entity absent from the complete entity inventory.' });
      if (observation.presence === 'absent' && counts.candidateIncomingReferences > 0) issue({ code: 'retained-candidate-reference', source,
        operationId: operation.id, message: 'An unresolved reference includes this absent entity identity among its typed candidates. The actual dependency scope is not established.' });
    }
  }
  if (plan.omittedOperationCount || plan.omittedDependencyImpactCount || plan.omittedIssueCount) {
    issue({ code: 'report-limit', message: 'The bounded report omits observations. Counts and omission totals remain explicit; no write support is granted.' });
  }
  const incomplete = sources.some(source => !plan.sources[source].entityInventoryComplete || plan.sources[source].ambiguousEntityIdentities > 0)
    || plan.omittedOperationCount > 0 || plan.omittedDependencyImpactCount > 0 || plan.omittedIssueCount > 0;
  plan.status = incomplete ? 'incomplete' : plan.conflicts.length ? 'conflicts'
    : plan.operations.length || plan.registryBytesChanged.local || plan.registryBytesChanged.incoming
      || plan.retainedEntityOrderChanged.local || plan.retainedEntityOrderChanged.incoming ? 'review-required' : 'no-structural-changes';
  return plan;
}

/** Fixed aggregate fields only; no entity identities, resource paths, names or payloads. */
export function summarizeObjectStructurePlan(plan: ObjectStructurePlan) {
  return {
    schemaVersion: plan.schemaVersion, readOnly: true, status: plan.status, analyzedSourceCount: plan.analyzedSourceCount,
    sources: Object.fromEntries(sources.map(source => [source, {
      byteLength: plan.sources[source].byteLength, fingerprint: plan.sources[source].fingerprint,
      validGil: plan.sources[source].validGil, entityInventoryComplete: plan.sources[source].entityInventoryComplete,
      observedEntityRecords: plan.sources[source].observedEntityRecords, unidentifiedEntityRecords: plan.sources[source].unidentifiedEntityRecords,
      ambiguousEntityIdentities: plan.sources[source].ambiguousEntityIdentities,
      entityCollectionCount: plan.sources[source].entityCollectionCount, registryCollectionCount: plan.sources[source].registryCollectionCount,
      knownRegistryMemberships: plan.sources[source].knownRegistryMemberships, opaqueSections: plan.sources[source].opaqueSections,
      opaqueComponents: plan.sources[source].opaqueComponents, indexDiagnosticCount: plan.sources[source].indexDiagnosticCount,
      incompleteIdentityNamespaceCount: plan.sources[source].incompleteIdentityNamespaces.length,
    }])),
    operationCounts: Object.fromEntries(operationKinds.map(kind => [kind, plan.operationCounts[kind]])),
    reportedOperations: plan.operations.length, omittedOperations: plan.omittedOperationCount,
    conflicts: {
      additionIdentityCollisions: plan.conflicts.filter(conflict => conflict.kind === 'addition-id-collision').length,
      deletionModification: plan.conflicts.filter(conflict => conflict.kind === 'delete-modify').length,
      ambiguousIdentities: plan.conflicts.filter(conflict => conflict.kind === 'ambiguous-identity').length,
    },
    conflictScope: 'reported-operations',
    reportedDependencyImpacts: plan.dependencyImpacts.length, omittedDependencyImpacts: plan.omittedDependencyImpactCount,
    dependencyImpactScope: 'reported-operations', issueCount: plan.issueCount, reportedIssues: plan.issues.length, omittedIssues: plan.omittedIssueCount,
    retainedEntityOrderChanged: { local: plan.retainedEntityOrderChanged.local, incoming: plan.retainedEntityOrderChanged.incoming },
    registryBytesChanged: { local: plan.registryBytesChanged.local, incoming: plan.registryBytesChanged.incoming },
    referenceCoverage: 'partial', completeDependencyClosure: false,
    writeSupport: { creation: false, deletion: false, identityRemapping: false },
  };
}
