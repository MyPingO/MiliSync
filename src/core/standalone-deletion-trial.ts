import { maximumGilBytes, metadataRootFields, parseGil } from './gil.ts';
import { planMerge, resolveMerge } from './merge.ts';
import { containerMetadataEqual } from './decoration-merge.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource } from './standalone-addition-source.ts';
import { screenIdentityBatch } from './standalone-batch-collision-identity.ts';
import type { BatchIdentityRequest } from './standalone-batch-collision-identity.ts';
import type { IdentityScreenBudget } from './standalone-collision-identity.ts';
import { bytesEqual, concatenateBytes, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { writeContainer } from './vendor/binary/container.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { GilEntitySummary, MergeChange, MergeConflict, MergePlan, MergeResolutions, MergeSource } from './types.ts';

export const standaloneDeletionTrialLimits = Object.freeze({ combinedSourceBytes: maximumGilBytes, deletionTargets: 128 });

export interface DeleteModifyConflict {
  id: string;
  kind: 'delete-modify';
  entityId: string;
  name: string | null;
  base: GilEntitySummary;
  local: GilEntitySummary | null;
  incoming: GilEntitySummary | null;
}

export interface StandaloneDeletionOperation {
  entityId: string;
  name: string | null;
  local: 'deleted' | 'unchanged' | 'modified';
  incoming: 'deleted' | 'unchanged' | 'modified';
  result: 'delete' | 'conflict';
}

export interface StandaloneDeletionTrialPlan {
  kind: 'standalone-deletion-trial';
  schemaVersion: 1;
  nativeEditorValidation: 'pending';
  completeDependencyClosure: false;
  deletions: StandaloneDeletionOperation[];
  changes: MergeChange[];
  conflicts: (MergeConflict | DeleteModifyConflict)[];
  status: 'ready' | 'conflicts';
  screenedBytes: number;
  warnings: string[];
}

interface DeletionState {
  ancestor: StandaloneAdditionSource;
  sources: Record<MergeSource, StandaloneAdditionSource>;
  transformPlan: MergePlan;
  operations: StandaloneDeletionOperation[];
  conflicts: (MergeConflict | DeleteModifyConflict)[];
  screenedBytes: number;
}

const deletionStates = new WeakMap<StandaloneDeletionTrialPlan, DeletionState>();
const mergeSources: readonly MergeSource[] = ['base', 'local', 'incoming'];

function readSource(bytes: Uint8Array): StandaloneAdditionSource {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function record(entity: LocatedObject): WireField {
  return entity.path.at(-1)!.field;
}

function requireIdentities(expected: readonly string[], actual: readonly string[], context: string): void {
  if (expected.length !== actual.length || expected.some((identity, ordinal) => identity !== actual[ordinal])) {
    throw new SceneFormatError(context + ': entity identities or relative order changed.');
  }
}

function registryWithout(ancestor: StandaloneAdditionSource, removed: ReadonlySet<string>): Uint8Array {
  const removedFields = new Set<WireField>();
  for (const identity of removed) removedFields.add(requireStandaloneStaticRecord(ancestor, identity).membership.field);
  const groups = new Map<WireField, Uint8Array>();
  for (const group of ancestor.groups) {
    groups.set(group.field, replaceLengthDelimitedPayload(group.field,
      concatenateBytes(group.fields.filter(field => !removedFields.has(field)).map(field => field.encoded))));
  }
  const tab = replaceLengthDelimitedPayload(ancestor.tab,
    concatenateBytes(ancestor.tabFields.map(field => groups.get(field) ?? field.encoded)));
  return replaceLengthDelimitedPayload(ancestor.registry,
    concatenateBytes(ancestor.registryFields.map(field => field === ancestor.tab ? tab : field.encoded)));
}

function serialize(ancestor: StandaloneAdditionSource, envelope: StandaloneAdditionSource,
  records: readonly Uint8Array[], registry: Uint8Array): Uint8Array {
  const collection = replaceLengthDelimitedPayload(ancestor.parsed.collection!, concatenateBytes(records));
  const payload = concatenateBytes(envelope.parsed.rootFields.map(field => field.fieldNumber === 5 ? collection
    : field.fieldNumber === 6 ? registry : field.encoded));
  if (payload.length + 24 > maximumGilBytes) throw new RangeError('Deletion trial output exceeds the GIL size limit.');
  return writeContainer(envelope.parsed.container, payload);
}

function screenTargets(source: StandaloneAdditionSource, identities: readonly string[], budget: IdentityScreenBudget): void {
  const bytes = source.parsed.bytes;
  const requests: BatchIdentityRequest[] = identities.map(identity => {
    if (!source.entitiesByIdentity.has(identity)) return { identity, spans: [] };
    const verified = requireStandaloneStaticRecord(source, identity);
    const spans = [verified.identityField, verified.membership.identityField].map(field => {
      const start = field.value.byteOffset - bytes.byteOffset;
      const end = start + field.value.length;
      if (field.value.buffer !== bytes.buffer || start < 20 || end > bytes.length - 4) {
        throw new SceneFormatError('Deletion identity field is outside its owned source.');
      }
      return { start, end };
    });
    return { identity, spans };
  });
  if (screenIdentityBatch(bytes, requests, budget).size) {
    throw new SceneFormatError('A proposed deletion identity occurs outside its verified object and membership fields.');
  }
}

function requireTransformPlan(plan: MergePlan): void {
  if (plan.status === 'blocked' || plan.blockers.length || plan.changes.some(change => change.decorationId !== undefined)
    || plan.conflicts.some(conflict => conflict.kind === 'decoration-transform')) {
    throw new SceneFormatError('Deletion trial permits only supported existing-object transform edits alongside removals.');
  }
}

/** Restore removed objects only in a private transform projection; prove the complete branch delta independently. */
function projectBranch(ancestor: StandaloneAdditionSource, branch: StandaloneAdditionSource): StandaloneAdditionSource {
  const identities = [...ancestor.entitiesByIdentity.keys()];
  const removed = new Set(identities.filter(identity => !branch.entitiesByIdentity.has(identity)));
  requireIdentities(identities.filter(identity => !removed.has(identity)), [...branch.entitiesByIdentity.keys()], 'Deletion source');
  if (!containerMetadataEqual(ancestor.parsed, branch.parsed)
    || !bytesEqual(registryWithout(ancestor, removed), branch.registry.encoded)) {
    throw new SceneFormatError('Deletion source changes registry or container bytes outside verified removals.');
  }
  const originalRoots = ancestor.parsed.rootFields.filter(field => !metadataRootFields.includes(field.fieldNumber));
  const changedRoots = branch.parsed.rootFields.filter(field => !metadataRootFields.includes(field.fieldNumber));
  if (originalRoots.length !== changedRoots.length || originalRoots.some((field, ordinal) => {
    const changed = changedRoots[ordinal]!;
    return field.fieldNumber !== changed.fieldNumber || field.wireType !== changed.wireType
      || (field.fieldNumber !== 5 && field.fieldNumber !== 6 && !bytesEqual(field.encoded, changed.encoded));
  })) {
    throw new SceneFormatError('Deletion source changes unrelated save sections or their order.');
  }
  const restored = identities.map(identity => record(branch.entitiesByIdentity.get(identity) ?? ancestor.entitiesByIdentity.get(identity)!).encoded);
  const projection = readSource(serialize(ancestor, branch, restored, ancestor.registry.encoded));
  const plan = planMerge(ancestor.parsed.bytes, projection.parsed.bytes, ancestor.parsed.bytes);
  requireTransformPlan(plan);
  if (plan.conflicts.some(conflict => conflict.kind !== 'metadata')
    || !bytesEqual(resolveMerge(plan, plan.conflicts.length ? { 'save-envelope': 'local' } : {}), projection.parsed.bytes)) {
    throw new SceneFormatError('Restored transform projection cannot be replayed exactly.');
  }
  const surviving = projection.parsed.entities.filter(entity => !removed.has(entity.object.entityId)).map(entity => record(entity).encoded);
  if (!bytesEqual(serialize(ancestor, projection, surviving, registryWithout(ancestor, removed)), branch.parsed.bytes)) {
    throw new SceneFormatError('Deletion source cannot be reconstructed exactly from its supported edits.');
  }
  return projection;
}

function branchStatus(ancestor: LocatedObject, entity: LocatedObject | undefined): 'deleted' | 'unchanged' | 'modified' {
  return !entity ? 'deleted' : bytesEqual(record(ancestor).encoded, record(entity).encoded) ? 'unchanged' : 'modified';
}

export function planStandaloneDeletionTrial(baseBytes: Uint8Array, localBytes: Uint8Array,
  incomingBytes: Uint8Array): StandaloneDeletionTrialPlan {
  const inputs = [baseBytes, localBytes, incomingBytes];
  if (inputs.some(bytes => !(bytes instanceof Uint8Array))
    || inputs.reduce((total, bytes) => total + bytes.length, 0) > standaloneDeletionTrialLimits.combinedSourceBytes) {
    throw new RangeError('Deletion trial requires byte inputs totaling at most 64 MiB.');
  }
  const ancestor = readSource(baseBytes);
  const sources = { base: ancestor, local: readSource(localBytes), incoming: readSource(incomingBytes) };
  const identities = [...ancestor.entitiesByIdentity.keys()].filter(identity =>
    !sources.local.entitiesByIdentity.has(identity) || !sources.incoming.entitiesByIdentity.has(identity));
  if (!identities.length || identities.length > standaloneDeletionTrialLimits.deletionTargets) {
    throw new SceneFormatError('Deletion trial requires between one and 128 distinct removed ancestor objects.');
  }

  const budget: IdentityScreenBudget = { screenedBytes: 0 };
  for (const source of [sources.base, sources.local, sources.incoming]) screenTargets(source, identities, budget);
  const localProjection = projectBranch(ancestor, sources.local);
  const incomingProjection = projectBranch(ancestor, sources.incoming);
  const transformPlan = planMerge(ancestor.parsed.bytes, localProjection.parsed.bytes, incomingProjection.parsed.bytes);
  requireTransformPlan(transformPlan);
  const deletionIdentities = new Set(identities);
  const conflicts: (MergeConflict | DeleteModifyConflict)[] = [];
  for (const conflict of transformPlan.conflicts) {
    if (conflict.kind !== 'metadata' && conflict.kind !== 'decoration-transform' && deletionIdentities.has(conflict.entityId)) {
      throw new SceneFormatError('Unexpected vector conflict on a deleted object.');
    }
    conflicts.push(conflict);
  }
  const operations: StandaloneDeletionOperation[] = [];
  for (const identity of identities) {
    const original = ancestor.entitiesByIdentity.get(identity)!;
    const local = sources.local.entitiesByIdentity.get(identity);
    const incoming = sources.incoming.entitiesByIdentity.get(identity);
    const localStatus = branchStatus(original, local);
    const incomingStatus = branchStatus(original, incoming);
    const needsChoice = localStatus === 'modified' || incomingStatus === 'modified';
    operations.push({ entityId: identity, name: original.object.name, local: localStatus, incoming: incomingStatus,
      result: needsChoice ? 'conflict' : 'delete' });
    if (needsChoice) conflicts.push({
      id: 'delete-modify:' + identity, kind: 'delete-modify', entityId: identity, name: original.object.name,
      base: structuredClone(original.object), local: local ? structuredClone(local.object) : null,
      incoming: incoming ? structuredClone(incoming.object) : null,
    });
  }

  const plan: StandaloneDeletionTrialPlan = {
    kind: 'standalone-deletion-trial', schemaVersion: 1, nativeEditorValidation: 'pending', completeDependencyClosure: false,
    deletions: structuredClone(operations), changes: structuredClone(transformPlan.changes.filter(change =>
      change.entityId !== undefined && !deletionIdentities.has(change.entityId))), conflicts: structuredClone(conflicts),
    status: conflicts.length ? 'conflicts' : 'ready', screenedBytes: budget.screenedBytes,
    warnings: [
      'Only supported static standalone objects with verified registry memberships may be removed.',
      'Delete/modify requires a complete object choice: original record, local record or deletion, incoming record or deletion.',
      'Both branches must reconstruct exactly; retained objects and group fields stay in ancestor order.',
      'Conservative reference screening is not complete dependency closure. Additions, components and decoration edits remain unsupported.',
      'This isolated developer trial is not enabled in ordinary export. Native-editor acceptance is pending.',
    ],
  };
  deletionStates.set(plan, { ancestor, sources, transformPlan, operations, conflicts: structuredClone(conflicts), screenedBytes: budget.screenedBytes });
  return plan;
}

function readChoices(conflicts: readonly (MergeConflict | DeleteModifyConflict)[], resolutions: MergeResolutions): MergeResolutions {
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(resolutions))) {
    throw new TypeError('Deletion choices must be a plain object of explicit source selections.');
  }
  const choices: MergeResolutions = Object.create(null);
  const conflictIds = new Set(conflicts.map(conflict => conflict.id));
  for (const key of Reflect.ownKeys(resolutions)) {
    if (typeof key !== 'string' || !conflictIds.has(key)) throw new TypeError('Unknown deletion trial choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key)!;
    if (descriptor.get || descriptor.set || !mergeSources.includes(descriptor.value)) throw new TypeError('Choose an explicit source for every deletion conflict.');
    choices[key] = descriptor.value;
  }
  for (const conflict of conflicts) if (!Object.hasOwn(choices, conflict.id)) {
    throw new SceneFormatError('Resolve every deletion trial conflict before exporting.');
  }
  return choices;
}

export function resolveStandaloneDeletionTrial(plan: StandaloneDeletionTrialPlan, resolutions: MergeResolutions): Uint8Array {
  const state = deletionStates.get(plan);
  if (!state) throw new TypeError('This deletion plan is unavailable. Compare the original files again.');
  const choices = readChoices(state.conflicts, resolutions);
  const transformChoices: MergeResolutions = Object.create(null);
  for (const conflict of state.transformPlan.conflicts) transformChoices[conflict.id] = choices[conflict.id]!;
  const transforms = readSource(resolveMerge(state.transformPlan, transformChoices));
  const removed = new Set<string>();
  const selected = new Map<string, LocatedObject>();
  for (const operation of state.operations) {
    if (operation.result === 'delete') {
      removed.add(operation.entityId);
      continue;
    }
    const choice = choices['delete-modify:' + operation.entityId]!;
    const entity = state.sources[choice].entitiesByIdentity.get(operation.entityId);
    if (entity) selected.set(operation.entityId, entity);
    else removed.add(operation.entityId);
  }

  const identities = [...state.ancestor.entitiesByIdentity.keys()].filter(identity => !removed.has(identity));
  requireIdentities([...state.ancestor.entitiesByIdentity.keys()], [...transforms.entitiesByIdentity.keys()], 'Deletion transform output');
  const records = identities.map(identity => record(selected.get(identity) ?? transforms.entitiesByIdentity.get(identity)!).encoded);
  const registry = registryWithout(state.ancestor, removed);
  const output = serialize(state.ancestor, transforms, records, registry);
  const verified = readSource(output);
  requireIdentities(identities, [...verified.entitiesByIdentity.keys()], 'Deletion final output');
  if (!containerMetadataEqual(transforms.parsed, verified.parsed)
    || !bytesEqual(verified.registry.encoded, registry)
    || verified.membership.size !== state.ancestor.membership.size - removed.size
    || verified.parsed.entities.some((entity, ordinal) => !bytesEqual(record(entity).encoded, records[ordinal]!))
    || !bytesEqual(verified.parsed.collection!.encoded, replaceLengthDelimitedPayload(state.ancestor.parsed.collection!, concatenateBytes(records)))
    || transforms.parsed.rootFields.length !== verified.parsed.rootFields.length
    || transforms.parsed.rootFields.some((field, ordinal) => {
      const actual = verified.parsed.rootFields[ordinal]!;
      return field.fieldNumber !== actual.fieldNumber || field.wireType !== actual.wireType
        || (field.fieldNumber !== 5 && field.fieldNumber !== 6 && !bytesEqual(field.encoded, actual.encoded));
    })) {
    throw new SceneFormatError('Deletion output failed exact entity, registry or envelope verification.');
  }
  for (const [identity, membership] of state.ancestor.membership) {
    const actual = verified.membership.get(identity);
    if (removed.has(identity) ? actual !== undefined : !actual || actual.group.identity !== membership.group.identity
      || !bytesEqual(actual.field.encoded, membership.field.encoded)) {
      throw new SceneFormatError('Deletion output changed an unexpected registry membership.');
    }
  }
  screenTargets(verified, state.operations.map(operation => operation.entityId), { screenedBytes: state.screenedBytes });
  return output;
}
