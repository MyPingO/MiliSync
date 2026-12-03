import { maximumGilBytes, parseGil } from './gil.ts';
import { compareGil, planMerge, resolveMerge } from './merge.ts';
import { containerMetadataEqual } from './decoration-merge.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource, VerifiedStandaloneAddition } from './standalone-addition-source.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial, standaloneAdditionTrialLimits } from './standalone-addition-trial.ts';
import { planStandaloneBatchCollisionTrial, resolveStandaloneBatchCollisionTrial } from './standalone-batch-collision-trial.ts';
import type { StandaloneBatchCollisionMapping } from './standalone-batch-collision-trial.ts';
import { planStandaloneDeletionTrial, resolveStandaloneDeletionTrial, standaloneDeletionTrialLimits } from './standalone-deletion-trial.ts';
import type { DeleteModifyConflict, StandaloneDeletionTrialPlan } from './standalone-deletion-trial.ts';
import { screenIdentityBatch, batchCollisionScreenLimits } from './standalone-batch-collision-identity.ts';
import type { IdentityScreenBudget } from './standalone-collision-identity.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { writeContainer } from './vendor/binary/container.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { GilChange, MergeConflict, MergePlan, MergeResolutions, MergeSource, MetadataConflict } from './types.ts';

type EditedSource = 'local' | 'incoming';
export interface WholeObjectConflict extends DeleteModifyConflict {
  label: string;
  description: string;
}
export type DesktopMergeConflict = MergeConflict | WholeObjectConflict;
export interface StructuralMergeOperation {
  id: string;
  kind: 'addition' | 'deletion';
  entityId: string;
  name: string | null;
  source: EditedSource | 'both' | 'conflict';
  originalIdentity?: string;
}
export interface DesktopMergePlan extends Omit<MergePlan, 'conflicts'> {
  conflicts: DesktopMergeConflict[];
  structuralOperations?: StructuralMergeOperation[];
}

interface BranchProjection {
  additions: Uint8Array;
  retained: Uint8Array;
  added: VerifiedStandaloneAddition[];
  removed: Set<string>;
}
interface UnifiedState {
  sources: Record<MergeSource, StandaloneAdditionSource>;
  additionUnion: StandaloneAdditionSource;
  retainedPlan: MergePlan | StandaloneDeletionTrialPlan;
  conflicts: DesktopMergeConflict[];
  screenedIdentities: string[];
  screenedBytes: number;
  metadataRoots: number[];
  projectValues: bigint[];
}

const sourceNames: readonly MergeSource[] = ['base', 'local', 'incoming'];
const editedSources: readonly EditedSource[] = ['local', 'incoming'];
const extendedEnvelope = [1, 2, 40, 46];
const normalEnvelope = [40, 46];
const unifiedStates = new WeakMap<DesktopMergePlan, UnifiedState>();
const refusedPlans = new WeakSet<DesktopMergePlan>();

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SceneFormatError(message);
}

function readSource(bytes: Uint8Array): StandaloneAdditionSource {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function record(entity: LocatedObject): Uint8Array {
  return entity.path.at(-1)!.field.encoded;
}

function exactField(source: StandaloneAdditionSource, number: number): WireField {
  const fields = source.parsed.rootFields.filter(field => field.fieldNumber === number);
  requireCondition(fields.length === 1, 'Extended save information requires one unambiguous occurrence of each metadata section.');
  return fields[0]!;
}

function canonicalScalar(field: WireField): bigint {
  requireCondition(field.wireType === 0, 'Unexpected save metadata wire type.');
  const value = readUnsignedValue(field);
  requireCondition(bytesEqual(field.encoded, encodeUnsignedField(field.fieldNumber, value)), 'Noncanonical save metadata scalar.');
  return value;
}

function canonicalMessage(field: WireField): void {
  requireCondition(field.wireType === 2 && bytesEqual(field.encoded, encodeBytesField(field.fieldNumber, field.value)),
    'Unexpected or noncanonical save metadata message.');
}

function historyPairs(field: WireField): readonly WireField[] {
  canonicalMessage(field);
  const pairs = parseWireMessage(field.value);
  requireCondition(pairs.length > 0 && pairs.length <= 4096, 'Save metadata pair count is outside the observed bounded shape.');
  for (const pair of pairs) {
    requireCondition(pair.fieldNumber === 1, 'Unrecognized save metadata pair.');
    canonicalMessage(pair);
    const children = parseWireMessage(pair.value);
    requireCondition(children.length === 2 && children[0]!.fieldNumber === 1 && children[1]!.fieldNumber === 2,
      'Unrecognized save metadata pair layout.');
    for (const child of children) canonicalScalar(child);
  }
  return pairs;
}

function metadataDiffers(base: StandaloneAdditionSource, branch: StandaloneAdditionSource, numbers: readonly number[]): boolean {
  return base.parsed.rootFields.some((field, ordinal) => numbers.includes(field.fieldNumber)
    && !bytesEqual(field.encoded, branch.parsed.rootFields[ordinal]!.encoded));
}

/** Roots 1/2 are not ignored. Admit only the observed coherent edited-save shape, and require an explicit complete-source choice. */
function validateMetadata(base: StandaloneAdditionSource, branch: StandaloneAdditionSource): void {
  if (!metadataDiffers(base, branch, [1, 2])) return;
  for (const source of [base, branch]) {
    const identity = canonicalScalar(exactField(source, 1));
    requireCondition(identity >= 0x40000001n && identity < 0x40400000n, 'Unobserved project metadata identity range.');
    const name = exactField(source, 2);
    canonicalMessage(name);
    requireCondition(name.value.length > 0 && name.value.length <= 4096, 'Unobserved project metadata name length.');
    new TextDecoder('utf-8', { fatal: true }).decode(name.value);
    canonicalScalar(exactField(source, 40));
  }
  for (const number of [1, 2, 40, 46]) {
    requireCondition(!bytesEqual(exactField(base, number).encoded, exactField(branch, number).encoded),
      'The extended metadata changes do not match the observed coherent edited-save pattern.');
  }
  const original = historyPairs(exactField(base, 46));
  const edited = historyPairs(exactField(branch, 46));
  requireCondition(edited.length === original.length + 1 && original.every((pair, ordinal) => bytesEqual(pair.encoded, edited[ordinal + 1]!.encoded)),
    'The extended save metadata does not preserve the original pair records as an exact suffix.');
}

function verifyLayout(base: StandaloneAdditionSource, branch: StandaloneAdditionSource): void {
  requireCondition(containerMetadataEqual(base.parsed, branch.parsed), 'Container header or footer changed outside required lengths.');
  const original = base.parsed.rootFields;
  const edited = branch.parsed.rootFields;
  requireCondition(original.length === edited.length && original.every((field, ordinal) => field.fieldNumber === edited[ordinal]!.fieldNumber
    && field.wireType === edited[ordinal]!.wireType), 'Structural merging requires unchanged save-section occurrence order and wire types.');
  for (const [ordinal, field] of original.entries()) {
    if (![5, 6, ...extendedEnvelope].includes(field.fieldNumber)) {
      requireCondition(bytesEqual(field.encoded, edited[ordinal]!.encoded), 'Unsupported save section ' + field.fieldNumber + ' changed.');
    }
  }
  for (const number of extendedEnvelope) {
    requireCondition(original.filter(field => field.fieldNumber === number).length <= 1, 'Ambiguous save metadata occurrences.');
  }
  validateMetadata(base, branch);
}

/** Raw-byte refusal guard for the observed project-metadata scalar; its semantics remain unknown. */
function screenProjectValues(source: StandaloneAdditionSource, values: readonly bigint[]): void {
  if (!values.length) return;
  const field = exactField(source, 1);
  const ownValue = canonicalScalar(field);
  const bytes = source.parsed.bytes;
  const approvedOffset = field.value.byteOffset - bytes.byteOffset;
  requireCondition(field.value.buffer === bytes.buffer && approvedOffset >= 20 && approvedOffset + field.value.length <= bytes.length - 4,
    'Project metadata is outside its owned source.');
  const patternsByFirstByte = new Map<number, { bytes: Uint8Array; approved: boolean }[]>();
  for (const value of values) {
    const canonical = encodeUnsignedVarint(value);
    const fixed = new Uint8Array(4);
    new DataView(fixed.buffer).setUint32(0, Number(value), true);
    const patterns = [canonical, fixed, fixed.slice().reverse(), new TextEncoder().encode(value.toString())];
    for (let padding = 0; padding < 10 - canonical.length; padding++) {
      patterns.push(concatenateBytes([canonical.slice(0, -1), Uint8Array.of(canonical[canonical.length - 1]! | 128),
        new Uint8Array(padding).fill(128), Uint8Array.of(0)]));
    }
    for (const [patternIndex, pattern] of patterns.entries()) {
      const firstByte = pattern[0]!;
      const entries = patternsByFirstByte.get(firstByte) ?? [];
      entries.push({ bytes: pattern, approved: patternIndex === 0 && value === ownValue });
      patternsByFirstByte.set(firstByte, entries);
    }
  }
  for (let offset = 0; offset < bytes.length; offset++) {
    const patterns = patternsByFirstByte.get(bytes[offset]!);
    if (!patterns) continue;
    for (const pattern of patterns) {
      if (offset + pattern.bytes.length > bytes.length || !pattern.bytes.every((byte, index) => bytes[offset + index] === byte)) continue;
      requireCondition(pattern.approved && offset === approvedOffset,
        'A project-metadata scalar may occur outside its selected metadata field.');
    }
  }
}

function registryFor(base: StandaloneAdditionSource, removed: ReadonlySet<string>, added: readonly VerifiedStandaloneAddition[]): Uint8Array {
  const removedFields = new Set([...removed].map(identity => requireStandaloneStaticRecord(base, identity).membership.field));
  const groups = new Map<string, Uint8Array[]>();
  for (const addition of added) {
    const identity = addition.membership.group.identity;
    requireCondition(base.groups.some(group => group.identity === identity), 'An added object needs an existing registry group.');
    const entries = groups.get(identity) ?? [];
    entries.push(addition.membership.field.encoded);
    groups.set(identity, entries);
  }
  const replacements = new Map<WireField, Uint8Array>();
  for (const group of base.groups) {
    const entries = groups.get(group.identity) ?? [];
    let insertion = group.fields.length;
    for (let ordinal = group.fields.length - 1; ordinal >= 0; ordinal--) {
      if (group.fields[ordinal]!.fieldNumber === 5) { insertion = ordinal + 1; break; }
    }
    // Anchor new memberships in the ancestor group, even if its last member is removed.
    const before = group.fields.slice(0, insertion).filter(field => !removedFields.has(field));
    const after = group.fields.slice(insertion).filter(field => !removedFields.has(field));
    const payload = concatenateBytes([...before.map(field => field.encoded), ...entries, ...after.map(field => field.encoded)]);
    replacements.set(group.field, replaceLengthDelimitedPayload(group.field, payload));
  }
  const tab = replaceLengthDelimitedPayload(base.tab, concatenateBytes(base.tabFields.map(field => replacements.get(field) ?? field.encoded)));
  return replaceLengthDelimitedPayload(base.registry, concatenateBytes(base.registryFields.map(field => field === base.tab ? tab : field.encoded)));
}

function orderedMemberships(added: readonly VerifiedStandaloneAddition[]): VerifiedStandaloneAddition[] {
  return [...added].sort((first, second) => first.membership.field.encoded.byteOffset - second.membership.field.encoded.byteOffset);
}

function serialize(base: StandaloneAdditionSource, envelope: StandaloneAdditionSource, records: readonly Uint8Array[], registry: Uint8Array,
  metadataRoots: readonly number[]): Uint8Array {
  const collection = replaceLengthDelimitedPayload(base.parsed.collection!, concatenateBytes(records));
  const payload = concatenateBytes(base.parsed.rootFields.map((field, ordinal) => field.fieldNumber === 5 ? collection
    : field.fieldNumber === 6 ? registry : metadataRoots.includes(field.fieldNumber) ? envelope.parsed.rootFields[ordinal]!.encoded : field.encoded));
  requireCondition(payload.length + 24 <= maximumGilBytes, 'Structural output exceeds the GIL size limit.');
  return writeContainer(base.parsed.container, payload);
}

function projectBranch(base: StandaloneAdditionSource, branch: StandaloneAdditionSource): BranchProjection {
  verifyLayout(base, branch);
  const removed = new Set([...base.entitiesByIdentity.keys()].filter(identity => !branch.entitiesByIdentity.has(identity)));
  const added = [...branch.entitiesByIdentity.keys()].filter(identity => !base.entitiesByIdentity.has(identity))
    .map(identity => requireStandaloneStaticRecord(branch, identity));
  const retained = [...base.entitiesByIdentity.keys()].filter(identity => !removed.has(identity))
    .map(identity => record(branch.entitiesByIdentity.get(identity)!));
  const memberships = orderedMemberships(added);
  const additionRecords = added.map(addition => record(addition.entity));
  const originalRecords = [...base.entitiesByIdentity.values()].map(record);
  const exact = serialize(base, branch, [...retained, ...additionRecords], registryFor(base, removed, memberships), extendedEnvelope);
  requireCondition(bytesEqual(exact, branch.parsed.bytes),
    'A complete edited source cannot be reconstructed from supported object records, exact registry changes and its own metadata.');
  return {
    added, removed,
    additions: serialize(base, base, [...originalRecords, ...additionRecords], registryFor(base, new Set(), memberships), []),
    retained: serialize(base, base, retained, registryFor(base, removed, []), []),
  };
}

function screen(source: StandaloneAdditionSource, identities: readonly string[], budget: IdentityScreenBudget): void {
  const bytes = source.parsed.bytes;
  const requests = identities.map(identity => {
    if (!source.entitiesByIdentity.has(identity)) return { identity, spans: [] };
    const verified = requireStandaloneStaticRecord(source, identity);
    const spans = [verified.identityField, verified.membership.identityField].map(field => {
      const start = field.value.byteOffset - bytes.byteOffset;
      const end = start + field.value.length;
      requireCondition(field.value.buffer === bytes.buffer && start >= 20 && end <= bytes.length - 4, 'An identity span is outside its owned source.');
      return { start, end };
    });
    return { identity, spans };
  });
  requireCondition(screenIdentityBatch(bytes, requests, budget).size === 0,
    'A new, removed or remapped identity may have an unsupported reference elsewhere in the complete save.');
}

function requireClean(plan: MergePlan): void {
  requireCondition(plan.status !== 'blocked' && plan.blockers.length === 0
    && plan.changes.every(change => change.decorationId === undefined)
    && plan.conflicts.every(conflict => conflict.kind === 'transform'),
    'The existing-object projection contains unsupported edits or unrelated metadata changes.');
}

function branchChanges(base: StandaloneAdditionSource, projection: BranchProjection, source: EditedSource,
  mappings: readonly StandaloneBatchCollisionMapping[]): GilChange[] {
  const restored = readSource(projection.retained);
  const records = [...base.entitiesByIdentity].map(([identity, entity]) => record(restored.entitiesByIdentity.get(identity) ?? entity));
  const compared = compareGil(base.parsed.bytes, serialize(base, base, records, base.registry.encoded, []));
  requireCondition(compared.blockers.length === 0, 'The existing-object branch comparison contains unsupported edits.');
  const changes = [...compared.changes];
  for (const addition of projection.added) {
    const entity = addition.entity.object;
    const replacement = source === 'incoming' ? mappings.find(mapping => mapping.originalIdentity === entity.entityId)?.incomingIdentity : undefined;
    changes.push({ id: 'addition:' + entity.entityId, kind: 'addition', entityId: entity.entityId,
      label: (entity.name || 'Object ' + entity.entityId) + ' · added',
      description: replacement ? 'Keep this object under a new ID (' + replacement + ') to avoid a collision.' : 'Keep the complete new static object and its registry membership.' });
  }
  for (const identity of projection.removed) {
    const entity = base.entitiesByIdentity.get(identity)!.object;
    changes.push({ id: 'deletion:' + identity, kind: 'deletion', entityId: identity,
      label: (entity.name || 'Object ' + identity) + ' · deleted', description: 'Remove this supported static object unless the other copy has a conflicting modification.' });
  }
  return changes;
}

function metadataConflict(sources: Record<MergeSource, StandaloneAdditionSource>, metadataRoots: readonly number[]): MetadataConflict {
  function description(source: MergeSource): string {
    const length = sources[source].parsed.rootFields.filter(field => metadataRoots.includes(field.fieldNumber))
      .reduce((sum, field) => sum + field.encoded.length, 0);
    return length + ' metadata bytes';
  }
  return { id: 'save-envelope', kind: 'metadata', label: 'Choose the complete save information',
    description: 'Select all save-information sections from one source. The other sources’ metadata changes are excluded; their supported scene edits remain. The original versions stay in History.',
    rootFields: [...metadataRoots], base: description('base'), local: description('local'), incoming: description('incoming') };
}

function planUnified(baseBytes: Uint8Array, localBytes: Uint8Array, incomingBytes: Uint8Array): DesktopMergePlan {
  requireCondition(baseBytes.length + localBytes.length + incomingBytes.length <= maximumGilBytes, 'Structural source files exceed the combined 64 MiB limit.');
  const base = readSource(baseBytes);
  const sources = { base, local: readSource(localBytes), incoming: readSource(incomingBytes) };
  const addedCount = editedSources.reduce((total, source) => total + [...sources[source].entitiesByIdentity.keys()]
    .filter(identity => !base.entitiesByIdentity.has(identity)).length, 0);
  const removed = new Set([...base.entitiesByIdentity.keys()].filter(identity =>
    !sources.local.entitiesByIdentity.has(identity) || !sources.incoming.entitiesByIdentity.has(identity)));
  requireCondition(addedCount + removed.size > 0 && addedCount <= standaloneAdditionTrialLimits.additions
    && removed.size <= standaloneDeletionTrialLimits.deletionTargets, 'Structural changes exceed the verified operation limits.');
  const projections = { local: projectBranch(base, sources.local), incoming: projectBranch(base, sources.incoming) };
  const metadataRoots = editedSources.some(source => metadataDiffers(base, sources[source], [1, 2])) ? extendedEnvelope : normalEnvelope;
  const projectValues = metadataRoots === extendedEnvelope ? [...new Set(sourceNames.map(source => canonicalScalar(exactField(sources[source], 1))))] : [];
  for (const source of sourceNames) screenProjectValues(sources[source], projectValues);
  const localIdentities = new Set(projections.local.added.map(addition => addition.entityId));
  const hasCollisions = projections.incoming.added.some(addition => localIdentities.has(addition.entityId));
  let mappings: StandaloneBatchCollisionMapping[] = [];
  let additionUnion = base;
  if (addedCount) {
    if (hasCollisions) {
      const plan = planStandaloneBatchCollisionTrial(base.parsed.bytes, projections.local.additions, projections.incoming.additions);
      requireCondition(plan.status === 'ready' && plan.conflicts.length === 0, 'The collision projection was not admitted.');
      mappings = plan.mappings;
      additionUnion = readSource(resolveStandaloneBatchCollisionTrial(plan, {}));
    } else {
      const plan = planStandaloneAdditionTrial(base.parsed.bytes, projections.local.additions, projections.incoming.additions);
      requireCondition(plan.status === 'ready' && plan.blockers.length === 0 && plan.conflicts.length === 0 && plan.additions.length === addedCount,
        'The addition projection was not admitted.');
      additionUnion = readSource(resolveStandaloneAdditionTrial(plan, {}));
    }
  }
  let retainedPlan: MergePlan | StandaloneDeletionTrialPlan;
  if (removed.size) {
    retainedPlan = planStandaloneDeletionTrial(base.parsed.bytes, projections.local.retained, projections.incoming.retained);
  } else {
    retainedPlan = planMerge(base.parsed.bytes, projections.local.retained, projections.incoming.retained);
    requireClean(retainedPlan);
  }
  requireCondition(retainedPlan.conflicts.every(conflict => conflict.kind === 'transform' || conflict.kind === 'delete-modify'),
    'Unexpected conflict in the normalized structural projections.');
  const screenedIdentities = [...new Set([...removed, ...localIdentities, ...projections.incoming.added.map(addition => addition.entityId),
    ...mappings.map(mapping => mapping.incomingIdentity)])];
  requireCondition(screenedIdentities.length <= batchCollisionScreenLimits.identities, 'Too many distinct identities for complete source screening.');
  const budget: IdentityScreenBudget = { screenedBytes: 0 };
  for (const source of sourceNames) screen(sources[source], screenedIdentities, budget);
  const conflicts: DesktopMergeConflict[] = retainedPlan.conflicts.map(conflict => conflict.kind === 'delete-modify' ? {
    ...conflict, label: (conflict.name || 'Object ' + conflict.entityId) + ' · delete or keep',
    description: 'One copy deleted this object and the other modified it. Keep one complete object record, or choose the copy where it was deleted.',
  } : conflict);
  if (editedSources.some(source => metadataDiffers(base, sources[source], metadataRoots))) conflicts.push(metadataConflict(sources, metadataRoots));
  const structuralOperations: StructuralMergeOperation[] = [];
  const branchLists = { local: branchChanges(base, projections.local, 'local', mappings), incoming: branchChanges(base, projections.incoming, 'incoming', mappings) };
  for (const source of editedSources) {
    if (metadataDiffers(base, sources[source], metadataRoots)) branchLists[source].push({
      id: 'save-envelope', kind: 'metadata', label: 'Other save information', description: 'Select a complete metadata source below.', rootFields: [...metadataRoots],
    });
    for (const addition of projections[source].added) {
      const originalIdentity = addition.entityId;
      const identity = source === 'incoming' ? mappings.find(mapping => mapping.originalIdentity === originalIdentity)?.incomingIdentity ?? originalIdentity : originalIdentity;
      structuralOperations.push({ id: 'addition:' + source + ':' + originalIdentity, kind: 'addition', entityId: identity,
        name: addition.entity.object.name, source, ...(identity !== originalIdentity ? { originalIdentity } : {}) });
    }
  }
  for (const identity of removed) {
    const deletedInBoth = projections.local.removed.has(identity) && projections.incoming.removed.has(identity);
    const source = conflicts.some(conflict => conflict.kind === 'delete-modify' && conflict.entityId === identity) ? 'conflict'
      : deletedInBoth ? 'both' : projections.local.removed.has(identity) ? 'local' : 'incoming';
    structuralOperations.push({ id: 'deletion:' + identity, kind: 'deletion', entityId: identity, name: base.entitiesByIdentity.get(identity)!.object.name, source });
  }
  const plan: DesktopMergePlan = {
    base: structuredClone(base.parsed.summary), local: structuredClone(sources.local.parsed.summary), incoming: structuredClone(sources.incoming.parsed.summary),
    localChanges: branchLists.local, incomingChanges: branchLists.incoming, changes: structuredClone(retainedPlan.changes),
    conflicts: structuredClone(conflicts), structuralOperations, blockers: [], status: conflicts.length ? 'conflicts' : 'ready',
    warnings: [
      'Structural merging is limited to verified standalone static object profiles with existing registry groups and supported existing-object transforms.',
      'New and removed identities are screened for known byte encodings, but this is not complete dependency coverage.',
      'Save information is selected as one complete source, not semantically merged. Other copies’ metadata changes are excluded; all original versions remain available.',
      'Extended native metadata was accepted with the local source in controlled tests. Other metadata selections and other scenes require native verification.',
      'Import the exported copy into a disposable native-editor project and verify it before using it as a shared baseline.',
    ],
  };
  unifiedStates.set(plan, { sources, additionUnion, retainedPlan, conflicts: structuredClone(conflicts), screenedIdentities, screenedBytes: budget.screenedBytes, metadataRoots: [...metadataRoots], projectValues });
  return plan;
}

function readChoices(conflicts: readonly DesktopMergeConflict[], resolutions: MergeResolutions): MergeResolutions {
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Explicit plain-object conflict choices are required.');
  const choices: MergeResolutions = Object.create(null);
  const ids = new Set(conflicts.map(conflict => conflict.id));
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string' && ids.has(key), 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key)!;
    requireCondition(!descriptor.get && !descriptor.set && sourceNames.includes(descriptor.value), 'Choose an explicit source for every conflict.');
    choices[key] = descriptor.value;
  }
  requireCondition(conflicts.every(conflict => Object.hasOwn(choices, conflict.id)), 'Resolve every conflict before exporting.');
  return choices;
}

function resolveUnified(state: UnifiedState, resolutions: MergeResolutions): Uint8Array {
  const choices = readChoices(state.conflicts, resolutions);
  const retainedChoices: MergeResolutions = Object.create(null);
  for (const conflict of state.retainedPlan.conflicts) retainedChoices[conflict.id] = choices[conflict.id]!;
  const retainedBytes = 'kind' in state.retainedPlan
    ? resolveStandaloneDeletionTrial(state.retainedPlan, retainedChoices) : resolveMerge(state.retainedPlan, retainedChoices);
  const retained = readSource(retainedBytes);
  const base = state.sources.base;
  const removed = new Set([...base.entitiesByIdentity.keys()].filter(identity => !retained.entitiesByIdentity.has(identity)));
  const added = [...state.additionUnion.entitiesByIdentity.keys()].filter(identity => !base.entitiesByIdentity.has(identity))
    .map(identity => requireStandaloneStaticRecord(state.additionUnion, identity));
  const records = [...retained.entitiesByIdentity.values()].map(record).concat(added.map(addition => record(addition.entity)));
  const expectedIdentities = [...retained.entitiesByIdentity.keys(), ...added.map(addition => addition.entityId)];
  requireCondition(new Set(expectedIdentities).size === expectedIdentities.length, 'Final object identities are not unique.');
  const registry = registryFor(base, removed, orderedMemberships(added));
  const envelope = state.sources[choices['save-envelope'] ?? 'base'];
  const output = serialize(base, envelope, records, registry, state.metadataRoots);
  const verified = readSource(output);
  requireCondition(containerMetadataEqual(base.parsed, verified.parsed)
    && verified.parsed.entities.length === records.length
    && verified.parsed.entities.every((entity, ordinal) => entity.object.entityId === expectedIdentities[ordinal] && bytesEqual(record(entity), records[ordinal]!))
    && bytesEqual(verified.parsed.collection!.encoded, replaceLengthDelimitedPayload(base.parsed.collection!, concatenateBytes(records)))
    && bytesEqual(verified.registry.encoded, registry)
    && verified.membership.size === base.membership.size - removed.size + added.length,
    'Final structural output failed exact object, registry or container verification.');
  requireCondition(verified.parsed.rootFields.length === base.parsed.rootFields.length && verified.parsed.rootFields.every((field, ordinal) => {
    const original = base.parsed.rootFields[ordinal]!;
    return field.fieldNumber === original.fieldNumber && field.wireType === original.wireType && ([5, 6].includes(field.fieldNumber)
      || bytesEqual(field.encoded, state.metadataRoots.includes(field.fieldNumber) ? envelope.parsed.rootFields[ordinal]!.encoded : original.encoded));
  }), 'Final save-section layout or selected metadata changed.');
  for (const [identity, membership] of base.membership) {
    const actual = verified.membership.get(identity);
    requireCondition(removed.has(identity) ? actual === undefined : actual && actual.group.identity === membership.group.identity
      && bytesEqual(actual.field.encoded, membership.field.encoded), 'An unrelated registry membership changed.');
  }
  for (const addition of added) {
    const actual = requireStandaloneStaticRecord(verified, addition.entityId);
    requireCondition(actual.templateKey === addition.templateKey && actual.membership.group.identity === addition.membership.group.identity
      && bytesEqual(actual.membership.field.encoded, addition.membership.field.encoded), 'An added object profile or membership changed.');
  }
  screen(verified, state.screenedIdentities, { screenedBytes: state.screenedBytes });
  screenProjectValues(verified, state.projectValues);
  return output;
}

/** Desktop candidate entry point. The original transform-only planner remains independently callable. */
export function planDesktopMerge(baseBytes: Uint8Array, localBytes: Uint8Array, incomingBytes: Uint8Array): DesktopMergePlan {
  const parsed = [baseBytes, localBytes, incomingBytes].map(parseGil);
  const baseIdentities = new Set(parsed[0]!.entities.map(entity => entity.object.entityId));
  const structural = parsed.slice(1).some(source => source.entities.length !== baseIdentities.size
    || source.entities.some(entity => !baseIdentities.has(entity.object.entityId)));
  if (!structural) return planMerge(baseBytes, localBytes, incomingBytes);
  try {
    return planUnified(baseBytes, localBytes, incomingBytes);
  } catch (error) {
    const plan = planMerge(baseBytes, localBytes, incomingBytes);
    plan.blockers.push({ id: 'unified-structural-admission', code: 'unified-structural-admission',
      message: error instanceof Error ? error.message : 'The structural changes could not be verified.' });
    plan.status = 'blocked';
    refusedPlans.add(plan);
    return plan;
  }
}

export function resolveDesktopMerge(plan: DesktopMergePlan, resolutions: MergeResolutions): Uint8Array {
  requireCondition(!refusedPlans.has(plan), 'This structural merge was not admitted. Keep the original versions.');
  const state = unifiedStates.get(plan);
  return state ? resolveUnified(state, resolutions) : resolveMerge(plan as MergePlan, resolutions);
}
