import assert from 'node:assert/strict';
import test from 'node:test';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial, standaloneAdditionTrialLimits } from '../src/core/standalone-addition-trial.ts';
import { parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource } from '../src/core/standalone-addition-source.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';
import { standaloneFixtureIdentities, syntheticRegistryMembership, syntheticStandaloneRecord, syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';
import type { SyntheticStandaloneEntity, SyntheticStandaloneSaveOptions } from './fixtures/standalone-addition-fixtures.ts';

const identities = standaloneFixtureIdentities;
const localObject: SyntheticStandaloneEntity = { identity: identities.local, name: 'Local artificial addition', position: { x: 2 } };
const incomingObject: SyntheticStandaloneEntity = { identity: identities.incoming, name: 'Incoming artificial addition', rotation: { y: 15 } };

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function paddedMessage(fieldNumber: number, payload: Uint8Array): Uint8Array {
  const length = encodeUnsignedVarint(BigInt(payload.length));
  length[length.length - 1]! |= 0x80;
  return concatenateBytes([encodeUnsignedVarint(BigInt((fieldNumber << 3) | 2)), length, Uint8Array.of(0), payload]);
}

function rewriteRoot(bytes: Uint8Array, fieldNumber: number, replacement: (field: WireField) => Uint8Array): Uint8Array {
  return syntheticContainer(concatenateBytes(parseGil(bytes).rootFields.map(field => field.fieldNumber === fieldNumber ? replacement(field) : field.encoded)));
}

function rewriteNested(field: WireField, fieldNumber: number, replacement: (child: WireField) => Uint8Array): Uint8Array {
  return encodeBytesField(field.fieldNumber, concatenateBytes(parseWireMessage(field.value).map(child => child.fieldNumber === fieldNumber ? replacement(child) : child.encoded)));
}

function assertBlocked(base: Uint8Array, local: Uint8Array, incoming: Uint8Array, code: string): void {
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.some(issue => issue.code === code), JSON.stringify(plan.blockers));
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}), /unsupported changes/);
}

test('disjoint complete records and memberships combine while every ancestor and opaque field stays exact', () => {
  const unsupportedAncestor = { identity: identities.template + 100n, extraFields: [encodeUnsignedField(90, 777n)] };
  const common: SyntheticStandaloneSaveOptions = {
    groupTrailingFields: [encodeBytesField(91, Uint8Array.of(4, 9, 0))],
    tabTrailingFields: [encodeUnsignedField(92, 6n)],
    registryTrailingFields: [encodeUnsignedField(93, 7n)],
    registryExtraTabs: [message(1, encodeUnsignedField(1, 9n), encodeUnsignedField(88, 42n))],
  };
  const ancestors = [{}, unsupportedAncestor];
  const base = syntheticStandaloneSave({ ...common, entities: ancestors });
  const local = syntheticStandaloneSave({ ...common, entities: [...ancestors, localObject] });
  const incoming = syntheticStandaloneSave({ ...common, entities: [...ancestors, incomingObject] });
  const expected = syntheticStandaloneSave({ ...common, entities: [...ancestors, localObject, incomingObject] });
  const originals = [base.slice(), local.slice(), incoming.slice()];
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.nativeEditorValidation, 'pending');
  assert.equal(plan.completeDependencyClosure, false);
  assert.deepEqual(plan.observedAdditions, { local: 1, incoming: 1 });
  assert.deepEqual(plan.additions.map(addition => addition.source), ['local', 'incoming']);
  assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), expected);
  assert.deepEqual([base, local, incoming], originals);
});

test('entity order and each registry group retain separate local then incoming source orders', () => {
  const firstLocal = { identity: identities.local + 10n, position: { x: 4 } };
  const secondLocal = { identity: identities.local, position: { x: 8 } };
  const groupTail = [encodeUnsignedField(99, 3n)];
  const groups = [
    { identity: 2n, members: [identities.template], trailingFields: groupTail },
    { identity: 3n, members: [], trailingFields: [] },
  ];
  const base = syntheticStandaloneSave({ groups });
  const local = syntheticStandaloneSave({ entities: [{}, firstLocal, secondLocal], groups: [
    groups[0]!, { ...groups[1]!, members: [secondLocal.identity, firstLocal.identity] },
  ] });
  const incoming = syntheticStandaloneSave({ entities: [{}, incomingObject], groups: [
    { ...groups[0]!, members: [identities.template, identities.incoming] }, groups[1]!,
  ] });
  const expected = syntheticStandaloneSave({ entities: [{}, firstLocal, secondLocal, incomingObject], groups: [
    { ...groups[0]!, members: [identities.template, identities.incoming] },
    { ...groups[1]!, members: [secondLocal.identity, firstLocal.identity] },
  ] });
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  const output = resolveStandaloneAdditionTrial(plan, {});
  assert.deepEqual(output, expected);
  assert.deepEqual(parseGil(output).entities.map(entity => entity.object.entityId),
    [identities.template, firstLocal.identity, secondLocal.identity, identities.incoming].map(String));
});

test('a single branch addition reproduces that branch and no-op padded ancestors remain exact', () => {
  const base = syntheticStandaloneSave();
  const changed = syntheticStandaloneSave({ entities: [{}, localObject] });
  for (const [local, incoming] of [[changed, base], [base, changed]]) {
    const plan = planStandaloneAdditionTrial(base, local!, incoming!);
    assert.equal(plan.status, 'ready');
    assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), changed);
  }
  const padded = rewriteRoot(rewriteRoot(base, 5, field => paddedMessage(5, field.value)),
    6, field => paddedMessage(6, field.value));
  const plan = planStandaloneAdditionTrial(padded, padded, padded);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.additions.length, 0);
  const first = resolveStandaloneAdditionTrial(plan, {});
  const second = resolveStandaloneAdditionTrial(plan, {});
  assert.deepEqual(first, padded);
  first.fill(0);
  assert.deepEqual(second, padded);
  assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), padded);
});

test('new record wrappers and explicit negative-zero axes are copied without normalization', () => {
  const base = syntheticStandaloneSave();
  const record = parseWireMessage(syntheticStandaloneRecord(localObject))[0]!;
  const negativeZeroRecord = rewriteNested(record, 6, component => rewriteNested(component, 11,
    transform => rewriteNested(transform, 1, vector => encodeBytesField(vector.fieldNumber, encodeFloat32Field(1, -0)))));
  const negativeZeroField = parseWireMessage(negativeZeroRecord)[0]!;
  const paddedRecord = paddedMessage(1, negativeZeroField.value);
  const local = syntheticStandaloneSave({ entities: [{}, localObject], records: [syntheticStandaloneRecord(), paddedRecord] });
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  const output = resolveStandaloneAdditionTrial(plan, {});
  assert.deepEqual(output, local);
  assert.ok(Object.is(parseGil(output).entities[1]!.object.transform!.position.x, -0));
  assert.deepEqual(parseGil(output).entities[1]!.path.at(-1)!.field.encoded, paddedRecord);
});

test('every explicit envelope choice preserves its entire metadata layout and both additions', () => {
  const localMetadata = [message(46, encodeUnsignedField(1, 8n))];
  const incomingMetadata = [message(46, encodeUnsignedField(1, 9n)), encodeUnsignedField(40, 7n)];
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{}, localObject], metadataFields: localMetadata, metadataFirst: true });
  const incoming = syntheticStandaloneSave({ entities: [{}, incomingObject], metadataFields: incomingMetadata });
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts', JSON.stringify(plan.blockers));
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), ['save-envelope']);
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}), /save-envelope choice/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    const expected = syntheticStandaloneSave({ entities: [{}, localObject, incomingObject],
      ...(source === 'local' ? { metadataFields: localMetadata, metadataFirst: true }
        : source === 'incoming' ? { metadataFields: incomingMetadata } : {}) });
    assert.deepEqual(resolveStandaloneAdditionTrial(plan, { 'save-envelope': source }), expected);
  }
});

test('existing entity edits and deletion block the entire trial in either source', () => {
  const base = syntheticStandaloneSave();
  const added = syntheticStandaloneSave({ entities: [{}, localObject] });
  const changed = syntheticStandaloneSave({ entities: [{ position: { z: 2 } }] });
  assertBlocked(base, added, changed, 'entity-modified');
  assertBlocked(base, changed, added, 'entity-modified');
  const deleted = syntheticStandaloneSave({ entities: [] });
  assertBlocked(base, added, deleted, 'entity-deleted');
});

test('insertions before retained records and retained reordering fail exact collection reconstruction', () => {
  const secondAncestor = { identity: identities.template + 10n };
  const base = syntheticStandaloneSave({ entities: [{}, secondAncestor] });
  for (const entities of [
    [localObject, {}, secondAncestor],
    [{}, localObject, secondAncestor],
    [secondAncestor, {}, localObject],
  ]) {
    const local = syntheticStandaloneSave({ entities, groups: [{
      identity: 2n, members: [identities.template, secondAncestor.identity, identities.local],
    }] });
    assertBlocked(base, local, base, 'entity-collection');
  }
});

test('registry changes require exactly the added identities in existing unchanged groups', () => {
  const base = syntheticStandaloneSave({ groupTrailingFields: [encodeUnsignedField(99, 3n)] });
  const orphan = syntheticStandaloneSave({ groupTrailingFields: [encodeUnsignedField(99, 3n)],
    groups: [{ identity: 2n, members: [identities.template, identities.local], trailingFields: [encodeUnsignedField(99, 3n)] }] });
  assertBlocked(base, orphan, base, 'registry-structure');
  const changedTail = syntheticStandaloneSave({ entities: [{}, localObject], groupTrailingFields: [encodeUnsignedField(99, 4n)] });
  assertBlocked(base, changedTail, base, 'registry-structure');
  const newGroup = syntheticStandaloneSave({ entities: [{}, localObject], groups: [
    { identity: 2n, members: [identities.template], trailingFields: [encodeUnsignedField(99, 3n)] },
    { identity: 3n, members: [identities.local] },
  ] });
  assertBlocked(base, newGroup, base, 'new-registry-group');
});

test('existing non-entity registry entries remain ordered and additions precede trailing group data', () => {
  const otherMembership = message(5, encodeUnsignedField(1, 99n), encodeUnsignedField(2, 55n));
  const originalEntries = [syntheticRegistryMembership(identities.template), otherMembership];
  const group = { identity: 2n, entries: originalEntries, trailingFields: [encodeUnsignedField(90, 71n)] };
  const base = syntheticStandaloneSave({ groups: [group] });
  const local = syntheticStandaloneSave({ entities: [{}, localObject],
    groups: [{ ...group, entries: [...originalEntries, syntheticRegistryMembership(identities.local)] }] });
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), local);
});

test('an existing group with no memberships receives additions after its complete original fields', () => {
  const tail = encodeUnsignedField(90, 71n);
  const occupiedGroup = { identity: 2n, members: [identities.template] };
  const emptyGroup = { identity: 3n, members: [] as bigint[], trailingFields: [tail] };
  const base = syntheticStandaloneSave({ groups: [occupiedGroup, emptyGroup] });
  const local = syntheticStandaloneSave({ entities: [{}, localObject],
    groups: [occupiedGroup, { ...emptyGroup, trailingFields: [tail, syntheticRegistryMembership(identities.local)] }] });
  const incoming = syntheticStandaloneSave({ entities: [{}, incomingObject],
    groups: [occupiedGroup, { ...emptyGroup, trailingFields: [tail, syntheticRegistryMembership(identities.incoming)] }] });
  const expected = syntheticStandaloneSave({ entities: [{}, localObject, incomingObject],
    groups: [occupiedGroup, { ...emptyGroup, trailingFields: [
      tail, syntheticRegistryMembership(identities.local), syntheticRegistryMembership(identities.incoming),
    ] }] });
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), expected);
});

test('unsupported added records are reported instead of silently dropping them from a partial export', () => {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{}, localObject,
    { identity: identities.incoming, extraFields: [encodeUnsignedField(90, 1n)] }] });
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.observedAdditions.local, 2);
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.some(issue => issue.code === 'unsupported-addition-profile'));
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}), /unsupported changes/);
});

test('a matching numeric model in an unsupported ancestor record cannot establish a template', () => {
  const unsupportedAncestor = { assetId: identities.otherModel, extraFields: [encodeUnsignedField(90, 1n)] };
  const base = syntheticStandaloneSave({ entities: [unsupportedAncestor] });
  const local = syntheticStandaloneSave({ entities: [unsupportedAncestor, { ...localObject, assetId: identities.otherModel }] });
  assertBlocked(base, local, base, 'unverified-addition-model');
});

test('all unrelated opaque roots remain immutable even when their native rewrites are known', () => {
  for (const fieldNumber of [1, 22, 27, 29, 100]) {
    const base = syntheticStandaloneSave({ otherRoots: [encodeBytesField(fieldNumber, Uint8Array.of(1))] });
    const local = syntheticStandaloneSave({ entities: [{}, localObject],
      otherRoots: [encodeBytesField(fieldNumber, Uint8Array.of(2))] });
    assertBlocked(base, local, base, 'immutable-root');
  }
});

test('matching additions are distinct from record or membership-placement collisions and all remain blocked', () => {
  const groups = [{ identity: 2n, members: [identities.template] }, { identity: 3n, members: [] as bigint[] }];
  const base = syntheticStandaloneSave({ groups });
  const local = syntheticStandaloneSave({ entities: [{}, localObject],
    groups: [{ ...groups[0]!, members: [identities.template, identities.local] }, groups[1]!] });
  assertBlocked(base, local, local, 'matching-concurrent-addition');
  const changed = syntheticStandaloneSave({ entities: [{}, { ...localObject, position: { x: 8 } }],
    groups: [{ ...groups[0]!, members: [identities.template, identities.local] }, groups[1]!] });
  assertBlocked(base, local, changed, 'addition-id-collision');
  const movedMembership = syntheticStandaloneSave({ entities: [{}, localObject],
    groups: [groups[0]!, { ...groups[1]!, members: [identities.local] }] });
  assertBlocked(base, local, movedMembership, 'addition-id-collision');
});

test('the addition count bound accepts 128 small records and refuses a larger combined request', () => {
  const additions = Array.from({ length: standaloneAdditionTrialLimits.additions },
    (_, ordinal) => ({ identity: 0x40401000n + BigInt(ordinal) }));
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{}, ...additions] });
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.additions.length, 128);
  assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), local);
  const incoming = syntheticStandaloneSave({ entities: [{}, { identity: 0x40402000n }] });
  assertBlocked(base, local, incoming, 'addition-limit');
});

test('identity screening rejects an excessive work estimate before scanning large repeated inputs', () => {
  const otherRoots = [encodeBytesField(100, new Uint8Array(1024 * 1024))];
  const additions = Array.from({ length: 128 }, (_, ordinal) => ({ identity: 0x40401000n + BigInt(ordinal) }));
  const base = syntheticStandaloneSave({ otherRoots });
  const local = syntheticStandaloneSave({ otherRoots, entities: [{}, ...additions] });
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.some(issue => issue.code === 'identity-scan-limit'));
  assert.equal(plan.identityScanBytes, 0);
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}), /unsupported changes/);
});

test('ancestor framing-only changes are not normalized by a concurrent addition', () => {
  const base = syntheticStandaloneSave();
  const local = syntheticStandaloneSave({ entities: [{}, localObject] });
  const changed = rewriteRoot(base, 5, collection => encodeBytesField(5,
    concatenateBytes(parseWireMessage(collection.value).map(record => paddedMessage(1, record.value)))));
  assertBlocked(base, local, changed, 'entity-modified');
  const registryChanged = rewriteRoot(base, 6, registry => paddedMessage(6, registry.value));
  assertBlocked(base, local, registryChanged, 'registry-structure');
  const output = resolveStandaloneAdditionTrial(planStandaloneAdditionTrial(base, local, base), {});
  assert.equal(locateStandaloneAdditionSource(parseGil(output)).membership.size, 2);
});
