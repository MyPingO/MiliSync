import { prepareControlledProjectInputs } from './controlled-project-inputs.ts';
import type { ControlledProjectInputs } from './controlled-project-inputs.ts';
import { planProjectMerge, resolveProjectMerge } from './project-merge.ts';
import { planGameplayValueEdits, splitGameplayValueResolutions } from './gameplay-value-plan.ts';
import type { GameplayValuePlan } from './gameplay-value-plan.ts';
import { applyGameplayValueEdits } from './gameplay-values.ts';
import type { MergeResolutions } from './types.ts';
import type { ProjectMergePlan } from './project-merge.ts';

interface ControlledGameplayState { ordinaryPlan: ProjectMergePlan; gameplayPlan: GameplayValuePlan }
const gameplayStates = new WeakMap<ProjectMergePlan, ControlledGameplayState>();

export function planControlledProjectMerge(inputs: ControlledProjectInputs): ProjectMergePlan {
  const prepared = prepareControlledProjectInputs(inputs);
  const plan = planProjectMerge(prepared.baseline, prepared.local, prepared.incoming);
  if (plan.status !== 'blocked') {
    // The controlled mode must not fall back to broader project-copy retention.
    if (plan.projectPreservation || (plan.structuralOperations?.length ?? 0) !== 0
      || plan.changes.some(change => change.entityId === undefined || change.decorationId !== undefined)
      || plan.conflicts.some(conflict => conflict.kind !== 'transform')) {
      throw new Error('The projected edits require an unsupported merge strategy. No output can be exported.');
    }
    const expected = new Map<string, 'local' | 'incoming' | 'both'>();
    for (const edit of prepared.localScriptEdits) expected.set(edit.identity, 'local');
    for (const edit of prepared.incomingScriptEdits) {
      expected.set(edit.identity, expected.has(edit.identity) ? 'both' : 'incoming');
    }
    const actual = plan.luaSourceEdits ?? [];
    if (actual.length !== expected.size || new Set(actual.map(edit => edit.identity)).size !== expected.size
      || actual.some(edit => expected.get(edit.identity) !== edit.source)) {
      throw new Error('The merge planner did not account for every independently verified Lua edit.');
    }
  }
  plan.controlledProject = prepared.summary;
  plan.warnings.push(
    'Both edited copies were compared with their own untouched native import snapshots. Save metadata, generated identifiers and unrelated data follow the shared starting version.',
    'This mode combines existing-object transforms, simple existing Lua sources, supported primitive graph values and complete linked custom-variable groups. Structural, reference and interface edits remain unsupported.',
    'Reference closure and Lua behavior are not fully understood. Import and test the merged GIL in Miliastra before using it.',
  );
  if (plan.status === 'blocked' || (!prepared.localGameplayEdits.length && !prepared.incomingGameplayEdits.length)) return plan;
  const gameplayPlan = planGameplayValueEdits(prepared.localGameplayEdits, prepared.incomingGameplayEdits);
  const extended: ProjectMergePlan = { ...structuredClone(plan), gameplayValueEdits: structuredClone(gameplayPlan.reviews),
    status: plan.conflicts.length || gameplayPlan.reviews.some(review => review.source === 'conflict') ? 'conflicts' : 'ready' };
  extended.warnings.push('Gameplay value changes preserve their exact native encodings. Linked custom-variable changes are applied to all three corroborated records together. Primitive profiles beyond the native numeric trial are experimental.');
  gameplayStates.set(extended, { ordinaryPlan: plan, gameplayPlan });
  return extended;
}

export function resolveControlledProjectMerge(plan: ProjectMergePlan, resolutions: MergeResolutions): Uint8Array {
  const state = gameplayStates.get(plan);
  if (!state) return resolveProjectMerge(plan, resolutions);
  const { ordinary, selected } = splitGameplayValueResolutions(state.gameplayPlan, resolutions);
  return applyGameplayValueEdits(resolveProjectMerge(state.ordinaryPlan, ordinary), selected);
}
