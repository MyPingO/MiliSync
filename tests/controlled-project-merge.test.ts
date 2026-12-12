import assert from 'node:assert/strict';
import test from 'node:test';
import { controlledFixture, controlledFixtureInputs } from './fixtures/controlled-project-fixtures.ts';
import { planControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { prepareControlledProjectInputs, validateControlledProjectInputs } from '../src/core/controlled-project-inputs.ts';
import { resolveProjectMerge } from '../src/core/project-merge.ts';

test('independent import controls restore baseline identifiers and merge two scripts and a transform', () => {
  const inputs = controlledFixtureInputs();
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.controlledProject?.local.descriptorChanges, 1);
  assert.equal(plan.controlledProject?.incoming.descriptorChanges, 1);
  assert.equal(plan.controlledProject?.referenceClosureVerified, false);
  assert.equal(plan.luaSourceEdits?.length, 2);
  assert.equal(plan.changes.length, 1);
  assert.deepEqual(resolveProjectMerge(plan, {}), controlledFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n' }));
});

test('controlled projections and output are symmetric when contributor order is reversed', () => {
  const inputs = controlledFixtureInputs();
  const reversed = { ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited };
  assert.deepEqual(resolveProjectMerge(planControlledProjectMerge(inputs), {}), resolveProjectMerge(planControlledProjectMerge(reversed), {}));
});

test('confirmation and correct snapshot pairing are required before the merge planner runs', () => {
  const inputs = controlledFixtureInputs();
  assert.throws(() => planControlledProjectMerge({ ...inputs, confirmedUntouchedControls: false }), /Confirm/);
  assert.throws(() => planControlledProjectMerge({ ...inputs, localControl: inputs.incomingControl }), /My copy:/);
  assert.throws(() => planControlledProjectMerge({ ...inputs, incomingControl: inputs.incomingEdited }), /Teammate copy:/);
});

test('both project metadata pairs are checked before expensive contributor projection', () => {
  const inputs = controlledFixtureInputs();
  assert.throws(() => validateControlledProjectInputs({ ...inputs, localControl: inputs.incomingControl }), /My copy:.*ID or title differs/);
  assert.throws(() => validateControlledProjectInputs({ ...inputs, incomingControl: inputs.localControl }), /Teammate copy:.*ID or title differs/);
  assert.throws(() => planControlledProjectMerge({
    ...inputs,
    localEdited: controlledFixture({ projectIdentity: 101n, descriptorValue: 201n, opaqueValue: 13n }),
    incomingControl: inputs.localControl,
  }), /Teammate copy:.*ID or title differs/);
});

test('unexplained control differences or unsupported post-control edits are not discarded', () => {
  const inputs = controlledFixtureInputs();
  assert.throws(() => planControlledProjectMerge({
    ...inputs, localControl: controlledFixture({ projectIdentity: 101n, descriptorValue: 201n, opaqueValue: 13n }),
  }), /My copy:.*Unexplained/);
  assert.throws(() => planControlledProjectMerge({
    ...inputs, incomingEdited: controlledFixture({ projectIdentity: 102n, descriptorValue: 202n, opaqueValue: 13n }),
  }), /Teammate copy:.*Unsupported edit/);
});

test('competing existing-object transforms retain normal explicit conflict choices', () => {
  const inputs = controlledFixtureInputs();
  const plan = planControlledProjectMerge({
    ...inputs, incomingEdited: controlledFixture({ projectIdentity: 102n, descriptorValue: 202n, position: 9, secondSource: 'return 22\n' }),
  });
  assert.equal(plan.status, 'conflicts', JSON.stringify(plan.blockers));
  assert.equal(plan.conflicts.length, 1);
  assert.throws(() => resolveProjectMerge(plan, {}), /Resolve/);
  assert.deepEqual(resolveProjectMerge(plan, { [plan.conflicts[0]!.id]: 'incoming' }),
    controlledFixture({ position: 9, firstSource: 'return 11\n', secondSource: 'return 22\n' }));
});

test('competing source edits of the same simple script require an explicit complete source choice', () => {
  const inputs = controlledFixtureInputs();
  const plan = planControlledProjectMerge({
    ...inputs, incomingEdited: controlledFixture({ projectIdentity: 102n, descriptorValue: 202n, firstSource: 'return 99\n' }),
  });
  assert.equal(plan.status, 'conflicts', JSON.stringify(plan.blockers));
  assert.equal(plan.luaSourceConflicts?.length, 1);
  const conflict = plan.luaSourceConflicts![0]!;
  assert.equal(conflict.sources.local.text, 'return 11\n');
  assert.throws(() => resolveProjectMerge(plan, {}), /Resolve every Lua source/);
  for (const [source, firstSource] of [['base', 'return 1\n'], ['local', 'return 11\n'], ['incoming', 'return 99\n']] as const) {
    assert.deepEqual(resolveProjectMerge(plan, { [conflict.id]: source }), controlledFixture({ position: 8, firstSource }));
  }
});

test('unchanged contributors project back to the shared original', () => {
  const inputs = controlledFixtureInputs();
  const prepared = prepareControlledProjectInputs({ ...inputs, localEdited: inputs.localControl, incomingEdited: inputs.incomingControl });
  assert.deepEqual(prepared.local, inputs.baseline);
  assert.deepEqual(prepared.incoming, inputs.baseline);
  assert.notEqual(prepared.baseline.buffer, inputs.baseline.buffer);
});

test('invalid and oversized five-file inputs fail before parsing', () => {
  const inputs = controlledFixtureInputs();
  assert.throws(() => validateControlledProjectInputs({ ...inputs, localControl: new Uint8Array() }), /Choose/);
  const large = new Uint8Array(30 * 1024 * 1024);
  assert.throws(() => validateControlledProjectInputs({
    baseline: large, localControl: large, localEdited: large, incomingControl: large, incomingEdited: large, confirmedUntouchedControls: true,
  }), /128 MiB/);
});

test('public control review summary and caller mutations cannot change the verified export', () => {
  const inputs = controlledFixtureInputs();
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready');
  plan.controlledProject!.local.transformChanges = 0;
  plan.luaSourceEdits!.length = 0;
  inputs.baseline.fill(0);
  inputs.localControl.fill(0);
  inputs.localEdited.fill(0);
  inputs.incomingControl.fill(0);
  inputs.incomingEdited.fill(0);
  assert.deepEqual(resolveProjectMerge(plan, {}), controlledFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n' }));
});
