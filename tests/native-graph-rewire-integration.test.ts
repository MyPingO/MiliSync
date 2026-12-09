import assert from 'node:assert/strict';
import test from 'node:test';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { applyControlledGraphEdits, stripControlledGraphEdits } from '../src/core/graph-structure-edits.ts';
import { planGraphStructureEdits, resolveGraphStructureEdits } from '../src/core/graph-structure-plan.ts';
import { nativeRewireFixture, nativeRewireFixtureInputs } from './fixtures/native-graph-rewire-fixtures.ts';

test('native retargets survive complete graph extraction and application with opaque records unchanged', () => {
  const baseline = nativeRewireFixture();
  const control = nativeRewireFixture({ projectIdentity: 101n });
  const edited = nativeRewireFixture({ projectIdentity: 101n, firstGraph: { firstTarget: 2n } });
  const originalCopies = [baseline.slice(), control.slice(), edited.slice()];
  const extracted = stripControlledGraphEdits(baseline, control, edited);
  assert.equal(extracted.edits.length, 1);
  assert.deepEqual(extracted.stripped, control);
  assert.deepEqual(extracted.edits[0]!.changes, { addedNodes: 0, removedNodes: 0, changedNodes: 1,
    changedConnections: 1, changedVariables: 0, changedAnnotations: 0 });
  assert.deepEqual(applyControlledGraphEdits(control, extracted.edits), edited);
  assert.deepEqual(applyControlledGraphEdits(baseline, extracted.edits), nativeRewireFixture({ firstGraph: { firstTarget: 2n } }));
  assert.deepEqual([baseline, control, edited], originalCopies);
});

test('native retargets combine with independent scene, Lua and linked values in both contributor orders', () => {
  const inputs = nativeRewireFixtureInputs();
  const originals = structuredClone(inputs);
  const expected = nativeRewireFixture({ position: 8, maximum: 101, firstSource: 'return 11\n', secondSource: 'return 22\n',
    firstGraph: { firstTarget: 2n }, secondGraph: { firstTarget: 5n } });
  for (const reversed of [false, true]) {
    const plan = planControlledProjectMerge(reversed ? { ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
      incomingControl: inputs.localControl, incomingEdited: inputs.localEdited } : inputs);
    assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
    assert.equal(plan.graphStructureEdits?.length, 2);
    assert.equal(plan.gameplayValueEdits?.length, 1);
    assert.equal(plan.luaSourceEdits?.length, 2);
    assert.equal(plan.changes.length, 1);
    assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  }
  assert.deepEqual(inputs, originals);
});

test('competing witnessed retargets require one complete graph choice and preserve unrelated edits', () => {
  const inputs = nativeRewireFixtureInputs();
  inputs.incomingEdited = nativeRewireFixture({ projectIdentity: 102n, maximum: 101, secondSource: 'return 22\n', firstGraph: { firstTarget: 5n } });
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.graphStructureEdits?.length, 1);
  const review = plan.graphStructureEdits![0]!;
  assert.equal(review.source, 'conflict');
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve every graph conflict/);
  const targets = { base: 1n, local: 2n, incoming: 5n };
  for (const source of ['base', 'local', 'incoming'] as const) assert.deepEqual(resolveControlledProjectMerge(plan, { [review.id]: source }),
    nativeRewireFixture({ position: 8, maximum: 101, firstSource: 'return 11\n', secondSource: 'return 22\n', firstGraph: { firstTarget: targets[source] } }));
});

test('private whole graph decisions withstand caller mutation and refuse changed output context', () => {
  const baseline = nativeRewireFixture();
  const edited = nativeRewireFixture({ firstGraph: { firstTarget: 2n } });
  const extracted = stripControlledGraphEdits(baseline, baseline, edited);
  const graphPlan = planGraphStructureEdits(extracted.edits, []);
  extracted.edits[0]!.edited.fill(0);
  graphPlan.reviews.length = 0;
  assert.deepEqual(resolveGraphStructureEdits(baseline, graphPlan, {}), edited);
  assert.throws(() => resolveGraphStructureEdits(nativeRewireFixture({ firstGraph: { firstPosition: 20 } }), graphPlan, {}), /selected graph context/);
  assert.throws(() => resolveGraphStructureEdits(baseline, structuredClone(graphPlan), {}), /no longer available/);
});

test('unsupported retargets cannot escape through the controlled graph fallback', () => {
  const inputs = nativeRewireFixtureInputs();
  for (const firstGraph of [
    { firstTarget: 999n }, { firstTarget: 2n, firstInputType: 3n }, { firstTarget: 2n, firstLiteral: 2 },
    { firstTarget: 2n, boundInput: true }, { firstTarget: 2n, metadata: 6n },
    { firstTarget: 4n, secondTarget: 3n }, { firstTarget: 3n },
  ]) {
    const edited = nativeRewireFixture({ projectIdentity: 101n, firstGraph });
    assert.throws(() => stripControlledGraphEdits(inputs.baseline, inputs.localControl, edited));
    assert.throws(() => planControlledProjectMerge({ ...inputs, localEdited: edited }), /My copy:/);
  }
});

test('native graph controls must retain the exact shared graph and independent edits remain whole graph choices', () => {
  const inputs = nativeRewireFixtureInputs();
  const changedControl = nativeRewireFixture({ projectIdentity: 101n, firstGraph: { firstTarget: 5n } });
  assert.throws(() => planControlledProjectMerge({ ...inputs, localControl: changedControl }), /shared ancestor/);
  const differentInputs = { ...inputs, incomingEdited: nativeRewireFixture({ projectIdentity: 102n, firstGraph: { secondTarget: 5n } }) };
  const plan = planControlledProjectMerge(differentInputs);
  assert.equal(plan.status, 'conflicts');
  const review = plan.graphStructureEdits![0]!;
  assert.equal(review.source, 'conflict');
  for (const source of ['local', 'incoming'] as const) assert.deepEqual(resolveControlledProjectMerge(plan, { [review.id]: source }),
    nativeRewireFixture({ position: 8, firstSource: 'return 11\n', firstGraph: source === 'local' ? { firstTarget: 2n } : { secondTarget: 5n } }));
});

test('connection additions and removals survive independent controls and preserve exact whole graph bytes', () => {
  const baselineOptions = { firstGraph: { firstConnected: false } };
  const inputs = {
    baseline: nativeRewireFixture(baselineOptions),
    localControl: nativeRewireFixture({ ...baselineOptions, projectIdentity: 101n }),
    localEdited: nativeRewireFixture({ projectIdentity: 101n, position: 8, firstGraph: { firstTarget: 2n } }),
    incomingControl: nativeRewireFixture({ ...baselineOptions, projectIdentity: 102n }),
    incomingEdited: nativeRewireFixture({ ...baselineOptions, projectIdentity: 102n, maximum: 101, secondGraph: { firstConnected: false } }),
    confirmedUntouchedControls: true,
  };
  const expected = nativeRewireFixture({ position: 8, maximum: 101, firstGraph: { firstTarget: 2n }, secondGraph: { firstConnected: false } });
  for (const reversed of [false, true]) {
    const plan = planControlledProjectMerge(reversed ? { ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
      incomingControl: inputs.localControl, incomingEdited: inputs.localEdited } : inputs);
    assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
    assert.equal(plan.graphStructureEdits?.length, 2);
    const reviews = plan.graphStructureEdits!;
    assert.ok(reviews.some(review => review.base.connections !== review.local.connections || review.base.connections !== review.incoming.connections));
    assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  }
});

test('retarget versus removal remains a complete graph choice with accurate connection counts', () => {
  const inputs = nativeRewireFixtureInputs();
  inputs.incomingEdited = nativeRewireFixture({ projectIdentity: 102n, firstGraph: { firstConnected: false } });
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'conflicts');
  const review = plan.graphStructureEdits![0]!;
  assert.equal(review.incoming.connections, review.base.connections - 1);
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve every graph conflict/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    assert.deepEqual(resolveControlledProjectMerge(plan, { [review.id]: source }), nativeRewireFixture({ position: 8, firstSource: 'return 11\n',
      firstGraph: source === 'incoming' ? { firstConnected: false } : source === 'local' ? { firstTarget: 2n } : {} }));
  }
});
