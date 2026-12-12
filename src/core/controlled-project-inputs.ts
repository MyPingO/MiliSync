import { assertNativeControlPair } from './native-control-pairing.ts';
import { projectControlledSceneEdits } from './controlled-scene-structure.ts';
import type { ControlledSceneProjection } from './controlled-scene-structure.ts';
import type { LuaSourceEdit } from './lua-source-merge.ts';
import { applyGameplayValueEdits, stripGameplayValueEdits } from './gameplay-values.ts';
import type { GameplayValueEdit } from './gameplay-values.ts';
import { controlledGraphChangeIdentities, stripControlledGraphEdits } from './graph-structure-edits.ts';
import type { ControlledGraphEdit } from './graph-structure-edits.ts';
import { reverseGraphPresentationEdits, stripGraphPresentationEdits } from './graph-presentation-edits.ts';
import type { GraphPresentationEdit } from './graph-presentation-edits.ts';
import { applyUiPropertyEdits, stripUiPropertyEdits } from './ui-property-edits.ts';
import type { UiPropertyEdit } from './ui-property-edits.ts';
import { applyUiContentEdits, stripUiContentEdits } from './ui-content-edits.ts';
import type { UiContentEdit } from './ui-content-edits.ts';

export interface ControlledProjectInputs {
  baseline: Uint8Array;
  localControl: Uint8Array;
  localEdited: Uint8Array;
  incomingControl: Uint8Array;
  incomingEdited: Uint8Array;
  confirmedUntouchedControls: boolean;
}

export interface ControlProjectionSummary {
  controlChangedRoots: number[];
  descriptorChanges: number;
  registryRecords: number;
  transformChanges: number;
  scriptChanges: number;
  gameplayChanges?: number;
  graphChanges?: number;
  graphPresentationChanges?: number;
  uiPropertyChanges?: number;
  uiContentChanges?: number;
  structuralChanges?: number;
}

export interface ControlledProjectSummary {
  local: ControlProjectionSummary;
  incoming: ControlProjectionSummary;
  referenceClosureVerified: false;
}

export interface PreparedControlledProject {
  baseline: Uint8Array;
  local: Uint8Array;
  incoming: Uint8Array;
  localScriptEdits: LuaSourceEdit[];
  incomingScriptEdits: LuaSourceEdit[];
  localGameplayEdits: GameplayValueEdit[];
  incomingGameplayEdits: GameplayValueEdit[];
  localGraphEdits: ControlledGraphEdit[];
  incomingGraphEdits: ControlledGraphEdit[];
  localGraphPresentationEdits: GraphPresentationEdit[];
  incomingGraphPresentationEdits: GraphPresentationEdit[];
  localUiPropertyEdits: UiPropertyEdit[];
  incomingUiPropertyEdits: UiPropertyEdit[];
  localUiContentEdits: UiContentEdit[];
  incomingUiContentEdits: UiContentEdit[];
  summary: ControlledProjectSummary;
}

export const controlledProjectInputLimits = Object.freeze({ individualBytes: 64 * 1024 * 1024, combinedBytes: 128 * 1024 * 1024 });

export function validateControlledProjectInputs(inputs: ControlledProjectInputs): void {
  if (inputs.confirmedUntouchedControls !== true) {
    throw new Error('Confirm that both control snapshots were exported before edits, from their respective imported projects.');
  }
  const files = [inputs.baseline, inputs.localControl, inputs.localEdited, inputs.incomingControl, inputs.incomingEdited];
  if (files.some(file => !(file instanceof Uint8Array) || file.byteLength === 0)) {
    throw new TypeError('Choose a shared GIL, two untouched controls and two edited GIL copies.');
  }
  if (files.some(file => file.byteLength > controlledProjectInputLimits.individualBytes)
    || files.reduce((total, file) => total + file.byteLength, 0) > controlledProjectInputLimits.combinedBytes) {
    throw new RangeError('Controlled project merging supports at most 64 MiB per file and 128 MiB across the five files.');
  }
  const contributorPairs = [
    { label: 'My copy', control: inputs.localControl, edited: inputs.localEdited },
    { label: 'Teammate copy', control: inputs.incomingControl, edited: inputs.incomingEdited },
  ];
  for (const contributor of contributorPairs) {
    try {
      assertNativeControlPair(contributor.control, contributor.edited);
    } catch (error) {
      throw new Error(contributor.label + ': ' + (error instanceof Error ? error.message : 'Native control pairing failed.'));
    }
  }
}

function summarize(projection: ControlledSceneProjection, gameplayChanges: number, graphChanges: number,
  graphPresentationChanges: number, uiPropertyChanges: number, uiContentChanges: number): ControlProjectionSummary {
  return {
    controlChangedRoots: [...projection.controlChangedRoots],
    descriptorChanges: projection.descriptorChanges,
    registryRecords: projection.replacedRegistryRecords,
    transformChanges: projection.transformChanges,
    scriptChanges: projection.scriptChanges.length,
    gameplayChanges,
    graphChanges,
    graphPresentationChanges,
    uiPropertyChanges,
    uiContentChanges,
    structuralChanges: projection.structuralChanges,
  };
}

function prepareValues(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array, label: string) {
  try {
    if (baseline.byteLength + control.byteLength + edited.byteLength > controlledProjectInputLimits.individualBytes) {
      throw new RangeError('Native projection exceeds the 64 MiB combined limit for one contributor.');
    }
    const gameplay = stripGameplayValueEdits(baseline, control, edited);
    const presentation = stripGraphPresentationEdits(baseline, control, gameplay.stripped);
    const uiContent = stripUiContentEdits(baseline, control, presentation.stripped);
    const uiProperties = stripUiPropertyEdits(baseline, control, uiContent.stripped);
    return { stripped: uiProperties.stripped, gameplayEdits: gameplay.edits, presentationEdits: presentation.edits,
      uiPropertyEdits: uiProperties.edits, uiContentEdits: uiContent.edits,
      changedGraphs: controlledGraphChangeIdentities(control, presentation.stripped) };
  } catch (error) {
    throw new Error(label + ': ' + (error instanceof Error ? error.message : 'Native control verification failed.'));
  }
}

function graphIdentity(edit: GameplayValueEdit): string | null {
  if (edit.original.kind === 'custom-variable') return null;
  const identity: unknown = JSON.parse(edit.original.identity);
  if (!Array.isArray(identity) || identity[0] !== edit.original.kind || typeof identity[1] !== 'string') {
    throw new Error('A gameplay value has an unrecognized graph identity.');
  }
  return identity[1];
}

function projectContributor(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array,
  preparedValues: ReturnType<typeof prepareValues>, wholeGraphIdentities: ReadonlySet<string>, label: string) {
  try {
    const gameplayEdits = preparedValues.gameplayEdits.filter(edit => {
      const identity = graphIdentity(edit);
      return identity === null || !wholeGraphIdentities.has(identity);
    });
    const presentationEdits = preparedValues.presentationEdits.filter(edit => !wholeGraphIdentities.has(edit.graphIdentity));
    const uiPropertyEdits = preparedValues.uiPropertyEdits;
    const uiContentEdits = preparedValues.uiContentEdits;
    let withoutStandaloneProperties = preparedValues.stripped;
    if (wholeGraphIdentities.size > 0) {
      const withoutValues = applyGameplayValueEdits(edited, gameplayEdits.map(edit => ({ original: edit.edited, edited: edit.original })));
      const withoutPresentation = reverseGraphPresentationEdits(withoutValues, presentationEdits);
      const withoutContent = applyUiContentEdits(withoutPresentation,
        uiContentEdits.map(edit => ({ original: edit.edited, edited: edit.original })));
      withoutStandaloneProperties = applyUiPropertyEdits(withoutContent,
        uiPropertyEdits.map(edit => ({ original: edit.edited, edited: edit.original })));
    }
    const graph = stripControlledGraphEdits(baseline, control, withoutStandaloneProperties);
    if (graph.edits.some(edit => !wholeGraphIdentities.has(edit.identity))) {
      throw new Error('The complete graph changes did not match the inspected graph identities.');
    }
    return { projection: projectControlledSceneEdits(baseline, control, graph.stripped, true), gameplayEdits,
      graphEdits: graph.edits, presentationEdits, uiPropertyEdits, uiContentEdits };
  } catch (error) {
    throw new Error(label + ': ' + (error instanceof Error ? error.message : 'Native control verification failed.'));
  }
}

/** Prepares only independently verified changes. The common baseline retains all native-generated data. */
export function prepareControlledProjectInputs(inputs: ControlledProjectInputs): PreparedControlledProject {
  validateControlledProjectInputs(inputs);
  const baseline = Uint8Array.from(inputs.baseline);
  const localValues = prepareValues(baseline, inputs.localControl, inputs.localEdited, 'My copy');
  const incomingValues = prepareValues(baseline, inputs.incomingControl, inputs.incomingEdited, 'Teammate copy');
  const wholeGraphIdentities = new Set([...localValues.changedGraphs, ...incomingValues.changedGraphs]);
  const local = projectContributor(baseline, inputs.localControl, inputs.localEdited, localValues, wholeGraphIdentities, 'My copy');
  const incoming = projectContributor(baseline, inputs.incomingControl, inputs.incomingEdited, incomingValues, wholeGraphIdentities, 'Teammate copy');
  return {
    baseline, local: local.projection.bytes, incoming: incoming.projection.bytes,
    localScriptEdits: local.projection.scriptChanges, incomingScriptEdits: incoming.projection.scriptChanges,
    localGameplayEdits: local.gameplayEdits, incomingGameplayEdits: incoming.gameplayEdits,
    localGraphEdits: local.graphEdits, incomingGraphEdits: incoming.graphEdits,
    localGraphPresentationEdits: local.presentationEdits, incomingGraphPresentationEdits: incoming.presentationEdits,
    localUiPropertyEdits: local.uiPropertyEdits, incomingUiPropertyEdits: incoming.uiPropertyEdits,
    localUiContentEdits: local.uiContentEdits, incomingUiContentEdits: incoming.uiContentEdits,
    summary: {
      local: summarize(local.projection, local.gameplayEdits.length, local.graphEdits.length, local.presentationEdits.length, local.uiPropertyEdits.length, local.uiContentEdits.length),
      incoming: summarize(incoming.projection, incoming.gameplayEdits.length, incoming.graphEdits.length, incoming.presentationEdits.length, incoming.uiPropertyEdits.length, incoming.uiContentEdits.length),
      referenceClosureVerified: false,
    },
  };
}
