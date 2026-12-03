import assert from 'node:assert/strict';
import test from 'node:test';
import { planStandaloneDeletionTrial, resolveStandaloneDeletionTrial } from '../src/core/standalone-deletion-trial.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import { encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { syntheticStandaloneSave, syntheticRegistryMembership, standaloneFixtureIdentities } from './fixtures/standalone-addition-fixtures.ts';
import type { MergeSource } from '../src/core/types.ts';

const originalIdentity = standaloneFixtureIdentities.template;
const firstIdentity = 0x40401000n;
const secondIdentity = 0x40401001n;
const thirdIdentity = 0x40401002n;
const fourthIdentity = 0x40401003n;
const first = { identity: firstIdentity, name: 'First scenery' };
const second = { identity: secondIdentity, name: 'Second scenery' };
const third = { identity: thirdIdentity, name: 'Third scenery' };
const fourth = { identity: fourthIdentity, name: 'Fourth scenery' };

function fixture() {
  const base = syntheticStandaloneSave({ entities: [{}, first, second, third, fourth] });
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 7 } }, third, fourth] });
  const incoming = syntheticStandaloneSave({ entities: [{ rotation: { y: 45 } }, first, fourth] });
  const expected = syntheticStandaloneSave({ entities: [{ position: { x: 7 }, rotation: { y: 45 } }, fourth] });
  return { base, local, incoming, expected };
}

test('independent and matching deletions combine with independent existing transforms', () => {
  const { base, local, incoming, expected } = fixture();
  const snapshots = [base.slice(), local.slice(), incoming.slice()];
  assert.equal(planMerge(base, local, incoming).status, 'blocked');
  const plan = planStandaloneDeletionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.deletions.map(operation => [operation.entityId, operation.local, operation.incoming]), [
    [firstIdentity.toString(), 'deleted', 'unchanged'],
    [secondIdentity.toString(), 'deleted', 'deleted'],
    [thirdIdentity.toString(), 'unchanged', 'deleted'],
  ]);
  assert.equal(plan.changes.length, 2);
  assert.deepEqual(resolveStandaloneDeletionTrial(plan, {}), expected);
  assert.deepEqual([base, local, incoming], snapshots);
  assert.deepEqual(resolveStandaloneDeletionTrial(planStandaloneDeletionTrial(base, local, base), {}), local);
});

test('delete-modify choices retain entire selected records, including original position and membership order', () => {
  const base = syntheticStandaloneSave({ entities: [{}, first, second, third, fourth] });
  const modifiedFirst = { ...first, position: { x: 13 }, scale: { z: 2 } };
  const modifiedThird = { ...third, rotation: { y: 90 }, scale: { y: 3 } };
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 7 } }, modifiedThird, fourth] });
  const incoming = syntheticStandaloneSave({ entities: [{ rotation: { y: 45 } }, modifiedFirst, fourth] });
  const plan = planStandaloneDeletionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.deletions.length, 3);
  assert.equal(plan.changes.length, 2);
  const firstConflict = 'delete-modify:' + firstIdentity;
  const thirdConflict = 'delete-modify:' + thirdIdentity;
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), [firstConflict, thirdConflict]);
  assert.throws(() => resolveStandaloneDeletionTrial(plan, {}));
  for (const firstChoice of ['base', 'local', 'incoming'] as const) {
    for (const thirdChoice of ['base', 'local', 'incoming'] as const) {
      const expected = syntheticStandaloneSave({ entities: [{ position: { x: 7 }, rotation: { y: 45 } },
        ...(firstChoice === 'local' ? [] : [firstChoice === 'base' ? first : modifiedFirst]),
        ...(thirdChoice === 'incoming' ? [] : [thirdChoice === 'base' ? third : modifiedThird]), fourth] });
      assert.deepEqual(resolveStandaloneDeletionTrial(plan, { [firstConflict]: firstChoice, [thirdConflict]: thirdChoice }), expected);
    }
  }
  assert.throws(() => resolveStandaloneDeletionTrial(plan, { [firstConflict]: 'base', [thirdConflict]: 'base', extra: 'base' }));
  assert.throws(() => resolveStandaloneDeletionTrial(plan, { [firstConflict]: 'both' as MergeSource, [thirdConflict]: 'base' }));
  assert.throws(() => resolveStandaloneDeletionTrial(plan, Object.defineProperty({ [thirdConflict]: 'local' }, firstConflict, { get: () => 'incoming' })));
});

test('ordinary vector and metadata conflicts remain explicit beside deletion conflicts', () => {
  const base = syntheticStandaloneSave({ entities: [{}, first, second] });
  const local = syntheticStandaloneSave({ entities: [{ position: { x: 7 } }, second], metadata: { first: 3n, second: 4n }, metadataFirst: true });
  const incoming = syntheticStandaloneSave({ entities: [{ position: { z: 8 } }, { ...first, scale: { y: 2 } }, second], metadata: { first: 5n, second: 6n } });
  const plan = planStandaloneDeletionTrial(base, local, incoming);
  const vectorConflict = 'transform:' + originalIdentity + ':position';
  const deletionConflict = 'delete-modify:' + firstIdentity;
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), [vectorConflict, 'save-envelope', deletionConflict]);
  for (const vectorChoice of ['base', 'local', 'incoming'] as const) {
    for (const envelopeChoice of ['base', 'local', 'incoming'] as const) {
      for (const deletionChoice of ['base', 'local', 'incoming'] as const) {
        const expected = syntheticStandaloneSave({
          entities: [{ position: vectorChoice === 'local' ? { x: 7 } : vectorChoice === 'incoming' ? { z: 8 } : {} },
            ...(deletionChoice === 'local' ? [] : [deletionChoice === 'base' ? first : { ...first, scale: { y: 2 } }]), second],
          ...(envelopeChoice === 'local' ? { metadata: { first: 3n, second: 4n }, metadataFirst: true }
            : envelopeChoice === 'incoming' ? { metadata: { first: 5n, second: 6n } } : {}),
        });
        assert.deepEqual(resolveStandaloneDeletionTrial(plan, { [vectorConflict]: vectorChoice, 'save-envelope': envelopeChoice, [deletionConflict]: deletionChoice }), expected);
      }
    }
  }
});

test('deleting first, middle or final memberships preserves group fields and empty groups', () => {
  const groupA = { identity: 2n, entries: [syntheticRegistryMembership(firstIdentity), syntheticRegistryMembership(originalIdentity),
    encodeUnsignedField(91, 5n), syntheticRegistryMembership(secondIdentity)], trailingFields: [encodeUnsignedField(92, 7n)] };
  const groupB = { identity: 3n, entries: [syntheticRegistryMembership(thirdIdentity)], trailingFields: [encodeUnsignedField(93, 9n)] };
  const base = syntheticStandaloneSave({ entities: [{}, first, second, third], groups: [groupA, groupB] });
  const local = syntheticStandaloneSave({ entities: [{}, second, third], groups: [{ ...groupA, entries: groupA.entries.slice(1) }, groupB] });
  const incoming = syntheticStandaloneSave({ entities: [{}, first], groups: [{ ...groupA, entries: groupA.entries.slice(0, -1) }, { ...groupB, entries: [] }] });
  const expected = syntheticStandaloneSave({ entities: [{}], groups: [{ ...groupA, entries: groupA.entries.slice(1, -1) }, { ...groupB, entries: [] }] });
  assert.deepEqual(resolveStandaloneDeletionTrial(planStandaloneDeletionTrial(base, local, incoming), {}), expected);
});

test('unsupported removals, edits, additions, reorders and registry changes refuse the whole trial', () => {
  const { base, local } = fixture();
  for (const incoming of [
    syntheticStandaloneSave({ entities: [{}, first, second, third, fourth, { identity: 0x40402000n }] }),
    syntheticStandaloneSave({ entities: [{}, second, first, third, fourth] }),
    syntheticStandaloneSave({ entities: [{}, { ...first, name: 'Renamed' }, second, third, fourth] }),
    syntheticStandaloneSave({ entities: [{}, first, second, third, fourth], groupTrailingFields: [encodeUnsignedField(91, 5n)] }),
    syntheticStandaloneSave({ entities: [{}, first, third, fourth], groups: [{ identity: 2n, members: [originalIdentity, firstIdentity, secondIdentity, thirdIdentity, fourthIdentity] }] }),
    syntheticStandaloneSave({ entities: [{}, first, second, third, fourth], otherRoots: [encodeBytesField(100, Uint8Array.of(1))] }),
    syntheticStandaloneSave({ entities: [{}, first, second, third, fourth], otherRoots: [encodeBytesField(27, Uint8Array.of(0))] }),
  ]) assert.throws(() => planStandaloneDeletionTrial(base, local, incoming));
  const configured = syntheticStandaloneSave({ entities: [{}, { ...first, extraFields: [encodeUnsignedField(91, 5n)] }] });
  assert.throws(() => planStandaloneDeletionTrial(configured, syntheticStandaloneSave(), configured));
  assert.throws(() => planStandaloneDeletionTrial(base, base, base));
});

test('possible references to removed objects in retained, deleted or metadata bytes are refused', () => {
  const fixed = new Uint8Array(4);
  new DataView(fixed.buffer).setUint32(0, Number(firstIdentity), true);
  for (const encoded of [fixed, fixed.slice().reverse(), encodeUnsignedVarint(firstIdentity), new TextEncoder().encode(firstIdentity.toString())]) {
    const otherRoots = [encodeBytesField(100, encoded)];
    const base = syntheticStandaloneSave({ entities: [{}, first], otherRoots });
    const local = syntheticStandaloneSave({ otherRoots });
    assert.throws(() => planStandaloneDeletionTrial(base, local, base), /outside its verified/);
  }
  const base = syntheticStandaloneSave({ entities: [{}, first] });
  const local = syntheticStandaloneSave({ metadata: { first: firstIdentity, second: 2n } });
  assert.throws(() => planStandaloneDeletionTrial(base, local, base), /outside its verified/);
});

test('bounded deletion target counts and private plans preserve all inputs', () => {
  const many = Array.from({ length: 128 }, (_, ordinal) => ({ identity: 0x40402000n + BigInt(ordinal), name: 'Scenery ' + ordinal }));
  const base = syntheticStandaloneSave({ entities: [{}, ...many] });
  const local = syntheticStandaloneSave({ entities: [{}, ...many.slice(64)] });
  const incoming = syntheticStandaloneSave({ entities: [{}, ...many.slice(0, 64)] });
  const plan = planStandaloneDeletionTrial(base, local, incoming);
  assert.equal(plan.deletions.length, 128);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.deletions.length = 0;
  plan.conflicts.length = 0;
  const expected = syntheticStandaloneSave();
  const output = resolveStandaloneDeletionTrial(plan, {});
  assert.deepEqual(output, expected);
  output.fill(0);
  assert.deepEqual(resolveStandaloneDeletionTrial(plan, {}), expected);
  assert.throws(() => resolveStandaloneDeletionTrial({ ...plan }, {}));
  assert.throws(() => resolveMerge(plan as unknown as Parameters<typeof resolveMerge>[0], {}));
  const oversized = syntheticStandaloneSave({ entities: [{}, ...many, { identity: 0x40402100n }] });
  assert.throws(() => planStandaloneDeletionTrial(oversized, expected, oversized), /128 distinct/);
});
