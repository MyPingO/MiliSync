import assert from 'node:assert/strict';
import test from 'node:test';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { resolveProjectMerge } from '../src/core/project-merge.ts';
import { graphFixture, graphFixtureInputs } from './fixtures/graph-structure-fixtures.ts';

test('controlled graphs combine with scene, Lua and complete linked values in both contributor orders', () => {
  const inputs = graphFixtureInputs();
  const originals = structuredClone(inputs);
  const expected = graphFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n', maximum: 101,
    firstGraph: { addNode: true }, secondGraph: { moveFirstNode: 20 } });
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.graphStructureEdits?.length, 1);
  assert.equal(plan.graphPresentationEdits?.length, 1);
  assert.equal(plan.gameplayValueEdits?.length, 1);
  assert.equal(plan.gameplayValueEdits?.[0]?.memberCount, 3);
  assert.equal(plan.luaSourceEdits?.length, 2);
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.controlledProject?.local.graphChanges, 1);
  assert.equal(plan.controlledProject?.incoming.graphChanges, 0);
  assert.equal(plan.controlledProject?.incoming.graphPresentationChanges, 1);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  const reversed = planControlledProjectMerge({ ...inputs,
    localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, {}), expected);
  assert.deepEqual(inputs, originals);
  assert.throws(() => resolveProjectMerge(plan, {}), /no longer available/);
});

test('every complete graph, linked value and transform conflict combination keeps exact chosen records', () => {
  const inputs = graphFixtureInputs();
  const plan = planControlledProjectMerge({ ...inputs,
    localEdited: graphFixture({ projectIdentity: 101n, position: 8, maximum: 101, firstGraph: { addNode: true, inputValue: 55 } }),
    incomingEdited: graphFixture({ projectIdentity: 102n, position: 9, maximum: 102, firstGraph: { moveFirstNode: 30, inputValue: 60 } }),
  });
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.graphStructureEdits?.length, 1);
  assert.equal(plan.gameplayValueEdits?.length, 1);
  assert.equal(plan.conflicts.length, 1);
  const graphIdentity = plan.graphStructureEdits![0]!.id;
  const valueIdentity = plan.gameplayValueEdits![0]!.id;
  const transformIdentity = plan.conflicts[0]!.id;
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [graphIdentity]: 'local' }), /Resolve/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [graphIdentity]: 'local', [valueIdentity]: 'incoming' }), /Resolve/);
  const graphChoices = { base: {}, local: { addNode: true, inputValue: 55 }, incoming: { moveFirstNode: 30, inputValue: 60 } };
  const values = { base: 100, local: 101, incoming: 102 };
  const positions = { base: 2, local: 8, incoming: 9 };
  for (const graphSource of ['base', 'local', 'incoming'] as const) {
    for (const valueSource of ['base', 'local', 'incoming'] as const) {
      for (const transformSource of ['base', 'local', 'incoming'] as const) {
        assert.deepEqual(resolveControlledProjectMerge(plan, {
          [graphIdentity]: graphSource, [valueIdentity]: valueSource, [transformIdentity]: transformSource,
        }), graphFixture({ firstGraph: graphChoices[graphSource], maximum: values[valueSource], position: positions[transformSource] }));
      }
    }
  }
});

test('a value edit competing with a structural edit in the same graph becomes one complete graph decision', () => {
  const inputs = graphFixtureInputs();
  const plan = planControlledProjectMerge({ ...inputs,
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { addNode: true } }),
    incomingEdited: graphFixture({ projectIdentity: 102n, firstGraph: { inputValue: 55 } }),
  });
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.gameplayValueEdits?.length, 0);
  assert.equal(plan.graphStructureEdits?.length, 1);
  const graphIdentity = plan.graphStructureEdits![0]!.id;
  assert.deepEqual(resolveControlledProjectMerge(plan, { [graphIdentity]: 'incoming' }), graphFixture({ firstGraph: { inputValue: 55 } }));
  assert.deepEqual(resolveControlledProjectMerge(plan, { [graphIdentity]: 'local' }), graphFixture({ firstGraph: { addNode: true } }));
});

test('unrelated opaque graphs retain primitive value handling while another graph has layout edits', () => {
  const baseline = graphFixture({ firstGraph: { graphExtra: true } });
  const localControl = graphFixture({ projectIdentity: 101n, firstGraph: { graphExtra: true } });
  const incomingControl = graphFixture({ projectIdentity: 102n, firstGraph: { graphExtra: true } });
  const plan = planControlledProjectMerge({ baseline, localControl, incomingControl, confirmedUntouchedControls: true,
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { graphExtra: true, variableValue: 6 } }),
    incomingEdited: graphFixture({ projectIdentity: 102n, firstGraph: { graphExtra: true }, secondGraph: { moveFirstNode: 20 }, maximum: 101 }),
  });
  assert.equal(plan.status, 'ready');
  assert.equal(plan.graphStructureEdits?.length, 0);
  assert.equal(plan.graphPresentationEdits?.length, 1);
  assert.equal(plan.gameplayValueEdits?.length, 2);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), graphFixture({ firstGraph: { graphExtra: true, variableValue: 6 },
    secondGraph: { moveFirstNode: 20 }, maximum: 101 }));
});

test('primitive-only graph edits keep the existing independent value review', () => {
  const inputs = graphFixtureInputs();
  const plan = planControlledProjectMerge({ ...inputs,
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { inputValue: 55 } }),
    incomingEdited: graphFixture({ projectIdentity: 102n, firstGraph: { variableValue: 6 }, maximum: 101 }),
  });
  assert.equal(plan.status, 'ready');
  assert.equal(plan.graphStructureEdits?.length, 0);
  assert.equal(plan.gameplayValueEdits?.length, 3);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), graphFixture({ firstGraph: { inputValue: 55, variableValue: 6 }, maximum: 101 }));
});

test('display mutations cannot alter owned graph decisions or remove required conflict choices', () => {
  const inputs = graphFixtureInputs();
  const plan = planControlledProjectMerge({ ...inputs,
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { addNode: true } }),
    incomingEdited: graphFixture({ projectIdentity: 102n, firstGraph: { moveFirstNode: 20 } }),
  });
  const identity = plan.graphStructureEdits![0]!.id;
  plan.graphStructureEdits!.length = 0;
  plan.status = 'ready';
  inputs.localEdited.fill(0);
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve/);
  assert.throws(() => resolveControlledProjectMerge(structuredClone(plan), { [identity]: 'local' }), /no longer available/);
  assert.deepEqual(resolveControlledProjectMerge(plan, { [identity]: 'local' }), graphFixture({ firstGraph: { addNode: true } }));
});

test('unknown changed graph metadata and controls with altered graphs block controlled export', () => {
  const inputs = graphFixtureInputs();
  assert.throws(() => planControlledProjectMerge({ ...inputs,
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { graphExtra: true } }),
  }), /My copy:/);
  assert.throws(() => planControlledProjectMerge({ ...inputs,
    localControl: graphFixture({ projectIdentity: 101n, firstGraph: { moveFirstNode: 20 } }),
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { moveFirstNode: 30 } }),
  }), /My copy:/);
});
