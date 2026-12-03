import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planDesktopMerge, resolveDesktopMerge } from '../src/core/unified-standalone.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import { parseGil } from '../src/core/gil.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';
import type { MergeSource } from '../src/core/types.ts';

const first = { identity: 0x40401000n, name: 'Shared platform' };
const second = { identity: 0x40401001n, name: 'Conflicting scenery' };
const localAddition = { identity: 0x40401002n, name: 'Local floor' };
const incomingAddition = { identity: localAddition.identity, name: 'Incoming wall', position: { z: 10 } };
const remapped = { ...incomingAddition, identity: 0x40401003n };
const sources = ['base', 'local', 'incoming'] as const;
const deletionConflict = 'delete-modify:' + second.identity;

function fixture() {
  const base = syntheticStandaloneSave({ entities: [first, second] });
  const local = syntheticStandaloneSave({ entities: [{ ...first, position: { x: 7 } }, localAddition] });
  const incoming = syntheticStandaloneSave({ entities: [{ ...first, rotation: { y: 45 } }, { ...second, scale: { x: 2 } }, incomingAddition] });
  return { base, local, incoming };
}

test('desktop planner combines simultaneous additions, collision, deletion and vector edits', () => {
  const { base, local, incoming } = fixture();
  const plan = planDesktopMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.changes.length, 2);
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), [deletionConflict]);
  assert.deepEqual(plan.structuralOperations?.map(operation => [operation.kind, operation.entityId, operation.source]), [
    ['addition', localAddition.identity.toString(), 'local'], ['addition', remapped.identity.toString(), 'incoming'],
    ['deletion', second.identity.toString(), 'conflict'],
  ]);
  for (const choice of sources) {
    const expected = syntheticStandaloneSave({ entities: [{ ...first, position: { x: 7 }, rotation: { y: 45 } },
      ...(choice === 'local' ? [] : [choice === 'incoming' ? { ...second, scale: { x: 2 } } : second]), localAddition, remapped] });
    assert.deepEqual(resolveDesktopMerge(plan, { [deletionConflict]: choice }), expected);
  }
});

test('original membership anchor survives removal of the last ancestor member', () => {
  const trailing = encodeUnsignedField(90, 123n);
  const base = syntheticStandaloneSave({ entities: [first], groupTrailingFields: [trailing] });
  const local = syntheticStandaloneSave({ entities: [], groupTrailingFields: [trailing] });
  const incoming = syntheticStandaloneSave({ entities: [first, localAddition], groupTrailingFields: [trailing] });
  const expected = syntheticStandaloneSave({ entities: [localAddition], groupTrailingFields: [trailing] });
  const plan = planDesktopMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(resolveDesktopMerge(plan, {}), expected);
});

test('disjoint additions, automatic deletions and unchanged ordinary transform paths are supported', () => {
  const base = syntheticStandaloneSave({ entities: [first, second] });
  const local = syntheticStandaloneSave({ entities: [first, localAddition] });
  const incoming = syntheticStandaloneSave({ entities: [first, second, remapped] });
  const expected = syntheticStandaloneSave({ entities: [first, localAddition, remapped] });
  const plan = planDesktopMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(resolveDesktopMerge(plan, {}), expected);
  const moved = syntheticStandaloneSave({ entities: [{ ...first, position: { y: 4 } }, second] });
  const ordinary = planMerge(base, moved, base);
  const desktop = planDesktopMerge(base, moved, base);
  assert.deepEqual(desktop, ordinary);
  assert.deepEqual(resolveDesktopMerge(desktop, {}), resolveMerge(ordinary, {}));
});

test('unsupported fields, references, registry rewrites, identity provenance and record changes remain blocked', () => {
  const { base, local, incoming } = fixture();
  const altered = [
    syntheticStandaloneSave({ entities: [first, second, incomingAddition], otherRoots: [encodeUnsignedField(100, 9n)] }),
    syntheticStandaloneSave({ entities: [first, second, incomingAddition], registryExtraTabs: [encodeBytesField(1, encodeUnsignedField(1, 109n))] }),
    syntheticStandaloneSave({ entities: [{ ...first, name: 'Edited name' }, second, incomingAddition] }),
    syntheticStandaloneSave({ entities: [first, second, { ...incomingAddition, assetId: 987n }] }),
    syntheticStandaloneSave({ entities: [first, second, localAddition] }),
    syntheticStandaloneSave({ entities: [first, second, incomingAddition], metadataFields: [encodeBytesField(40, encodeUnsignedVarint(localAddition.identity)),
      encodeBytesField(46, new Uint8Array())] }),
  ];
  for (const branch of altered) {
    const plan = planDesktopMerge(base, local, branch);
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.blockers.length);
    plan.blockers.length = 0;
    plan.status = 'ready';
    assert.throws(() => resolveDesktopMerge(plan, {}));
  }
  assert.equal(planDesktopMerge(base, local, incoming).status, 'conflicts');
});

test('complete-source reference screening also refuses unchanged opaque references to added or deleted identities', () => {
  for (const identity of [second.identity, localAddition.identity]) {
    const otherRoots = [encodeBytesField(100, encodeUnsignedVarint(identity))];
    const base = syntheticStandaloneSave({ entities: [first, second], otherRoots });
    const local = syntheticStandaloneSave({ entities: [first, localAddition], otherRoots });
    const incoming = syntheticStandaloneSave({ entities: [first, second, incomingAddition], otherRoots });
    const plan = planDesktopMerge(base, local, incoming);
    assert.equal(plan.status, 'blocked');
    assert.throws(() => resolveDesktopMerge(plan, {}));
  }
});

test('maximum supported structural batch combines 128 additions, 64 collisions and 128 deletions', () => {
  const removed = Array.from({ length: 128 }, (_, ordinal) => ({ identity: 0x40401100n + BigInt(ordinal), name: 'Old scenery ' + ordinal }));
  const localAdditions = Array.from({ length: 64 }, (_, ordinal) => ({ identity: 0x40402000n + BigInt(ordinal), name: 'Local scenery ' + ordinal }));
  const incomingAdditions = localAdditions.map((addition, ordinal) => ({ ...addition, name: 'Incoming scenery ' + ordinal }));
  const remappedAdditions = incomingAdditions.map((addition, ordinal) => ({ ...addition, identity: 0x40402040n + BigInt(ordinal) }));
  const base = syntheticStandaloneSave({ entities: [first, ...removed] });
  const local = syntheticStandaloneSave({ entities: [{ ...first, position: { x: 7 } }, ...localAdditions] });
  const incoming = syntheticStandaloneSave({ entities: [{ ...first, rotation: { y: 45 } }, ...removed, ...incomingAdditions] });
  const expected = syntheticStandaloneSave({ entities: [{ ...first, position: { x: 7 }, rotation: { y: 45 } }, ...localAdditions, ...remappedAdditions] });
  const plan = planDesktopMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.structuralOperations?.length, 256);
  assert.equal(plan.structuralOperations?.filter(operation => operation.originalIdentity).length, 64);
  assert.deepEqual(resolveDesktopMerge(plan, {}), expected);
});

test('only an owned plan and explicit complete source choices can export', () => {
  const { base, local, incoming } = fixture();
  const plan = planDesktopMerge(base, local, incoming);
  const expected = resolveDesktopMerge(plan, { [deletionConflict]: 'incoming' });
  assert.throws(() => resolveDesktopMerge(plan, {}));
  assert.throws(() => resolveDesktopMerge(plan, { [deletionConflict]: 'incoming', unexpected: 'local' }));
  assert.throws(() => resolveDesktopMerge(plan, Object.create({ [deletionConflict]: 'incoming' })));
  assert.throws(() => resolveDesktopMerge(plan, Object.defineProperty({}, deletionConflict, { get: () => 'incoming' })));
  assert.throws(() => resolveDesktopMerge(structuredClone(plan), { [deletionConflict]: 'incoming' }));
  plan.conflicts.length = 0;
  plan.structuralOperations!.length = 0;
  base.fill(0); local.fill(0); incoming.fill(0);
  assert.throws(() => resolveDesktopMerge(plan, {}));
  assert.deepEqual(resolveDesktopMerge(plan, { [deletionConflict]: 'incoming' }), expected);
});

const archiveDirectory = process.env.MILISYNC_INDEPENDENT_NATIVE_DIRECTORY;
const nativeFingerprints = [
  'ece008b4146c6973ecc48aab0fe27fe1723286d137a33f54cfc07cd52a26c2a7',
  'a11df9a9390d80f6c3ee408d70e044a43161810419910d466f172250bca0aa7e',
  '5227ad09fdf559b403a7d2b3bb74d840c9f953a8a82d5d6dfb9441533e561290',
];
const expectedHashes: Record<MergeSource, Record<MergeSource, string>> = {
  base: { base: '96a8593d16527ab21c103a6d572d0b4f6307e3a2a213bc4a99dac3d89fca15e5', local: '77b7f6bb981ed1a0ca50cbd0bc9b9b50344aabbaf5e52ce1bd64284bc1fad95b', incoming: '2ff14af824a6345d26e76c93ef063f77ffd21a939c106b90c4e1477bd32e41f6' },
  local: { base: '75eb6da5a2516fe457e9f3e82be7c4ca2362ce8cc73261f0758e27feec6f8cbc', local: '13de2dab0e2547af8975ce557e3efa4c5ec2d2a216b67626034d7d69ab1b4077', incoming: '4dab38ef52ff448d35cc580b8c39d848f869bae4e689441ff7f191234adbcf73' },
  incoming: { base: '839f4edde897e002942a3b3b6c79e1f5b7e78f2e842beb0b93bcdd928a0db02f', local: 'c585bd827232b93683859255f3f68afd7017c3e8fa840271bb57f9792a3b46f8', incoming: 'a35278929f4a01cc21c8a301ac303f9e877e2b2f4065bb31c88fbdb2ec00135f' },
};
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function nativeSources(): [Uint8Array, Uint8Array, Uint8Array] {
  const files = ['MiliSync_Independent_Base.gil', 'Native_Local.gil', 'Native_Incoming.gil'];
  const loaded = files.map((name, ordinal) => {
    const bytes = new Uint8Array(readFileSync(join(archiveDirectory!, name)));
    assert.equal(fingerprint(bytes), nativeFingerprints[ordinal]);
    return bytes;
  });
  return [loaded[0]!, loaded[1]!, loaded[2]!];
}

test('actual independently edited native branches reproduce every independently verified output through desktop path', { skip: !archiveDirectory }, () => {
  const bytes = nativeSources();
  const plan = planDesktopMerge(...bytes);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.blockers.length, 0);
  assert.equal(plan.structuralOperations?.length, 3);
  const conflict = plan.conflicts.find(entry => entry.kind === 'delete-modify')!;
  assert.ok(conflict);
  assert.deepEqual(plan.conflicts.find(entry => entry.kind === 'metadata')?.rootFields, [1, 2, 40, 46]);
  for (const envelope of sources) for (const choice of sources) {
    assert.equal(fingerprint(resolveDesktopMerge(plan, { 'save-envelope': envelope, [conflict.id]: choice })), expectedHashes[envelope][choice]);
  }
  assert.deepEqual(bytes.map(fingerprint), nativeFingerprints);
});

test('extended native metadata cannot be normalized when its shape or references differ', { skip: !archiveDirectory }, () => {
  const [base, local, incoming] = nativeSources();
  const parsed = parseGil(incoming);
  const altered = writeContainer(parsed.container, concatenateBytes(parsed.rootFields.map(field =>
    field.fieldNumber === 46 ? encodeBytesField(46, new Uint8Array()) : field.encoded)));
  assert.equal(planDesktopMerge(base, local, altered).status, 'blocked');
  const projectField = parsed.rootFields.find(field => field.fieldNumber === 1)!;
  const changedBase = parseGil(base);
  const changedLocal = parseGil(local);
  const addOpaqueReference = (source: ReturnType<typeof parseGil>) => writeContainer(source.container,
    concatenateBytes([...source.rootFields.map(field => field.encoded), encodeBytesField(400, projectField.value)]));
  assert.equal(planDesktopMerge(addOpaqueReference(changedBase), addOpaqueReference(changedLocal), addOpaqueReference(parsed)).status, 'blocked');
});
