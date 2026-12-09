import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeLuaSources, resolveLuaSourceChoices, luaConflictLimits } from '../src/core/lua-source-merge.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import type { LuaConflictSource } from '../src/core/lua-source-merge.ts';

const encoder = new TextEncoder();
const stringField = (number: number, value: string) => encodeBytesField(number, encoder.encode(value));
function script(identity: bigint, source: string | Uint8Array, metadata: Uint8Array[] = [], name = 'Script ' + identity): Uint8Array {
  return encodeBytesField(1, concatenateBytes([encodeUnsignedField(1, identity), stringField(2, name),
    stringField(3, 'script-' + identity + '.lua'), encodeBytesField(5, typeof source === 'string' ? encoder.encode(source) : source), ...metadata]));
}
const collection = (records: Uint8Array[], metadata = 7n) => encodeBytesField(50, concatenateBytes([...records, encodeUnsignedField(2, metadata)]));
const fixture = (first = 'return 1\n', second = 'return 2\n', third = 'return 3\n') => collection([script(1001n, first), script(1002n, second), script(1003n, third)]);
const compare = (base: Uint8Array, local: Uint8Array, incoming: Uint8Array, allow = true) =>
  mergeLuaSources(parseWireMessage(base), parseWireMessage(local), parseWireMessage(incoming), allow);

function choose(plan: NonNullable<ReturnType<typeof compare>>, resolutions: Record<string, LuaConflictSource>) {
  return resolveLuaSourceChoices(plan, resolutions).mergedRoot;
}

test('same-script conflicts require opt-in; the original noncontrolled mode still refuses them', () => {
  assert.throws(() => compare(fixture(), fixture('return 11'), fixture('return 12'), false), /Both copies changed Lua script/);
  assert.equal(compare(fixture(), fixture(), fixture()), undefined);
});

test('all complete-source choices preserve other authors’ edits and exact source bytes', () => {
  const base = fixture(), local = fixture('return 11\r\n', 'return 22'), incoming = fixture('return "雪"\n', 'return 2\n', 'return 33');
  const plan = compare(base, local, incoming)!;
  assert.equal(plan.conflicts.length, 1);
  assert.deepEqual(plan.edits.map(edit => [edit.identity, edit.source]), [['1001', 'both'], ['1002', 'local'], ['1003', 'incoming']]);
  const conflict = plan.conflicts[0]!;
  assert.deepEqual(conflict.sources.local, { text: 'return 11\r\n', bytes: 11 });
  assert.throws(() => choose(plan, {}), /Resolve every Lua source/);
  for (const [source, text] of [['base', 'return 1\n'], ['local', 'return 11\r\n'], ['incoming', 'return "雪"\n']] as const) {
    assert.deepEqual(choose(plan, { [conflict.id]: source }), fixture(text, 'return 22', 'return 33'));
  }
});

test('two concurrent script conflicts have nine independent exact choices in both contributor orders', () => {
  const base = fixture(), local = fixture('first local', 'second local'), incoming = fixture('first incoming', 'second incoming');
  const forward = compare(base, local, incoming)!, reverse = compare(base, incoming, local)!;
  const sources = ['base', 'local', 'incoming'] as const;
  const first = { base: 'return 1\n', local: 'first local', incoming: 'first incoming' };
  const second = { base: 'return 2\n', local: 'second local', incoming: 'second incoming' };
  const reverseChoice = (source: LuaConflictSource): LuaConflictSource => source === 'local' ? 'incoming' : source === 'incoming' ? 'local' : 'base';
  for (const firstSource of sources) for (const secondSource of sources) {
    const expected = fixture(first[firstSource], second[secondSource]);
    assert.deepEqual(choose(forward, { 'lua-conflict:1001': firstSource, 'lua-conflict:1002': secondSource }), expected);
    assert.deepEqual(choose(reverse, { 'lua-conflict:1001': reverseChoice(firstSource), 'lua-conflict:1002': reverseChoice(secondSource) }), expected);
  }
});

test('identical and one-sided changes remain automatic and cannot be overridden', () => {
  const plan = compare(fixture(), fixture('same'), fixture('same', 'incoming'))!;
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(choose(plan, {}), fixture('same', 'incoming'));
  assert.throws(() => choose(plan, { 'lua-conflict:1001': 'base' }), /Unknown Lua source choice/);
});

test('ordinary choices pass through without granting unknown Lua choices', () => {
  const plan = compare(fixture(), fixture('local'), fixture('incoming'))!;
  const result = resolveLuaSourceChoices(plan, { 'lua-conflict:1001': 'incoming', 'transform:object:position': 'local' });
  assert.deepEqual(Object.entries(result.ordinary), [['transform:object:position', 'local']]);
  assert.deepEqual(result.mergedRoot, fixture('incoming'));
  assert.throws(() => choose(plan, { 'lua-conflict:1001': 'local', 'lua-conflict:9999': 'base' }), /Unknown Lua source choice/);
});

test('private decisions resist mutated review data, input buffers and forged plans', () => {
  const base = Buffer.from(fixture()), local = Buffer.from(fixture('local')), incoming = Buffer.from(fixture('incoming'));
  const plan = compare(base, local, incoming)!;
  const expected = fixture('local');
  plan.conflicts[0]!.sources.local.text = 'forged';
  plan.conflicts.length = 0;
  plan.edits.length = 0;
  plan.baseRoot.fill(0);
  plan.mergedRoot.fill(0);
  base.fill(0); local.fill(0); incoming.fill(0);
  assert.throws(() => choose(plan, {}), /Resolve every/);
  const result = choose(plan, { 'lua-conflict:1001': 'local' });
  assert.deepEqual(result, expected);
  result.fill(0);
  assert.deepEqual(choose(plan, { 'lua-conflict:1001': 'local' }), expected);
  assert.throws(() => choose({ ...plan }, {}), /no longer available/);
});

test('non-own, accessor, symbol and invalid resolutions are refused without invoking getters', () => {
  const plan = compare(fixture(), fixture('local'), fixture('incoming'))!;
  let getterCalled = false;
  const accessor = Object.defineProperty({}, 'lua-conflict:1001', { get() { getterCalled = true; return 'local'; } });
  for (const invalid of [accessor, Object.create({ 'lua-conflict:1001': 'local' }), { 'lua-conflict:1001': 'bad' },
    { 'lua-conflict:1001': 'local', [Symbol('choice')]: 'base' }, []]) {
    assert.throws(() => choose(plan, invalid as Record<string, LuaConflictSource>));
  }
  assert.equal(getterCalled, false);
});

test('metadata, identity, order, malformed UTF-8, and collection framing remain strict', () => {
  const base = fixture(), local = fixture('local');
  const invalid = [
    collection([script(1001n, 'incoming', [encodeUnsignedField(7, 1n)]), script(1002n, 'return 2\n'), script(1003n, 'return 3\n')]),
    collection([script(1001n, 'incoming', [], 'Renamed'), script(1002n, 'return 2\n'), script(1003n, 'return 3\n')]),
    collection([script(1002n, 'return 2\n'), script(1001n, 'incoming'), script(1003n, 'return 3\n')]),
    collection([script(1001n, 'incoming'), script(1002n, 'return 2\n')]),
    collection([script(1001n, Uint8Array.of(255)), script(1002n, 'return 2\n'), script(1003n, 'return 3\n')]),
    collection([script(1001n, 'incoming'), script(1002n, 'return 2\n'), script(1003n, 'return 3\n')], 8n),
    concatenateBytes([fixture('incoming'), encodeBytesField(50, new Uint8Array())]),
  ];
  for (const incoming of invalid) assert.throws(() => compare(base, local, incoming));
});

test('unchanged complex Lua records remain exact and changing them is not newly admitted', () => {
  const complex = script(1002n, 'complex', [encodeBytesField(7, Uint8Array.of(0, 255, 128))]);
  const base = collection([script(1001n, 'base'), complex]);
  const local = collection([script(1001n, 'local'), complex]);
  const incoming = collection([script(1001n, 'incoming'), complex]);
  const plan = compare(base, local, incoming)!;
  assert.deepEqual(choose(plan, { 'lua-conflict:1001': 'local' }), local);
  assert.throws(() => compare(base, local, collection([script(1001n, 'incoming'), script(1002n, 'changed', [encodeBytesField(7, Uint8Array.of(0, 255, 128))])])), /additional metadata/);
});

test('complete-source review limits include large scripts and refuse excess without partial admission', () => {
  const base = fixture('x'.repeat(400_000));
  const local = fixture('x'.repeat(400_000) + 'a');
  const incoming = fixture('x'.repeat(400_000) + 'b');
  assert.ok(bytesEqual(choose(compare(base, local, incoming)!, { 'lua-conflict:1001': 'incoming' }), incoming));
  assert.throws(() => compare(fixture(), fixture('x'.repeat(luaConflictLimits.sourceBytes + 1)), fixture('incoming')), /review limit/);
  const many = (suffix: string) => collection(Array.from({ length: 3 }, (_, index) => script(BigInt(index + 1), 'x'.repeat(500_000) + suffix)));
  assert.throws(() => compare(many('base'), many('local'), many('incoming')), /review limit/);
});

test('BOM, empty source and escaped code-looking text are displayed but never executed or normalized', () => {
  const plan = compare(fixture('\ufeffreturn 1'), fixture(''), fixture('return "<script>"\r\n'))!;
  assert.equal(plan.conflicts[0]!.sources.base.text, '\ufeffreturn 1');
  assert.equal(plan.conflicts[0]!.sources.local.text, '');
  assert.deepEqual(choose(plan, { 'lua-conflict:1001': 'local' }), fixture(''));
  assert.deepEqual(choose(plan, { 'lua-conflict:1001': 'incoming' }), fixture('return "<script>"\r\n'));
});
