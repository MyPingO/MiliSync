import { envelopesEqual, metadataRootFields } from './gil.ts';
import type { ParsedGil } from './gil.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial } from './standalone-addition-trial.ts';
import type { StandaloneAdditionTrialPlan } from './standalone-addition-trial.ts';
import { BinaryFormatError, bytesEqual } from './vendor/binary/wire.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import type { GilChange, GilComparison, MergeIssue, MergePlan, MergeResolutions, MergeSource, StandaloneMergeAddition } from './types.ts';

interface AdditionAttempt {
  plan: MergePlan | null;
  blockers: MergeIssue[];
}

const admittedPlans = new WeakMap<MergePlan, StandaloneAdditionTrialPlan>();

function branchChanges(base: ParsedGil, changed: ParsedGil, additions: readonly StandaloneMergeAddition[], source: 'local' | 'incoming'): GilChange[] {
  const changes: GilChange[] = additions.filter(addition => addition.source === source).map(addition => ({
    id: addition.id, kind: 'addition', entityId: addition.entityId,
    target: { kind: 'entity', entityId: addition.entityId, name: addition.name },
    label: (addition.name?.trim() || 'Object ' + addition.entityId) + ' · added',
    description: 'New static object · ID ' + addition.entityId + ' · Model ' + addition.assetId,
  }));
  if (!envelopesEqual(base, changed)) {
    changes.push({ id: 'save-envelope', kind: 'metadata', label: 'Other save data', rootFields: [...metadataRootFields],
      description: 'Opaque save metadata changed. Choose one complete save envelope.' });
  }
  return changes;
}

/** Only a successful complete standalone trial can admit structural writes into the ordinary workflow. */
export function tryStandaloneAdditionPlan(sources: Record<MergeSource, ParsedGil>): AdditionAttempt | null {
  const ancestorIdentities = new Set(sources.base.entities.map(entity => entity.object.entityId));
  if (![sources.local, sources.incoming].some(source => source.entities.some(entity => !ancestorIdentities.has(entity.object.entityId)))) {
    return null;
  }

  let trial: StandaloneAdditionTrialPlan;
  try {
    trial = planStandaloneAdditionTrial(sources.base.bytes, sources.local.bytes, sources.incoming.bytes);
  } catch (error) {
    if (!(error instanceof SceneFormatError || error instanceof BinaryFormatError || error instanceof RangeError)) throw error;
    return { plan: null, blockers: [{ id: 'standalone:source-validation', code: 'standalone-source-validation', rootFields: [5, 6],
      message: 'The added objects or their registry could not be validated within the standalone profile. The original files are unchanged.' }] };
  }

  if (trial.status === 'blocked' || trial.blockers.length || !trial.additions.length
    || trial.additions.length !== trial.observedAdditions.local + trial.observedAdditions.incoming) {
    const blockers: MergeIssue[] = trial.blockers.map(issue => ({
      ...issue, id: 'standalone:' + issue.id,
      message: (issue.source === 'local' ? 'Your copy: ' : issue.source === 'incoming' ? 'Incoming copy: ' : '') + issue.message,
    }));
    if (!blockers.length) blockers.push({ id: 'standalone:incomplete-plan', code: 'standalone-incomplete-plan',
      message: 'The addition plan did not account for every observed new object.' });
    return { plan: null, blockers };
  }

  const additions: StandaloneMergeAddition[] = structuredClone(trial.additions);
  const plan: MergePlan = {
    base: structuredClone(sources.base.summary), local: structuredClone(sources.local.summary), incoming: structuredClone(sources.incoming.summary),
    localChanges: branchChanges(sources.base, sources.local, additions, 'local'),
    incomingChanges: branchChanges(sources.base, sources.incoming, additions, 'incoming'),
    changes: [], additions, conflicts: structuredClone(trial.conflicts), blockers: [],
    warnings: [
      'This merge combines only new standalone static objects with distinct IDs and verified models already present in the shared starting version.',
      'Existing object and decoration records must remain unchanged in both copies. Mixed structural and transform edits, new models, components, deletion, and ID collisions are not supported.',
      'Every admitted object and registry entry is copied intact. Conservative identity screening can reject byte coincidences and does not establish complete dependency coverage.',
      'Export creates a new GIL. One controlled native import/re-export passed; check each new merged copy in a disposable editor project.',
      ...(trial.conflicts.length ? ['Sections 40 and 46 are opaque. Select one complete source for their values and layout; their contents are not semantically combined.'] : []),
    ],
    status: trial.status,
  };
  admittedPlans.set(plan, trial);
  return { plan, blockers: [] };
}

export function standaloneAdditionComparison(plan: MergePlan, base: ParsedGil, changed: ParsedGil): GilComparison {
  return { base: structuredClone(plan.base), changed: structuredClone(plan.local),
    changes: structuredClone(plan.localChanges), blockers: [], hasChanges: !bytesEqual(base.bytes, changed.bytes) };
}

/** Public plan mutation cannot create a new admission or bypass the trial resolver. */
export function resolveStandaloneAdditionPlan(plan: MergePlan, resolutions: MergeResolutions): Uint8Array | null {
  const trial = admittedPlans.get(plan);
  return trial ? resolveStandaloneAdditionTrial(trial, resolutions) : null;
}
