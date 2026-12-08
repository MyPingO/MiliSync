import assert from 'node:assert/strict';
import test from 'node:test';
import { gameplayFixture, gameplayFixtureInputs } from './fixtures/gameplay-value-fixtures.ts';
import { inspectGameplayValues, stripGameplayValueEdits, applyGameplayValueEdits } from '../src/core/gameplay-values.ts';
import { planGameplayValueEdits, resolveGameplayValueEdits } from '../src/core/gameplay-value-plan.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { resolveProjectMerge } from '../src/core/project-merge.ts';

test('controlled gameplay merges all primitive categories with independent Lua and scene changes', () => {
  const inputs = gameplayFixtureInputs();
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.gameplayValueEdits?.length, 9);
  assert.equal(plan.controlledProject?.local.gameplayChanges, 3);
  assert.equal(plan.controlledProject?.incoming.gameplayChanges, 6);
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.luaSourceEdits?.length, 2);
  assert.equal(plan.gameplayValueEdits?.filter(edit => edit.memberCount === 3).length, 3);
  const expected = gameplayFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n',
    recovery: 55, nodeInteger: -2, nodeBoolean: true, countdown: 0, enabled: true, message: '雪',
    maximum: 101, customBoolean: true, customString: '' });
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  const reversed = planControlledProjectMerge({ ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, {}), expected);
  assert.throws(() => resolveProjectMerge(plan, {}), /no longer available/);
});

test('one gameplay value conflict updates every linked record together with ordinary transform choices', () => {
  const inputs = gameplayFixtureInputs();
  const plan = planControlledProjectMerge({
    ...inputs, localEdited: gameplayFixture({ projectIdentity: 101n, position: 8, maximum: 101 }),
    incomingEdited: gameplayFixture({ projectIdentity: 102n, position: 9, maximum: 102 }),
  });
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.conflicts.length, 1);
  const conflict = plan.gameplayValueEdits?.[0];
  assert.ok(conflict);
  assert.equal(conflict.source, 'conflict');
  assert.equal(conflict.memberCount, 3);
  const transformId = plan.conflicts[0]!.id;
  assert.throws(() => resolveControlledProjectMerge(plan, { [transformId]: 'local' }), /Resolve every gameplay/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [conflict.id]: 'incoming' }), /Resolve/);
  for (const [source, maximum] of [['base', 100], ['local', 101], ['incoming', 102]] as const) {
    assert.deepEqual(resolveControlledProjectMerge(plan, { [transformId]: 'local', [conflict.id]: source }),
      gameplayFixture({ position: 8, maximum }));
  }
});

test('identical gameplay changes are deduplicated without losing native bytes', () => {
  const inputs = gameplayFixtureInputs();
  const plan = planControlledProjectMerge({
    ...inputs, localEdited: gameplayFixture({ projectIdentity: 101n, maximum: 101 }),
    incomingEdited: gameplayFixture({ projectIdentity: 102n, maximum: 101 }),
  });
  assert.equal(plan.status, 'ready');
  assert.equal(plan.gameplayValueEdits?.[0]?.source, 'both');
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), gameplayFixture({ maximum: 101 }));
});

test('partial linked changes, divergent overrides, and nonunique ownership are not admitted', () => {
  const inputs = gameplayFixtureInputs();
  for (const options of [{ partialMaximum: 101 }, { maximum: 101, divergentMaximum: 102 }]) {
    assert.throws(() => planControlledProjectMerge({ ...inputs, incomingEdited: gameplayFixture({ projectIdentity: 102n, ...options }) }),
      /Teammate copy:/);
  }
  const ambiguous = gameplayFixture({ extraOwner: true });
  assert.equal(inspectGameplayValues(ambiguous).filter(site => site.kind === 'custom-variable').length, 0);
  assert.throws(() => planControlledProjectMerge({
    baseline: ambiguous, localControl: ambiguous, localEdited: ambiguous,
    incomingControl: ambiguous, incomingEdited: gameplayFixture({ extraOwner: true, maximum: 101 }), confirmedUntouchedControls: true,
  }), /Teammate copy:/);
});

test('unknown graph edits remain visible after primitive extraction and block the merge', () => {
  const inputs = gameplayFixtureInputs();
  assert.throws(() => planControlledProjectMerge({ ...inputs,
    localEdited: gameplayFixture({ projectIdentity: 101n, recovery: 55, graphExtra: true }),
  }), /My copy:.*Unsupported graph metadata/);
});

test('typed adapter preserves exact native value fields including default and signed values', () => {
  const baseline = gameplayFixture();
  const edited = gameplayFixture({ recovery: -5.25, nodeInteger: -2, nodeBoolean: true, countdown: 0,
    enabled: true, message: '雪', maximum: 101, customBoolean: true, customString: '' });
  const extracted = stripGameplayValueEdits(baseline, baseline, edited);
  assert.equal(extracted.edits.length, 9);
  assert.deepEqual(extracted.stripped, baseline);
  assert.deepEqual(applyGameplayValueEdits(baseline, extracted.edits), edited);
  assert.equal(inspectGameplayValues(edited).find(site => site.name === 'Countdown')?.value, 0);
  assert.equal(inspectGameplayValues(edited).find(site => site.name === 'Label')?.value, '');
  assert.equal(inspectGameplayValues(edited).find(site => site.name === 'Maximum')?.members.length, 3);
});

test('review mutations and untrusted resolution properties cannot redirect gameplay choices', () => {
  const baseline = gameplayFixture();
  const first = stripGameplayValueEdits(baseline, baseline, gameplayFixture({ maximum: 101 })).edits;
  const second = stripGameplayValueEdits(baseline, baseline, gameplayFixture({ maximum: 102 })).edits;
  const plan = planGameplayValueEdits(first, second);
  const identity = plan.reviews[0]!.id;
  let getterCalled = false;
  const accessor = Object.defineProperty({}, identity, { get() { getterCalled = true; return 'incoming'; } });
  assert.throws(() => resolveGameplayValueEdits(baseline, plan, accessor), /explicit source/);
  assert.equal(getterCalled, false);
  assert.throws(() => resolveGameplayValueEdits(baseline, plan, { [identity]: 'incoming', 'gameplay-value:unknown': 'local' }), /Unknown/);
  plan.reviews.length = 0;
  first[0]!.edited.members[0]!.encoded.fill(0);
  assert.throws(() => resolveGameplayValueEdits(baseline, plan, {}), /Resolve/);
  assert.deepEqual(resolveGameplayValueEdits(baseline, plan, { [identity]: 'local' }), gameplayFixture({ maximum: 101 }));
});
