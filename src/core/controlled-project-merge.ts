import { prepareControlledProjectInputs } from './controlled-project-inputs.ts';
import type { ControlledProjectInputs } from './controlled-project-inputs.ts';
import { planProjectMerge } from './project-merge.ts';
import type { ProjectMergePlan } from './project-merge.ts';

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
    'Only verified existing-object transforms and simple existing Lua sources are supported in this experimental mode. Graph, variable, UI and structural edits require separate validation.',
    'Reference closure and Lua behavior are not fully understood. Import and test the merged GIL in Miliastra before using it.',
  );
  return plan;
}
