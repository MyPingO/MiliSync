import assert from 'node:assert/strict';
import test from 'node:test';
import { planMixedStandaloneTrial, resolveMixedStandaloneTrial } from '../src/core/mixed-standalone-trial.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import { planStandaloneAdditionTrial } from '../src/core/standalone-addition-trial.ts';
import { encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { syntheticStandaloneSave, standaloneFixtureIdentities } from './fixtures/standalone-addition-fixtures.ts';
import type { MergeSource } from '../src/core/types.ts';

const templateIdentity = standaloneFixtureIdentities.template;
const localIdentity = 0x40401000n;
const disjointIdentity = 0x40401001n;
const localAddition = { identity: localIdentity, name: 'Local new scenery', position: { x: 11 } };
const incomingAddition = { identity: localIdentity, name: 'Incoming new scenery', position: { z: 19 } };
const otherAddition = { identity: disjointIdentity, name: 'Other new scenery', rotation: { y: 45 } };
const remappedAddition = { ...incomingAddition, identity: disjointIdentity + 1n };

function copies() {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 5 } }, localAddition] });
  const incoming = syntheticStandaloneSave({ entities: [{ rotation: { y: 90 }, scale: { z: 2 } }, incomingAddition, otherAddition] });
  const expected = syntheticStandaloneSave({ entities: [{ position: { x: 5 }, rotation: { y: 90 }, scale: { z: 2 } },
    localAddition, remappedAddition, otherAddition] });
  return { base, local, incoming, expected };
}

test('mixed collision preserves both new records, disjoint additions and all three existing vectors', () => {
  const { base, local, incoming, expected } = copies();
  const snapshots = [base.slice(), local.slice(), incoming.slice()];
  assert.equal(planMerge(base, local, incoming).status, 'blocked');
  assert.equal(planStandaloneAdditionTrial(base, local, incoming).status, 'blocked');
  const plan = planMixedStandaloneTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.localAdditions, 1);
  assert.equal(plan.incomingAdditions, 2);
  assert.equal(plan.changes.length, 3);
  assert.deepEqual(plan.mappings, [{ originalIdentity: localIdentity.toString(), incomingIdentity: remappedAddition.identity.toString() }]);
  assert.deepEqual(resolveMixedStandaloneTrial(plan, {}), expected);
  assert.deepEqual([base, local, incoming], snapshots);
});

test('disjoint and one-sided additions combine with independently edited existing records', () => {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 5 } }, localAddition] });
  const incoming = syntheticStandaloneSave({ entities: [{ rotation: { y: 90 } }, otherAddition] });
  const expected = syntheticStandaloneSave({ entities: [{ position: { x: 5 }, rotation: { y: 90 } }, localAddition, otherAddition] });
  const plan = planMixedStandaloneTrial(base, local, incoming);
  assert.deepEqual(plan.mappings, []);
  assert.deepEqual(resolveMixedStandaloneTrial(plan, {}), expected);
  const transformOnly = syntheticStandaloneSave({ entities: [{ rotation: { y: 90 } }] });
  const oneSided = planMixedStandaloneTrial(base, local, transformOnly);
  assert.equal(oneSided.incomingAdditions, 0);
  assert.deepEqual(resolveMixedStandaloneTrial(oneSided, {}), syntheticStandaloneSave({ entities: [
    { position: { x: 5 }, rotation: { y: 90 } }, localAddition,
  ] }));
  const reversed = planMixedStandaloneTrial(base, transformOnly, local);
  assert.equal(reversed.localAdditions, 0);
  assert.deepEqual(resolveMixedStandaloneTrial(reversed, {}), syntheticStandaloneSave({ entities: [
    { position: { x: 5 }, rotation: { y: 90 } }, localAddition,
  ] }));
});

test('every whole-vector and envelope selection retains both additions', () => {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 5 } }, localAddition],
    metadata: { first: 3n, second: 4n }, metadataFirst: true });
  const incoming = syntheticStandaloneSave({ entities: [{ position: { z: 7 }, rotation: { y: 90 } }, incomingAddition],
    metadata: { first: 5n, second: 6n } });
  const plan = planMixedStandaloneTrial(base, local, incoming);
  const vectorConflict = 'transform:' + templateIdentity + ':position';
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), [vectorConflict, 'save-envelope']);
  assert.throws(() => resolveMixedStandaloneTrial(plan, {}));
  for (const vectorSource of ['base', 'local', 'incoming'] as const) {
    for (const envelopeSource of ['base', 'local', 'incoming'] as const) {
      const expected = syntheticStandaloneSave({
        entities: [{ position: vectorSource === 'local' ? { x: 5 } : vectorSource === 'incoming' ? { z: 7 } : {},
          rotation: { y: 90 } }, localAddition, { ...incomingAddition, identity: disjointIdentity }],
        ...(envelopeSource === 'local' ? { metadata: { first: 3n, second: 4n }, metadataFirst: true }
          : envelopeSource === 'incoming' ? { metadata: { first: 5n, second: 6n } } : {}),
      });
      assert.deepEqual(resolveMixedStandaloneTrial(plan, { [vectorConflict]: vectorSource, 'save-envelope': envelopeSource }), expected);
    }
  }
  assert.throws(() => resolveMixedStandaloneTrial(plan, { [vectorConflict]: 'local', 'save-envelope': 'base', extra: 'base' }));
  assert.throws(() => resolveMixedStandaloneTrial(plan, { [vectorConflict]: 'both' as MergeSource, 'save-envelope': 'base' }));
  const getter = Object.defineProperty({ 'save-envelope': 'base' as const }, vectorConflict, { get: () => 'local' });
  assert.throws(() => resolveMixedStandaloneTrial(plan, getter));
});

test('unsupported changes cannot disappear when splitting the source', () => {
  const { base, local } = copies();
  const variants = [
    syntheticStandaloneSave({ entities: [{ name: 'Renamed existing object' }, otherAddition] }),
    syntheticStandaloneSave({ entities: [{ extraFields: [encodeUnsignedField(91, 1n)] }, otherAddition] }),
    syntheticStandaloneSave({ entities: [otherAddition] }),
    syntheticStandaloneSave({ entities: [otherAddition, {}] }),
    syntheticStandaloneSave({ entities: [{}, otherAddition], otherRoots: [encodeBytesField(100, Uint8Array.of(0, 255, 128, 18))] }),
    syntheticStandaloneSave({ entities: [{}, otherAddition], otherRoots: [encodeBytesField(27, Uint8Array.of(0))] }),
    syntheticStandaloneSave({ entities: [{}, otherAddition], groups: [{ identity: 2n, members: [templateIdentity] }] }),
    syntheticStandaloneSave({ entities: [{}, otherAddition], groupTrailingFields: [encodeUnsignedField(91, 1n)] }),
    syntheticStandaloneSave({ entities: [{}, localAddition] }),
    syntheticStandaloneSave({ entities: [{}, { ...otherAddition, assetId: standaloneFixtureIdentities.otherModel }] }),
  ];
  for (const incoming of variants) assert.throws(() => planMixedStandaloneTrial(base, local, incoming));
});

function floatForIdentity(identity: bigint): number {
  const bytes = new Uint8Array(4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, Number(identity), true);
  return view.getFloat32(0, true);
}

test('complete-source identity screening catches bytes removed by the addition-only projection', () => {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 5 } }, localAddition] });
  for (const identity of [localIdentity, disjointIdentity]) {
    const incoming = syntheticStandaloneSave({ entities: [{ position: { x: floatForIdentity(identity) } }, incomingAddition] });
    assert.throws(() => planMixedStandaloneTrial(base, local, incoming), /outside its approved fields/);
  }
});

test('mutating public plans or caller input cannot change a retained resolution', () => {
  const { base, local, incoming, expected } = copies();
  const plan = planMixedStandaloneTrial(base, local, incoming);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.mappings.length = 0;
  plan.changes.length = 0;
  plan.conflicts.length = 0;
  const output = resolveMixedStandaloneTrial(plan, {});
  assert.deepEqual(output, expected);
  output.fill(0);
  assert.deepEqual(resolveMixedStandaloneTrial(plan, {}), expected);
  assert.throws(() => resolveMixedStandaloneTrial({ ...plan }, {}));
});

test('the mixed trial requires both kinds of changes and cannot authorize ordinary structural plans', () => {
  const base = syntheticStandaloneSave();
  const added = syntheticStandaloneSave({ entities: [{}, localAddition] });
  const moved = syntheticStandaloneSave({ entities: [{ position: { x: 5 } }] });
  assert.throws(() => planMixedStandaloneTrial(base, added, base), /at least one supported/);
  assert.throws(() => planMixedStandaloneTrial(base, moved, base), /at least one addition/);
  const plan = planMixedStandaloneTrial(base, added, moved);
  assert.throws(() => resolveMerge(plan as unknown as Parameters<typeof resolveMerge>[0], {}));
});

test('64 collisions combine with existing position, rotation and scale edits at the addition limit', () => {
  const localObjects = Array.from({ length: 64 }, (_, ordinal) => ({
    identity: 0x40401000n + BigInt(ordinal), name: 'Local ' + ordinal, position: { x: ordinal + 5 },
  }));
  const incomingObjects = localObjects.map((object, ordinal) => ({
    ...object, name: 'Incoming ' + ordinal, position: { z: ordinal + 3 },
  }));
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 10 } }, ...localObjects] });
  const incoming = syntheticStandaloneSave({ entities: [{ rotation: { y: 45 }, scale: { x: 2 } }, ...incomingObjects] });
  const expected = syntheticStandaloneSave({ entities: [{ position: { x: 10 }, rotation: { y: 45 }, scale: { x: 2 } },
    ...localObjects, ...incomingObjects.map(object => ({ ...object, identity: object.identity + 64n }))] });
  const plan = planMixedStandaloneTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.mappings.length, 64);
  assert.equal(plan.changes.length, 3);
  assert.deepEqual(resolveMixedStandaloneTrial(plan, {}), expected);
});
