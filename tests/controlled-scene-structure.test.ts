import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { projectControlledSceneEdits, screenControlledSceneIdentities } from '../src/core/controlled-scene-structure.ts';
import { projectNativeControlEdits } from '../src/core/native-control-projection.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { parseGil } from '../src/core/gil.ts';
import { planDesktopMerge, resolveDesktopMerge } from '../src/core/unified-standalone.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { controlledSceneEntities, controlledSceneFixture, controlledSceneFixtureInputs, controlledSceneIdentities } from './fixtures/controlled-scene-fixtures.ts';
import { syntheticStandaloneRecord } from './fixtures/standalone-addition-fixtures.ts';
import { uiContentFixture } from './fixtures/ui-content-fixtures.ts';
import { stripUiContentEdits } from '../src/core/ui-content-edits.ts';

function withUiText(bytes: Uint8Array, text = 'Ready', fontSize = 20): Uint8Array {
  const source = parseGil(bytes);
  const userInterface = parseGil(uiContentFixture({ uiNodes: [
    { identity: 1001n, name: 'Panel', children: [1002n], text, fontSize },
    { identity: 1002n, name: 'Panel', parent: 1001n },
  ] })).rootFields.find(field => field.fieldNumber === 9)!;
  return writeContainer(source.container, concatenateBytes([...source.rootFields.map(field => field.encoded), userInterface.encoded]));
}

function withLuaSources(bytes: Uint8Array, firstSource = 'return 1\n', secondSource = 'return 2\n'): Uint8Array {
  const source = parseGil(bytes);
  const scripts = parseGil(controlledSceneFixture({ firstSource, secondSource })).rootFields.find(field => field.fieldNumber === 50)!;
  return writeContainer(source.container, concatenateBytes(source.rootFields.map(field => field.fieldNumber === 50 ? scripts.encoded : field.encoded)));
}

test('independent scene projection preserves the exact prior transform and Lua path without structural changes', () => {
  const baseline = controlledSceneFixture();
  const control = controlledSceneFixture({ projectIdentity: 0x40001001n, descriptorValue: 201n });
  const edited = controlledSceneFixture({ projectIdentity: 0x40001001n, descriptorValue: 201n, firstSource: 'return 7\n',
    entities: [{ ...controlledSceneEntities[0], position: { y: 4 } }, { ...controlledSceneEntities[1] }] });
  const previous = projectNativeControlEdits(baseline, control, edited, true);
  const projected = projectControlledSceneEdits(baseline, control, edited, true);
  assert.deepEqual(projected, { ...previous, structuralChanges: 0 });
});

test('independent static additions and deletions normalize control metadata and reconstruct each complete branch', () => {
  const inputs = controlledSceneFixtureInputs();
  const originals = [inputs.baseline, inputs.localControl, inputs.localEdited, inputs.incomingControl, inputs.incomingEdited].map(bytes => bytes.slice());
  const local = projectControlledSceneEdits(inputs.baseline, inputs.localControl, inputs.localEdited, true);
  const incoming = projectControlledSceneEdits(inputs.baseline, inputs.incomingControl, inputs.incomingEdited, true);
  assert.equal(local.structuralChanges, 2);
  assert.equal(incoming.structuralChanges, 1);
  assert.equal(local.descriptorChanges, 1);
  assert.equal(incoming.descriptorChanges, 1);
  assert.equal(local.transformChanges, 1);
  assert.equal(incoming.transformChanges, 2);
  assert.deepEqual(local.controlChangedRoots, [2, 4, 1]);
  assert.deepEqual(local.bytes, controlledSceneFixture({ entities: [
    { ...controlledSceneEntities[0], position: { x: 7 } },
    { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' },
  ] }));
  assert.deepEqual(incoming.bytes, controlledSceneFixture({ entities: [
    { ...controlledSceneEntities[0], rotation: { y: 45 } },
    { ...controlledSceneEntities[1], scale: { x: 2 } },
    { identity: controlledSceneIdentities.addition, name: 'Artificial incoming addition', position: { z: 10 } },
  ] }));
  assert.deepEqual([inputs.baseline, inputs.localControl, inputs.localEdited, inputs.incomingControl, inputs.incomingEdited], originals);
});

for (const source of ['base', 'local', 'incoming'] as const) {
  test('independent normalized scene batches preserve collision allocation and complete delete/modify choice: ' + source, () => {
    const inputs = controlledSceneFixtureInputs();
    const local = projectControlledSceneEdits(inputs.baseline, inputs.localControl, inputs.localEdited, true);
    const incoming = projectControlledSceneEdits(inputs.baseline, inputs.incomingControl, inputs.incomingEdited, true);
    const plan = planDesktopMerge(inputs.baseline, local.bytes, incoming.bytes);
    assert.equal(plan.status, 'conflicts');
    assert.deepEqual(plan.blockers, []);
    assert.equal(plan.conflicts.length, 1);
    const conflict = plan.conflicts[0]!;
    assert.equal(conflict.kind, 'delete-modify');
    assert.throws(() => resolveDesktopMerge(plan, {}), /Resolve every conflict/);
    const structuralIdentities = plan.structuralOperations!.flatMap(operation => [operation.entityId, ...(operation.originalIdentity ? [operation.originalIdentity] : [])]);
    screenControlledSceneIdentities([inputs.baseline, inputs.localControl, inputs.localEdited, inputs.incomingControl, inputs.incomingEdited], structuralIdentities);
    const actual = resolveDesktopMerge(plan, { [conflict.id]: source });
    const expected = controlledSceneFixture({ entities: [
      { ...controlledSceneEntities[0], position: { x: 7 }, rotation: { y: 45 } },
      ...(source === 'local' ? [] : [{ ...controlledSceneEntities[1], ...(source === 'incoming' ? { scale: { x: 2 } } : {}) }]),
      { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' },
      { identity: controlledSceneIdentities.remapped, name: 'Artificial incoming addition', position: { z: 10 } },
    ] });
    assert.deepEqual(actual, expected);
    screenControlledSceneIdentities([actual], structuralIdentities);
  });
}

test('independent scene projection keeps simultaneous verified Lua edits and checks their complete source', () => {
  const baseline = controlledSceneFixture();
  const control = controlledSceneFixture({ projectIdentity: 0x40001001n });
  const options = { projectIdentity: 0x40001001n, firstSource: 'return 8\n', entities: [
    { ...controlledSceneEntities[0] }, { ...controlledSceneEntities[1] },
    { identity: controlledSceneIdentities.addition, name: 'Artificial scripted branch addition' },
  ] };
  const projected = projectControlledSceneEdits(baseline, control, controlledSceneFixture(options), true);
  assert.equal(projected.structuralChanges, 1);
  assert.equal(projected.scriptChanges.length, 1);
  assert.deepEqual(projected.bytes, controlledSceneFixture({ ...options, projectIdentity: undefined }));
  assert.throws(() => projectControlledSceneEdits(baseline, control, controlledSceneFixture({ ...options,
    firstSource: 'return ' + controlledSceneIdentities.addition.toString() + '\n' }), true), /unsupported reference/);
});

test('independent scene projection handles deletion of the registry insertion anchor and retains unrelated group fields', () => {
  const trailingFields = [encodeUnsignedField(91, 7n)];
  const baseline = controlledSceneFixture({ groupTrailingFields: trailingFields });
  const control = controlledSceneFixture({ projectIdentity: 0x40001001n, groupTrailingFields: trailingFields });
  const entities = [{ ...controlledSceneEntities[0] }, { identity: controlledSceneIdentities.addition }];
  const edited = controlledSceneFixture({ projectIdentity: 0x40001001n, groupTrailingFields: trailingFields, entities });
  const projected = projectControlledSceneEdits(baseline, control, edited, true);
  assert.equal(projected.structuralChanges, 2);
  assert.deepEqual(projected.bytes, controlledSceneFixture({ groupTrailingFields: trailingFields, entities }));
});

test('independent structure refuses unexplained controls, post-control metadata, component changes and registry rewrites', () => {
  const baseline = controlledSceneFixture();
  const controlOptions = { projectIdentity: 0x40001001n, descriptorValue: 201n };
  const control = controlledSceneFixture(controlOptions);
  const entities = [{ ...controlledSceneEntities[0] }, { ...controlledSceneEntities[1] }, { identity: controlledSceneIdentities.addition }];
  const edited = controlledSceneFixture({ ...controlOptions, entities });
  assert.throws(() => projectControlledSceneEdits(baseline, control, edited, false), /Confirm the control/);
  assert.throws(() => projectControlledSceneEdits(baseline,
    controlledSceneFixture({ ...controlOptions, entities: [{ ...controlledSceneEntities[0], position: { x: 5 } }, { ...controlledSceneEntities[1] }] }), edited, true),
  /untouched control|Untouched control/);
  assert.throws(() => projectControlledSceneEdits(baseline, control,
    controlledSceneFixture({ ...controlOptions, entities, title: 'Unexplained edited title' }), true), /Unsupported edit after control export/);
  assert.throws(() => projectControlledSceneEdits(baseline, control,
    controlledSceneFixture({ ...controlOptions, entities, groupTrailingFields: [encodeUnsignedField(91, 8n)] }), true), /registry|reconstructed/);
  assert.throws(() => projectControlledSceneEdits(baseline, control,
    controlledSceneFixture({ ...controlOptions, entities: [...entities.slice(0, 2), { ...entities[2], extraFields: [encodeUnsignedField(91, 8n)] }] }), true), /verified standalone profile/);
  assert.throws(() => projectControlledSceneEdits(baseline, control,
    controlledSceneFixture({ ...controlOptions, entities: [...entities.slice(0, 2), { ...entities[2], assetId: 102n }] }), true), /addition projection was not admitted/i);
  assert.throws(() => projectControlledSceneEdits(baseline, control,
    controlledSceneFixture({ ...controlOptions, entities: [entities[1]!, entities[0]!, entities[2]!] }), true), /reconstructed|order/i);
});

test('complete scene screens reject references hidden by other-domain projections and remapped identity allocations', () => {
  const identity = controlledSceneIdentities.addition.toString();
  const original = controlledSceneFixture();
  const encodedReferences = [
    encodeUnsignedVarint(controlledSceneIdentities.addition),
    new TextEncoder().encode(identity),
    (() => { const value = new Uint8Array(4); new DataView(value.buffer).setUint32(0, Number(controlledSceneIdentities.addition), true); return value; })(),
  ];
  screenControlledSceneIdentities([original], [identity]);
  for (const reference of encodedReferences) {
    const withReference = controlledSceneFixture({ extraRoots: [encodeBytesField(101, reference)] });
    assert.throws(() => screenControlledSceneIdentities([original, withReference], [identity]), /unsupported reference/);
  }
  const allocatedReference = controlledSceneFixture({ secondSource: 'return ' + controlledSceneIdentities.remapped.toString() + '\n' });
  assert.throws(() => screenControlledSceneIdentities([allocatedReference], [controlledSceneIdentities.remapped.toString()]), /unsupported reference/);
});

test('scene projection refuses unsupported deleted records and fabricated registry memberships', () => {
  const unsupported = { ...controlledSceneEntities[1], extraFields: [encodeUnsignedField(91, 9n)] };
  const baseline = controlledSceneFixture({ entities: [{ ...controlledSceneEntities[0] }, unsupported] });
  const control = controlledSceneFixture({ projectIdentity: 0x40001001n, entities: [{ ...controlledSceneEntities[0] }, unsupported] });
  const edited = controlledSceneFixture({ projectIdentity: 0x40001001n, entities: [{ ...controlledSceneEntities[0] }] });
  assert.throws(() => projectControlledSceneEdits(baseline, control, edited, true), /verified standalone profile/);
  const normal = controlledSceneFixture();
  const addition = syntheticStandaloneRecord({ identity: controlledSceneIdentities.addition });
  const missingMembership = controlledSceneFixture({ records: [...controlledSceneEntities.map(syntheticStandaloneRecord), addition] });
  assert.throws(() => projectControlledSceneEdits(normal, normal, missingMembership, true), /registry membership/);
});

test('scene identity screening requires approved canonical identity fields and rejects duplicate memberships', () => {
  const entities = [...controlledSceneEntities.map(entity => ({ ...entity })), { identity: controlledSceneIdentities.addition }];
  const file = controlledSceneFixture({ entities });
  screenControlledSceneIdentities([file], [controlledSceneIdentities.addition.toString(), controlledSceneIdentities.addition.toString()]);
  assert.equal(parseGil(file).entities.length, 3);
  const duplicateMemberships = controlledSceneFixture({ entities, groups: [{ identity: 2n, members: [
    controlledSceneIdentities.retained, controlledSceneIdentities.removed, controlledSceneIdentities.addition, controlledSceneIdentities.addition,
  ] }] });
  assert.throws(() => screenControlledSceneIdentities([duplicateMemberships], [controlledSceneIdentities.addition.toString()]), /Duplicate placed-entity/);
  const opaqueReference = controlledSceneFixture({ extraRoots: [encodeBytesField(101, concatenateBytes([
    encodeUnsignedVarint(controlledSceneIdentities.addition), Uint8Array.of(0),
  ]))] });
  assert.throws(() => screenControlledSceneIdentities([opaqueReference], [controlledSceneIdentities.addition.toString()]), /unsupported reference/);
});

test('the complete five-file scene plan owns its structural decisions and exact output without other-domain changes', () => {
  const inputs = controlledSceneFixtureInputs();
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.controlledProject!.local.structuralChanges, 2);
  assert.equal(plan.controlledProject!.incoming.structuralChanges, 1);
  const conflict = plan.conflicts[0]!;
  const expected = controlledSceneFixture({ entities: [
    { ...controlledSceneEntities[0], position: { x: 7 }, rotation: { y: 45 } },
    { ...controlledSceneEntities[1], scale: { x: 2 } },
    { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' },
    { identity: controlledSceneIdentities.remapped, name: 'Artificial incoming addition', position: { z: 10 } },
  ] });
  assert.throws(() => resolveControlledProjectMerge(structuredClone(plan), { [conflict.id]: 'incoming' }));
  plan.structuralOperations!.length = 0;
  plan.conflicts.length = 0;
  for (const bytes of [inputs.baseline, inputs.localControl, inputs.localEdited, inputs.incomingControl, inputs.incomingEdited]) bytes.fill(0);
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve every conflict/);
  assert.deepEqual(resolveControlledProjectMerge(plan, { [conflict.id]: 'incoming' }), expected);
});

test('the complete Independent-import path composes collision and delete choices with Lua and UI content', () => {
  const scenes = controlledSceneFixtureInputs();
  const inputs = {
    ...scenes,
    baseline: withUiText(scenes.baseline),
    localControl: withUiText(scenes.localControl),
    incomingControl: withUiText(scenes.incomingControl),
    localEdited: withUiText(withLuaSources(scenes.localEdited, 'return 11\n'), 'Local label'),
    incomingEdited: withUiText(withLuaSources(scenes.incomingEdited, undefined, 'return 22\n'), 'Ready', 36),
  };
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.structuralOperations!.length, 3);
  assert.equal(plan.luaSourceEdits!.length, 2);
  assert.equal(plan.uiContentEdits!.length, 2);
  assert.equal(plan.controlledProject!.local.structuralChanges, 2);
  assert.equal(plan.controlledProject!.incoming.structuralChanges, 1);
  const conflict = plan.conflicts[0]!;
  const expected = withUiText(controlledSceneFixture({ firstSource: 'return 11\n', secondSource: 'return 22\n', entities: [
    { ...controlledSceneEntities[0], position: { x: 7 }, rotation: { y: 45 } },
    { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' },
    { identity: controlledSceneIdentities.remapped, name: 'Artificial incoming addition', position: { z: 10 } },
  ] }), 'Local label', 36);
  assert.deepEqual(resolveControlledProjectMerge(plan, { [conflict.id]: 'local' }), expected);
  plan.structuralOperations!.length = 0;
  plan.luaSourceEdits!.length = 0;
  plan.uiContentEdits!.length = 0;
  plan.conflicts.length = 0;
  for (const bytes of [inputs.baseline, inputs.localControl, inputs.localEdited, inputs.incomingControl, inputs.incomingEdited]) bytes.fill(0);
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /Resolve every conflict/);
  assert.deepEqual(resolveControlledProjectMerge(plan, { [conflict.id]: 'local' }), expected);
});

test('five-file screening refuses scene references hidden by UI content reversal, including allocated collision identities', () => {
  for (const identity of [controlledSceneIdentities.addition, controlledSceneIdentities.removed, controlledSceneIdentities.remapped]) {
    const scenes = controlledSceneFixtureInputs();
    const inputs = {
      ...scenes,
      baseline: withUiText(scenes.baseline),
      localControl: withUiText(scenes.localControl),
      incomingControl: withUiText(scenes.incomingControl),
      localEdited: withUiText(scenes.localEdited),
      incomingEdited: withUiText(scenes.incomingEdited, 'Object ' + identity.toString()),
    };
    const content = stripUiContentEdits(inputs.baseline, inputs.incomingControl, inputs.incomingEdited);
    assert.equal(content.edits.length, 1);
    assert.throws(() => planControlledProjectMerge(inputs), /unsupported reference/);
  }
});

const archiveDirectory = process.env.MILISYNC_INDEPENDENT_NATIVE_DIRECTORY;

test('actual expanded native records replay exact scene outcomes through explicitly constructed import controls', { skip: !archiveDirectory }, () => {
  const files = ['MiliSync_Independent_Base.gil', 'Native_Control.gil', 'Native_Local.gil', 'Native_Incoming.gil'];
  const fingerprints = [
    'ece008b4146c6973ecc48aab0fe27fe1723286d137a33f54cfc07cd52a26c2a7',
    '3d8b38979b631b4074875647df32b5d690a068edd204bf796a1e2f4d7e09bf92',
    'a11df9a9390d80f6c3ee408d70e044a43161810419910d466f172250bca0aa7e',
    '5227ad09fdf559b403a7d2b3bb74d840c9f953a8a82d5d6dfb9441533e561290',
  ];
  const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const originals = files.map((filename, ordinal) => {
    const bytes = new Uint8Array(readFileSync(join(archiveDirectory!, filename)));
    assert.equal(fingerprint(bytes), fingerprints[ordinal]);
    return bytes;
  });
  const [baseline, control, localEdited, incomingEdited] = originals as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  function selectedRoots(sourceBytes: Uint8Array, selectedBytes: Uint8Array, numbers: readonly number[]): Uint8Array {
    const source = parseGil(sourceBytes);
    const selected = parseGil(selectedBytes);
    return writeContainer(source.container, concatenateBytes(source.rootFields.map(field => numbers.includes(field.fieldNumber)
      ? selected.rootFields.find(candidate => candidate.fieldNumber === field.fieldNumber)!.encoded : field.encoded)));
  }
  assert.throws(() => projectControlledSceneEdits(baseline, control, localEdited, true), /Unsupported edit after control export/);
  const localControl = selectedRoots(control, localEdited, [1, 2]);
  const incomingControl = selectedRoots(control, incomingEdited, [1, 2]);
  const local = projectControlledSceneEdits(baseline, localControl, localEdited, true);
  const incoming = projectControlledSceneEdits(baseline, incomingControl, incomingEdited, true);
  assert.equal(local.structuralChanges, 2);
  assert.equal(incoming.structuralChanges, 1);
  assert.deepEqual(local.bytes, selectedRoots(localEdited, baseline, [1, 2, 40, 46]));
  assert.deepEqual(incoming.bytes, selectedRoots(incomingEdited, baseline, [1, 2, 40, 46]));
  const plan = planDesktopMerge(baseline, local.bytes, incoming.bytes);
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.structuralOperations!.length, 3);
  assert.equal(plan.conflicts.length, 1);
  const conflict = plan.conflicts[0]!;
  assert.equal(conflict.kind, 'delete-modify');
  const identities = plan.structuralOperations!.flatMap(operation => [operation.entityId, ...(operation.originalIdentity ? [operation.originalIdentity] : [])]);
  screenControlledSceneIdentities([...originals, localControl, incomingControl], identities);
  const expected = {
    base: '96a8593d16527ab21c103a6d572d0b4f6307e3a2a213bc4a99dac3d89fca15e5',
    local: '77b7f6bb981ed1a0ca50cbd0bc9b9b50344aabbaf5e52ce1bd64284bc1fad95b',
    incoming: '2ff14af824a6345d26e76c93ef063f77ffd21a939c106b90c4e1477bd32e41f6',
  };
  for (const source of ['base', 'local', 'incoming'] as const) {
    const output = resolveDesktopMerge(plan, { [conflict.id]: source });
    assert.equal(fingerprint(output), expected[source]);
    screenControlledSceneIdentities([output], identities);
  }
  const controlled = planControlledProjectMerge({ baseline, localControl, localEdited, incomingControl, incomingEdited,
    confirmedUntouchedControls: true });
  assert.equal(controlled.status, 'conflicts');
  assert.deepEqual(controlled.blockers, []);
  for (const source of ['base', 'local', 'incoming'] as const) {
    assert.equal(fingerprint(resolveControlledProjectMerge(controlled, { [controlled.conflicts[0]!.id]: source })), expected[source]);
  }
  assert.deepEqual(originals.map(fingerprint), fingerprints);
});
