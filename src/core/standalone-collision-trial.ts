import { parseGil, vectorsEqual, transformProperties } from './gil.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource, VerifiedStandaloneAddition } from './standalone-addition-source.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial } from './standalone-addition-trial.ts';
import type { StandaloneAdditionTrialPlan } from './standalone-addition-trial.ts';
import { hasUnapprovedIdentityOccurrence, rewriteIsolatedIdentityValues, standaloneCollisionIdentityLimits } from './standalone-collision-identity.ts';
import type { IdentityScreenBudget, IdentityValueSpan } from './standalone-collision-identity.ts';
import { firstNativeObjectIdentity, lastNativeObjectIdentity, isNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import { bytesEqual } from './vendor/binary/wire.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { MergeResolutions, MetadataConflict } from './types.ts';

export interface StandaloneCollisionTrialPlan {
  kind: 'standalone-collision-trial';
  schemaVersion: 1;
  nativeEditorValidation: 'pending';
  completeDependencyClosure: false;
  originalIdentity: string;
  localIdentity: string;
  incomingIdentity: string;
  conflicts: MetadataConflict[];
  status: 'ready' | 'conflicts';
  screenedBytes: number;
  warnings: string[];
}

interface CollisionState {
  strictPlan: StandaloneAdditionTrialPlan;
  originalIdentity: string;
  incomingIdentity: string;
  screenedBytes: number;
}

const collisionStates = new WeakMap<StandaloneCollisionTrialPlan, CollisionState>();

function identitySpans(source: StandaloneAdditionSource, addition: VerifiedStandaloneAddition): IdentityValueSpan[] {
  const bytes = source.parsed.bytes;
  return [addition.identityField, addition.membership.identityField].map(field => {
    const start = field.value.byteOffset - bytes.byteOffset;
    const end = start + field.value.length;
    if (field.value.buffer !== bytes.buffer || start < 20 || end > bytes.length - 4) {
      throw new SceneFormatError('A collision identity field does not belong to its owned source.');
    }
    return { start, end };
  });
}

function requireSingleBranch(base: StandaloneAdditionSource, branch: StandaloneAdditionSource): VerifiedStandaloneAddition {
  const plan = planStandaloneAdditionTrial(base.parsed.bytes, branch.parsed.bytes, base.parsed.bytes);
  if (plan.status === 'blocked' || plan.blockers.length || plan.observedAdditions.local !== 1
    || plan.observedAdditions.incoming !== 0 || plan.additions.length !== 1) {
    throw new SceneFormatError('Each collision branch must independently pass the complete strict single-addition trial.');
  }
  const resolutions: MergeResolutions = plan.conflicts.length ? { 'save-envelope': 'local' } : {};
  if (!bytesEqual(resolveStandaloneAdditionTrial(plan, resolutions), branch.parsed.bytes)) {
    throw new SceneFormatError('The independently verified branch does not reproduce its exact source bytes.');
  }
  return requireStandaloneStaticRecord(branch, plan.additions[0]!.entityId);
}

function hasDistinctObjectValues(local: VerifiedStandaloneAddition, incoming: VerifiedStandaloneAddition): boolean {
  const localObject = local.entity.object;
  const incomingObject = incoming.entity.object;
  return localObject.assetId !== incomingObject.assetId || localObject.name !== incomingObject.name
    || transformProperties.some(property => !vectorsEqual(localObject.transform![property], incomingObject.transform![property]));
}

function allocateIdentity(sources: readonly StandaloneAdditionSource[], budget: IdentityScreenBudget): string {
  let candidate = firstNativeObjectIdentity;
  for (const source of sources) {
    for (const identity of [...source.entitiesByIdentity.keys(), ...source.membership.keys()]) {
      const value = BigInt(identity);
      if (isNativeObjectIdentity(value) && value >= candidate) candidate = value + 1n;
    }
  }
  for (let attempt = 0; attempt < standaloneCollisionIdentityLimits.allocationAttempts && candidate <= lastNativeObjectIdentity; attempt++, candidate++) {
    const identity = candidate.toString();
    if (sources.every(source => !hasUnapprovedIdentityOccurrence(source.parsed.bytes, identity, [], budget))) return identity;
  }
  throw new SceneFormatError('No fresh placed-object identity was found within the bounded collision search.');
}

/**
 * Isolated developer trial: exactly one distinct supported static addition in each branch,
 * with the same newly observed ID. Ordinary structural admission remains unchanged.
 */
export function planStandaloneCollisionTrial(baseBytes: Uint8Array, localBytes: Uint8Array,
  incomingBytes: Uint8Array): StandaloneCollisionTrialPlan {
  const base = locateStandaloneAdditionSource(parseGil(baseBytes));
  const local = locateStandaloneAdditionSource(parseGil(localBytes));
  const incoming = locateStandaloneAdditionSource(parseGil(incomingBytes));
  const localAddition = requireSingleBranch(base, local);
  const incomingAddition = requireSingleBranch(base, incoming);
  const originalIdentity = localAddition.entityId;
  if (incomingAddition.entityId !== originalIdentity || !hasDistinctObjectValues(localAddition, incomingAddition)) {
    throw new SceneFormatError('The collision trial requires different object values under one newly observed identity. Matching or disjoint additions are not remapped.');
  }
  const budget: IdentityScreenBudget = { screenedBytes: 0 };
  if (hasUnapprovedIdentityOccurrence(base.parsed.bytes, originalIdentity, [], budget)
    || hasUnapprovedIdentityOccurrence(local.parsed.bytes, originalIdentity, identitySpans(local, localAddition), budget)
    || hasUnapprovedIdentityOccurrence(incoming.parsed.bytes, originalIdentity, identitySpans(incoming, incomingAddition), budget)) {
    throw new SceneFormatError('The competing identity may be referenced outside its two verified fields; remapping is blocked.');
  }
  const incomingIdentity = allocateIdentity([base, local, incoming], budget);
  const rewrittenIncoming = rewriteIsolatedIdentityValues(incoming.parsed.bytes, originalIdentity, incomingIdentity,
    identitySpans(incoming, incomingAddition), budget);
  const strictPlan = planStandaloneAdditionTrial(base.parsed.bytes, local.parsed.bytes, rewrittenIncoming);
  if (strictPlan.status === 'blocked' || strictPlan.blockers.length || strictPlan.additions.length !== 2
    || strictPlan.observedAdditions.local !== 1 || strictPlan.observedAdditions.incoming !== 1
    || !strictPlan.additions.some(addition => addition.source === 'local' && addition.entityId === originalIdentity)
    || !strictPlan.additions.some(addition => addition.source === 'incoming' && addition.entityId === incomingIdentity)) {
    throw new SceneFormatError('The rewritten inputs did not pass the complete disjoint-addition trial.');
  }
  const plan: StandaloneCollisionTrialPlan = {
    kind: 'standalone-collision-trial', schemaVersion: 1, nativeEditorValidation: 'pending', completeDependencyClosure: false,
    originalIdentity, localIdentity: originalIdentity, incomingIdentity, conflicts: structuredClone(strictPlan.conflicts),
    status: strictPlan.status, screenedBytes: budget.screenedBytes,
    warnings: [
      'This developer trial retains the local ID and changes only the incoming record identity and its verified registry identity.',
      'Only independently verified single supported static additions with different object values are admitted. General identity remapping, mixed edits and dependency rewriting remain unsupported.',
      'Varint, padded-varint, fixed-width and decimal byte screening can refuse harmless coincidences and does not prove complete reference coverage.',
      'The resulting GIL must be validated against retained native evidence. This trial does not enable ordinary desktop structural exports.',
    ],
  };
  collisionStates.set(plan, { strictPlan, originalIdentity, incomingIdentity, screenedBytes: budget.screenedBytes });
  return plan;
}

/** Verifies the final strict union and both identities before returning a fresh output buffer. */
export function resolveStandaloneCollisionTrial(plan: StandaloneCollisionTrialPlan, resolutions: MergeResolutions): Uint8Array {
  const state = collisionStates.get(plan);
  if (!state) throw new TypeError('This collision trial plan is unavailable. Compare the original files again.');
  const output = resolveStandaloneAdditionTrial(state.strictPlan, resolutions);
  const source = locateStandaloneAdditionSource(parseGil(output));
  const local = requireStandaloneStaticRecord(source, state.originalIdentity);
  const incoming = requireStandaloneStaticRecord(source, state.incomingIdentity);
  const budget: IdentityScreenBudget = { screenedBytes: state.screenedBytes };
  if (hasUnapprovedIdentityOccurrence(source.parsed.bytes, state.originalIdentity, identitySpans(source, local), budget)
    || hasUnapprovedIdentityOccurrence(source.parsed.bytes, state.incomingIdentity, identitySpans(source, incoming), budget)) {
    throw new SceneFormatError('The final collision union contains an unapproved identity occurrence.');
  }
  return output;
}
