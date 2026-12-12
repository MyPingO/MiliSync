import { prepareControlledProjectInputs } from './controlled-project-inputs.ts';
import type { ControlledProjectInputs } from './controlled-project-inputs.ts';
import { planProjectMerge, resolveProjectMerge } from './project-merge.ts';
import { planGameplayValueEdits, splitGameplayValueResolutions } from './gameplay-value-plan.ts';
import type { GameplayValuePlan } from './gameplay-value-plan.ts';
import { applyGameplayValueEdits } from './gameplay-values.ts';
import { applyControlledGraphEdits } from './graph-structure-edits.ts';
import { planGraphStructureEdits, splitGraphStructureResolutions } from './graph-structure-plan.ts';
import type { GraphStructurePlan } from './graph-structure-plan.ts';
import { applyGraphPresentationEdits } from './graph-presentation-edits.ts';
import { planGraphPresentationEdits, splitGraphPresentationResolutions } from './graph-presentation-plan.ts';
import type { GraphPresentationPlan } from './graph-presentation-plan.ts';
import { applyUiPropertyEdits } from './ui-property-edits.ts';
import { planUiPropertyEdits, splitUiPropertyResolutions } from './ui-property-plan.ts';
import type { UiPropertyPlan } from './ui-property-plan.ts';
import { applyUiContentEdits } from './ui-content-edits.ts';
import { planUiContentEdits, splitUiContentResolutions } from './ui-content-plan.ts';
import type { UiContentPlan } from './ui-content-plan.ts';
import { inspectLinkedUiControlGroups } from './ui-linked-control-groups.ts';
import { screenControlledSceneIdentities } from './controlled-scene-structure.ts';
import type { MergeResolutions } from './types.ts';
import type { ProjectMergePlan } from './project-merge.ts';

interface ControlledProjectState {
  ordinaryPlan: ProjectMergePlan;
  gameplayPlan: GameplayValuePlan;
  graphPlan: GraphStructurePlan;
  presentationPlan: GraphPresentationPlan;
  uiPropertyPlan: UiPropertyPlan;
  uiContentPlan: UiContentPlan;
}
const controlledStates = new WeakMap<ProjectMergePlan, ControlledProjectState>();
const controlledSceneIdentities = new WeakMap<ProjectMergePlan, readonly string[]>();

export function planControlledProjectMerge(inputs: ControlledProjectInputs): ProjectMergePlan {
  const prepared = prepareControlledProjectInputs(inputs);
  const plan = planProjectMerge(prepared.baseline, prepared.local, prepared.incoming, true);
  if (plan.status !== 'blocked') {
    // The controlled mode must not fall back to broader project-copy retention.
    if (plan.projectPreservation
      || plan.changes.some(change => change.entityId === undefined || change.decorationId !== undefined)
      || plan.conflicts.some(conflict => conflict.kind !== 'transform' && conflict.kind !== 'delete-modify')) {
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
    const sceneIdentities = [...new Set((plan.structuralOperations ?? []).flatMap(operation =>
      [operation.entityId, ...(operation.originalIdentity ? [operation.originalIdentity] : [])]))];
    screenControlledSceneIdentities([inputs.baseline, inputs.localControl, inputs.localEdited,
      inputs.incomingControl, inputs.incomingEdited], sceneIdentities);
    if (sceneIdentities.length) controlledSceneIdentities.set(plan, sceneIdentities);
  }
  plan.controlledProject = prepared.summary;
  plan.warnings.push(
    'Both edited copies were compared with their own untouched native import snapshots. Save metadata, generated identifiers and unrelated data follow the shared starting version.',
    'This mode combines verified scene transforms and static additions or deletions, existing Lua sources, supported gameplay values, linked custom-variable groups, graph layout and notes, UI layout, existing text and font sizes, and bounded edits to existing graphs. Unsupported identities, references, bindings and opaque edits block export.',
    'Reference closure and Lua behavior are not fully understood. Import and test the merged GIL in Miliastra before using it.',
  );
  if (plan.status === 'blocked' || (!prepared.localGameplayEdits.length && !prepared.incomingGameplayEdits.length
    && !prepared.localGraphEdits.length && !prepared.incomingGraphEdits.length
    && !prepared.localGraphPresentationEdits.length && !prepared.incomingGraphPresentationEdits.length
    && !prepared.localUiPropertyEdits.length && !prepared.incomingUiPropertyEdits.length
    && !prepared.localUiContentEdits.length && !prepared.incomingUiContentEdits.length)) return plan;
  const gameplayPlan = planGameplayValueEdits(prepared.localGameplayEdits, prepared.incomingGameplayEdits);
  const graphPlan = planGraphStructureEdits(prepared.localGraphEdits, prepared.incomingGraphEdits);
  const presentationPlan = planGraphPresentationEdits(prepared.localGraphPresentationEdits, prepared.incomingGraphPresentationEdits);
  const uiPropertyPlan = planUiPropertyEdits(prepared.localUiPropertyEdits, prepared.incomingUiPropertyEdits);
  const linkedUiGroups = prepared.localUiContentEdits.length || prepared.incomingUiContentEdits.length
    ? inspectLinkedUiControlGroups(prepared.baseline).groups : [];
  const uiContentPlan = planUiContentEdits(prepared.localUiContentEdits, prepared.incomingUiContentEdits, linkedUiGroups);
  const extended: ProjectMergePlan = { ...structuredClone(plan), gameplayValueEdits: structuredClone(gameplayPlan.reviews),
    graphStructureEdits: structuredClone(graphPlan.reviews),
    graphPresentationEdits: structuredClone(presentationPlan.reviews),
    uiPropertyEdits: structuredClone(uiPropertyPlan.reviews),
    uiContentEdits: structuredClone(uiContentPlan.reviews),
    status: plan.status === 'conflicts' || gameplayPlan.reviews.some(review => review.source === 'conflict')
      || graphPlan.reviews.some(review => review.source === 'conflict')
      || presentationPlan.reviews.some(review => review.source === 'conflict')
      || uiPropertyPlan.reviews.some(review => review.source === 'conflict')
      || uiContentPlan.reviews.some(review => review.source === 'conflict') ? 'conflicts' : 'ready' };
  if (gameplayPlan.reviews.length) extended.warnings.push('Gameplay changes retain their complete source values and exact saved encodings. Linked custom-variable changes apply to every verified record together. Structured values and primitive profiles beyond the native numeric trial are experimental.');
  if (graphPlan.reviews.length) extended.warnings.push('Each selected graph is kept as one complete record. New graph operations are experimental and still require native import and gameplay acceptance.');
  if (presentationPlan.reviews.length) extended.warnings.push('Graph positions and attached notes are reviewed separately for each existing node. This experimental profile retains all other graph data.');
  if (uiPropertyPlan.reviews.length) extended.warnings.push('UI layout changes keep complete vectors for each control and input platform. Control identities, hierarchy, scripts and bindings remain exact.');
  if (uiContentPlan.reviews.length) extended.warnings.push('Existing UI text and font sizes are separate property choices. Complete verified template-instance content groups use one choice per property. Control identities, hierarchy, other style fields and bindings remain exact.');
  controlledStates.set(extended, { ordinaryPlan: plan, gameplayPlan, graphPlan, presentationPlan, uiPropertyPlan, uiContentPlan });
  const sceneIdentities = controlledSceneIdentities.get(plan);
  if (sceneIdentities) controlledSceneIdentities.set(extended, sceneIdentities);
  return extended;
}

export function resolveControlledProjectMerge(plan: ProjectMergePlan, resolutions: MergeResolutions): Uint8Array {
  const state = controlledStates.get(plan);
  if (!state) {
    const output = resolveProjectMerge(plan, resolutions);
    screenControlledSceneIdentities([output], controlledSceneIdentities.get(plan) ?? []);
    return output;
  }
  const contentChoices = splitUiContentResolutions(state.uiContentPlan, resolutions);
  const uiChoices = splitUiPropertyResolutions(state.uiPropertyPlan, contentChoices.ordinary);
  const graphChoices = splitGraphStructureResolutions(state.graphPlan, uiChoices.ordinary);
  const presentationChoices = splitGraphPresentationResolutions(state.presentationPlan, graphChoices.ordinary);
  const gameplayChoices = splitGameplayValueResolutions(state.gameplayPlan, presentationChoices.ordinary);
  const ordinaryOutput = resolveProjectMerge(state.ordinaryPlan, gameplayChoices.ordinary);
  const withPresentation = applyGraphPresentationEdits(ordinaryOutput, presentationChoices.selected);
  const withGameplay = applyGameplayValueEdits(withPresentation, gameplayChoices.selected);
  const withUiProperties = applyUiPropertyEdits(withGameplay, uiChoices.selected);
  const withUiContent = applyUiContentEdits(withUiProperties, contentChoices.selected);
  const output = applyControlledGraphEdits(withUiContent, graphChoices.selected);
  screenControlledSceneIdentities([output], controlledSceneIdentities.get(plan) ?? []);
  return output;
}
