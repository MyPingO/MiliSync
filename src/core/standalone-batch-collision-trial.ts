import { parseGil, transformProperties, vectorsEqual } from './gil.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource, VerifiedStandaloneAddition } from './standalone-addition-source.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial, standaloneAdditionTrialLimits } from './standalone-addition-trial.ts';
import type { StandaloneAdditionTrialPlan } from './standalone-addition-trial.ts';
import { screenIdentityBatch, rewriteIdentityBatch, batchCollisionScreenLimits } from './standalone-batch-collision-identity.ts';
import type { BatchIdentityRequest, BatchIdentityReplacement } from './standalone-batch-collision-identity.ts';
import { standaloneCollisionIdentityLimits } from './standalone-collision-identity.ts';
import type { IdentityScreenBudget, IdentityValueSpan } from './standalone-collision-identity.ts';
import { firstNativeObjectIdentity, lastNativeObjectIdentity, isNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import { bytesEqual } from './vendor/binary/wire.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { MergeResolutions, MetadataConflict } from './types.ts';

export const standaloneBatchCollisionLimits = Object.freeze({
  additions: standaloneAdditionTrialLimits.additions,
  collisions: batchCollisionScreenLimits.replacements,
  extraAllocationCandidates: standaloneCollisionIdentityLimits.allocationAttempts,
});

export interface StandaloneBatchCollisionMapping {
  originalIdentity: string;
  incomingIdentity: string;
}

export interface StandaloneBatchCollisionPlan {
  kind: 'standalone-batch-collision-trial';
  schemaVersion: 1;
  nativeEditorValidation: 'pending';
  completeDependencyClosure: false;
  localAdditions: number;
  incomingAdditions: number;
  mappings: StandaloneBatchCollisionMapping[];
  conflicts: MetadataConflict[];
  status: 'ready' | 'conflicts';
  screenedBytes: number;
  warnings: string[];
}

interface BatchState {
  strictPlan: StandaloneAdditionTrialPlan;
  mappings: StandaloneBatchCollisionMapping[];
  screenedBytes: number;
}

const batchStates = new WeakMap<StandaloneBatchCollisionPlan, BatchState>();

function identitySpans(source: StandaloneAdditionSource, addition: VerifiedStandaloneAddition): IdentityValueSpan[] {
  const bytes = source.parsed.bytes;
  return [addition.identityField, addition.membership.identityField].map(field => {
    const start = field.value.byteOffset - bytes.byteOffset;
    const end = start + field.value.length;
    if (field.value.buffer !== bytes.buffer || start < 20 || end > bytes.length - 4) {
      throw new SceneFormatError('A batch identity field does not belong to its owned source.');
    }
    return { start, end };
  });
}

function requireBranch(base: StandaloneAdditionSource, branch: StandaloneAdditionSource): VerifiedStandaloneAddition[] {
  const plan = planStandaloneAdditionTrial(base.parsed.bytes, branch.parsed.bytes, base.parsed.bytes);
  if (plan.status === 'blocked' || plan.blockers.length || plan.observedAdditions.local === 0
    || plan.observedAdditions.incoming !== 0 || plan.additions.length !== plan.observedAdditions.local
    || plan.additions.some(addition => addition.source !== 'local')) {
    throw new SceneFormatError('Each batch branch must independently pass the complete strict addition trial.');
  }
  const resolutions: MergeResolutions = plan.conflicts.length ? { 'save-envelope': 'local' } : {};
  if (!bytesEqual(resolveStandaloneAdditionTrial(plan, resolutions), branch.parsed.bytes)) {
    throw new SceneFormatError('An independently verified batch branch does not reproduce its exact source bytes.');
  }
  return plan.additions.map(addition => requireStandaloneStaticRecord(branch, addition.entityId));
}

function hasDistinctObjectValues(local: VerifiedStandaloneAddition, incoming: VerifiedStandaloneAddition): boolean {
  const localObject = local.entity.object;
  const incomingObject = incoming.entity.object;
  return localObject.assetId !== incomingObject.assetId || localObject.name !== incomingObject.name
    || transformProperties.some(property => !vectorsEqual(localObject.transform![property], incomingObject.transform![property]));
}

function allocationCandidates(sources: readonly StandaloneAdditionSource[], collisionCount: number): string[] {
  let candidate = firstNativeObjectIdentity;
  for (const source of sources) {
    for (const identities of [source.entitiesByIdentity.keys(), source.membership.keys()]) {
      for (const identity of identities) {
        const value = BigInt(identity);
        if (isNativeObjectIdentity(value) && value >= candidate) candidate = value + 1n;
      }
    }
  }
  const candidates: string[] = [];
  const limit = collisionCount + standaloneBatchCollisionLimits.extraAllocationCandidates;
  while (candidates.length < limit && candidate <= lastNativeObjectIdentity) candidates.push((candidate++).toString());
  if (candidates.length < collisionCount) throw new SceneFormatError('The native object namespace has too few fresh identities for this batch.');
  return candidates;
}

/** Standalone developer trial; no ordinary merge admission or mixed structural/transform support. */
export function planStandaloneBatchCollisionTrial(baseBytes: Uint8Array, localBytes: Uint8Array,
  incomingBytes: Uint8Array): StandaloneBatchCollisionPlan {
  const base = locateStandaloneAdditionSource(parseGil(baseBytes));
  const local = locateStandaloneAdditionSource(parseGil(localBytes));
  const incoming = locateStandaloneAdditionSource(parseGil(incomingBytes));
  const observed = [local, incoming].map(source => [...source.entitiesByIdentity.keys()].filter(identity => !base.entitiesByIdentity.has(identity)).length);
  if (!observed[0] || !observed[1] || observed[0]! + observed[1]! > standaloneBatchCollisionLimits.additions) {
    throw new SceneFormatError('Both branches must add objects within the combined strict addition limit.');
  }
  const localAdditions = requireBranch(base, local);
  const incomingAdditions = requireBranch(base, incoming);
  const localByIdentity = new Map(localAdditions.map(addition => [addition.entityId, addition]));
  const collisions = incomingAdditions.filter(addition => localByIdentity.has(addition.entityId));
  if (!collisions.length || collisions.length > standaloneBatchCollisionLimits.collisions) {
    throw new SceneFormatError('The batch trial requires a bounded nonempty set of competing identities.');
  }
  for (const addition of collisions) {
    if (!hasDistinctObjectValues(localByIdentity.get(addition.entityId)!, addition)) {
      throw new SceneFormatError('Matching concurrent additions have ambiguous provenance; no batch is remapped.');
    }
  }
  const budget: IdentityScreenBudget = { screenedBytes: 0 };
  const candidates = allocationCandidates([base, local, incoming], collisions.length);
  const candidateRequests = candidates.map(identity => ({ identity, spans: [] }));
  const unsafeCandidates = new Set<string>();
  for (const source of [base, local, incoming]) {
    const requests: BatchIdentityRequest[] = collisions.map(addition => ({ identity: addition.entityId,
      spans: source === base ? [] : identitySpans(source, source === local ? localByIdentity.get(addition.entityId)! : addition) }));
    const unsafe = screenIdentityBatch(source.parsed.bytes, [...requests, ...candidateRequests], budget);
    if (collisions.some(addition => unsafe.has(addition.entityId))) {
      throw new SceneFormatError('A competing identity may be referenced outside its verified fields; the complete batch is blocked.');
    }
    for (const candidate of candidates) if (unsafe.has(candidate)) unsafeCandidates.add(candidate);
  }
  const fresh = candidates.filter(identity => !unsafeCandidates.has(identity));
  if (fresh.length < collisions.length) throw new SceneFormatError('Too few fresh identities survived the bounded allocation screen.');
  const replacements: BatchIdentityReplacement[] = collisions.map((addition, ordinal) => ({ originalIdentity: addition.entityId,
    replacementIdentity: fresh[ordinal]!, spans: identitySpans(incoming, addition) }));
  const rewritten = rewriteIdentityBatch(incoming.parsed.bytes, replacements, budget);
  const mapping = new Map(replacements.map(replacement => [replacement.originalIdentity, replacement.replacementIdentity]));
  const strictPlan = planStandaloneAdditionTrial(base.parsed.bytes, local.parsed.bytes, rewritten);
  const expected = [...localAdditions.map(addition => ({ source: 'local', identity: addition.entityId })),
    ...incomingAdditions.map(addition => ({ source: 'incoming', identity: mapping.get(addition.entityId) ?? addition.entityId }))];
  if (strictPlan.status === 'blocked' || strictPlan.blockers.length || strictPlan.additions.length !== expected.length
    || strictPlan.observedAdditions.local !== localAdditions.length || strictPlan.observedAdditions.incoming !== incomingAdditions.length
    || strictPlan.additions.some((addition, ordinal) => addition.source !== expected[ordinal]!.source || addition.entityId !== expected[ordinal]!.identity)) {
    throw new SceneFormatError('The remapped sources did not pass the complete ordered disjoint-addition trial.');
  }
  const mappings = replacements.map(replacement => ({ originalIdentity: replacement.originalIdentity, incomingIdentity: replacement.replacementIdentity }));
  const plan: StandaloneBatchCollisionPlan = {
    kind: 'standalone-batch-collision-trial', schemaVersion: 1, nativeEditorValidation: 'pending', completeDependencyClosure: false,
    localAdditions: localAdditions.length, incomingAdditions: incomingAdditions.length, mappings: structuredClone(mappings),
    conflicts: structuredClone(strictPlan.conflicts), status: strictPlan.status, screenedBytes: budget.screenedBytes,
    warnings: [
      'This trial retains all local identities and remaps only distinct colliding incoming supported static records and their memberships.',
      'Noncolliding additions remain exact. Existing objects, other components and registry group data must remain unchanged.',
      'Batched raw identity screening is conservative, not complete dependency coverage. All original strict addition limits still apply.',
      'Native validation of new multi-addition outputs is pending. The ordinary desktop merge rules are unchanged.',
    ],
  };
  batchStates.set(plan, { strictPlan, mappings, screenedBytes: budget.screenedBytes });
  return plan;
}

/** Resolve the whole strict union, then screen each old and replacement ID in the actual final output. */
export function resolveStandaloneBatchCollisionTrial(plan: StandaloneBatchCollisionPlan, resolutions: MergeResolutions): Uint8Array {
  const state = batchStates.get(plan);
  if (!state) throw new TypeError('This batch collision plan is unavailable. Compare the original files again.');
  const output = resolveStandaloneAdditionTrial(state.strictPlan, resolutions);
  const source = locateStandaloneAdditionSource(parseGil(output));
  const requests: BatchIdentityRequest[] = state.mappings.flatMap(mapping => [mapping.originalIdentity, mapping.incomingIdentity].map(identity => ({
    identity, spans: identitySpans(source, requireStandaloneStaticRecord(source, identity)),
  })));
  if (screenIdentityBatch(source.parsed.bytes, requests, { screenedBytes: state.screenedBytes }).size) {
    throw new SceneFormatError('The final batch collision union contains an unapproved identity occurrence.');
  }
  return output;
}
