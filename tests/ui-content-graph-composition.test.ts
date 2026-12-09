import assert from 'node:assert/strict';
import test from 'node:test';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { uiContentFixture } from './fixtures/ui-content-fixtures.ts';
import type { UiContentFixtureNodeOptions } from './fixtures/ui-content-fixtures.ts';

function controls(first: Partial<UiContentFixtureNodeOptions> = {}): UiContentFixtureNodeOptions[] {
  return [{ identity: 1001n, name: 'Panel', children: [1002n], ...first }, { identity: 1002n, name: 'Panel', parent: 1001n }];
}
const localGraph = { addNode: true };
const incomingGraph = { moveFirstNode: 40, inputValue: 55, comment: 'Keep graph choices together' };
function inputs() {
  return {
    baseline: uiContentFixture(), localControl: uiContentFixture({ projectIdentity: 101n }),
    incomingControl: uiContentFixture({ projectIdentity: 102n }), confirmedUntouchedControls: true,
    localEdited: uiContentFixture({ projectIdentity: 101n, firstGraph: localGraph,
      uiNodes: controls({ text: 'Local text', platforms: { 0: { position: [30, 20] } } }) }),
    incomingEdited: uiContentFixture({ projectIdentity: 102n, firstGraph: incomingGraph,
      uiNodes: controls({ text: 'Incoming text', fontSize: 32, platforms: { 1: { size: [180, 90] } } }) }),
  };
}

test('whole-graph promotion keeps independent UI text, fonts and layout exact for all graph and text source choices', () => {
  const sourceInputs = inputs(), plan = planControlledProjectMerge(sourceInputs);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.graphStructureEdits?.length, 1);
  assert.equal(plan.graphPresentationEdits?.length, 0);
  assert.equal(plan.gameplayValueEdits?.length, 0);
  assert.equal(plan.uiPropertyEdits?.length, 2);
  assert.equal(plan.uiContentEdits?.length, 2);
  const graphConflict = plan.graphStructureEdits![0]!;
  const textConflict = plan.uiContentEdits!.find(review => review.kind === 'text')!;
  assert.equal(graphConflict.source, 'conflict');
  assert.equal(textConflict.source, 'conflict');
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /conflict/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [textConflict.id]: 'base' }), /graph conflict/);
  assert.throws(() => resolveControlledProjectMerge(plan, { [graphConflict.id]: 'base' }), /UI content conflict/);
  for (const graphSource of ['base', 'local', 'incoming'] as const) {
    for (const textSource of ['base', 'local', 'incoming'] as const) {
      const expected = uiContentFixture({ firstGraph: { base: {}, local: localGraph, incoming: incomingGraph }[graphSource],
        uiNodes: controls({ text: { base: 'Ready', local: 'Local text', incoming: 'Incoming text' }[textSource], fontSize: 32,
          platforms: { 0: { position: [30, 20] }, 1: { size: [180, 90] } } }) });
      assert.deepEqual(resolveControlledProjectMerge(plan, { [graphConflict.id]: graphSource, [textConflict.id]: textSource }), expected);
    }
  }
  const reverse = planControlledProjectMerge({ ...sourceInputs, localControl: sourceInputs.incomingControl,
    localEdited: sourceInputs.incomingEdited, incomingControl: sourceInputs.localControl, incomingEdited: sourceInputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reverse, { [graphConflict.id]: 'local', [textConflict.id]: 'incoming' }),
    uiContentFixture({ firstGraph: incomingGraph, uiNodes: controls({ text: 'Local text', fontSize: 32,
      platforms: { 0: { position: [30, 20] }, 1: { size: [180, 90] } } }) }));
});

test('graph promotion cannot conceal an opaque UI change next to eligible content and layout', () => {
  const sourceInputs = inputs();
  sourceInputs.localEdited = uiContentFixture({ projectIdentity: 101n, firstGraph: localGraph,
    uiNodes: controls({ text: 'Local text', opaqueValue: 99n, platforms: { 0: { position: [30, 20] } } }) });
  assert.throws(() => planControlledProjectMerge(sourceInputs), /Unsupported UI/);
});
