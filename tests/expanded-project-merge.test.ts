import assert from 'node:assert/strict';
import test from 'node:test';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { resolveProjectMerge } from '../src/core/project-merge.ts';
import { expandedProjectFixture, expandedProjectInputs, expandedLocalOptions, expandedIncomingOptions, expandedMergedOptions } from './fixtures/expanded-project-fixtures.ts';
import type { ExpandedProjectFixtureOptions } from './fixtures/expanded-project-fixtures.ts';
import { uiPropertyFixture } from './fixtures/ui-property-fixtures.ts';
import type { UiFixtureNodeOptions } from './fixtures/ui-property-fixtures.ts';

function panelPosition(horizontal: number): UiFixtureNodeOptions[] {
  return [{ identity: 1001n, name: 'Panel', children: [1002n], platforms: { 0: { position: [horizontal, 20] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n }];
}

test('one controlled merge combines structured values, same-node graph properties, UI, scene and Lua exactly in either order', () => {
  const inputs = expandedProjectInputs(expandedLocalOptions, expandedIncomingOptions);
  const originals = structuredClone(inputs);
  const expected = expandedProjectFixture(expandedMergedOptions);
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.gameplayValueEdits?.length, 5);
  assert.equal(plan.graphPresentationEdits?.length, 2);
  assert.equal(plan.uiPropertyEdits?.length, 3);
  assert.equal(plan.graphStructureEdits?.length, 0);
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.luaSourceEdits?.length, 2);
  assert.equal(plan.controlledProject?.local.graphPresentationChanges, 1);
  assert.equal(plan.controlledProject?.incoming.uiPropertyChanges, 2);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  const reversed = planControlledProjectMerge({ ...inputs,
    localControl: inputs.incomingControl, incomingControl: inputs.localControl,
    localEdited: inputs.incomingEdited, incomingEdited: inputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, {}), expected);
  assert.deepEqual(inputs, originals);
  assert.throws(() => resolveProjectMerge(plan, {}), /no longer available/);
});

test('all structured value, graph position and UI conflict combinations retain the chosen complete properties', () => {
  const local: ExpandedProjectFixtureOptions = { vector: [2, 0, 3], graphPosition: [30, 20], uiNodes: panelPosition(11) };
  const incoming: ExpandedProjectFixtureOptions = { vector: [3, 0, 3], graphPosition: [40, 20], uiNodes: panelPosition(12) };
  const plan = planControlledProjectMerge(expandedProjectInputs(local, incoming));
  assert.equal(plan.status, 'conflicts');
  const gameplayIdentity = plan.gameplayValueEdits![0]!.id;
  const presentationIdentity = plan.graphPresentationEdits![0]!.id;
  const interfaceIdentity = plan.uiPropertyEdits![0]!.id;
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [interfaceIdentity]: 'incoming' }), /Resolve/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [interfaceIdentity]: 'incoming', [presentationIdentity]: 'base' }), /Resolve/);
  const options: Record<'base' | 'local' | 'incoming', ExpandedProjectFixtureOptions> = { base: {}, local, incoming };
  for (const gameplaySource of ['base', 'local', 'incoming'] as const) {
    for (const presentationSource of ['base', 'local', 'incoming'] as const) {
      for (const interfaceSource of ['base', 'local', 'incoming'] as const) {
        const expected = expandedProjectFixture({ vector: options[gameplaySource].vector,
          graphPosition: options[presentationSource].graphPosition, uiNodes: options[interfaceSource].uiNodes });
        assert.deepEqual(resolveControlledProjectMerge(plan, {
          [gameplayIdentity]: gameplaySource, [presentationIdentity]: presentationSource, [interfaceIdentity]: interfaceSource,
        }), expected);
      }
    }
  }
});

test('an attached note removal remains visible and combines with values and UI properties', () => {
  const plan = planControlledProjectMerge(expandedProjectInputs({ graphAnnotation: null, nodeVector: [9, 8, 7] },
    { graphPosition: [50, 60], uiNodes: panelPosition(30) }));
  const removal = plan.graphPresentationEdits!.find(review => review.property === 'annotation')!;
  assert.equal(removal.local, null);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expandedProjectFixture({
    graphAnnotation: null, nodeVector: [9, 8, 7], graphPosition: [50, 60], uiNodes: panelPosition(30),
  }));
});

test('structural changes promote their whole graph while independent UI properties remain composable', () => {
  const inputs = {
    baseline: uiPropertyFixture(), localControl: uiPropertyFixture({ projectIdentity: 101n }),
    incomingControl: uiPropertyFixture({ projectIdentity: 102n }), confirmedUntouchedControls: true,
    localEdited: uiPropertyFixture({ projectIdentity: 101n, firstGraph: { addNode: true }, uiNodes: panelPosition(30) }),
    incomingEdited: uiPropertyFixture({ projectIdentity: 102n, firstGraph: { moveFirstNode: 40, inputValue: 55, comment: 'Keep together' } }),
  };
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.graphStructureEdits?.length, 1);
  assert.equal(plan.graphPresentationEdits?.length, 0);
  assert.equal(plan.gameplayValueEdits?.length, 0);
  assert.equal(plan.uiPropertyEdits?.length, 1);
  const graphIdentity = plan.graphStructureEdits![0]!.id;
  const firstGraphs = { base: {}, local: { addNode: true }, incoming: { moveFirstNode: 40, inputValue: 55, comment: 'Keep together' } };
  for (const source of ['base', 'local', 'incoming'] as const) {
    assert.deepEqual(resolveControlledProjectMerge(plan, { [graphIdentity]: source }),
      uiPropertyFixture({ firstGraph: firstGraphs[source], uiNodes: panelPosition(30) }));
  }
});

test('whole-graph changes compose with standalone values and presentation in another graph', () => {
  const plan = planControlledProjectMerge({
    baseline: uiPropertyFixture(), localControl: uiPropertyFixture({ projectIdentity: 101n }),
    incomingControl: uiPropertyFixture({ projectIdentity: 102n }), confirmedUntouchedControls: true,
    localEdited: uiPropertyFixture({ projectIdentity: 101n, firstGraph: { addNode: true }, secondGraph: { moveFirstNode: 40, inputValue: 55 } }),
    incomingEdited: uiPropertyFixture({ projectIdentity: 102n, secondGraph: { comment: 'Independent note', variableValue: 6 }, uiNodes: panelPosition(30) }),
  });
  assert.equal(plan.status, 'ready');
  assert.equal(plan.graphStructureEdits?.length, 1);
  assert.equal(plan.graphPresentationEdits?.length, 2);
  assert.equal(plan.gameplayValueEdits?.length, 2);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), uiPropertyFixture({ firstGraph: { addNode: true },
    secondGraph: { moveFirstNode: 40, inputValue: 55, comment: 'Independent note', variableValue: 6 }, uiNodes: panelPosition(30) }));
});

test('unsupported UI context remains blocked when mixed with otherwise admitted gameplay and graph edits', () => {
  const changedNodes = panelPosition(30);
  changedNodes[0]!.opaqueValue = 8n;
  assert.throws(() => planControlledProjectMerge(expandedProjectInputs({ vector: [7, 8, 9], graphPosition: [40, 50], uiNodes: changedNodes })),
    /My copy:.*UI/);
});

test('owned mixed decisions survive caller mutations and reject forged, inherited or automatic choices', () => {
  const inputs = expandedProjectInputs({ vector: [2, 0, 3], graphPosition: [30, 20], uiNodes: panelPosition(11) },
    { vector: [3, 0, 3], graphPosition: [40, 20], uiNodes: panelPosition(12) });
  const plan = planControlledProjectMerge(inputs);
  const gameplayIdentity = plan.gameplayValueEdits![0]!.id;
  const presentationIdentity = plan.graphPresentationEdits![0]!.id;
  const interfaceIdentity = plan.uiPropertyEdits![0]!.id;
  const choices = { [gameplayIdentity]: 'local', [presentationIdentity]: 'incoming', [interfaceIdentity]: 'base' } as const;
  inputs.localEdited.fill(0);
  plan.gameplayValueEdits!.length = 0;
  plan.graphPresentationEdits!.length = 0;
  plan.uiPropertyEdits!.length = 0;
  plan.status = 'ready';
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve/);
  assert.throws(() => resolveControlledProjectMerge(structuredClone(plan), choices), /no longer available/);
  assert.throws(() => resolveControlledProjectMerge(plan, Object.create(choices)), /explicit source/);
  assert.throws(() => resolveControlledProjectMerge(plan, { ...choices, 'ui-property:invented': 'local' }), /Unknown/);
  assert.throws(() => resolveControlledProjectMerge(plan, { ...choices, 'graph-presentation:invented': 'local' }), /Unknown/);
  let getterInvoked = false;
  const withGetter = Object.defineProperty({ ...choices }, 'hidden', { get() { getterInvoked = true; return 'local'; } });
  assert.throws(() => resolveControlledProjectMerge(plan, withGetter), /explicit source/);
  assert.equal(getterInvoked, false);
  assert.deepEqual(resolveControlledProjectMerge(plan, choices), expandedProjectFixture({ vector: [2, 0, 3], graphPosition: [40, 20] }));
  const automatic = planControlledProjectMerge(expandedProjectInputs({ uiNodes: panelPosition(30) }));
  assert.throws(() => resolveControlledProjectMerge(automatic, { [automatic.uiPropertyEdits![0]!.id]: 'base' }), /Unknown/);
});

test('script, structured value, graph position and UI choices compose in all 81 combinations', () => {
  const local: ExpandedProjectFixtureOptions = { firstSource: 'return 11\n', position: 8, vector: [2, 0, 3],
    graphPosition: [30, 20], uiNodes: panelPosition(11) };
  const incoming: ExpandedProjectFixtureOptions = { firstSource: 'return 99\n', secondSource: 'return 22\n', vector: [3, 0, 3],
    graphPosition: [40, 20], uiNodes: panelPosition(12) };
  const inputs = expandedProjectInputs(local, incoming);
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'conflicts', JSON.stringify(plan.blockers));
  assert.equal(plan.luaSourceConflicts?.length, 1);
  const scriptIdentity = plan.luaSourceConflicts![0]!.id;
  const valueIdentity = plan.gameplayValueEdits![0]!.id;
  const graphIdentity = plan.graphPresentationEdits![0]!.id;
  const uiIdentity = plan.uiPropertyEdits![0]!.id;
  assert.throws(() => resolveControlledProjectMerge(plan, { [valueIdentity]: 'local', [graphIdentity]: 'local', [uiIdentity]: 'local' }), /Resolve every Lua source/);
  const options: Record<'base' | 'local' | 'incoming', ExpandedProjectFixtureOptions> = { base: {}, local, incoming };
  const sources = ['base', 'local', 'incoming'] as const;
  for (const scriptSource of sources) for (const valueSource of sources) for (const graphSource of sources) for (const uiSource of sources) {
    const expected = expandedProjectFixture({ position: 8, secondSource: 'return 22\n',
      firstSource: options[scriptSource].firstSource, vector: options[valueSource].vector,
      graphPosition: options[graphSource].graphPosition, uiNodes: options[uiSource].uiNodes });
    assert.deepEqual(resolveControlledProjectMerge(plan, {
      [scriptIdentity]: scriptSource, [valueIdentity]: valueSource, [graphIdentity]: graphSource, [uiIdentity]: uiSource,
    }), expected);
  }
  plan.luaSourceConflicts![0]!.sources.incoming.text = 'forged';
  plan.luaSourceConflicts!.length = 0;
  assert.throws(() => resolveControlledProjectMerge(plan, { [valueIdentity]: 'local', [graphIdentity]: 'local', [uiIdentity]: 'local' }), /Resolve every Lua source/);
  assert.deepEqual(resolveControlledProjectMerge(plan, {
    [scriptIdentity]: 'incoming', [valueIdentity]: 'local', [graphIdentity]: 'local', [uiIdentity]: 'local',
  }), expandedProjectFixture({ ...local, firstSource: incoming.firstSource, secondSource: incoming.secondSource }));
});
