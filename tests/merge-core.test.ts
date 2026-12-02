import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { compareGil, inspectGil, planMerge, resolveMerge, sha256Fingerprint } from '../src/core/index.ts';
import { parseGil } from '../src/core/gil.ts';
import { readContainer, writeContainer } from '../src/core/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, readUnsignedValue } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer, syntheticGil } from './fixtures/gil-fixtures.ts';
import type { MergeSource } from '../src/core/types.ts';

function rootFields(bytes: Uint8Array) {
  return parseWireMessage(readContainer(bytes).payload);
}

function rootBytes(bytes: Uint8Array, fieldNumber: number): Uint8Array {
  return concatenateBytes(rootFields(bytes).filter(field => field.fieldNumber === fieldNumber).map(field => field.encoded));
}

function firstTransform(bytes: Uint8Array) {
  return inspectGil(bytes).entities[0]!.transform!;
}

function overlongCollectionLength(bytes: Uint8Array): Uint8Array {
  return syntheticContainer(concatenateBytes(rootFields(bytes).map(field => {
    if (field.fieldNumber !== 5) return field.encoded;
    const finalLengthOffset = field.valueStart - field.start - 1;
    return concatenateBytes([
      field.encoded.subarray(0, finalLengthOffset),
      Uint8Array.from([field.encoded[finalLengthOffset]! | 128, 0]),
      field.encoded.subarray(finalLengthOffset + 1),
    ]);
  })));
}

test('native-format synthetic fixtures retain every byte and accurate fingerprints', () => {
  for (const name of ['base.gil', 'local-moved.gil', 'incoming-rotated.gil', 'incoming-conflict.gil']) {
    const bytes = readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
    assert.deepEqual(writeContainer(readContainer(bytes)), new Uint8Array(bytes));
    const summary = inspectGil(bytes);
    assert.equal(summary.fingerprint, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(summary.entityCount, 1);
    assert.equal(summary.transformEntityCount, 1);
    assert.equal(summary.entities[0]!.entityId, '1077936130');
  }
  assert.equal(sha256Fingerprint(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('parsed source views retain one owned container and isolate nonzero-offset input mutations', () => {
  const original = syntheticGil({ otherRoots: [encodeBytesField(100, new Uint8Array(1024 * 1024).fill(173))] });
  const transport = new Uint8Array(original.byteLength + 128);
  transport.set(original, 63);
  const input = transport.subarray(63, 63 + original.byteLength);
  const parsed = parseGil(input);
  assert.notEqual(parsed.bytes.buffer, input.buffer);
  assert.equal(parsed.bytes.buffer, parsed.container.payload.buffer);
  assert.equal(parsed.bytes.byteLength, original.byteLength);
  assert.equal(parsed.bytes.buffer.byteLength, original.byteLength);
  transport.fill(0);
  assert.deepEqual(parsed.bytes, original);
  assert.deepEqual(writeContainer(parsed.container), original);
  assert.equal(parsed.summary.fingerprint, createHash('sha256').update(original).digest('hex'));
});

test('independent move and rotation merge while unknown sections and input files remain exact', () => {
  const base = syntheticGil();
  const local = syntheticGil({ entities: [{ position: { x: 10 } }] });
  const incoming = syntheticGil({ entities: [{ rotation: { y: 45 } }] });
  const inputCopies = [base, local, incoming].map(bytes => bytes.slice());
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.changes.length, 2);
  assert.deepEqual(plan.conflicts, []);
  const result = resolveMerge(plan, {});
  assert.deepEqual(firstTransform(result), { position: { x: 10, y: 0, z: 2 }, rotation: { x: 0, y: 45, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
  for (const field of rootFields(base).filter(field => field.fieldNumber !== 5)) assert.deepEqual(rootBytes(result, field.fieldNumber), field.encoded);
  [base, local, incoming].forEach((bytes, index) => assert.deepEqual(bytes, inputCopies[index]));
  assert.equal(compareGil(base, result).changes.length, 2);
});

test('separate objects merge and identical edits appear once', () => {
  const base = syntheticGil({ entities: [{}, { identity: 1077936131n, name: 'Second test object' }] });
  const local = syntheticGil({ entities: [{ scale: { x: 2 } }, { identity: 1077936131n, name: 'Second test object' }] });
  const incoming = syntheticGil({ entities: [{ scale: { x: 2 } }, { identity: 1077936131n, name: 'Second test object', position: { z: 30 } }] });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.changes.length, 2);
  assert.equal(plan.changes[0]!.source, 'both');
  const result = inspectGil(resolveMerge(plan, {}));
  assert.equal(result.entities[0]!.transform!.scale.x, 2);
  assert.equal(result.entities[1]!.transform!.position.z, 30);
});

test('conflicting axes stay one vector conflict and every explicit source works', () => {
  const base = syntheticGil();
  const local = syntheticGil({ entities: [{ position: { x: 10 } }] });
  const incoming = syntheticGil({ entities: [{ position: { y: 20 } }] });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0]!.kind, 'transform');
  assert.throws(() => resolveMerge(plan, {}), /Resolve/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    const result = resolveMerge(plan, { [plan.conflicts[0]!.id]: source });
    const selected = { base, local, incoming }[source];
    assert.deepEqual(firstTransform(result), firstTransform(selected));
  }
});

test('opaque metadata requires one coherent source, even for disjoint metadata edits', () => {
  const base = syntheticGil({ metadata: { first: 1n, second: 11n } });
  const local = syntheticGil({ entities: [{ position: { x: 10 } }], metadata: { first: 2n, second: 11n } });
  const incoming = syntheticGil({ entities: [{ rotation: { y: 45 } }], metadata: { first: 1n, second: 22n } });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), ['save-envelope']);
  assert.throws(() => resolveMerge(plan, {}), /Resolve/);
  assert.throws(() => resolveMerge(plan, { 'root:40': 'local', 'root:46': 'incoming' }), /Unknown merge choice/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    const result = resolveMerge(plan, { 'save-envelope': source });
    assert.deepEqual(rootBytes(result, 40), rootBytes({ base, local, incoming }[source], 40));
    assert.deepEqual(rootBytes(result, 46), rootBytes({ base, local, incoming }[source], 46));
    assert.equal(firstTransform(result).position.x, 10);
    assert.equal(firstTransform(result).rotation.y, 45);
  }
});

test('one-sided metadata changes and metadata reordering remain visible choices', () => {
  const base = syntheticGil();
  for (const incoming of [syntheticGil({ metadata: { first: 2n, second: 18014398509481991n } }), syntheticGil({ metadataFirst: true })]) {
    const comparison = compareGil(base, incoming);
    assert.equal(comparison.changes.find(change => change.id === 'save-envelope')?.kind, 'metadata');
    const plan = planMerge(base, base, incoming);
    assert.deepEqual(plan.conflicts.map(conflict => conflict.id), ['save-envelope']);
    assert.deepEqual(resolveMerge(plan, { 'save-envelope': 'incoming' }), incoming);
  }
});

test('creation, deletion and competing additions block export instead of remapping identities', () => {
  const base = syntheticGil();
  const newObject = syntheticGil({ entities: [{}, { identity: 1077936131n }] });
  const deleted = syntheticGil({ entities: [] });
  for (const changed of [newObject, deleted]) {
    const plan = planMerge(base, base, changed);
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.blockers.some(issue => issue.code === (changed === deleted ? 'entity-deleted' : 'entity-added')));
    assert.throws(() => resolveMerge(plan, {}), /unsupported changes/);
  }
  const competing = syntheticGil({ entities: [{}, { identity: 1077936131n, name: 'Different new object' }] });
  const collisionPlan = planMerge(base, newObject, competing);
  assert.equal(collisionPlan.status, 'blocked');
  assert.equal(collisionPlan.blockers.filter(issue => issue.code === 'entity-added').length, 2);
});

test('opaque roots, names, references, record fields and collection fields block export', () => {
  const base = syntheticGil();
  const unsupported = [
    syntheticGil({ otherRoots: [encodeUnsignedField(100, 4n)] }),
    syntheticGil({ entities: [{ name: 'Changed name' }] }),
    syntheticGil({ entities: [{ assetIdentity: 20001220n }] }),
    syntheticGil({ entities: [{ extraFields: [encodeUnsignedField(90, 123n)] }] }),
    syntheticGil({ collectionExtras: [encodeUnsignedField(99, 2n)] }),
  ];
  for (const changed of unsupported) {
    const plan = planMerge(base, base, changed);
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.incomingChanges.some(change => change.kind === 'unsupported'));
    assert.throws(() => resolveMerge(plan, {}), /unsupported changes/);
  }
});

test('unknown vector fields are preserved and any change to them blocks a merge', () => {
  const extras = { position: [encodeUnsignedField(88, 123456789012345678n)] };
  const base = syntheticGil({ entities: [{ vectorExtras: extras }] });
  const local = syntheticGil({ entities: [{ position: { x: 9 }, vectorExtras: extras }] });
  const incoming = syntheticGil({ entities: [{ rotation: { y: 20 }, vectorExtras: extras }] });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  const result = resolveMerge(plan, {});
  assert.equal(firstTransform(result).position.x, 9);
  const altered = syntheticGil({ entities: [{ position: { x: 9 }, vectorExtras: { position: [encodeUnsignedField(88, 2n)] } }] });
  assert.equal(planMerge(base, altered, incoming).status, 'blocked');
});

test('same-value encoding changes are not silently normalized away', () => {
  const base = syntheticGil();
  const changed = syntheticGil({ entities: [{ vectorExtras: { rotation: [Uint8Array.from([13, 0, 0, 0, 0])] } }] });
  const plan = planMerge(base, base, changed);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.some(issue => issue.code === 'transform-encoding'));
});

test('concurrent equal numeric edits with different encoded vectors cannot silently choose one representation', () => {
  const base = syntheticGil();
  const local = syntheticGil({ entities: [{ position: { x: 10 } }] });
  const incoming = syntheticGil({ entities: [{ position: { x: 10 }, vectorExtras: { position: [Uint8Array.from([21, 0, 0, 0, 0])] } }] });
  assert.deepEqual(firstTransform(local).position, firstTransform(incoming).position);
  assert.equal(compareGil(base, local).blockers.length, 0);
  assert.equal(compareGil(base, incoming).blockers.length, 0);
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.some(issue => issue.code === 'concurrent-transform-encoding'));
  assert.throws(() => resolveMerge(plan, {}), /unsupported/);
});

test('unexplained collection length encoding changes block with or without numeric edits', () => {
  const base = syntheticGil();
  const moved = syntheticGil({ entities: [{ position: { x: 10 } }] });
  for (const changed of [overlongCollectionLength(base), overlongCollectionLength(moved)]) {
    const comparison = compareGil(base, changed);
    assert.equal(comparison.hasChanges, true);
    assert.ok(comparison.changes.some(change => change.kind === 'unsupported'));
    assert.ok(comparison.blockers.some(issue => issue.code === 'transform-framing'));
    const plan = planMerge(base, base, changed);
    assert.equal(plan.status, 'blocked');
    assert.throws(() => resolveMerge(plan, {}), /unsupported/);
  }
  const preserved = overlongCollectionLength(base);
  assert.deepEqual(resolveMerge(planMerge(preserved, preserved, preserved), {}), preserved);
  const normalLengthUpdate = planMerge(preserved, moved, preserved);
  assert.equal(normalLengthUpdate.status, 'ready');
  assert.deepEqual(resolveMerge(normalLengthUpdate, {}), moved);
});

test('system-identity transforms are read-only and missing transforms remain opaque', () => {
  const systemBase = syntheticGil({ entities: [{ identity: 1n }] });
  const systemChanged = syntheticGil({ entities: [{ identity: 1n, position: { x: 1 } }] });
  assert.ok(planMerge(systemBase, systemBase, systemChanged).blockers.some(issue => issue.code === 'system-transform'));
  const incomplete = syntheticGil({ entities: [{ incompleteTransform: true }] });
  assert.equal(inspectGil(incomplete).transformEntityCount, 0);
  assert.equal(planMerge(incomplete, incomplete, syntheticGil()).status, 'blocked');
  assert.equal(planMerge(syntheticGil({ collectionPresent: false }), syntheticGil({ collectionPresent: false }), syntheticGil({ collectionPresent: false })).status, 'blocked');
});

test('duplicate identities, axes, sections and malformed framing are rejected', () => {
  assert.throws(() => inspectGil(syntheticGil({ entities: [{}, {}] })), /Duplicate entity ID/);
  assert.throws(() => inspectGil(syntheticGil({ entities: [{ vectorExtras: { position: [Uint8Array.from([29, 0, 0, 128, 63])] } }] })), /duplicate field 3/);
  const original = syntheticGil();
  const duplicateMetadata = syntheticContainer(concatenateBytes([readContainer(original).payload, encodeUnsignedField(40, 9n)]));
  assert.throws(() => inspectGil(duplicateMetadata), /Duplicate save metadata/);
  const duplicateCollection = syntheticContainer(concatenateBytes([readContainer(original).payload, encodeBytesField(5, new Uint8Array())]));
  assert.throws(() => inspectGil(duplicateCollection), /duplicate field 5/);
  for (const [offset, value] of [[0, 7], [4, 2], [8, 7], [12, 7], [16, 7], [original.length - 4, 7]] as const) {
    const invalid = original.slice();
    new DataView(invalid.buffer).setUint32(offset, value, false);
    assert.throws(() => inspectGil(invalid));
  }
  const resource = original.slice();
  new DataView(resource.buffer).setUint32(12, 3, false);
  assert.throws(() => inspectGil(resource), /GIA/);
  assert.throws(() => inspectGil(original.subarray(0, 10)), /too short/);
  assert.throws(() => inspectGil(syntheticContainer(Uint8Array.from([42, 200, 10]))), /boundary/);
});

test('hostile wire field counts and excessive nested groups stop at bounded limits', () => {
  const excessiveFields = new Uint8Array(200_002);
  for (let offset = 0; offset < excessiveFields.length; offset += 2) excessiveFields[offset] = 8;
  assert.throws(() => inspectGil(syntheticContainer(excessiveFields)), /field count/);
  const excessiveGroups = concatenateBytes([new Uint8Array(66).fill(11), new Uint8Array(66).fill(12)]);
  assert.throws(() => inspectGil(syntheticContainer(excessiveGroups)), /nesting limit/);
});

test('a plan owns its source bytes and cannot be made unsafe through its public summaries', () => {
  const base = syntheticGil();
  const local = syntheticGil({ entities: [{ position: { x: 4 } }] });
  const incoming = syntheticGil();
  const plan = planMerge(base, local, incoming);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.changes.length = 0;
  plan.local.entities.length = 0;
  assert.equal(firstTransform(resolveMerge(plan, {})).position.x, 4);
  const blocked = planMerge(syntheticGil(), syntheticGil(), syntheticGil({ entities: [] }));
  blocked.blockers.length = 0;
  blocked.status = 'ready';
  assert.throws(() => resolveMerge(blocked, {}), /unsupported/);
});

test('resolution objects reject unknown, inherited, accessor and invalid choices', () => {
  const plan = planMerge(syntheticGil(), syntheticGil({ entities: [{ position: { x: 1 } }] }), syntheticGil({ entities: [{ position: { x: 2 } }] }));
  const conflictId = plan.conflicts[0]!.id;
  assert.throws(() => resolveMerge(structuredClone(plan), { [conflictId]: 'local' }), /no longer available/);
  assert.throws(() => resolveMerge(plan, { extra: 'local' }), /Unknown merge choice/);
  assert.throws(() => resolveMerge(plan, { [conflictId]: 'average' as MergeSource }), /Choose/);
  assert.throws(() => resolveMerge(plan, Object.create({ [conflictId]: 'local' })), /explicit source selections/);
  let getterRead = false;
  const choices = Object.defineProperty({}, conflictId, { enumerable: true, get: () => { getterRead = true; return 'local'; } });
  assert.throws(() => resolveMerge(plan, choices), /Choose/);
  assert.equal(getterRead, false);
});

test('no-op merges preserve noncanonical unknown bytes and all 64-bit values', () => {
  const opaqueNoncanonical = Uint8Array.from([0xa0, 0x06, 0x81, 0x00]);
  const base = syntheticGil({ otherRoots: [opaqueNoncanonical, encodeUnsignedField(101, 18446744073709551615n)] });
  const result = resolveMerge(planMerge(base, base, base), {});
  assert.deepEqual(result, base);
  assert.equal(readUnsignedValue(rootFields(result).find(field => field.fieldNumber === 101)!), 18446744073709551615n);
  assert.equal(compareGil(base, result).hasChanges, false);
});

const nativeFixtureDirectory = process.env.MILISYNC_NATIVE_FIXTURE_DIRECTORY;
test('external retained native torch exports round-trip and combine move with rotation', { skip: nativeFixtureDirectory ? false : 'Set MILISYNC_NATIVE_FIXTURE_DIRECTORY to the private native fixture folder.' }, () => {
  const names = ['New Save With Torch.gil', 'New Save With Torch Moved Position.gil', 'New Save With Torch Changed Rotation.gil', 'New Save With Torch Changed Scale.gil', 'New Save With Two Torches.gil'];
  const files = names.map(name => readFileSync(join(nativeFixtureDirectory!, name)));
  for (const bytes of files) assert.ok(bytesEqual(writeContainer(readContainer(bytes)), bytes));
  assert.equal(createHash('sha256').update(files[0]!).digest('hex'), '8199179cfd103708b0acc3cceede02b470bc1610473cea9c484d941d849b5489');
  const plan = planMerge(files[0]!, files[1]!, files[2]!);
  assert.equal(plan.blockers.length, 0);
  assert.equal(plan.changes.length, 2);
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), ['save-envelope']);
  const merged = resolveMerge(plan, { 'save-envelope': 'local' });
  const mergedTorch = inspectGil(merged).entities.find(entity => entity.entityId === '1077936130')!;
  const localTorch = inspectGil(files[1]!).entities.find(entity => entity.entityId === '1077936130')!;
  const incomingTorch = inspectGil(files[2]!).entities.find(entity => entity.entityId === '1077936130')!;
  assert.deepEqual(mergedTorch.transform!.position, localTorch.transform!.position);
  assert.deepEqual(mergedTorch.transform!.rotation, incomingTorch.transform!.rotation);
  for (const field of rootFields(files[1]!).filter(field => field.fieldNumber !== 5)) assert.deepEqual(rootBytes(merged, field.fieldNumber), field.encoded);
  assert.equal(planMerge(files[0]!, files[1]!, files[4]!).status, 'blocked');
});
