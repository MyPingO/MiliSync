import { projectNativeControlEdits } from './native-control-projection.ts';
import type { NativeControlProjection } from './native-control-projection.ts';
import type { LuaSourceEdit } from './lua-source-merge.ts';
import { stripGameplayValueEdits } from './gameplay-values.ts';
import type { GameplayValueEdit } from './gameplay-values.ts';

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
}

function summarize(projection: NativeControlProjection, gameplayChanges: number): ControlProjectionSummary {
  return {
    controlChangedRoots: [...projection.controlChangedRoots],
    descriptorChanges: projection.descriptorChanges,
    registryRecords: projection.replacedRegistryRecords,
    transformChanges: projection.transformChanges,
    scriptChanges: projection.scriptChanges.length,
    gameplayChanges,
  };
}

function projectContributor(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array, label: string): { projection: NativeControlProjection; edits: GameplayValueEdit[] } {
  try {
    if (baseline.byteLength + control.byteLength + edited.byteLength > controlledProjectInputLimits.individualBytes) {
      throw new RangeError('Native projection exceeds the 64 MiB combined limit for one contributor.');
    }
    const gameplay = stripGameplayValueEdits(baseline, control, edited);
    return { projection: projectNativeControlEdits(baseline, control, gameplay.stripped, true), edits: gameplay.edits };
  } catch (error) {
    throw new Error(label + ': ' + (error instanceof Error ? error.message : 'Native control verification failed.'));
  }
}

/** Prepares only independently verified changes. The common baseline retains all native-generated data. */
export function prepareControlledProjectInputs(inputs: ControlledProjectInputs): PreparedControlledProject {
  validateControlledProjectInputs(inputs);
  const baseline = Uint8Array.from(inputs.baseline);
  const local = projectContributor(baseline, inputs.localControl, inputs.localEdited, 'My copy');
  const incoming = projectContributor(baseline, inputs.incomingControl, inputs.incomingEdited, 'Teammate copy');
  return {
    baseline, local: local.projection.bytes, incoming: incoming.projection.bytes,
    localScriptEdits: local.projection.scriptChanges, incomingScriptEdits: incoming.projection.scriptChanges,
    localGameplayEdits: local.edits, incomingGameplayEdits: incoming.edits,
    summary: { local: summarize(local.projection, local.edits.length), incoming: summarize(incoming.projection, incoming.edits.length), referenceClosureVerified: false },
  };
}
