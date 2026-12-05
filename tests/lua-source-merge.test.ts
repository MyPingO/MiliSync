import assert from 'node:assert/strict';
import test from 'node:test';
import { planProjectMerge, resolveProjectMerge } from '../src/core/project-merge.ts';
import { parseGil } from '../src/core/gil.ts';
import { mergeLuaSources } from '../src/core/lua-source-merge.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { syntheticGil } from './fixtures/gil-fixtures.ts';

const encoder = new TextEncoder();
const opaqueSection = encodeBytesField(100, Uint8Array.of(255, 0, 128, 7));

function script(identity: bigint, source: string | Uint8Array, extras: Uint8Array[] = [], name = 'Script ' + identity): Uint8Array {
  return encodeBytesField(1, concatenateBytes([
    encodeUnsignedField(1, identity), encodeBytesField(2, encoder.encode(name)),
    encodeBytesField(3, encoder.encode('Script_' + identity + '.lua')),
    encodeBytesField(5, typeof source === 'string' ? encoder.encode(source) : source), ...extras,
  ]));
}

function save(first = 'return 1', second = 'return 2', position = 0): Uint8Array {
  return saveRecords([script(1001n, first), script(1002n, second)], position);
}

function saveRecords(records: Uint8Array[], position = 0, extraRoots: Uint8Array[] = [], collectionMetadata = 7n): Uint8Array {
  return syntheticGil({
    entities: [{ position: { x: position } }],
    otherRoots: [opaqueSection, encodeBytesField(50, concatenateBytes([...records, encodeUnsignedField(2, collectionMetadata)])), ...extraRoots],
  });
}

function inspect(base: Uint8Array, local: Uint8Array, incoming: Uint8Array) {
  return mergeLuaSources(parseGil(base).rootFields, parseGil(local).rootFields, parseGil(incoming).rootFields);
}

test('independent Lua sources merge exactly and preserve unrelated data', () => {
  const base = save();
  const local = save('return 11');
  const incoming = save('return 1', 'return "雪"');
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.luaSourceEdits?.map(edit => [edit.identity, edit.source]), [['1001', 'local'], ['1002', 'incoming']]);
  assert.deepEqual(resolveProjectMerge(plan, {}), save('return 11', 'return "雪"'));
  assert.deepEqual(resolveProjectMerge(planProjectMerge(base, incoming, local), {}), save('return 11', 'return "雪"'));
});

test('two independent Lua sources and a scene transform merge together', () => {
  const plan = planProjectMerge(save(), save('return 11', 'return 2', 5), save('return 1', 'return 22'));
  assert.equal(plan.status, 'ready');
  assert.equal(plan.luaSourceEdits?.length, 2);
  assert.equal(plan.changes.length, 1);
  assert.deepEqual(resolveProjectMerge(plan, {}), save('return 11', 'return 22', 5));
});

test('identical source edits are selected once', () => {
  const plan = planProjectMerge(save(), save('return 7'), save('return 7', 'return 8'));
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.luaSourceEdits?.map(edit => edit.source), ['both', 'incoming']);
  assert.deepEqual(resolveProjectMerge(plan, {}), save('return 7', 'return 8'));
});

test('different edits of the same Lua source block export', () => {
  const plan = planProjectMerge(save(), save('return 11'), save('return 12'));
  assert.equal(plan.status, 'blocked');
  assert.match(plan.blockers[0]!.message, /Both copies changed Lua script/);
  assert.throws(() => resolveProjectMerge(plan, {}), /unsupported/);
});

test('normal transform conflicts remain explicit with merged Lua sources', () => {
  const plan = planProjectMerge(save(), save('return 11', 'return 2', 5), save('return 1', 'return 22', 9));
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.conflicts.length, 1);
  assert.throws(() => resolveProjectMerge(plan, {}), /Resolve/);
  assert.deepEqual(resolveProjectMerge(plan, { [plan.conflicts[0]!.id]: 'incoming' }), save('return 11', 'return 22', 9));
});

test('opaque metadata on unchanged script records survives exactly', () => {
  const complexScript = script(1002n, 'return 2', [encodeBytesField(7, Uint8Array.of(255, 128, 0))]);
  const base = saveRecords([script(1001n, 'return 1'), complexScript]);
  const local = saveRecords([script(1001n, 'return 11'), complexScript]);
  const incoming = saveRecords([script(1001n, 'return 1'), complexScript], 4);
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.luaSourceEdits?.length, 1);
  assert.deepEqual(resolveProjectMerge(plan, {}), saveRecords([script(1001n, 'return 11'), complexScript], 4));
});

test('changed complex script metadata and source require separate validation', () => {
  const metadata = encodeBytesField(7, Uint8Array.of(255, 0));
  const base = saveRecords([script(1001n, 'return 1'), script(1002n, 'return 2', [metadata])]);
  const local = saveRecords([script(1001n, 'return 1'), script(1002n, 'return 22', [metadata])]);
  const incoming = saveRecords([script(1001n, 'return 11'), script(1002n, 'return 2', [metadata])]);
  assert.throws(() => inspect(base, local, incoming), /additional metadata/);
  assert.equal(planProjectMerge(base, local, incoming).status, 'blocked');
});

test('script identity, name, additions, ordering and collection metadata changes are not source edits', () => {
  const base = save();
  const cases = [
    saveRecords([script(1003n, 'return 1'), script(1002n, 'return 2')]),
    saveRecords([script(1001n, 'return 1', [], 'Renamed'), script(1002n, 'return 2')]),
    saveRecords([script(1001n, 'return 1'), script(1002n, 'return 2'), script(1003n, 'return 3')]),
    saveRecords([script(1002n, 'return 2'), script(1001n, 'return 1')]),
    saveRecords([script(1001n, 'return 1'), script(1002n, 'return 2')], 0, [], 8n),
    saveRecords([script(1001n, Uint8Array.of(255)), script(1002n, 'return 2')]),
  ];
  for (const local of cases) {
    assert.throws(() => inspect(base, local, save('return 7')));
    assert.equal(planProjectMerge(base, local, save('return 7')).status, 'blocked');
  }
});

test('duplicate script identities and ambiguous root occurrences block source inspection', () => {
  const base = saveRecords([script(1001n, 'return 1'), script(1001n, 'return 2')]);
  const local = saveRecords([script(1001n, 'return 7'), script(1001n, 'return 2')]);
  assert.throws(() => inspect(base, local, base), /Duplicate/);
  const duplicateRoot = saveRecords([script(1001n, 'return 1'), script(1002n, 'return 2')], 0, [encodeBytesField(50, new Uint8Array())]);
  assert.throws(() => inspect(save(), duplicateRoot, save('return 9')), /unambiguous/);
});

test('unrelated opaque changes cannot be dropped to admit independent script edits', () => {
  const local = saveRecords([script(1001n, 'return 11'), script(1002n, 'return 2')], 0, [encodeUnsignedField(101, 7n)]);
  const plan = planProjectMerge(save(), local, save('return 1', 'return 22'));
  assert.equal(plan.status, 'blocked');
  assert.match(plan.blockers[0]!.message, /cannot discard other changes/);
});

test('caller mutation cannot alter a verified Lua merge or its private source selection', () => {
  const base = save();
  const local = save('return 11');
  const incoming = save('return 1', 'return 22');
  const plan = planProjectMerge(base, local, incoming);
  plan.luaSourceEdits![0]!.source = 'incoming';
  plan.luaSourceEdits!.length = 0;
  base.fill(0);
  local.fill(0);
  incoming.fill(0);
  assert.deepEqual(resolveProjectMerge(plan, {}), save('return 11', 'return 22'));
});
