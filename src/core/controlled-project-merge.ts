import { prepareControlledProjectInputs } from './controlled-project-inputs.ts';
import type { ControlledProjectInputs } from './controlled-project-inputs.ts';
import { planProjectMerge, resolveProjectMerge } from './project-merge.ts';
import { planGameplayValueEdits, splitGameplayValueResolutions } from './gameplay-value-plan.ts';
import type { GameplayValuePlan } from './gameplay-value-plan.ts';
import { applyGameplayValueEdits } from './gameplay-values.ts';
import { applyControlledGraphEdits } from './graph-structure-edits.ts';
import { planGraphStructureEdits, splitGraphStructureResolutions } from './graph-structure-plan.ts';
import type { GraphStructurePlan } from './graph-structure-plan.ts';
import type { MergeResolutions } from './types.ts';
import type { ProjectMergePlan } from './project-merge.ts';

interface ControlledGameplayState { ordinaryPlan: ProjectMergePlan; gameplayPlan: GameplayValuePlan; graphPlan: GraphStructurePlan }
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
    'This mode combines existing-object transforms, simple existing Lua sources, supported primitive values, complete linked custom-variable groups and bounded edits to existing graphs. Unknown graph data, new graph identities and unsupported reference or interface edits block export.',
    'Reference closure and Lua behavior are not fully understood. Import and test the merged GIL in Miliastra before using it.',
  );
  if (plan.status === 'blocked' || (!prepared.localGameplayEdits.length && !prepared.incomingGameplayEdits.length
    && !prepared.localGraphEdits.length && !prepared.incomingGraphEdits.length)) return plan;
  const gameplayPlan = planGameplayValueEdits(prepared.localGameplayEdits, prepared.incomingGameplayEdits);
  const graphPlan = planGraphStructureEdits(prepared.localGraphEdits, prepared.incomingGraphEdits);
  const extended: ProjectMergePlan = { ...structuredClone(plan), gameplayValueEdits: structuredClone(gameplayPlan.reviews),
    graphStructureEdits: structuredClone(graphPlan.reviews),
    status: plan.conflicts.length || gameplayPlan.reviews.some(review => review.source === 'conflict')
      || graphPlan.reviews.some(review => review.source === 'conflict') ? 'conflicts' : 'ready' };
  extended.warnings.push('Gameplay value changes preserve their exact native encodings. Linked custom-variable changes are applied to all three corroborated records together. Primitive profiles beyond the native numeric trial are experimental.');
  if (graphPlan.reviews.length) extended.warnings.push('Each selected graph is kept as one complete record. New graph operations are experimental and still require native import and gameplay acceptance.');
  gameplayStates.set(extended, { ordinaryPlan: plan, gameplayPlan, graphPlan });
  return extended;
}

export function resolveControlledProjectMerge(plan: ProjectMergePlan, resolutions: MergeResolutions): Uint8Array {
  const state = gameplayStates.get(plan);
  if (!state) return resolveProjectMerge(plan, resolutions);
  const graphChoices = splitGraphStructureResolutions(state.graphPlan, resolutions);
  const gameplayChoices = splitGameplayValueResolutions(state.gameplayPlan, graphChoices.ordinary);
  const ordinaryOutput = resolveProjectMerge(state.ordinaryPlan, gameplayChoices.ordinary);
  return applyControlledGraphEdits(applyGameplayValueEdits(ordinaryOutput, gameplayChoices.selected), graphChoices.selected);
}
