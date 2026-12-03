import { parseGil, maximumGilBytes } from './gil.ts';
import { planMerge, resolveMerge } from './merge.ts';
import { containerMetadataEqual } from './decoration-merge.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource } from './standalone-addition-source.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial, standaloneAdditionTrialLimits } from './standalone-addition-trial.ts';
import type { StandaloneAdditionTrialPlan } from './standalone-addition-trial.ts';
import { planStandaloneBatchCollisionTrial, resolveStandaloneBatchCollisionTrial } from './standalone-batch-collision-trial.ts';
import type { StandaloneBatchCollisionPlan, StandaloneBatchCollisionMapping } from './standalone-batch-collision-trial.ts';
import { screenIdentityBatch } from './standalone-batch-collision-identity.ts';
import type { BatchIdentityRequest } from './standalone-batch-collision-identity.ts';
import type { IdentityScreenBudget } from './standalone-collision-identity.ts';
import { bytesEqual, concatenateBytes, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { writeContainer } from './vendor/binary/container.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { MergeChange, MergeConflict, MergePlan, MergeResolutions, MergeSource } from './types.ts';

export const mixedStandaloneTrialLimits = Object.freeze({
  combinedSourceBytes: maximumGilBytes,
  additions: standaloneAdditionTrialLimits.additions,
});

export interface MixedStandaloneTrialPlan {
  kind: 'mixed-standalone-trial';
  schemaVersion: 1;
  nativeEditorValidation: 'pending';
  completeDependencyClosure: false;
  localAdditions: number;
  incomingAdditions: number;
  mappings: StandaloneBatchCollisionMapping[];
  changes: MergeChange[];
  conflicts: MergeConflict[];
  status: 'ready' | 'conflicts';
  screenedBytes: number;
  warnings: string[];
}

type AdditionPlan = StandaloneAdditionTrialPlan | StandaloneBatchCollisionPlan;

interface MixedState {
  ancestor: StandaloneAdditionSource;
  additionPlan: AdditionPlan;
  transformPlan: MergePlan;
  conflicts: MergeConflict[];
  outputIdentities: string[];
  screenedBytes: number;
}

const mixedStates = new WeakMap<MixedStandaloneTrialPlan, MixedState>();
const mergeSources: readonly MergeSource[] = ['base', 'local', 'incoming'];

function record(entity: LocatedObject): WireField {
  return entity.path.at(-1)!.field;
}

function readSource(bytes: Uint8Array): StandaloneAdditionSource {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function serializeCollection(envelope: StandaloneAdditionSource, ancestor: StandaloneAdditionSource,
  records: readonly Uint8Array[], registry: Uint8Array): Uint8Array {
  const collection = replaceLengthDelimitedPayload(ancestor.parsed.collection!, concatenateBytes(records));
  const payload = concatenateBytes(envelope.parsed.rootFields.map(field => field.fieldNumber === 5 ? collection
    : field.fieldNumber === 6 ? registry : field.encoded));
  if (payload.length + 24 > maximumGilBytes) throw new RangeError('Mixed trial output exceeds the GIL size limit.');
  return writeContainer(envelope.parsed.container, payload);
}

function requireSameIdentities(expected: readonly string[], actual: readonly string[], context: string): void {
  if (expected.length !== actual.length || expected.some((identity, ordinal) => identity !== actual[ordinal])) {
    throw new SceneFormatError(context + ': entity identity order or count changed.');
  }
}

/** Recombine only validated projections, using ancestor collection framing and the selected addition envelope. */
function combine(ancestor: StandaloneAdditionSource, additions: StandaloneAdditionSource,
  transforms: StandaloneAdditionSource): Uint8Array {
  const retainedIdentities = [...ancestor.entitiesByIdentity.keys()];
  requireSameIdentities(retainedIdentities, [...transforms.entitiesByIdentity.keys()], 'Mixed transform projection');
  requireSameIdentities(retainedIdentities, [...additions.entitiesByIdentity.keys()].filter(identity => ancestor.entitiesByIdentity.has(identity)),
    'Mixed addition projection');
  if (!bytesEqual(transforms.registry.encoded, ancestor.registry.encoded)
    || !containerMetadataEqual(additions.parsed, transforms.parsed)
    || additions.parsed.rootFields.length !== transforms.parsed.rootFields.length
    || additions.parsed.rootFields.some((field, ordinal) => {
      const other = transforms.parsed.rootFields[ordinal]!;
      return field.fieldNumber !== other.fieldNumber || field.wireType !== other.wireType
        || (field.fieldNumber !== 5 && field.fieldNumber !== 6 && !bytesEqual(field.encoded, other.encoded));
    })) {
    throw new SceneFormatError('Mixed projections disagree on their complete save envelope or non-entity data.');
  }
  const selectedRecords = additions.parsed.entities.map(entity => record(transforms.entitiesByIdentity.get(entity.object.entityId) ?? entity).encoded);
  const bytes = serializeCollection(additions, ancestor, selectedRecords, additions.registry.encoded);
  const output = readSource(bytes);
  requireSameIdentities([...additions.entitiesByIdentity.keys()], [...output.entitiesByIdentity.keys()], 'Mixed output');
  if (!containerMetadataEqual(additions.parsed, output.parsed)
    || !bytesEqual(output.registry.encoded, additions.registry.encoded)
    || output.parsed.rootFields.length !== additions.parsed.rootFields.length
    || additions.parsed.rootFields.some((field, ordinal) => {
      const actual = output.parsed.rootFields[ordinal]!;
      return field.fieldNumber !== actual.fieldNumber || field.wireType !== actual.wireType
        || (field.fieldNumber !== 5 && !bytesEqual(field.encoded, actual.encoded));
    })
    || !bytesEqual(output.parsed.collection!.encoded,
      replaceLengthDelimitedPayload(ancestor.parsed.collection!, concatenateBytes(selectedRecords)))
    || output.parsed.entities.some((entity, ordinal) => !bytesEqual(record(entity).encoded, selectedRecords[ordinal]!))) {
    throw new SceneFormatError('Mixed output verification failed: record, registry, framing or envelope bytes changed.');
  }
  return bytes;
}

function projectBranch(ancestor: StandaloneAdditionSource, branch: StandaloneAdditionSource) {
  const retained = branch.parsed.entities.filter(entity => ancestor.entitiesByIdentity.has(entity.object.entityId));
  requireSameIdentities([...ancestor.entitiesByIdentity.keys()], retained.map(entity => entity.object.entityId), 'Mixed source');
  const additions = readSource(serializeCollection(branch, ancestor, branch.parsed.entities.map(entity =>
    record(ancestor.entitiesByIdentity.get(entity.object.entityId) ?? entity).encoded), branch.registry.encoded));
  const transforms = readSource(serializeCollection(branch, ancestor, retained.map(entity => record(entity).encoded), ancestor.registry.encoded));
  if (!bytesEqual(combine(ancestor, additions, transforms), branch.parsed.bytes)) {
    throw new SceneFormatError('The mixed source cannot be reconstructed exactly from its two projections.');
  }
  return { additions, transforms };
}

function requireCleanTransformPlan(plan: MergePlan): void {
  if (plan.status === 'blocked' || plan.blockers.length || plan.changes.some(change => change.decorationId !== undefined)
    || plan.conflicts.some(conflict => conflict.kind === 'decoration-transform')) {
    throw new SceneFormatError('The existing-object projection contains unsupported edits; no mixed output is admitted.');
  }
}

function verifyTransformBranch(ancestor: StandaloneAdditionSource, transforms: StandaloneAdditionSource): void {
  const plan = planMerge(ancestor.parsed.bytes, transforms.parsed.bytes, ancestor.parsed.bytes);
  requireCleanTransformPlan(plan);
  const choices: MergeResolutions = plan.conflicts.length ? { 'save-envelope': 'local' } : {};
  if (plan.conflicts.some(conflict => conflict.kind !== 'metadata')
    || !bytesEqual(resolveMerge(plan, choices), transforms.parsed.bytes)) {
    throw new SceneFormatError('The existing-object projection does not reproduce its exact branch bytes.');
  }
}

function requireIdentityScreen(source: StandaloneAdditionSource, identities: readonly string[], budget: IdentityScreenBudget): void {
  const bytes = source.parsed.bytes;
  const requests: BatchIdentityRequest[] = identities.map(identity => {
    if (!source.entitiesByIdentity.has(identity)) return { identity, spans: [] };
    const addition = requireStandaloneStaticRecord(source, identity);
    const spans = [addition.identityField, addition.membership.identityField].map(field => {
      const start = field.value.byteOffset - bytes.byteOffset;
      const end = start + field.value.length;
      if (field.value.buffer !== bytes.buffer || start < 20 || end > bytes.length - 4) {
        throw new SceneFormatError('An approved mixed identity span does not belong to its owned source.');
      }
      return { start, end };
    });
    return { identity, spans };
  });
  if (screenIdentityBatch(bytes, requests, budget).size) {
    throw new SceneFormatError('A new or remapped identity occurs outside its approved fields in the complete mixed source or output.');
  }
}

/** Isolated mixed developer trial. No ordinary merge admission changes. */
export function planMixedStandaloneTrial(baseBytes: Uint8Array, localBytes: Uint8Array,
  incomingBytes: Uint8Array): MixedStandaloneTrialPlan {
  const inputs = [baseBytes, localBytes, incomingBytes];
  if (inputs.some(bytes => !(bytes instanceof Uint8Array))
    || inputs.reduce((total, bytes) => total + bytes.length, 0) > mixedStandaloneTrialLimits.combinedSourceBytes) {
    throw new RangeError('Mixed trial requires byte inputs totaling at most 64 MiB.');
  }
  const ancestor = readSource(baseBytes);
  const local = readSource(localBytes);
  const incoming = readSource(incomingBytes);
  const localIdentities = [...local.entitiesByIdentity.keys()].filter(identity => !ancestor.entitiesByIdentity.has(identity));
  const incomingIdentities = [...incoming.entitiesByIdentity.keys()].filter(identity => !ancestor.entitiesByIdentity.has(identity));
  const additionCount = localIdentities.length + incomingIdentities.length;
  if (!additionCount || additionCount > mixedStandaloneTrialLimits.additions) {
    throw new SceneFormatError('Mixed trial requires at least one addition within the strict combined addition limit.');
  }

  const localView = projectBranch(ancestor, local);
  const incomingView = projectBranch(ancestor, incoming);
  const localNew = new Set(localIdentities);
  const hasCollisions = incomingIdentities.some(identity => localNew.has(identity));
  const additionPlan: AdditionPlan = hasCollisions
    ? planStandaloneBatchCollisionTrial(ancestor.parsed.bytes, localView.additions.parsed.bytes, incomingView.additions.parsed.bytes)
    : planStandaloneAdditionTrial(ancestor.parsed.bytes, localView.additions.parsed.bytes, incomingView.additions.parsed.bytes);
  if (additionPlan.status === 'blocked'
    || (additionPlan.kind === 'standalone-addition-trial' && (additionPlan.blockers.length
      || additionPlan.additions.length !== additionCount))) {
    throw new SceneFormatError('The addition projection contains unsupported structural changes.');
  }

  verifyTransformBranch(ancestor, localView.transforms);
  verifyTransformBranch(ancestor, incomingView.transforms);
  const transformPlan = planMerge(ancestor.parsed.bytes, localView.transforms.parsed.bytes, incomingView.transforms.parsed.bytes);
  requireCleanTransformPlan(transformPlan);
  if (!transformPlan.changes.length) throw new SceneFormatError('Mixed trial requires at least one supported existing-object transform edit.');
  const transformEnvelope = transformPlan.conflicts.filter(conflict => conflict.kind === 'metadata');
  if (transformEnvelope.length !== additionPlan.conflicts.length
    || additionPlan.conflicts.some(conflict => conflict.id !== 'save-envelope')) {
    throw new SceneFormatError('The addition and transform planners disagree on the save-envelope choice.');
  }

  const mappings = additionPlan.kind === 'standalone-batch-collision-trial' ? additionPlan.mappings : [];
  const remapped = new Map(mappings.map(mapping => [mapping.originalIdentity, mapping.incomingIdentity]));
  const outputIdentities = [...localIdentities, ...incomingIdentities.map(identity => remapped.get(identity) ?? identity)];
  if (new Set(outputIdentities).size !== outputIdentities.length) throw new SceneFormatError('Mixed output identities are not unique.');
  const allScreened = [...new Set([...localIdentities, ...incomingIdentities, ...outputIdentities])];
  const budget: IdentityScreenBudget = { screenedBytes: 0 };
  for (const source of [ancestor, local, incoming]) requireIdentityScreen(source, allScreened, budget);

  const conflicts = structuredClone(transformPlan.conflicts);
  const plan: MixedStandaloneTrialPlan = {
    kind: 'mixed-standalone-trial', schemaVersion: 1, nativeEditorValidation: 'pending', completeDependencyClosure: false,
    localAdditions: localIdentities.length, incomingAdditions: incomingIdentities.length,
    mappings: structuredClone(mappings), changes: structuredClone(transformPlan.changes), conflicts: structuredClone(conflicts),
    status: conflicts.length ? 'conflicts' : 'ready', screenedBytes: budget.screenedBytes,
    warnings: [
      'Only verified standalone static additions and supported existing-object transforms may be combined.',
      'Each original branch must be reconstructed byte-for-byte from the two validated projections.',
      'Collision replacements and noncolliding identities are screened in the complete original inputs and final output, not just the projections.',
      'All original strict limits apply. Reference screening is conservative and does not establish complete dependency closure.',
      'This developer trial has not passed native-editor acceptance and is not enabled in ordinary desktop export.',
    ],
  };
  mixedStates.set(plan, { ancestor, additionPlan, transformPlan, conflicts, outputIdentities, screenedBytes: budget.screenedBytes });
  return plan;
}

function requireChoices(conflicts: readonly MergeConflict[], resolutions: MergeResolutions): MergeResolutions {
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(resolutions))) {
    throw new TypeError('Mixed trial choices must be a plain object of explicit source selections.');
  }
  const choices: MergeResolutions = Object.create(null);
  const conflictIds = new Set(conflicts.map(conflict => conflict.id));
  for (const key of Reflect.ownKeys(resolutions)) {
    if (typeof key !== 'string' || !conflictIds.has(key)) throw new TypeError('Unknown mixed trial choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key)!;
    if (descriptor.get || descriptor.set || !mergeSources.includes(descriptor.value)) throw new TypeError('Choose an explicit source for each mixed conflict.');
    choices[key] = descriptor.value;
  }
  for (const conflict of conflicts) if (!Object.hasOwn(choices, conflict.id)) {
    throw new SceneFormatError('Resolve every mixed trial conflict before exporting.');
  }
  return choices;
}

export function resolveMixedStandaloneTrial(plan: MixedStandaloneTrialPlan, resolutions: MergeResolutions): Uint8Array {
  const state = mixedStates.get(plan);
  if (!state) throw new TypeError('This mixed trial plan is unavailable. Compare the original files again.');
  const choices = requireChoices(state.conflicts, resolutions);
  const additionChoices: MergeResolutions = state.additionPlan.conflicts.length ? { 'save-envelope': choices['save-envelope']! } : {};
  const additionBytes = state.additionPlan.kind === 'standalone-batch-collision-trial'
    ? resolveStandaloneBatchCollisionTrial(state.additionPlan, additionChoices)
    : resolveStandaloneAdditionTrial(state.additionPlan, additionChoices);
  const additions = readSource(additionBytes);
  const transforms = readSource(resolveMerge(state.transformPlan, choices));
  const output = combine(state.ancestor, additions, transforms);
  const verified = readSource(output);
  requireSameIdentities([...state.ancestor.entitiesByIdentity.keys(), ...state.outputIdentities],
    [...verified.entitiesByIdentity.keys()], 'Mixed final union');
  requireIdentityScreen(verified, state.outputIdentities, { screenedBytes: state.screenedBytes });
  return output;
}
