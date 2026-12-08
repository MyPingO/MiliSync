import assert from 'node:assert/strict';
import test from 'node:test';
import { applyControlledGraphEdits, controlledGraphChangeIdentities, hasControlledGraphChanges, stripControlledGraphEdits } from '../src/core/graph-structure-edits.ts';
import { planGraphStructureEdits, resolveGraphStructureEdits, splitGraphStructureResolutions } from '../src/core/graph-structure-plan.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import { graphFixture, rewriteGraphFixture } from './fixtures/graph-structure-fixtures.ts';

const firstIdentity = '1:10000/2:20000/3:21001/5:5';
const secondIdentity = '1:10000/2:20000/3:21001/5:6';
function edits(baseline: Uint8Array, changed: Uint8Array) { return stripControlledGraphEdits(baseline, baseline, changed).edits; }

for (const [name, change] of [
  ['layout', { moveFirstNode: 40 }], ['numeric input', { inputValue: 55 }],
  ['graph variable', { variableValue: 6 }], ['attached comment', { comment: 'Flow begins here' }],
  ['template-bound node addition', { addNode: true }], ['node deletion', { removeLastNode: true }],
  ['existing-port connection', { reconnect: true }],
] as const) test('whole graph extraction reconstructs ' + name + ' exactly', () => {
  const baseline = graphFixture(), edited = graphFixture({ firstGraph: change });
  const originalBaseline = baseline.slice(), originalEdited = edited.slice();
  const extracted = stripControlledGraphEdits(baseline, baseline, edited);
  assert.equal(extracted.edits.length, 1);
  assert.equal(extracted.edits[0]!.identity, firstIdentity);
  assert.deepEqual(extracted.stripped, baseline);
  assert.deepEqual(applyControlledGraphEdits(baseline, extracted.edits), edited);
  assert.deepEqual(baseline, originalBaseline);
  assert.deepEqual(edited, originalEdited);
});

test('separate graphs combine in both contributor orders with exact bytes and independent names', () => {
  const baseline = graphFixture();
  const local = edits(baseline, graphFixture({ firstGraph: { addNode: true, inputValue: 75 } }));
  const incoming = edits(baseline, graphFixture({ secondGraph: { moveFirstNode: 40, variableValue: 6, comment: 'Other graph' } }));
  const expected = graphFixture({ firstGraph: { addNode: true, inputValue: 75 }, secondGraph: { moveFirstNode: 40, variableValue: 6, comment: 'Other graph' } });
  for (const [first, second] of [[local, incoming], [incoming, local]]) {
    const plan = planGraphStructureEdits(first!, second!);
    assert.deepEqual(plan.reviews.map(review => review.identity), [firstIdentity, secondIdentity]);
    assert.deepEqual(resolveGraphStructureEdits(baseline, plan, {}), expected);
  }
});

test('whole-graph conflicts choose the complete shared local or incoming graph', () => {
  const baseline = graphFixture();
  const localBytes = graphFixture({ firstGraph: { addNode: true, inputValue: 75, comment: 'Local' } });
  const incomingBytes = graphFixture({ firstGraph: { removeLastNode: true, variableValue: 6, comment: 'Incoming' } });
  const plan = planGraphStructureEdits(edits(baseline, localBytes), edits(baseline, incomingBytes));
  const review = plan.reviews[0]!;
  assert.equal(review.source, 'conflict');
  assert.deepEqual(review.base, { nodes: 3, connections: 3 });
  assert.deepEqual(review.local, { nodes: 4, connections: 4 });
  assert.deepEqual(review.incoming, { nodes: 2, connections: 1 });
  assert.equal(review.localChanges.addedNodes, 1);
  assert.equal(review.incomingChanges.removedNodes, 1);
  assert.throws(() => resolveGraphStructureEdits(baseline, plan, {}), /Resolve every graph conflict/);
  for (const [choice, expected] of [['base', baseline], ['local', localBytes], ['incoming', incomingBytes]] as const)
    assert.deepEqual(resolveGraphStructureEdits(baseline, plan, { [review.id]: choice }), expected);
});

test('identical complete graph changes are retained once without an override choice', () => {
  const baseline = graphFixture(), next = graphFixture({ firstGraph: { reconnect: true, inputValue: 75 } });
  const changed = edits(baseline, next), plan = planGraphStructureEdits(changed, changed);
  assert.equal(plan.reviews[0]!.source, 'both');
  assert.deepEqual(resolveGraphStructureEdits(baseline, plan, {}), next);
  assert.throws(() => resolveGraphStructureEdits(baseline, plan, { [plan.reviews[0]!.id]: 'base' }), /Unknown graph/);
});

test('unmodified opaque graphs remain untouched while another graph changes', () => {
  const baseline = graphFixture({ secondGraph: { nodeDependency: true, graphExtra: true } });
  const edited = graphFixture({ firstGraph: { moveFirstNode: 99 }, secondGraph: { nodeDependency: true, graphExtra: true } });
  assert.deepEqual(controlledGraphChangeIdentities(baseline, edited), [firstIdentity]);
  assert.deepEqual(applyControlledGraphEdits(baseline, edits(baseline, edited)), edited);
});

test('the unchanged graph fast path does not interpret opaque executable records', () => {
  const baseline = graphFixture({ firstGraph: { nodeDependency: true }, secondGraph: { graphExtra: true } });
  const otherEdit = graphFixture({ position: 9, firstGraph: { nodeDependency: true }, secondGraph: { graphExtra: true } });
  assert.equal(hasControlledGraphChanges(baseline, otherEdit), false);
  assert.deepEqual(stripControlledGraphEdits(baseline, baseline, otherEdit), { stripped: otherEdit, edits: [] });
});

test('unchanged opaque graph metadata allows layout but refuses structural edits', () => {
  const baseline = graphFixture({ firstGraph: { graphExtra: true } });
  const layout = graphFixture({ firstGraph: { graphExtra: true, moveFirstNode: 55 } });
  assert.deepEqual(applyControlledGraphEdits(baseline, edits(baseline, layout)), layout);
  assert.throws(() => edits(baseline, graphFixture({ firstGraph: { graphExtra: true, addNode: true } })), /Unsupported graph metadata/);
});

test('control metadata stays independent while the selected graph matches the shared ancestor', () => {
  const baseline = graphFixture(), control = graphFixture({ projectIdentity: 101n });
  const edited = graphFixture({ projectIdentity: 101n, firstGraph: { moveFirstNode: 21 } });
  const extracted = stripControlledGraphEdits(baseline, control, edited);
  assert.deepEqual(extracted.stripped, control);
  assert.deepEqual(applyControlledGraphEdits(baseline, extracted.edits), graphFixture({ firstGraph: { moveFirstNode: 21 } }));
  assert.throws(() => stripControlledGraphEdits(baseline, graphFixture({ firstGraph: { moveFirstNode: 9 } }), edited), /shared ancestor/);
});

test('graph choice splitting retains ordinary choices without applying them to graphs', () => {
  const baseline = graphFixture();
  const plan = planGraphStructureEdits(edits(baseline, graphFixture({ firstGraph: { addNode: true } })), []);
  const split = splitGraphStructureResolutions(plan, { 'ordinary-object:7': 'incoming' });
  assert.equal(split.ordinary['ordinary-object:7'], 'incoming');
  assert.equal(split.selected.length, 1);
  assert.throws(() => resolveGraphStructureEdits(baseline, plan, { 'ordinary-object:7': 'incoming' }), /Unknown merge choice/);
});

test('existing graph comments can be added and removed without modifying executable data', () => {
  const baseline = graphFixture();
  const edited = rewriteGraphFixture(baseline, 0, fields => [...fields.map(field => field.encoded),
    encodeBytesField(5, concatenateBytes([encodeBytesField(1, new TextEncoder().encode('Annotation')), encodeUnsignedField(99, 1n)]))]);
  assert.throws(() => edits(baseline, edited), /Unsupported graph metadata/);
  const valid = rewriteGraphFixture(baseline, 0, fields => [...fields.map(field => field.encoded), encodeBytesField(5, encodeBytesField(1, new TextEncoder().encode('Annotation')))]);
  assert.equal(edits(baseline, valid)[0]!.changes.changedAnnotations, 1);
  assert.deepEqual(applyControlledGraphEdits(baseline, edits(baseline, valid)), valid);
  assert.deepEqual(applyControlledGraphEdits(valid, edits(valid, baseline)), baseline);
});

test('opaque root-10 siblings are not mistaken for an executable graph change', () => {
  const baseline = graphFixture({ firstGraph: { nodeDependency: true } });
  const container = readContainer(baseline);
  const changed = writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(field => field.fieldNumber === 10
    ? replaceLengthDelimitedPayload(field, concatenateBytes([field.value, encodeBytesField(2, encodeUnsignedField(9, 1n))])) : field.encoded)));
  assert.notDeepEqual(changed, baseline);
  assert.deepEqual(controlledGraphChangeIdentities(baseline, changed), []);
});

test('graph variable declarations and identity encodings remain immutable', () => {
  const baseline = graphFixture();
  const changed = rewriteGraphFixture(baseline, 0, fields => fields.map(field => field.fieldNumber === 6
    ? replaceLengthDelimitedPayload(field, concatenateBytes(parseWireMessage(field.value).map(part => part.fieldNumber === 3 ? encodeUnsignedField(3, 4n) : part.encoded))) : field.encoded));
  assert.throws(() => edits(baseline, changed), /variable declarations/);
});
