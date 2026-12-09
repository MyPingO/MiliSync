import assert from 'node:assert/strict';
import test from 'node:test';
import { applyGraphPresentationEdits, reverseGraphPresentationEdits, stripGraphPresentationEdits, validateGraphPresentationEdit } from '../src/core/graph-presentation-edits.ts';
import { planGraphPresentationEdits, resolveGraphPresentationEdits, splitGraphPresentationResolutions } from '../src/core/graph-presentation-plan.ts';
import { applyGameplayValueEdits, inspectGameplayValues, sameGameplayEncoding, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import { graphPresentationFixture, rewritePresentationFixtureNode } from './fixtures/graph-presentation-fixtures.ts';

test('different nodes and different presentation properties in one graph merge independently in both contributor orders', () => {
  const baseline = graphPresentationFixture();
  const local = graphPresentationFixture({ nodePresentations: [
    { nodeIdentity: 1, horizontal: 12 }, { nodeIdentity: 2, annotation: 'Shared node note' },
  ] });
  const incoming = graphPresentationFixture({ nodePresentations: [
    { nodeIdentity: 2, vertical: 32 }, { nodeIdentity: 3, annotation: 'Another node note' },
  ] });
  const first = stripGraphPresentationEdits(baseline, baseline, local), second = stripGraphPresentationEdits(baseline, baseline, incoming);
  assert.deepEqual(first.stripped, baseline);
  assert.deepEqual(second.stripped, baseline);
  const expected = graphPresentationFixture({ nodePresentations: [
    { nodeIdentity: 1, horizontal: 12 }, { nodeIdentity: 2, annotation: 'Shared node note', vertical: 32 },
    { nodeIdentity: 3, annotation: 'Another node note' },
  ] });
  for (const [localEdits, incomingEdits] of [[first.edits, second.edits], [second.edits, first.edits]]) {
    const plan = planGraphPresentationEdits(localEdits!, incomingEdits!);
    assert.equal(plan.reviews.length, 4);
    assert.equal(plan.reviews.some(review => review.source === 'conflict'), false);
    assert.deepEqual(resolveGraphPresentationEdits(baseline, plan, {}), expected);
  }
});

test('a node position is one whole horizontal/vertical tuple with three exact conflict choices', () => {
  const baseline = graphPresentationFixture();
  const local = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 12 }] });
  const incoming = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, vertical: 32 }] });
  const plan = planGraphPresentationEdits(stripGraphPresentationEdits(baseline, baseline, local).edits,
    stripGraphPresentationEdits(baseline, baseline, incoming).edits);
  assert.equal(plan.reviews.length, 1);
  const review = plan.reviews[0]!;
  assert.equal(review.property, 'position');
  assert.equal(review.source, 'conflict');
  assert.deepEqual(review.base, { horizontal: 100, vertical: 20 });
  assert.deepEqual(review.local, { horizontal: 12, vertical: 20 });
  assert.deepEqual(review.incoming, { horizontal: 100, vertical: 32 });
  assert.throws(() => resolveGraphPresentationEdits(baseline, plan, {}), /Resolve every graph presentation/);
  for (const [source, expected] of [['base', baseline], ['local', local], ['incoming', incoming]] as const) {
    assert.deepEqual(resolveGraphPresentationEdits(baseline, plan, { [review.id]: source }), expected);
  }
});

test('annotation deletion stays visible as null and conflicts atomically with complete replacement', () => {
  const baseline = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, annotation: 'Original' }] });
  const local = graphPresentationFixture();
  const incoming = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, annotation: 'Changed', annotationHorizontal: 4 }] });
  const plan = planGraphPresentationEdits(stripGraphPresentationEdits(baseline, baseline, local).edits,
    stripGraphPresentationEdits(baseline, baseline, incoming).edits);
  const review = plan.reviews[0]!;
  assert.equal(review.property, 'annotation');
  assert.equal(review.local, null);
  assert.deepEqual(review.incoming, { text: 'Changed', horizontal: 4, vertical: null });
  for (const [source, expected] of [['base', baseline], ['local', local], ['incoming', incoming]] as const) {
    assert.deepEqual(resolveGraphPresentationEdits(baseline, plan, { [review.id]: source }), expected);
  }
});

test('same-node gameplay, position presence and annotation changes preserve every positional pin path', () => {
  for (const removeFields of [false, true]) {
    const baseline = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2,
      ...(removeFields ? { annotation: 'Original' } : { horizontal: null, vertical: null }),
    }] });
    const edited = graphPresentationFixture({ firstGraph: { inputValue: 55 }, nodePresentations: [{ nodeIdentity: 2,
      ...(removeFields ? { horizontal: null, vertical: null, annotation: null } : { horizontal: 0, vertical: -0, annotation: '雪' }),
    }] });
    const gameplay = stripGameplayValueEdits(baseline, baseline, edited);
    assert.equal(gameplay.edits.length, 1);
    const presentation = stripGraphPresentationEdits(baseline, baseline, gameplay.stripped);
    assert.deepEqual(presentation.stripped, baseline);
    assert.equal(presentation.edits.length, 2);
    const withPresentation = applyGraphPresentationEdits(baseline, presentation.edits);
    const current = inspectGameplayValues(withPresentation).find(site => site.identity === gameplay.edits[0]!.original.identity)!;
    assert.equal(sameGameplayEncoding(current, gameplay.edits[0]!.original), true);
    assert.deepEqual(applyGameplayValueEdits(withPresentation, gameplay.edits), edited);
    assert.deepEqual(reverseGraphPresentationEdits(gameplay.stripped, presentation.edits), baseline);
    assert.throws(() => applyGraphPresentationEdits(applyGameplayValueEdits(baseline, gameplay.edits), presentation.edits), /node data/);
  }
});

test('unknown unchanged node payloads survive presentation edits while other changes remain visible for fallback', () => {
  const baseline = graphPresentationFixture({ firstGraph: { nodeDependency: true } });
  const edited = graphPresentationFixture({ firstGraph: { nodeDependency: true }, nodePresentations: [{ nodeIdentity: 1, horizontal: 12, annotation: 'A note' }] });
  const extracted = stripGraphPresentationEdits(baseline, baseline, edited);
  assert.equal(extracted.edits.length, 2);
  assert.deepEqual(extracted.stripped, baseline);
  assert.deepEqual(applyGraphPresentationEdits(baseline, extracted.edits), edited);

  const simple = graphPresentationFixture();
  const reconnected = graphPresentationFixture({ firstGraph: { reconnect: true }, nodePresentations: [{ nodeIdentity: 2, horizontal: 125 }] });
  const partial = stripGraphPresentationEdits(simple, simple, reconnected);
  assert.equal(partial.edits.length, 1);
  assert.deepEqual(partial.stripped, graphPresentationFixture({ firstGraph: { reconnect: true } }));
  for (const firstGraph of [{ addNode: true }, { removeLastNode: true }]) {
    const structural = graphPresentationFixture({ firstGraph, nodePresentations: [{ nodeIdentity: 2, horizontal: 125 }] });
    const result = stripGraphPresentationEdits(simple, simple, structural);
    assert.equal(result.edits.length, 0);
    assert.deepEqual(result.stripped, structural);
  }
});

test('reversing standalone presentation leaves another graph whole with its unstripped gameplay and structure', () => {
  const baseline = graphPresentationFixture();
  const edited = graphPresentationFixture({ secondGraph: { addNode: true, inputValue: 60 },
    nodePresentations: [{ nodeIdentity: 1, horizontal: 12, annotation: 'Standalone' }] });
  const result = stripGraphPresentationEdits(baseline, baseline, edited);
  assert.equal(result.edits.length, 2);
  const expected = graphPresentationFixture({ secondGraph: { addNode: true, inputValue: 60 } });
  assert.deepEqual(result.stripped, expected);
  assert.deepEqual(reverseGraphPresentationEdits(edited, result.edits), expected);
  assert.deepEqual(applyGraphPresentationEdits(expected, result.edits), edited);
});

test('non-native field placement and ambiguous presentation fields stay outside independent extraction', () => {
  const baseline = graphPresentationFixture();
  const edited = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 12 }] });
  const duplicate = rewritePresentationFixtureNode(edited, 0, 2, fields => fields.flatMap(field => field.fieldNumber === 5
    ? [field.encoded, field.encoded] : [field.encoded]));
  const reordered = rewritePresentationFixtureNode(edited, 0, 2, fields => [
    fields.find(field => field.fieldNumber === 5)!.encoded, ...fields.filter(field => field.fieldNumber !== 5).map(field => field.encoded),
  ]);
  for (const candidate of [duplicate, reordered]) {
    const result = stripGraphPresentationEdits(baseline, baseline, candidate);
    assert.equal(result.edits.length, 0);
    assert.deepEqual(result.stripped, candidate);
  }
});

test('identical annotations deduplicate but distinct native encodings with equal displayed values require choices', () => {
  const baseline = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, annotation: 'Original' }] });
  const emptyText = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, annotation: '' }] });
  const emptyMessage = rewritePresentationFixtureNode(emptyText, 0, 2, fields => fields.map(field => field.fieldNumber === 7
    ? encodeBytesField(7, new Uint8Array()) : field.encoded));
  const first = stripGraphPresentationEdits(baseline, baseline, emptyText).edits;
  const second = stripGraphPresentationEdits(baseline, baseline, emptyMessage).edits;
  assert.equal(planGraphPresentationEdits(first, first).reviews[0]!.source, 'both');
  const plan = planGraphPresentationEdits(first, second), review = plan.reviews[0]!;
  assert.equal(review.source, 'conflict');
  assert.equal(review.encodingConflict, true);
  assert.deepEqual(resolveGraphPresentationEdits(baseline, plan, { [review.id]: 'local' }), emptyText);
  assert.deepEqual(resolveGraphPresentationEdits(baseline, plan, { [review.id]: 'incoming' }), emptyMessage);
});

test('private presentation choices reject foreign data properties and survive public and source mutations', () => {
  const baseline = graphPresentationFixture();
  const local = stripGraphPresentationEdits(baseline, baseline, graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 12 }] })).edits;
  const incoming = stripGraphPresentationEdits(baseline, baseline, graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 13 }] })).edits;
  const plan = planGraphPresentationEdits(local, incoming), identity = plan.reviews[0]!.id;
  let getterCalled = false;
  const accessor = Object.defineProperty({}, identity, { get() { getterCalled = true; return 'local'; } });
  assert.throws(() => resolveGraphPresentationEdits(baseline, plan, accessor), /explicit source/);
  assert.equal(getterCalled, false);
  assert.throws(() => resolveGraphPresentationEdits(baseline, plan, { [identity]: 'local', 'graph-presentation:missing': 'incoming' }), /Unknown graph presentation/);
  assert.throws(() => resolveGraphPresentationEdits(baseline, plan, Object.create({ [identity]: 'local' })), /explicit source/);
  assert.throws(() => resolveGraphPresentationEdits(baseline, structuredClone(plan), { [identity]: 'local' }), /no longer available/);
  assert.throws(() => resolveGraphPresentationEdits(baseline, plan, { [identity]: 'local', [Symbol('choice')]: 'base' }), /Unknown/);
  plan.reviews.length = 0; local[0]!.edited.fill(0); incoming[0]!.original.fill(0);
  assert.throws(() => resolveGraphPresentationEdits(baseline, plan, {}), /Resolve every/);
  const selected = splitGraphPresentationResolutions(plan, { [identity]: 'local' });
  selected.selected[0]!.edited.fill(0);
  assert.deepEqual(resolveGraphPresentationEdits(baseline, plan, { [identity]: 'local' }),
    graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 12 }] }));
});

test('caller edits cannot hide metadata changes or nonfinite values and control mismatches remain blocked', () => {
  const baseline = graphPresentationFixture();
  const edited = graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 12 }] });
  const edit = stripGraphPresentationEdits(baseline, baseline, edited).edits[0]!;
  const tampered = structuredClone(edit), record = parseWireMessage(tampered.edited)[0]!;
  tampered.edited = replaceLengthDelimitedPayload(record, concatenateBytes([
    ...parseWireMessage(record.value).map(field => field.encoded), encodeUnsignedField(99, 1n),
  ]));
  assert.throws(() => validateGraphPresentationEdit(tampered), /other node data/);
  const nonfinite = structuredClone(edit), invalidCoordinate = encodeFloat32Field(5, 0);
  new DataView(invalidCoordinate.buffer).setFloat32(invalidCoordinate.length - 4, Infinity, true);
  nonfinite.edited = replaceLengthDelimitedPayload(record, concatenateBytes(parseWireMessage(record.value).map(field =>
    field.fieldNumber === 5 ? invalidCoordinate : field.encoded)));
  assert.throws(() => validateGraphPresentationEdit(nonfinite), /Unsupported graph presentation value/);
  assert.throws(() => stripGraphPresentationEdits(baseline, edited,
    graphPresentationFixture({ nodePresentations: [{ nodeIdentity: 2, horizontal: 13 }] })), /untouched control/);
  assert.throws(() => applyGraphPresentationEdits(graphPresentationFixture({ firstGraph: { graphExtra: true } }), [edit]), /metadata changed/);
});
