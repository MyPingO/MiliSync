import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { compareGil, planMerge, resolveMerge } from '../src/core/merge.ts';
import { parseGil } from '../src/core/gil.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial } from '../src/core/standalone-addition-trial.ts';
import { locateStandaloneAdditionSource } from '../src/core/standalone-addition-source.ts';
import { encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { standaloneFixtureIdentities, syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';
import type { MergePlan, MergeSource } from '../src/core/types.ts';

const localObject = { identity: standaloneFixtureIdentities.local, name: 'Local scenery', position: { x: 3 } };
const incomingObject = { identity: standaloneFixtureIdentities.incoming, name: 'Incoming scenery', position: { z: 5 } };

function fixtureCopies() {
  return {
    base: syntheticStandaloneSave(),
    local: syntheticStandaloneSave({ entities: [{}, localObject] }),
    incoming: syntheticStandaloneSave({ entities: [{}, incomingObject] }),
    expected: syntheticStandaloneSave({ entities: [{}, localObject, incomingObject] }),
  };
}

test('ordinary comparison and export admit exactly the disjoint standalone trial union', () => {
  const { base, local, incoming, expected } = fixtureCopies();
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.changes.length, 0);
  assert.deepEqual(plan.additions?.map(addition => [addition.source, addition.entityId, addition.name]), [
    ['local', localObject.identity.toString(), localObject.name],
    ['incoming', incomingObject.identity.toString(), incomingObject.name],
  ]);
  assert.deepEqual(plan.localChanges.map(change => change.kind), ['addition']);
  assert.deepEqual(plan.incomingChanges.map(change => change.kind), ['addition']);
  assert.deepEqual(compareGil(base, local).changes, plan.localChanges);
  assert.deepEqual(compareGil(base, incoming).changes.map(change => change.kind), ['addition']);
  assert.deepEqual(resolveMerge(plan, {}), expected);
  assert.deepEqual(resolveMerge(plan, {}), resolveStandaloneAdditionTrial(planStandaloneAdditionTrial(base, local, incoming), {}));
  assert.deepEqual(resolveMerge(planMerge(base, base, incoming), {}), incoming);
  assert.deepEqual(resolveMerge(planMerge(base, local, base), {}), local);
});

test('every explicit envelope choice preserves both additions; missing or extra choices cannot export', () => {
  const { base } = fixtureCopies();
  const local = syntheticStandaloneSave({ entities: [{}, localObject], metadata: { first: 3n, second: 4n }, metadataFirst: true });
  const incoming = syntheticStandaloneSave({ entities: [{}, incomingObject], metadata: { first: 5n, second: 6n } });
  const plan = planMerge(base, local, incoming);
  const trial = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts', JSON.stringify(plan.blockers));
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), ['save-envelope']);
  assert.deepEqual(plan.localChanges.map(change => change.kind), ['addition', 'metadata']);
  assert.throws(() => resolveMerge(plan, {}));
  for (const source of ['base', 'local', 'incoming'] as const) {
    assert.deepEqual(resolveMerge(plan, { 'save-envelope': source }), resolveStandaloneAdditionTrial(trial, { 'save-envelope': source }));
  }
  assert.throws(() => resolveMerge(plan, { 'save-envelope': 'local', unknown: 'base' }));
  assert.throws(() => resolveMerge(plan, { 'save-envelope': 'both' as MergeSource }));
});

test('a valid branch cannot hide a collision, deletion, existing edit, missing membership or unsupported addition', () => {
  const { base, local } = fixtureCopies();
  const variants = [
    [local, 'matching-concurrent-addition'],
    [syntheticStandaloneSave({ entities: [{}, { ...localObject, name: 'Different scenery' }] }), 'addition-id-collision'],
    [syntheticStandaloneSave({ entities: [] }), 'entity-deleted'],
    [syntheticStandaloneSave({ entities: [{ position: { x: 7 } }] }), 'entity-modified'],
    [syntheticStandaloneSave({ entities: [{}, incomingObject], groups: [{ identity: 2n, members: [standaloneFixtureIdentities.template] }] }), 'unsupported-addition-profile'],
    [syntheticStandaloneSave({ entities: [{}, { ...incomingObject, extraFields: [encodeUnsignedField(91, 7n)] }] }), 'unsupported-addition-profile'],
    [syntheticStandaloneSave({ entities: [{}, { ...incomingObject, assetId: standaloneFixtureIdentities.otherModel }] }), 'unverified-addition-model'],
    [syntheticStandaloneSave({ entities: [{}, incomingObject], otherRoots: [encodeUnsignedField(27, 5n)] }), 'root-layout'],
  ] as const;
  for (const [incoming, code] of variants) {
    const plan = planMerge(base, local, incoming);
    assert.equal(plan.status, 'blocked', code);
    assert.ok(plan.blockers.some(issue => issue.code === code), JSON.stringify(plan.blockers));
    assert.equal(plan.additions, undefined);
    plan.blockers.length = 0;
    plan.status = 'ready';
    assert.throws(() => resolveMerge(plan, {}));
  }
});

test('the admitted addition plan owns its bytes and cannot be reconstructed from a public summary', () => {
  const { base, local, incoming, expected } = fixtureCopies();
  const plan = planMerge(base, local, incoming);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.additions!.length = 0;
  plan.localChanges.length = 0;
  plan.incomingChanges.length = 0;
  plan.base.entities.length = 0;
  const output = resolveMerge(plan, {});
  assert.deepEqual(output, expected);
  output.fill(0);
  assert.deepEqual(resolveMerge(plan, {}), expected);
  assert.throws(() => resolveMerge({ ...plan }, {}));
  const trial = planStandaloneAdditionTrial(expected, expected, expected);
  assert.throws(() => resolveMerge(trial as unknown as MergePlan, {}));
});

test('transform-only merges retain the previous path and ignore unchanged unparsed registry contents', () => {
  const groups = [{ identity: 2n, members: [] }];
  const base = syntheticStandaloneSave({ groups });
  const local = syntheticStandaloneSave({ groups, entities: [{ position: { x: 9 } }] });
  const incoming = syntheticStandaloneSave({ groups, entities: [{ rotation: { y: 15 } }] });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.additions, undefined);
  assert.equal(plan.changes.length, 2);
  const output = parseGil(resolveMerge(plan, {}));
  assert.deepEqual(output.entities[0]!.object.transform!.position, { x: 9, y: 0, z: 0 });
  assert.deepEqual(output.entities[0]!.object.transform!.rotation, { x: 0, y: 15, z: 0 });
});

const nativeDirectory = process.env.MILISYNC_STANDALONE_ADDITION_DIRECTORY;
test('ordinary export reproduces the exact accepted private native trial and its returned collections', {
  skip: nativeDirectory ? false : 'Set MILISYNC_STANDALONE_ADDITION_DIRECTORY to the private standalone trial folder.',
}, () => {
  function load(path: string, hash: string): Uint8Array {
    const bytes = new Uint8Array(readFileSync(join(nativeDirectory!, path)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
    return bytes;
  }
  const base = load('reference-inputs/base.gil', '533205de425a1f794aa3d7f515d0426074fd9139fd73e0627fd0d574b346afee');
  const local = load('reference-inputs/local.gil', '2163c0c866611d1117678cd960f1d1e5a444c22bbd403851aac3401be23a3cd9');
  const incoming = load('reference-inputs/incoming.gil', '8b2b82e04e517e97e470344b3c59aa81ccf51322f61e02bd6347a5808646d5a0');
  const expected = load('MiliSync_Standalone_Addition_Trial.gil', 'be18e4e03ce2b0dfcae855a644234580ebc566cca381d5eb0d3b3db8b0a4e51a');
  const returned = load('native-return/MiliSync_Standalone_Addition_Trial Re-Export.gil', '040c4a072aa245715efdbd9c55de6c4ddbd4e341d50eb3beea4b32ce6813fd60');
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.additions?.length, 2);
  const output = resolveMerge(plan, {});
  assert.deepEqual(output, expected);
  const merged = locateStandaloneAdditionSource(parseGil(output));
  const native = locateStandaloneAdditionSource(parseGil(returned));
  assert.equal(native.entitiesByIdentity.size, 41);
  assert.equal(native.membership.size, 31);
  assert.deepEqual(merged.parsed.collection!.encoded, native.parsed.collection!.encoded);
  assert.deepEqual(merged.registry.encoded, native.registry.encoded);
});
