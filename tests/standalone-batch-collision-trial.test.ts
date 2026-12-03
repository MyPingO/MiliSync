import assert from 'node:assert/strict';
import test from 'node:test';
import { planStandaloneBatchCollisionTrial, resolveStandaloneBatchCollisionTrial } from '../src/core/standalone-batch-collision-trial.ts';
import { planStandaloneCollisionTrial, resolveStandaloneCollisionTrial } from '../src/core/standalone-collision-trial.ts';
import { planStandaloneAdditionTrial } from '../src/core/standalone-addition-trial.ts';
import { encodeBytesField, encodeUnsignedVarint, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { syntheticStandaloneSave, standaloneFixtureIdentities } from './fixtures/standalone-addition-fixtures.ts';
import type { SyntheticStandaloneSaveOptions } from './fixtures/standalone-addition-fixtures.ts';

function additions(count: number, incoming: boolean, start: bigint = 0x40401000n) {
  return Array.from({ length: count }, (_, ordinal) => ({
    identity: start + BigInt(ordinal),
    name: (incoming ? 'Incoming ' : 'Local ') + ordinal,
    position: incoming ? { z: ordinal + 1 } : { x: ordinal + 1 },
  }));
}

function partialFixture(options: SyntheticStandaloneSaveOptions = {}) {
  const localObjects = additions(4, false);
  const incomingObjects = [...additions(3, true, localObjects[1]!.identity).reverse(), ...additions(2, true, 0x40401100n)];
  const fresh = 0x40401102n;
  const expectedIncoming = incomingObjects.map((object, ordinal) => ordinal < 3 ? { ...object, identity: fresh + BigInt(ordinal) } : object);
  const base = syntheticStandaloneSave(options);
  const local = syntheticStandaloneSave({ ...options, entities: [{}, ...localObjects] });
  const incoming = syntheticStandaloneSave({ ...options, entities: [{}, ...incomingObjects] });
  const expected = syntheticStandaloneSave({ ...options, entities: [{}, ...localObjects, ...expectedIncoming] });
  return { base, local, incoming, expected, localObjects, incomingObjects, expectedIncoming };
}

test('partial overlaps preserve noncolliding additions and both branch orders', () => {
  const { base, local, incoming, expected, incomingObjects, expectedIncoming } = partialFixture();
  const snapshots = [base.slice(), local.slice(), incoming.slice()];
  assert.equal(planStandaloneAdditionTrial(base, local, incoming).status, 'blocked');
  const plan = planStandaloneBatchCollisionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.localAdditions, 4);
  assert.equal(plan.incomingAdditions, 5);
  assert.deepEqual(plan.mappings, incomingObjects.slice(0, 3).map((object, ordinal) => ({
    originalIdentity: object.identity.toString(), incomingIdentity: expectedIncoming[ordinal]!.identity.toString(),
  })));
  assert.deepEqual(resolveStandaloneBatchCollisionTrial(plan, {}), expected);
  assert.deepEqual([base, local, incoming], snapshots);
});

test('the maximum batch combines 128 additions with 64 collisions', () => {
  const localObjects = additions(64, false);
  const incomingObjects = additions(64, true);
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{}, ...localObjects] });
  const incoming = syntheticStandaloneSave({ entities: [{}, ...incomingObjects] });
  const expected = syntheticStandaloneSave({ entities: [{}, ...localObjects, ...incomingObjects.map(object => ({ ...object, identity: object.identity + 64n }))] });
  const plan = planStandaloneBatchCollisionTrial(base, local, incoming);
  assert.equal(plan.mappings.length, 64);
  assert.deepEqual(resolveStandaloneBatchCollisionTrial(plan, {}), expected);
  assert.throws(() => planStandaloneBatchCollisionTrial(base,
    syntheticStandaloneSave({ entities: [{}, ...additions(65, false)] }), incoming), /combined strict addition limit/);
});

test('ambiguous matching additions, disjoint inputs and mixed edits fail the complete batch', () => {
  const { base, local, localObjects, incomingObjects } = partialFixture();
  for (const changed of [
    syntheticStandaloneSave({ entities: [{}, localObjects[1]!, ...incomingObjects.filter(object => object.identity !== localObjects[1]!.identity)] }),
    syntheticStandaloneSave({ entities: [{}, ...additions(3, true, 0x40402000n)] }),
    syntheticStandaloneSave({ entities: [{ position: { x: 9 } }, ...incomingObjects] }),
    syntheticStandaloneSave({ entities: [{}, ...incomingObjects, { identity: 0x40403000n, extraFields: [encodeUnsignedField(91, 5n)] }] }),
    syntheticStandaloneSave({ entities: incomingObjects }),
  ]) assert.throws(() => planStandaloneBatchCollisionTrial(base, local, changed));
});

test('allocation skips occupied opaque IDs and refuses unresolved reference candidates', () => {
  const occupied = encodeBytesField(100, encodeUnsignedVarint(0x40401102n));
  const fixture = partialFixture({ otherRoots: [occupied] });
  const plan = planStandaloneBatchCollisionTrial(fixture.base, fixture.local, fixture.incoming);
  assert.equal(plan.mappings[0]!.incomingIdentity, (0x40401103n).toString());
  const expected = syntheticStandaloneSave({ otherRoots: [occupied], entities: [{}, ...fixture.localObjects,
    ...fixture.expectedIncoming.map((object, ordinal) => ordinal < 3 ? { ...object, identity: object.identity + 1n } : object)] });
  assert.deepEqual(resolveStandaloneBatchCollisionTrial(plan, {}), expected);
  const fixed = new Uint8Array(4);
  new DataView(fixed.buffer).setUint32(0, Number(fixture.localObjects[1]!.identity), true);
  const unsafe = partialFixture({ otherRoots: [encodeBytesField(100, fixed)] });
  assert.throws(() => planStandaloneBatchCollisionTrial(unsafe.base, unsafe.local, unsafe.incoming), /outside its verified fields/);
});

test('metadata choices and registry group order preserve every admitted record', () => {
  const { base, localObjects, incomingObjects, expectedIncoming } = partialFixture();
  const local = syntheticStandaloneSave({ entities: [{}, ...localObjects], metadata: { first: 3n, second: 4n }, metadataFirst: true });
  const incoming = syntheticStandaloneSave({ entities: [{}, ...incomingObjects], metadata: { first: 5n, second: 6n } });
  const plan = planStandaloneBatchCollisionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.throws(() => resolveStandaloneBatchCollisionTrial(plan, {}));
  for (const choice of ['base', 'local', 'incoming'] as const) {
    const expected = syntheticStandaloneSave({ entities: [{}, ...localObjects, ...expectedIncoming],
      ...(choice === 'local' ? { metadata: { first: 3n, second: 4n }, metadataFirst: true }
        : choice === 'incoming' ? { metadata: { first: 5n, second: 6n } } : {}) });
    assert.deepEqual(resolveStandaloneBatchCollisionTrial(plan, { 'save-envelope': choice }), expected);
  }
  assert.throws(() => resolveStandaloneBatchCollisionTrial(plan, { 'save-envelope': 'base', unknown: 'base' }));
  const first = localObjects[0]!, second = localObjects[1]!;
  const groups = [{ identity: 2n, members: [standaloneFixtureIdentities.template], trailingFields: [encodeUnsignedField(91, 7n)] },
    { identity: 3n, members: [] as bigint[], trailingFields: [encodeUnsignedField(92, 8n)] }];
  const groupBase = syntheticStandaloneSave({ groups });
  const groupLocal = syntheticStandaloneSave({ entities: [{}, first, second], groups: [
    { ...groups[0]!, members: [standaloneFixtureIdentities.template, second.identity, first.identity] }, groups[1]!,
  ] });
  const groupIncoming = syntheticStandaloneSave({ entities: [{}, ...additions(2, true)], groups: [
    groups[0]!, { identity: 3n, trailingFields: [encodeUnsignedField(92, 8n),
      ...additions(2, true).reverse().map(object => encodeBytesField(5, Uint8Array.of(8, 200, 1, 16, ...encodeUnsignedVarint(object.identity))))] },
  ] });
  const groupPlan = planStandaloneBatchCollisionTrial(groupBase, groupLocal, groupIncoming);
  assert.equal(groupPlan.status, 'ready');
  const expected = syntheticStandaloneSave({ entities: [{}, first, second,
    ...additions(2, true).map(object => ({ ...object, identity: object.identity + 2n }))], groups: [
    { ...groups[0]!, members: [standaloneFixtureIdentities.template, second.identity, first.identity] },
    { identity: 3n, trailingFields: [encodeUnsignedField(92, 8n), ...additions(2, true).reverse().map(object =>
      encodeBytesField(5, Uint8Array.of(8, 200, 1, 16, ...encodeUnsignedVarint(object.identity + 2n))))] },
  ] });
  assert.deepEqual(resolveStandaloneBatchCollisionTrial(groupPlan, {}), expected);
});

test('caller mutations cannot alter the retained collision plan or output', () => {
  const { base, local, incoming, expected } = partialFixture();
  const plan = planStandaloneBatchCollisionTrial(base, local, incoming);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.mappings[0]!.incomingIdentity = '1';
  plan.mappings.length = 0;
  plan.conflicts.length = 0;
  const output = resolveStandaloneBatchCollisionTrial(plan, {});
  assert.deepEqual(output, expected);
  output.fill(0);
  assert.deepEqual(resolveStandaloneBatchCollisionTrial(plan, {}), expected);
  assert.throws(() => resolveStandaloneBatchCollisionTrial({ ...plan }, {}));
});

test('one collision reproduces the original single-collision API', () => {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{}, ...additions(1, false)] });
  const incoming = syntheticStandaloneSave({ entities: [{}, ...additions(1, true)] });
  assert.deepEqual(resolveStandaloneBatchCollisionTrial(planStandaloneBatchCollisionTrial(base, local, incoming), {}),
    resolveStandaloneCollisionTrial(planStandaloneCollisionTrial(base, local, incoming), {}));
});
