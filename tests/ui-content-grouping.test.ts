import assert from 'node:assert/strict';
import test from 'node:test';
import { groupUiContentEdits } from '../src/core/ui-content-grouping.ts';
import type { LinkedUiControlGroup } from '../src/core/ui-linked-control-groups.ts';
import { encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';

const linkedGroup: LinkedUiControlGroup = { templateRootIdentity: '10', templateIdentity: '11', memberIdentities: ['11', '21', '31'] };
function edit(nodeIdentity: string, kind: 'text' | 'font-size', originalValue: string | number, editedValue: string | number) {
  const identity = JSON.stringify(['ui-content', nodeIdentity, kind]);
  const encode = (value: string | number) => typeof value === 'number' ? encodeUnsignedField(502, BigInt(value))
    : encodeBytesField(505, encodeBytesField(501, new TextEncoder().encode(value)));
  return { original: { identity, nodeIdentity, kind, encoded: encode(originalValue) }, edited: { identity, nodeIdentity, kind, encoded: encode(editedValue) } };
}
function index(edits: ReturnType<typeof edit>[]) { return new Map(edits.map(change => [change.original.identity, change])); }
function family(kind: 'text' | 'font-size', originalValue: string | number, editedValue: string | number) {
  return linkedGroup.memberIdentities.map(identity => edit(identity, kind, originalValue, editedValue));
}

test('competing complete linked text edits form one decision with every physical record', () => {
  const local = family('text', 'Old', 'Local'), incoming = family('text', 'Old', 'Incoming');
  const units = groupUiContentEdits(index(local), index(incoming), [linkedGroup]);
  assert.deepEqual(units, [{ identity: local[0]!.original.identity, local, incoming, linkedControlCount: 3 }]);
  assert.deepEqual(groupUiContentEdits(index(incoming), index(local), [linkedGroup]), [{ ...units[0]!, local: incoming, incoming: local }]);
});
test('text and font changes on the same family remain independent decisions', () => {
  const text = family('text', 'Old', 'New'), font = family('font-size', 18, 22);
  const units = groupUiContentEdits(index(text), index(font), [linkedGroup]);
  assert.equal(units.length, 2);
  assert.deepEqual(units.find(unit => unit.identity === text[0]!.original.identity)?.local, text);
  assert.deepEqual(units.find(unit => unit.identity === font[0]!.original.identity)?.incoming, font);
});
test('an unedited family does not affect unrelated controls or other equal text', () => {
  const local = edit('91', 'text', 'Old', 'New'), incoming = edit('92', 'text', 'Old', 'New');
  const units = groupUiContentEdits(index([local]), index([incoming]), [linkedGroup]);
  assert.deepEqual(units, [{ identity: local.original.identity, local: [local], incoming: [] }, { identity: incoming.original.identity, local: [], incoming: [incoming] }]);
});
test('partial edits refuse rather than propagate missing writes or silently split a group', () => {
  const full = family('text', 'Old', 'Local'), partial = family('text', 'Old', 'Incoming').slice(1);
  for (const [local, incoming] of [[full, partial], [partial, full], [partial, []]]) {
    assert.throws(() => groupUiContentEdits(index(local!), index(incoming!), [linkedGroup]), /Incomplete linked UI content/);
  }
});
test('divergent baseline or edited encodings cannot be merged as a uniform group', () => {
  const full = family('text', 'Old', 'New');
  for (const replacement of [edit('21', 'text', 'Different base', 'New'), edit('21', 'text', 'Old', 'Different edit')]) {
    const divergent = [full[0]!, replacement, full[2]!];
    assert.throws(() => groupUiContentEdits(index(divergent), index([]), [linkedGroup]), /Divergent linked UI content/);
  }
  assert.throws(() => groupUiContentEdits(index(full), index(family('text', 'Other base', 'Other edit')), [linkedGroup]), /Divergent linked UI content/);
});
test('equal decoded values with different encodings do not authorize uniform membership', () => {
  const edits = family('text', 'Old', '');
  edits[1]!.edited.encoded = encodeBytesField(505, new Uint8Array());
  assert.throws(() => groupUiContentEdits(index(edits), index([]), [linkedGroup]), /Divergent linked UI content/);
});
test('duplicate or overlapping family membership is refused', () => {
  const edits = family('text', 'Old', 'New');
  assert.throws(() => groupUiContentEdits(index(edits), index([]), [{ ...linkedGroup, memberIdentities: ['11', '21', '21'] }]), /Invalid linked UI group/);
  assert.throws(() => groupUiContentEdits(index(edits), index([]), [linkedGroup, { ...linkedGroup }]), /Overlapping linked UI content/);
});
test('group ordering and member order do not depend on contributor map insertion order', () => {
  const local = family('font-size', 18, 24), incoming = family('font-size', 18, 26);
  assert.deepEqual(groupUiContentEdits(index([...local].reverse()), index([...incoming].reverse()), [linkedGroup]),
    groupUiContentEdits(index(local), index(incoming), [linkedGroup]));
});
