import assert from 'node:assert/strict';
import test from 'node:test';
import { luaTextMergeLimits, mergeLuaText } from '../src/core/lua-text-merge.ts';
import { mergeLuaSources, resolveLuaSourceChoices } from '../src/core/lua-source-merge.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { controlledFixture, controlledFixtureInputs } from './fixtures/controlled-project-fixtures.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage } from '../src/core/vendor/binary/wire.ts';

const encoder = new TextEncoder();
function combine(base: string, local: string, incoming: string) {
  return mergeLuaText(encoder.encode(base), encoder.encode(local), encoder.encode(incoming));
}
function expectCombination(base: string, local: string, incoming: string, expected: string): void {
  for (const [first, second] of [[local, incoming], [incoming, local]]) {
    const result = combine(base, first!, second!);
    assert.ok(result, 'The independent source edits should combine');
    assert.equal(result.text, expected);
    assert.deepEqual(result.bytes, encoder.encode(expected));
  }
}

test('independent existing Lua lines combine in either contributor order', () => {
  const base = 'local first = 1\nlocal second = 2\nreturn first + second\n';
  expectCombination(base, base.replace('first = 1', 'first = 11'), base.replace('second = 2', 'second = 22'),
    'local first = 11\nlocal second = 22\nreturn first + second\n');
});

test('several separated edit regions retain every intervening line exactly', () => {
  const base = Array.from({ length: 80 }, (_unused, ordinal) => `local value${ordinal} = ${ordinal}\n`).join('');
  const local = base.replace('value2 = 2', 'value2 = 102').replace('value70 = 70', 'value70 = 170');
  const incoming = base.replace('value20 = 20', 'value20 = 220').replace('value50 = 50', 'value50 = 250');
  const expected = local.replace('value20 = 20', 'value20 = 220').replace('value50 = 50', 'value50 = 250');
  expectCombination(base, local, incoming, expected);
  assert.equal(combine(base, local, incoming)!.localChangeCount, 2);
  assert.equal(combine(base, local, incoming)!.incomingChangeCount, 2);
});

test('separate additions and removals preserve the remaining source and exact insertion positions', () => {
  const base = 'local obsolete = 0\nlocal first = 1\nlocal second = 2\nreturn first + second\n';
  const local = base.replace('local obsolete = 0\n', '');
  const incoming = base.replace('return first + second\n', 'local third = 3\nreturn first + second\n');
  expectCombination(base, local, incoming, 'local first = 1\nlocal second = 2\nlocal third = 3\nreturn first + second\n');
});

test('identical concurrent edit regions deduplicate while unrelated regions still combine', () => {
  const base = 'local first = 1\nlocal second = 2\nlocal third = 3\nreturn first + second + third\n';
  const local = base.replace('first = 1', 'first = 11').replace('second = 2', 'second = 22');
  const incoming = base.replace('first = 1', 'first = 11').replace('third = 3', 'third = 33');
  expectCombination(base, local, incoming, local.replace('third = 3', 'third = 33'));
});

test('competing replacements, delete-versus-edit and same-boundary insertions remain conflicts', () => {
  const base = 'local first = 1\nlocal second = 2\nreturn first + second\n';
  for (const [local, incoming] of [
    [base.replace('first = 1', 'first = 11'), base.replace('first = 1', 'first = 12')],
    [base.replace('local first = 1\n', ''), base.replace('first = 1', 'first = 12')],
    ['-- Local\n' + base, '-- Incoming\n' + base],
    [base + '-- Local\n', base + '-- Incoming\n'],
    [base.replace('local second', '-- Local\nlocal second'), base.replace('second = 2', 'second = 22')],
  ]) {
    assert.equal(combine(base, local!, incoming!), undefined);
    assert.equal(combine(base, incoming!, local!), undefined);
  }
});

test('repeated-line ambiguity and moved unchanged anchors cannot authorize automatic merging', () => {
  const repeated = 'repeat\nrepeat\nanchor\nlast\n';
  assert.equal(combine(repeated, repeated.replace('repeat\nanchor', 'changed\nanchor'), repeated.replace('last', 'other')), undefined);
  assert.equal(combine(repeated, 'repeat\n' + repeated, repeated.replace('last', 'other')), undefined);
  const moved = 'first\nsecond\nthird\nfourth\n';
  assert.equal(combine(moved, 'second\nfirst\nthird\nfourth\n', moved.replace('fourth', 'last')), undefined);
  const repeatedGap = 'prefix\na\nb\na\nb\nsuffix\nlast\n';
  assert.equal(combine(repeatedGap, 'prefix\nb\na\nb\na\nsuffix\nlast\n', repeatedGap.replace('last', 'other')), undefined);
  const repeatedAcrossAnchor = 'prefix\na\nb\nsuffix\nlast\n';
  assert.equal(combine(repeatedAcrossAnchor, 'prefix\nb\na\na\nsuffix\nlast\n', repeatedAcrossAnchor.replace('last', 'other')), undefined);
});

test('admitted short repeated-line edits have one alignment under an independent exhaustive oracle', () => {
  const sequences = [''];
  for (let length = 1; length <= 4; length += 1) {
    for (const sequence of sequences.filter(candidate => candidate.length === length - 1)) {
      for (const line of ['a', 'b', 'c']) sequences.push(sequence + line);
    }
  }
  function alignmentCount(original: string, changed: string): number {
    const lengths = Array.from({ length: original.length + 1 }, () => new Uint8Array(changed.length + 1));
    for (let originalPosition = original.length - 1; originalPosition >= 0; originalPosition -= 1) {
      for (let changedPosition = changed.length - 1; changedPosition >= 0; changedPosition -= 1) {
        lengths[originalPosition]![changedPosition] = original[originalPosition] === changed[changedPosition]
          ? 1 + lengths[originalPosition + 1]![changedPosition + 1]!
          : Math.max(lengths[originalPosition + 1]![changedPosition]!, lengths[originalPosition]![changedPosition + 1]!);
      }
    }
    function count(originalStart: number, changedStart: number): number {
      const longest = lengths[originalStart]![changedStart]!;
      if (longest === 0) return 1;
      let total = 0;
      for (let originalPosition = originalStart; originalPosition < original.length; originalPosition += 1) {
        for (let changedPosition = changedStart; changedPosition < changed.length; changedPosition += 1) {
          if (original[originalPosition] !== changed[changedPosition]
            || lengths[originalPosition + 1]![changedPosition + 1]! + 1 !== longest) continue;
          total += count(originalPosition + 1, changedPosition + 1);
          if (total > 1) return 2;
        }
      }
      return total;
    }
    return count(0, 0);
  }
  let admitted = 0;
  for (const original of sequences) {
    for (const changed of sequences) {
      if (original === changed) continue;
      const base = 'start\n' + [...original].map(line => line + '\n').join('') + 'end\nother\n';
      const local = 'start\n' + [...changed].map(line => line + '\n').join('') + 'end\nother\n';
      const result = combine(base, local, base.replace('other', 'changed-other'));
      if (!result) continue;
      admitted += 1;
      assert.equal(alignmentCount(original, changed), 1, `Ambiguous alignment: ${original} -> ${changed}`);
      assert.equal(result.text, local.replace('other', 'changed-other'));
    }
  }
  assert.ok(admitted > 1_000, 'The bounded profile should retain useful independent edits.');
});

test('UTF-8, a leading BOM, mixed line endings and the missing final newline are retained exactly', () => {
  const base = '\ufefflocal label = "雪"\r\nlocal amount = 1\nlocal active = true\rreturn label';
  const local = base.replace('"雪"', '"雨"');
  const incoming = base.replace('amount = 1', 'amount = 2');
  expectCombination(base, local, incoming, local.replace('amount = 1', 'amount = 2'));
  const noFinalNewline = 'local first = 1\nreturn first';
  expectCombination(noFinalNewline, noFinalNewline.replace('first = 1', 'first = 2'), noFinalNewline + '\n',
    'local first = 2\nreturn first\n');
});

test('global line-ending rewrites overlap line edits and are not normalized', () => {
  const base = 'local first = 1\nlocal second = 2\nreturn first + second\n';
  assert.equal(combine(base, base.replaceAll('\n', '\r\n'), base.replace('first = 1', 'first = 2')), undefined);
  assert.equal(combine('', 'local first = 1\n', 'local second = 2\n'), undefined);
  assert.equal(combine(base, '', base.replace('second = 2', 'second = 22')), undefined);
});

test('malformed UTF-8 and source or line limits refuse automatic text merging', () => {
  assert.equal(mergeLuaText(Uint8Array.of(255), encoder.encode('local\n'), encoder.encode('incoming\n')), undefined);
  const oversized = 'x'.repeat(luaTextMergeLimits.sourceBytes + 1);
  assert.equal(combine(oversized, oversized + 'a', oversized + 'b'), undefined);
  const manyLines = '\n'.repeat(luaTextMergeLimits.sourceLines + 1);
  assert.equal(combine(manyLines, 'first\n' + manyLines, manyLines + 'last\n'), undefined);
});

test('an oversized combined result is refused even when each contributor is within the byte limit', () => {
  const base = 'first\nseparator\nlast\n';
  const addition = 'x'.repeat(300_000);
  assert.equal(combine(base, base.replace('first', addition), base.replace('last', addition)), undefined);
});

test('aggregate output lines and edit regions remain bounded when each contributor fits separately', () => {
  const base = 'first\nseparator\nlast\n';
  const addition = 'added\n'.repeat(Math.floor(luaTextMergeLimits.sourceLines / 2));
  assert.equal(combine(base, addition + base, base + addition), undefined);
  const originalLines = Array.from({ length: luaTextMergeLimits.changes + 2 }, (_unused, ordinal) => `value${ordinal}\n`);
  const local = originalLines.map((line, ordinal) => ordinal % 2 === 0 ? 'local-' + line : line).join('');
  const incoming = originalLines.map((line, ordinal) => ordinal % 2 === 1 ? 'incoming-' + line : line).join('');
  assert.equal(combine(originalLines.join(''), local, incoming), undefined);
});

test('a large script with small distant edits combines without a quadratic comparison table', () => {
  const base = Array.from({ length: 6_000 }, (_unused, ordinal) => `local value${ordinal} = "${'x'.repeat(30)}"\n`).join('');
  const local = base.replace('value10 =', 'changed10 =');
  const incoming = base.replace('value5900 =', 'changed5900 =');
  expectCombination(base, local, incoming, local.replace('value5900 =', 'changed5900 ='));
});

test('controlled planning combines the new source with existing scene and other-script edits', () => {
  const baseSource = 'local first = 1\nlocal second = 2\nreturn first + second\n';
  const originalInputs = controlledFixtureInputs();
  const inputs = {
    ...originalInputs,
    baseline: controlledFixture({ firstSource: baseSource }),
    localControl: controlledFixture({ projectIdentity: 101n, descriptorValue: 201n, firstSource: baseSource }),
    incomingControl: controlledFixture({ projectIdentity: 102n, descriptorValue: 202n, firstSource: baseSource }),
    localEdited: controlledFixture({ projectIdentity: 101n, descriptorValue: 201n, position: 8,
      firstSource: baseSource.replace('first = 1', 'first = 11') }),
    incomingEdited: controlledFixture({ projectIdentity: 102n, descriptorValue: 202n,
      firstSource: baseSource.replace('second = 2', 'second = 22'), secondSource: 'return 22\n' }),
  };
  const expected = controlledFixture({ position: 8, firstSource: baseSource.replace('first = 1', 'first = 11').replace('second = 2', 'second = 22'), secondSource: 'return 22\n' });
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.luaSourceConflicts?.length ?? 0, 0);
  const combined = plan.luaSourceEdits?.find(edit => edit.combinedSource);
  assert.ok(combined);
  assert.equal(combined.source, 'both');
  assert.equal(combined.combinedSource!.localChangeCount, 1);
  assert.equal(combined.combinedSource!.incomingChangeCount, 1);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
  const reversed = planControlledProjectMerge({ ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
    incomingControl: inputs.localControl, incomingEdited: inputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, {}), expected);
  combined.combinedSource!.text = 'forged';
  combined.combinedSource!.bytes = 1;
  plan.luaSourceEdits!.length = 0;
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), expected);
});

test('combined source records retain private exact bytes and remain disabled outside opt-in mode', () => {
  function collection(source: string) {
    return encodeBytesField(50, encodeBytesField(1, concatenateBytes([
      encodeUnsignedField(1, 1n), encodeBytesField(2, encoder.encode('Example')),
      encodeBytesField(3, encoder.encode('Example.lua')), encodeBytesField(5, encoder.encode(source)),
    ])));
  }
  const baseSource = 'local first = 1\nlocal second = 2\nreturn first + second\n';
  const base = collection(baseSource), local = collection(baseSource.replace('first = 1', 'first = 11'));
  const incoming = collection(baseSource.replace('second = 2', 'second = 22'));
  assert.throws(() => mergeLuaSources(parseWireMessage(base), parseWireMessage(local), parseWireMessage(incoming)), /Both copies changed/);
  const plan = mergeLuaSources(parseWireMessage(base), parseWireMessage(local), parseWireMessage(incoming), true)!;
  assert.deepEqual(plan.conflicts, []);
  const expected = collection(baseSource.replace('first = 1', 'first = 11').replace('second = 2', 'second = 22'));
  plan.edits[0]!.combinedSource!.text = 'forged';
  plan.mergedRoot.fill(0);
  base.fill(0); local.fill(0); incoming.fill(0);
  assert.deepEqual(resolveLuaSourceChoices(plan, {}).mergedRoot, expected);
  assert.throws(() => resolveLuaSourceChoices(plan, { 'lua-conflict:1': 'base' }), /Unknown Lua/);
});
