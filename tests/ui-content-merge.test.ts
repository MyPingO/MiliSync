import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUiContentEdits, inspectUiContent, stripUiContentEdits, uiContentLimits, validateUiContentEdit } from '../src/core/ui-content-edits.ts';
import { planUiContentEdits, resolveUiContentEdits, splitUiContentResolutions } from '../src/core/ui-content-plan.ts';
import { applyUiPropertyEdits, inspectUiProperties, stripUiPropertyEdits } from '../src/core/ui-property-edits.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { uiContentFixture } from './fixtures/ui-content-fixtures.ts';
import type { UiContentFixtureNodeOptions } from './fixtures/ui-content-fixtures.ts';
import { rewriteUiFixture, uiPropertyFixture } from './fixtures/ui-property-fixtures.ts';

function changed(first: Partial<UiContentFixtureNodeOptions> = {}, second: Partial<UiContentFixtureNodeOptions> = {}): Uint8Array {
  return uiContentFixture({ uiNodes: [
    { identity: 1001n, name: 'Panel', children: [1002n], ...first },
    { identity: 1002n, name: 'Panel', parent: 1001n, ...second },
  ] });
}
function edits(baseline: Uint8Array, edited: Uint8Array) { return stripUiContentEdits(baseline, baseline, edited).edits; }
function rewriteParts(bytes: Uint8Array, path: readonly number[], transform: (fields: readonly WireField[]) => readonly Uint8Array[]): Uint8Array {
  return rewriteUiFixture(bytes, path, field => replaceLengthDelimitedPayload(field, concatenateBytes(transform(parseWireMessage(field.value)))));
}
function textSite(bytes: Uint8Array) { return inspectUiContent(bytes).find(site => site.nodeIdentity === '1001' && site.kind === 'text')!; }

test('existing TextBox inventory uses stable identity, strict Unicode and complete text strings without evaluating them', () => {
  const literal = '\ufeff雪 <img src=x onerror=alert(1)>\nprint("inert") 🎮';
  const baseline = changed({ text: literal, fontSize: 512 }, { text: '' }), retained = baseline.slice();
  const sites = inspectUiContent(baseline);
  assert.equal(sites.length, 4);
  assert.equal(new Set(sites.map(site => site.identity)).size, 4);
  assert.deepEqual([...new Set(sites.map(site => site.nodeName))], ['Panel']);
  assert.deepEqual([...new Set(sites.map(site => site.nodeIdentity))], ['1001', '1002']);
  assert.equal(new Set(sites.map(site => site.contextFingerprint)).size, 1);
  assert.equal(textSite(baseline).value, literal);
  assert.equal(sites.find(site => site.nodeIdentity === '1001' && site.kind === 'font-size')!.value, 512);
  assert.equal(sites.find(site => site.nodeIdentity === '1002' && site.kind === 'text')!.value, '');
  assert.deepEqual(baseline, retained);
});

for (const settings of [{ text: 'Score: 101\nReady ✓' }, { text: '' }, { text: '\ufeffFirst line\nSecond line' }, { fontSize: 1 }, { fontSize: 512 }])
  test('exact UI content extraction reverses ' + JSON.stringify(settings), () => {
    const baseline = changed(), edited = changed(settings), before = baseline.slice(), after = edited.slice();
    const extracted = stripUiContentEdits(baseline, baseline, edited);
    assert.equal(extracted.edits.length, 1);
    assert.deepEqual(extracted.stripped, baseline);
    assert.deepEqual(applyUiContentEdits(baseline, extracted.edits), edited);
    assert.deepEqual(applyUiContentEdits(edited, extracted.edits.map(edit => ({ original: edit.edited, edited: edit.original }))), baseline);
    assert.deepEqual(baseline, before);
    assert.deepEqual(edited, after);
  });

test('different controls and text versus font properties merge exactly in either contributor order', () => {
  const baseline = changed(), local = edits(baseline, changed({ text: 'Local label' }));
  const incoming = edits(baseline, changed({ fontSize: 36 }, { text: 'Incoming label' }));
  const expected = changed({ text: 'Local label', fontSize: 36 }, { text: 'Incoming label' });
  for (const [first, second] of [[local, incoming], [incoming, local]]) {
    const plan = planUiContentEdits(first!, second!);
    assert.equal(plan.reviews.length, 3);
    assert.deepEqual(resolveUiContentEdits(baseline, plan, {}), expected);
  }
});

for (const kind of ['text', 'font-size'] as const) test('conflicting ' + kind + ' retains three complete source choices and private review state', () => {
  const baseline = changed(), local = changed(kind === 'text' ? { text: 'Local' } : { fontSize: 24 });
  const incoming = changed(kind === 'text' ? { text: 'Incoming' } : { fontSize: 32 });
  const localEdits = edits(baseline, local), incomingEdits = edits(baseline, incoming);
  const plan = planUiContentEdits(localEdits, incomingEdits), identity = plan.reviews[0]!.id;
  assert.equal(plan.reviews[0]!.source, 'conflict');
  assert.throws(() => resolveUiContentEdits(baseline, plan, {}), /Resolve every UI content conflict/);
  plan.reviews[0]!.source = 'both';
  plan.reviews[0]!.local = 'Modified review';
  localEdits[0]!.edited.encoded.fill(0);
  for (const [source, expected] of [['base', baseline], ['local', local], ['incoming', incoming]] as const)
    assert.deepEqual(resolveUiContentEdits(baseline, plan, { [identity]: source }), expected);
  assert.throws(() => resolveUiContentEdits(baseline, structuredClone(plan), { [identity]: 'base' }), /no longer available/);
});

test('empty text with different exact wrapper encodings needs an explicit encoding choice', () => {
  const baseline = changed(), omitted = changed({ text: '' }), explicit = changed({ text: '', explicitEmptyText: true });
  const plan = planUiContentEdits(edits(baseline, omitted), edits(baseline, explicit));
  assert.equal(plan.reviews[0]!.source, 'conflict');
  assert.equal(plan.reviews[0]!.encodingConflict, true);
  assert.equal(plan.reviews[0]!.local, '');
  assert.equal(plan.reviews[0]!.incoming, '');
  for (const [source, expected] of [['base', baseline], ['local', omitted], ['incoming', explicit]] as const)
    assert.deepEqual(resolveUiContentEdits(baseline, plan, { [plan.reviews[0]!.id]: source }), expected);
});

test('identical content is deduplicated and malformed or unknown choices are refused without running getters', () => {
  const baseline = changed(), edited = changed({ text: 'Same' }), extracted = edits(baseline, edited);
  const plan = planUiContentEdits(extracted, extracted);
  assert.equal(plan.reviews[0]!.source, 'both');
  assert.deepEqual(resolveUiContentEdits(baseline, plan, {}), edited);
  assert.throws(() => resolveUiContentEdits(baseline, plan, { [plan.reviews[0]!.id]: 'base' }), /Unknown UI content/);
  const split = splitUiContentResolutions(plan, { 'ordinary-object:9': 'incoming' });
  assert.equal(split.ordinary['ordinary-object:9'], 'incoming');
  assert.equal(split.selected.length, 1);
  let getterRan = false;
  const hostile = Object.create(null);
  Object.defineProperty(hostile, 'anything', { get() { getterRan = true; return 'base'; } });
  assert.throws(() => splitUiContentResolutions(plan, hostile), /explicit source/);
  assert.equal(getterRan, false);
  assert.throws(() => splitUiContentResolutions(plan, { [Symbol('unknown')]: 'base' }), /Unknown merge choice/);
  assert.throws(() => splitUiContentResolutions(plan, Object.create({ inherited: 'base' })), /explicit source/);
});

test('text and font compose with exact existing layout vectors on the same control', () => {
  const baseline = changed();
  const local = changed({ text: 'Local', platforms: { 0: { position: [31, -7] } } });
  const incoming = changed({ fontSize: 36, platforms: { 1: { size: [180, 90] } } });
  const expected = changed({ text: 'Local', fontSize: 36, platforms: { 0: { position: [31, -7] }, 1: { size: [180, 90] } } });
  const localContent = stripUiContentEdits(baseline, baseline, local), incomingContent = stripUiContentEdits(baseline, baseline, incoming);
  const localLayout = stripUiPropertyEdits(baseline, baseline, localContent.stripped), incomingLayout = stripUiPropertyEdits(baseline, baseline, incomingContent.stripped);
  assert.deepEqual(localLayout.stripped, baseline);
  assert.deepEqual(incomingLayout.stripped, baseline);
  assert.equal(localContent.edits.length, 1);
  assert.equal(incomingContent.edits.length, 1);
  assert.equal(localLayout.edits.length, 1);
  assert.equal(incomingLayout.edits.length, 1);
  for (const [first, second] of [[localContent.edits, incomingContent.edits], [incomingContent.edits, localContent.edits]]) {
    const layoutOutput = applyUiPropertyEdits(baseline, [...localLayout.edits, ...incomingLayout.edits]);
    assert.deepEqual(resolveUiContentEdits(layoutOutput, planUiContentEdits(first!, second!), {}), expected);
  }
  assert.throws(() => stripUiPropertyEdits(baseline, baseline, local), /Unsupported UI/);
  assert.throws(() => applyUiContentEdits(changed({ opaqueValue: 9n }), localContent.edits), /preserved context/);
});

test('the content bridge leaves layout-only inputs exact and does not broaden layout admission', () => {
  const baseline = uiPropertyFixture(), edited = uiPropertyFixture({ uiNodes: [
    { identity: 1001n, children: [1002n], platforms: { 0: { position: [1, 2] } } }, { identity: 1002n, parent: 1001n },
  ] });
  const stripped = stripUiContentEdits(baseline, baseline, edited);
  assert.deepEqual(stripped.stripped, edited);
  assert.deepEqual(stripped.edits, []);
  assert.deepEqual(stripUiPropertyEdits(baseline, baseline, stripped.stripped).stripped, baseline);
  const target = inspectUiProperties(edited)[0]!;
  const unknown = rewriteParts(edited, target.path.slice(0, -1), fields => [...fields.map(field => field.encoded), encodeUnsignedField(999, 1n)]);
  assert.throws(() => stripUiContentEdits(baseline, baseline, unknown), /Unsupported UI/);
});

test('control UI must match the complete baseline while other independently imported roots remain untouched', () => {
  const baseline = changed(), control = uiContentFixture({ projectIdentity: 777n });
  const edited = uiContentFixture({ projectIdentity: 777n, uiNodes: [
    { identity: 1001n, children: [1002n], text: 'Imported label' }, { identity: 1002n, parent: 1001n },
  ] });
  const extracted = stripUiContentEdits(baseline, control, edited);
  assert.deepEqual(extracted.stripped, control);
  assert.deepEqual(applyUiContentEdits(baseline, extracted.edits), changed({ text: 'Imported label' }));
  assert.throws(() => stripUiContentEdits(baseline, changed({}, { text: 'Changed control' }), edited), /entire untouched-control UI/);
});

test('names, hierarchy, self references, opaque styles, bindings and added content stay blocked', () => {
  const baseline = changed(), edited = changed({ text: 'New label' }), site = textSite(edited);
  const detailsPath = site.path.slice(0, 3), textboxPath = site.path.slice(0, 4), nodePath = site.path.slice(0, 1);
  const variants = [
    changed({ text: 'New label', name: 'Renamed' }),
    changed({ text: 'New label', opaqueValue: 8n }),
    changed({ text: 'New label', children: [] }, { parent: undefined }),
    rewriteParts(edited, textboxPath, fields => fields.map(field => field.fieldNumber === 506 ? encodeUnsignedField(506, 99n) : field.encoded)),
    rewriteParts(edited, textboxPath, fields => [...fields.map(field => field.encoded), encodeBytesField(900, encodeUnsignedField(4, 123n))]),
    rewriteParts(edited, detailsPath, fields => fields.map(field => field.fieldNumber === 504
      ? encodeBytesField(504, concatenateBytes([encodeUnsignedField(2, 1n), encodeUnsignedField(3, 8n), encodeUnsignedField(4, 1002n)])) : field.encoded)),
    rewriteParts(edited, nodePath, fields => fields.map(field => {
      if (field.fieldNumber !== 505) return field.encoded;
      const slot = parseWireMessage(field.value);
      if (!slot.some(part => part.fieldNumber === 73)) return field.encoded;
      return replaceLengthDelimitedPayload(field, concatenateBytes(slot.map(part => part.fieldNumber === 503 ? encodeBytesField(503, encodeUnsignedField(999, 2n)) : part.encoded)));
    })),
  ];
  for (const variant of variants) assert.throws(() => edits(baseline, variant), /Unsupported UI|Missing|Duplicate/);
  assert.throws(() => edits(changed({ omitTextContent: true }), baseline), /Unsupported UI/);
  assert.throws(() => edits(baseline, changed({ omitTextContent: true })), /Unsupported UI/);
});

test('unsupported TextBox profiles remain opaque and cannot hide edits when no eligible content sites remain', () => {
  const baseline = changed(), target = textSite(baseline);
  const unsupported = rewriteParts(baseline, target.path.slice(0, 2), fields => [...fields.map(field => field.encoded), encodeUnsignedField(700, 1n)]);
  assert.equal(inspectUiContent(unsupported).length, 2);
  const edited = rewriteUiFixture(unsupported, target.path, () => encodeBytesField(505, encodeBytesField(501, new TextEncoder().encode('Unsupported changed text'))));
  assert.throws(() => edits(unsupported, edited), /Unsupported UI/);
  const noContent = changed({ omitTextContent: true }, { omitTextContent: true });
  assert.deepEqual(inspectUiContent(noContent), []);
  assert.throws(() => edits(noContent, changed({ omitTextContent: true, opaqueValue: 19n }, { omitTextContent: true })), /Unsupported UI/);
});

test('malformed text, font values, duplicate slots and forged content metadata fail closed', () => {
  const baseline = changed(), text = textSite(baseline), font = inspectUiContent(baseline).find(site => site.kind === 'font-size')!;
  for (const encoding of [
    encodeBytesField(505, encodeBytesField(501, Uint8Array.of(0xc3, 0x28))),
    encodeBytesField(505, concatenateBytes([encodeBytesField(501, new Uint8Array()), encodeBytesField(501, new Uint8Array())])),
    encodeBytesField(505, encodeUnsignedField(501, 1n)),
  ]) assert.throws(() => inspectUiContent(rewriteUiFixture(baseline, text.path, () => encoding)), /UTF-8|encoding|encoded data|wrapper/);
  for (const value of [0n, 513n, 0xffffffffffffffffn])
    assert.throws(() => inspectUiContent(rewriteUiFixture(baseline, font.path, () => encodeUnsignedField(502, value))), /font size/);
  const canonical = encodeUnsignedField(502, 20n);
  const noncanonical = concatenateBytes([canonical.subarray(0, -1), Uint8Array.of(0x94, 0x00)]);
  assert.throws(() => inspectUiContent(rewriteUiFixture(baseline, font.path, () => noncanonical)), /canonical/);
  const duplicate = rewriteParts(baseline, text.path.slice(0, 1), fields => [...fields.map(field => field.encoded), fields[text.path[1]!]!.encoded]);
  assert.throws(() => inspectUiContent(duplicate), /Duplicate UI slot/);
  const forged = edits(baseline, changed({ text: 'Edited' }));
  forged[0]!.edited.value = 'Forged';
  assert.throws(() => applyUiContentEdits(baseline, forged), /does not match/);
  const wrongPath = edits(baseline, changed({ text: 'Edited' }));
  wrongPath[0]!.edited.path = [1, 2];
  assert.throws(() => validateUiContentEdit(wrongPath[0]!), /Invalid UI content site/);
});

test('text byte bounds, total text budget and selected edit limits are enforced', () => {
  const baseline = changed();
  assert.throws(() => inspectUiContent(new Uint8Array(uiContentLimits.inputBytes + 1)), /64 MiB/);
  assert.throws(() => inspectUiContent(changed({ text: '雪'.repeat(Math.floor(uiContentLimits.textBytes / 3) + 1) })), /65,536 UTF-8/);
  const nodes = Array.from({ length: 65 }, (_, ordinal): UiContentFixtureNodeOptions => ({
    identity: BigInt(ordinal + 1), omitLayout: true, text: 'A'.repeat(uiContentLimits.textBytes),
  }));
  assert.throws(() => inspectUiContent(uiContentFixture({ uiNodes: nodes })), /total text-byte limit/);
  const extracted = edits(baseline, changed({ text: 'Edited' }));
  assert.throws(() => planUiContentEdits(Array.from({ length: uiContentLimits.edits + 1 }, () => extracted[0]!), []), /Too many/);
  assert.throws(() => applyUiContentEdits(baseline, [extracted[0]!, extracted[0]!]), /Duplicate UI content edit/);
});
