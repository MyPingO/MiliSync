import assert from 'node:assert/strict';
import test from 'node:test';
import { applyGameplayValueEdits, inspectGameplayValues, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import { planGameplayValueEdits, resolveGameplayValueEdits } from '../src/core/gameplay-value-plan.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { prefabFixture, prefabFixtureInputs } from './fixtures/prefab-variable-fixtures.ts';
import type { PrefabFixtureOptions } from './fixtures/prefab-variable-fixtures.ts';

test('complete prefab variables compose with independent scene and Lua edits in either contributor order', () => {
  const local = { maximum: 101, position: 8, firstSource: 'return 11\n' };
  const incoming = { customBoolean: true, customString: 'Updated for every instance', secondSource: 'return 22\n' };
  const inputs = prefabFixtureInputs(local, incoming);
  const originals = structuredClone(inputs);
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.gameplayValueEdits?.length, 3);
  assert.ok(plan.gameplayValueEdits?.every(edit => edit.memberCount === 5 && edit.owner.endsWith('3 instances')));
  assert.equal(plan.changes.length, 3);
  assert.equal(plan.luaSourceEdits?.length, 2);
  const expected = prefabFixture({ ...local, ...incoming });
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  const reversed = planControlledProjectMerge({ ...inputs,
    localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, {}), expected);
  assert.deepEqual(inputs, originals);
});

test('each explicit prefab conflict choice replaces all thirty-five corroborated records together', () => {
  const plan = planControlledProjectMerge(prefabFixtureInputs({ maximum: 101, firstSource: 'return 11\n' },
    { maximum: 102, secondSource: 'return 22\n' }, { placedCount: 33 }));
  assert.equal(plan.status, 'conflicts');
  const conflict = plan.gameplayValueEdits![0]!;
  assert.equal(conflict.memberCount, 35);
  assert.equal(conflict.source, 'conflict');
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve every gameplay/);
  for (const [source, maximum] of [['base', 100], ['local', 101], ['incoming', 102]] as const) {
    const expected = prefabFixture({ placedCount: 33, maximum, firstSource: 'return 11\n', secondSource: 'return 22\n' });
    assert.deepEqual(resolveControlledProjectMerge(plan, { [conflict.id]: source }), expected);
  }
});

test('separate prefab groups with repeated variable names remain independent and identical edits deduplicate', () => {
  const inputs = prefabFixtureInputs({ maximum: 101, changedGroup: 0 }, { maximum: 102, changedGroup: 1 }, { groupCount: 2 });
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.gameplayValueEdits?.length, 2);
  assert.equal(new Set(plan.gameplayValueEdits!.map(edit => edit.id)).size, 2);
  assert.equal(new Set(plan.gameplayValueEdits!.map(edit => edit.owner)).size, 2);
  const expected = prefabFixture({ groupCount: 2, groupValues: [{ maximum: 101 }, { maximum: 102 }] });
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  const reversed = planControlledProjectMerge({ ...inputs,
    localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, {}), expected);
  const identical = planControlledProjectMerge(prefabFixtureInputs({ maximum: 101 }, { maximum: 101 }));
  assert.equal(identical.gameplayValueEdits![0]!.source, 'both');
  assert.deepEqual(resolveControlledProjectMerge(identical, {}), prefabFixture({ maximum: 101 }));
});

test('the prefab adapter strips and reapplies exact encodings for every physical member', () => {
  const baseline = prefabFixture({ placedCount: 8 });
  const edited = prefabFixture({ placedCount: 8, maximum: -2, customBoolean: true, customString: '' });
  const extracted = stripGameplayValueEdits(baseline, baseline, edited);
  assert.equal(extracted.edits.length, 3);
  assert.equal(extracted.edits.reduce((total, edit) => total + edit.edited.members.length, 0), 30);
  assert.deepEqual(extracted.stripped, baseline);
  assert.deepEqual(applyGameplayValueEdits(baseline, extracted.edits), edited);
  const sites = inspectGameplayValues(edited, { graph: false, custom: true });
  assert.deepEqual(sites.map(site => site.value), [-2, true, '']);
  assert.ok(sites.every(site => site.members.length === 10));
});

test('partial instance edits and divergent overrides remain visible and block export', () => {
  const unsupported: PrefabFixtureOptions[] = [
    { maximum: 101, partialInstance: 1 },
    { maximum: 101, partialMaximum: 102 },
    { maximum: 101, divergentMaximum: 102 },
  ];
  for (const options of unsupported) {
    const inputs = prefabFixtureInputs({}, options);
    const extracted = stripGameplayValueEdits(inputs.baseline, inputs.incomingControl, inputs.incomingEdited);
    assert.equal(extracted.edits.length, 0);
    assert.deepEqual(extracted.stripped, inputs.incomingEdited);
    assert.throws(() => planControlledProjectMerge(inputs), /Teammate copy:/);
  }
});

test('ambiguous references, model mismatches and incomplete or duplicate owners withhold prefab admission', () => {
  const unsupported: PrefabFixtureOptions[] = [
    { additionalCount: 0 }, { additionalCount: 2 }, { placedCount: 0 },
    { missingModel: true }, { mismatchedModel: true }, { ambiguousReference: true }, { duplicateInstance: true },
    { duplicateAdditionalIdentity: true },
  ];
  for (const options of unsupported) {
    const baseline = prefabFixture(options);
    assert.deepEqual(inspectGameplayValues(baseline, { graph: false, custom: true }), [], JSON.stringify(options));
    assert.throws(() => planControlledProjectMerge(prefabFixtureInputs({}, { maximum: 101 }, options)), /Teammate copy:/);
  }
});

test('instance additions, removals and order changes cannot be hidden by a value change', () => {
  for (const options of [{ placedCount: 2 }, { placedCount: 4 }, { reverseInstances: true }]) {
    const inputs = prefabFixtureInputs({}, { ...options, maximum: 101 });
    const extracted = stripGameplayValueEdits(inputs.baseline, inputs.incomingControl, inputs.incomingEdited);
    assert.equal(extracted.edits.length, 0);
    assert.deepEqual(extracted.stripped, inputs.incomingEdited);
    assert.throws(() => planControlledProjectMerge(inputs), /Teammate copy:/);
  }
});

test('changed control membership and unknown member fields remain blockers after typed extraction', () => {
  const baseline = prefabFixture();
  assert.throws(() => stripGameplayValueEdits(baseline, prefabFixture({ placedCount: 2 }),
    prefabFixture({ placedCount: 2, maximum: 101 })), /differs from its shared ancestor/);
  const inputs = prefabFixtureInputs({}, { maximum: 101, unknownMemberMetadata: true });
  const extracted = stripGameplayValueEdits(inputs.baseline, inputs.incomingControl, inputs.incomingEdited);
  assert.equal(extracted.edits.length, 1);
  assert.notDeepEqual(extracted.stripped, inputs.incomingControl);
  assert.throws(() => planControlledProjectMerge(inputs), /Teammate copy:/);
});

test('owned prefab choices survive review mutations and reject partial forged groups or changed contexts', () => {
  const baseline = prefabFixture();
  const local = stripGameplayValueEdits(baseline, baseline, prefabFixture({ maximum: 101 })).edits;
  const incoming = stripGameplayValueEdits(baseline, baseline, prefabFixture({ maximum: 102 })).edits;
  const plan = planGameplayValueEdits(local, incoming);
  const identity = plan.reviews[0]!.id;
  const partial = structuredClone(local);
  partial[0]!.original.members.pop();
  partial[0]!.edited.members.pop();
  assert.throws(() => applyGameplayValueEdits(baseline, partial), /context or linked group/);
  assert.throws(() => applyGameplayValueEdits(prefabFixture({ mismatchedModel: true }), local), /context or linked group/);
  const divergent = structuredClone(local);
  divergent[0]!.edited.members[1]!.encoded = local[0]!.original.members[1]!.encoded.slice();
  assert.throws(() => applyGameplayValueEdits(baseline, divergent), /exact atomic value verification/);
  local[0]!.edited.members[3]!.encoded.fill(0);
  plan.reviews[0]!.memberCount = 1;
  plan.reviews[0]!.source = 'local';
  assert.throws(() => resolveGameplayValueEdits(baseline, plan, {}), /Resolve/);
  assert.deepEqual(resolveGameplayValueEdits(baseline, plan, { [identity]: 'local' }), prefabFixture({ maximum: 101 }));
});

test('prefab instance bounds keep the complete supported group and withhold oversized groups', () => {
  for (const placedCount of [1, 2, 256]) {
    const baseline = prefabFixture({ placedCount });
    const edited = prefabFixture({ placedCount, maximum: 101 });
    const sites = inspectGameplayValues(baseline, { graph: false, custom: true });
    assert.equal(sites.length, 3);
    assert.ok(sites.every(site => site.members.length === placedCount + 2));
    const extracted = stripGameplayValueEdits(baseline, baseline, edited);
    assert.deepEqual(extracted.stripped, baseline);
    assert.deepEqual(applyGameplayValueEdits(baseline, extracted.edits), edited);
  }
  const oversized = prefabFixture({ placedCount: 257 });
  assert.deepEqual(inspectGameplayValues(oversized, { graph: false, custom: true }), []);
  assert.throws(() => planControlledProjectMerge(prefabFixtureInputs({}, { maximum: 101 }, { placedCount: 257 })), /Teammate copy:/);
});

test('prefab inventory bounds total physical records and copied contexts before expansion', () => {
  assert.throws(() => inspectGameplayValues(prefabFixture({ extraVariables: 3_998 }), { graph: false, custom: true }),
    /physical record limit/);
  assert.throws(() => inspectGameplayValues(prefabFixture({ placedCount: 256, extraVariables: 20 }), { graph: false, custom: true }),
    /copied-byte limit/);
});

test('a bounded logical edit set cannot exceed the aggregate physical write budget', () => {
  const baseline = prefabFixture({ placedCount: 14, extraVariables: 512 });
  const edited = prefabFixture({ placedCount: 14, extraVariables: 512, maximum: 101 });
  const sites = inspectGameplayValues(edited, { graph: false, custom: true });
  assert.equal(sites.length, 515);
  assert.throws(() => stripGameplayValueEdits(baseline, baseline, edited), /Too many physical gameplay value edits/);
});
