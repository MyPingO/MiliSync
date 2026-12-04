import assert from 'node:assert/strict';
import test from 'node:test';
import { planProjectMerge, projectMergeLimits, resolveProjectMerge } from '../src/core/project-merge.ts';
import { parseGil } from '../src/core/gil.ts';
import { planDesktopMerge } from '../src/core/unified-standalone.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import { syntheticGil } from './fixtures/gil-fixtures.ts';
import { standaloneFixtureIdentities, syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';

function projectSection(value: number): Uint8Array {
  return encodeBytesField(100, Uint8Array.of(255, 0, 128, value));
}

function replaceRoot(source: Uint8Array, fieldNumber: number, replacement: Uint8Array): Uint8Array {
  const parsed = parseGil(source);
  return writeContainer(parsed.container, concatenateBytes(parsed.rootFields.map(field =>
    field.fieldNumber === fieldNumber ? replacement : field.encoded)));
}

function requireBlocked(base: Uint8Array, local: Uint8Array, incoming: Uint8Array, reason?: RegExp): void {
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.length > 0);
  if (reason) assert.match(plan.blockers.map(issue => issue.message).join(' '), reason);
  plan.blockers.length = 0;
  plan.status = 'ready';
  assert.throws(() => resolveProjectMerge(plan, {}), /unsupported/);
}

test('ordinary supported merges keep the existing desktop behavior', () => {
  const base = syntheticGil();
  const local = syntheticGil({ entities: [{ position: { x: 7 } }] });
  const incoming = syntheticGil({ entities: [{ rotation: { y: 42 } }] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.projectPreservation, undefined);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({ entities: [{ position: { x: 7 }, rotation: { y: 42 } }] }));
});

test('one complete game copy retains opaque data while incoming object transforms combine', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{ rotation: { y: 45 } }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 11 } }] });
  assert.equal(planDesktopMerge(base, local, incoming).status, 'blocked');
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.projectPreservation?.source, 'local');
  assert.equal(plan.projectPreservation?.overlaySource, 'incoming');
  assert.equal(plan.projectPreservation?.overlayTransformCount, 1);
  assert.deepEqual(plan.projectPreservation?.changedRootFields, [5, 100]);
  assert.equal(plan.projectPreservation?.preservedRootBytes,
    parseGil(local).rootFields.filter(field => field.fieldNumber !== 5).reduce((total, field) => total + field.encoded.length, 0));
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({
    otherRoots: [projectSection(2)], entities: [{ position: { x: 11 }, rotation: { y: 45 } }],
  }));
});

test('the whole-project source and transfer work in either direction', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ scale: { y: 3 } }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(7)], entities: [{ position: { z: -14 } }] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.projectPreservation?.source, 'incoming');
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({
    otherRoots: [projectSection(7)], entities: [{ scale: { y: 3 }, position: { z: -14 } }],
  }));
});

test('competing object vectors require complete source choices without changing retained game bytes', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{ position: { x: 7 } }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 12 } }] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.conflicts.length, 1);
  const conflict = plan.conflicts[0]!;
  assert.equal(conflict.kind, 'transform');
  assert.throws(() => resolveProjectMerge(plan, {}), /Resolve/);
  for (const [source, position] of [['base', 0], ['local', 7], ['incoming', 12]] as const) {
    assert.deepEqual(resolveProjectMerge(plan, { [conflict.id]: source }), syntheticGil({
      otherRoots: [projectSection(2)], entities: [{ position: { x: position } }],
    }));
  }
});

test('unrelated source additions, root layout and unknown wide integers are retained exactly', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({
    otherRoots: [encodeUnsignedField(103, 18_014_398_509_481_987n), projectSection(2)],
    entities: [{}, { identity: 1077936140n, name: 'Additional object', position: { z: 30 } }], metadataFirst: true,
  });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 9 } }] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.projectPreservation?.preservedEntityCount, 1);
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({
    otherRoots: [encodeUnsignedField(103, 18_014_398_509_481_987n), projectSection(2)],
    entities: [{ position: { x: 9 } }, { identity: 1077936140n, name: 'Additional object', position: { z: 30 } }], metadataFirst: true,
  }));
});

test('both broader branches are blocked even when their changed root fields differ', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1), encodeUnsignedField(101, 7n)] });
  const local = syntheticGil({ otherRoots: [projectSection(2), encodeUnsignedField(101, 7n)] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1), encodeUnsignedField(101, 8n)] });
  requireBlocked(base, local, incoming, /Both copies/);
});

test('identical broader copies preserve their whole exact file without a fabricated merge', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2), encodeBytesField(27, Uint8Array.of(255))] });
  const incoming = local.slice();
  const expected = local.slice();
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.projectPreservation?.identicalCopies, true);
  assert.equal(plan.projectPreservation?.overlayTransformCount, 0);
  base.fill(0);
  local.fill(0);
  incoming.fill(0);
  assert.deepEqual(resolveProjectMerge(plan, {}), expected);
  assert.throws(() => resolveProjectMerge(plan, { 'save-envelope': 'base' }), /no merge choices/);
});

test('an unchanged branch lets the complete edited copy pass through byte for byte', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const incoming = syntheticGil({ otherRoots: [projectSection(2), encodeBytesField(4, Uint8Array.of(0, 255))], entities: [] });
  const plan = planProjectMerge(base, base, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.projectPreservation?.source, 'incoming');
  assert.deepEqual(resolveProjectMerge(plan, {}), incoming);
});

test('changed prefab definitions and decorations block concurrent object transfer', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }] });
  for (const fieldNumber of [4, 27]) {
    const local = syntheticGil({ otherRoots: [projectSection(2), encodeBytesField(fieldNumber, Uint8Array.of(255))] });
    requireBlocked(base, local, incoming, /prefab definitions or decoration/);
  }
});

test('transferred targets must retain their name, asset, components and complete transform', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }] });
  for (const entity of [
    { name: 'Changed name' }, { assetIdentity: 20001220n }, { extraFields: [encodeUnsignedField(90, 8n)] },
    { incompleteTransform: true },
  ]) {
    requireBlocked(base, syntheticGil({ otherRoots: [projectSection(2)], entities: [entity] }), incoming);
  }
  requireBlocked(base, syntheticGil({ otherRoots: [projectSection(2)], entities: [] }), incoming, /missing/);
});

test('unrelated object component changes in the retained project remain intact', () => {
  const secondIdentity = 1077936140n;
  const base = syntheticGil({ otherRoots: [projectSection(1)], entities: [{}, { identity: secondIdentity }] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{}, { identity: secondIdentity, extraFields: [encodeUnsignedField(90, 9n)] }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }, { identity: secondIdentity }] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({
    otherRoots: [projectSection(2)], entities: [{ position: { x: 8 } }, { identity: secondIdentity, extraFields: [encodeUnsignedField(90, 9n)] }],
  }));
});

test('the retained project keeps its complete metadata when the overlay changes supported metadata', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], metadata: { first: 40n, second: 46n } });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }], metadata: { first: 41n, second: 47n } });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.conflicts.length, 0);
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({
    otherRoots: [projectSection(2)], entities: [{ position: { x: 8 } }], metadata: { first: 40n, second: 46n },
  }));
});

test('new native metadata admission is not inferred for the object overlay', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)] });
  const incoming = replaceRoot(syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }] }),
    2, encodeBytesField(2, new TextEncoder().encode('Different save identity context')));
  requireBlocked(base, local, incoming, /Both copies/);
});

test('changed registry data requires unchanged corroborated target membership', () => {
  const identity = standaloneFixtureIdentities.template;
  const addedIdentity = standaloneFixtureIdentities.local;
  const base = syntheticStandaloneSave({ otherRoots: [projectSection(1)] });
  const incoming = syntheticStandaloneSave({ otherRoots: [projectSection(1)], entities: [{ position: { x: 5 } }] });
  const local = syntheticStandaloneSave({ otherRoots: [projectSection(2)], entities: [{}, { identity: addedIdentity }],
    groups: [{ identity: 2n, members: [identity, addedIdentity] }] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticStandaloneSave({ otherRoots: [projectSection(2)],
    entities: [{ position: { x: 5 } }, { identity: addedIdentity }], groups: [{ identity: 2n, members: [identity, addedIdentity] }] }));
  requireBlocked(base, syntheticStandaloneSave({ otherRoots: [projectSection(2)],
    groups: [{ identity: 3n, members: [identity] }] }), incoming, /registry membership/);
  requireBlocked(base, syntheticStandaloneSave({ otherRoots: [projectSection(2)],
    groups: [{ identity: 2n, members: [] }] }), incoming, /registry membership/);
});

test('public plan mutations cannot redirect project selection or change private transform decisions', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }] });
  const plan = planProjectMerge(base, local, incoming);
  plan.projectPreservation!.source = 'incoming';
  plan.projectPreservation!.changedRootFields.length = 0;
  plan.changes[0]!.result!.x = 12345;
  plan.changes.length = 0;
  plan.conflicts.push({ id: 'save-envelope', kind: 'metadata', label: 'Fake choice', description: '', rootFields: [100], base: '', local: '', incoming: '' });
  base.fill(0);
  local.fill(0);
  incoming.fill(0);
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({ otherRoots: [projectSection(2)], entities: [{ position: { x: 8 } }] }));
  assert.throws(() => resolveProjectMerge(plan, { 'save-envelope': 'incoming' }), /Unknown merge choice/);
  assert.throws(() => resolveProjectMerge(structuredClone(plan), {}), /no longer available/);
});

test('unknown, inherited and accessor resolution values cannot supply merge choices', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{ position: { x: 7 } }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }] });
  const plan = planProjectMerge(base, local, incoming);
  const conflictId = plan.conflicts[0]!.id;
  let getterCalled = false;
  assert.throws(() => resolveProjectMerge(plan, Object.defineProperty({}, conflictId, {
    get() { getterCalled = true; return 'incoming'; },
  })), /Choose/);
  assert.equal(getterCalled, false);
  assert.throws(() => resolveProjectMerge(plan, Object.create({ [conflictId]: 'incoming' })), /explicit source/);
  assert.throws(() => resolveProjectMerge(plan, { arbitrary: 'incoming' }), /Unknown merge choice/);
  const choices = Object.create(null);
  choices[conflictId] = 'incoming';
  assert.equal(parseGil(resolveProjectMerge(plan, choices)).entities[0]!.object.transform!.position.x, 8);
});

test('nonzero-offset source views stay owned and unknown encodings survive', () => {
  const opaqueField = Uint8Array.of(0xa0, 0x86, 0x00, 0x87, 0x00);
  const base = syntheticGil({ otherRoots: [projectSection(1), opaqueField] });
  const localBytes = syntheticGil({ otherRoots: [projectSection(2), opaqueField] });
  const padded = new Uint8Array(localBytes.length + 17);
  padded.set(localBytes, 11);
  const local = padded.subarray(11, 11 + localBytes.length);
  const incoming = syntheticGil({ otherRoots: [projectSection(1), opaqueField], entities: [{ position: { x: 8 } }] });
  const plan = planProjectMerge(base, local, incoming);
  padded.fill(0);
  assert.deepEqual(resolveProjectMerge(plan, {}), syntheticGil({
    otherRoots: [projectSection(2), opaqueField], entities: [{ position: { x: 8 } }],
  }));
});

test('unchanged numeric values with altered vector bytes cannot be silently transferred', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ vectorExtras: { position: [encodeFloat32Field(1, 0)] } }] });
  requireBlocked(base, local, incoming);
});

test('an altered encoding in a competing retained vector is blocked', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{ vectorExtras: { position: [encodeFloat32Field(1, 0)] } }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 8 } }] });
  requireBlocked(base, local, incoming, /reconstructed/);
});

test('system transforms and structural overlay edits remain outside admission', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ identity: 1n }] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{ identity: 1n }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ identity: 1n, position: { x: 8 } }] });
  requireBlocked(base, local, incoming);
  requireBlocked(syntheticGil({ otherRoots: [projectSection(1)] }), syntheticGil({ otherRoots: [projectSection(2)] }),
    syntheticGil({ otherRoots: [projectSection(1)], entities: [{}, { identity: 1077936140n }] }));
});

test('oversized individual input stops before project projection', () => {
  const oversized = new Uint8Array(projectMergeLimits.combinedBytes + 1);
  assert.throws(() => planProjectMerge(oversized, syntheticGil(), syntheticGil()), /64 MiB/);
});

test('retained opaque root and collection encodings are unchanged after a same-length vector edit', () => {
  const base = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 1 } }] });
  const local = syntheticGil({ otherRoots: [projectSection(2)], entities: [{ position: { x: 1 } }] });
  const incoming = syntheticGil({ otherRoots: [projectSection(1)], entities: [{ position: { x: 2 } }] });
  const parsedLocal = parseGil(local);
  const root = parsedLocal.rootFields.find(field => field.fieldNumber === 100)!;
  const customEncodedRoot = concatenateBytes([root.encoded.subarray(0, root.tagEnd - root.start), Uint8Array.of(root.value.length | 128, 0), root.value]);
  const retained = replaceRoot(local, 100, customEncodedRoot);
  const plan = planProjectMerge(base, retained, incoming);
  const result = parseGil(resolveProjectMerge(plan, {}));
  assert.deepEqual(result.rootFields.find(field => field.fieldNumber === 100)!.encoded, customEncodedRoot);
  assert.equal(result.entities[0]!.object.transform!.position.x, 2);
  assert.deepEqual(parseWireMessage(result.collection!.value).map(field => field.fieldNumber), [1]);
});
