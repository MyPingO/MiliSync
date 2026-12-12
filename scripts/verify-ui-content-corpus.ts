import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inspectGameplayValues, sameGameplayEncoding, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import type { GameplayValueEdit } from '../src/core/gameplay-values.ts';
import { inspectUiContent, sameUiContentEncoding } from '../src/core/ui-content-edits.ts';
import type { UiContentSite } from '../src/core/ui-content-edits.ts';
import { inspectLinkedUiControlGroups } from '../src/core/ui-linked-control-groups.ts';
import { inspectUiProperties, sameUiPropertyEncoding } from '../src/core/ui-property-edits.ts';
import type { UiPropertySite } from '../src/core/ui-property-edits.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-ui-content-corpus.ts <directory-containing-the-Conquest-files>');

interface Fingerprint { bytes: number; sha256: string }
const originalReceipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/native-independent-controls-2026-12-05.json', import.meta.url), 'utf8')) as {
  baseline: Fingerprint; local: { control: Fingerprint; edited: Fingerprint };
  incoming: { control: Fingerprint; edited: Fingerprint }; candidate: Fingerprint;
};
const correctedReceipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/gameplay-native-scalar-candidate-2026-12-06.json', import.meta.url), 'utf8')) as {
  correction: { correctedCandidate: Fingerprint; nativeReturn: Fingerprint };
};
const fingerprints = {
  Conquest_Baseline: originalReceipt.baseline,
  Control_A: originalReceipt.local.control, Edited_A: originalReceipt.local.edited,
  Control_B: originalReceipt.incoming.control, Edited_B: originalReceipt.incoming.edited,
  Conquest_Control_Assisted_Merged: originalReceipt.candidate,
  Conquest_Gameplay_Scalar_Corrected: correctedReceipt.correction.correctedCandidate,
  'Conquest_Gameplay_Scalar_Corrected Re-Export': correctedReceipt.correction.nativeReturn,
};
const fingerprint = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function load(name: keyof typeof fingerprints): Uint8Array {
  const filename = join(directory!, name + '.gil'), expected = fingerprints[name];
  assert.equal(statSync(filename).size, expected.bytes, name + ': incorrect file length');
  const bytes = new Uint8Array(readFileSync(filename));
  assert.equal(fingerprint(bytes), expected.sha256, name + ': incorrect fingerprint');
  return bytes;
}
function exact(actual: Uint8Array, expected: Uint8Array, label: string): void {
  assert.equal(fingerprint(actual), fingerprint(expected), label + ': fingerprint differs');
  assert.ok(bytesEqual(actual, expected), label + ': bytes differ');
}
interface Replacement { path: number[]; encoded: Uint8Array }
interface RewriteTree extends Map<number, RewriteTree | Uint8Array> {}
function mutate(bytes: Uint8Array, replacements: readonly Replacement[]): Uint8Array {
  const container = readContainer(bytes), tree: RewriteTree = new Map();
  for (const replacement of replacements) {
    assert.ok(replacement.path.length > 0);
    let level = tree;
    for (const ordinal of replacement.path.slice(0, -1)) {
      if (!level.has(ordinal)) level.set(ordinal, new Map());
      const child = level.get(ordinal);
      assert.ok(child instanceof Map, 'Constructed replacements overlap');
      level = child;
    }
    const finalOrdinal = replacement.path.at(-1)!;
    assert.ok(!level.has(finalOrdinal), 'Constructed replacements overlap');
    level.set(finalOrdinal, replacement.encoded);
  }
  function rewrite(payload: Uint8Array, level: RewriteTree): Uint8Array {
    const fields = parseWireMessage(payload);
    assert.ok([...level.keys()].every(ordinal => ordinal >= 0 && ordinal < fields.length), 'Constructed replacement path is missing');
    return concatenateBytes(fields.map((field, ordinal) => {
      const replacement = level.get(ordinal);
      return replacement === undefined ? field.encoded : replacement instanceof Map
        ? replaceLengthDelimitedPayload(field, rewrite(field.value, replacement)) : replacement;
    }));
  }
  return writeContainer(container, rewrite(container.payload, tree));
}
function gameplayReplacements(bytes: Uint8Array, edits: readonly GameplayValueEdit[]): Replacement[] {
  const sites = new Map(inspectGameplayValues(bytes).map(site => [site.identity, site]));
  return edits.flatMap(edit => {
    const current = sites.get(edit.original.identity);
    assert.ok(current && sameGameplayEncoding(current, edit.original), 'Native-observed value source context changed');
    assert.equal(current.members.length, edit.edited.members.length);
    return current.members.map((member, ordinal) => ({ path: member.path, encoded: edit.edited.members[ordinal]!.encoded }));
  });
}
interface ContentMutation { site: UiContentSite; encoded: Uint8Array }
function contentMutation(site: UiContentSite, alternative = false): ContentMutation {
  if (site.kind === 'font-size') {
    assert.equal(typeof site.value, 'number');
    const next = Number(site.value) === 512 ? 511 : Number(site.value) + 1;
    return { site, encoded: encodeUnsignedField(502, BigInt(next)) };
  }
  assert.equal(typeof site.value, 'string');
  const next = site.value + (alternative ? ' [alternate validation]' : ' [validation]');
  return { site, encoded: encodeBytesField(505, encodeBytesField(501, new TextEncoder().encode(next))) };
}
interface LayoutMutation { site: UiPropertySite; encoded: Uint8Array }
function layoutMutation(site: UiPropertySite): LayoutMutation {
  const field = parseWireMessage(site.encoded)[0]!;
  const next = site.value.map((coordinate, ordinal) => ordinal === 0 ? Math.fround(coordinate + 0.125) : coordinate);
  assert.ok(next.some((coordinate, ordinal) => !Object.is(coordinate, site.value[ordinal])), 'Constructed layout increment was rounded away');
  return { site, encoded: encodeBytesField(field.fieldNumber, concatenateBytes(next.flatMap((coordinate, ordinal) => coordinate === 0 ? []
    : [encodeFloat32Field(site.kind === 'scale' ? ordinal + 1 : ordinal + 501, coordinate)]))) };
}
function uiReplacements(bytes: Uint8Array, content: readonly ContentMutation[], layout: readonly LayoutMutation[] = []): Replacement[] {
  const roots = parseWireMessage(readContainer(bytes).payload), rootOrdinal = roots.findIndex(field => field.fieldNumber === 9);
  assert.ok(rootOrdinal >= 0);
  const contentSites = new Map(inspectUiContent(bytes).map(site => [site.identity, site]));
  const layoutSites = new Map(inspectUiProperties(bytes).map(site => [site.identity, site]));
  return [
    ...content.map(mutation => {
      const current = contentSites.get(mutation.site.identity);
      assert.ok(current && sameUiContentEncoding(current, mutation.site), 'Constructed UI content source context changed');
      return { path: [rootOrdinal, ...current.path], encoded: mutation.encoded };
    }),
    ...layout.map(mutation => {
      const current = layoutSites.get(mutation.site.identity);
      assert.ok(current && sameUiPropertyEncoding(current, mutation.site), 'Constructed UI layout source context changed');
      return { path: [rootOrdinal, ...current.path], encoded: mutation.encoded };
    }),
  ];
}

const baseline = load('Conquest_Baseline'), localControl = load('Control_A'), incomingControl = load('Control_B');
const localOrdinary = load('Edited_A'), incomingOrdinary = load('Edited_B');
const previous = load('Conquest_Control_Assisted_Merged'), corrected = load('Conquest_Gameplay_Scalar_Corrected');
const nativeReturn = load('Conquest_Gameplay_Scalar_Corrected Re-Export');
const nativeValues = stripGameplayValueEdits(baseline, baseline, corrected);
assert.equal(nativeValues.edits.length, 3);
exact(nativeValues.stripped, previous, 'Previously accepted gameplay reconstruction');
const returnedValues = new Map(inspectGameplayValues(nativeReturn).map(site => [site.identity, site]));
for (const edit of nativeValues.edits) assert.ok(returnedValues.has(edit.edited.identity) && sameGameplayEncoding(returnedValues.get(edit.edited.identity)!, edit.edited));
const contentSites = inspectUiContent(baseline), controls = new Set(contentSites.map(site => site.nodeIdentity));
assert.equal(contentSites.length, 712);
assert.equal(controls.size, 356);
assert.equal(contentSites.filter(site => site.kind === 'text').length, 356);
assert.equal(contentSites.filter(site => site.kind === 'font-size').length, 356);
const contentMutations = contentSites.map(site => contentMutation(site));
const layoutMutations = inspectUiProperties(baseline).filter(site => controls.has(site.nodeIdentity) && site.platform === 0 && site.kind === 'position').slice(0, 32).map(layoutMutation);
assert.equal(layoutMutations.length, 32);
const textMutations = contentMutations.filter(mutation => mutation.site.kind === 'text');
const fontMutations = contentMutations.filter(mutation => mutation.site.kind === 'font-size');
console.log(JSON.stringify({ phase: 'ui-content-profile-selection', controls: controls.size, text: textMutations.length,
  fontSize: fontMutations.length, layoutChangesOnTheSameControls: layoutMutations.length }));
const localEdited = mutate(localOrdinary, [
  ...gameplayReplacements(localOrdinary, nativeValues.edits.filter(edit => edit.original.kind === 'node-input')),
  ...uiReplacements(localOrdinary, textMutations, layoutMutations.slice(0, 16)),
]);
const incomingEdited = mutate(incomingOrdinary, [
  ...gameplayReplacements(incomingOrdinary, nativeValues.edits.filter(edit => edit.original.kind !== 'node-input')),
  ...uiReplacements(incomingOrdinary, fontMutations, layoutMutations.slice(16)),
]);
const expected = mutate(corrected, uiReplacements(corrected, contentMutations, layoutMutations));
const expectedFingerprint = fingerprint(expected);
assert.equal(expected.byteLength, 21_838_195);
assert.equal(expectedFingerprint, 'c08e435f9df12e8658a6446f13dd5cd0d632ca3d116324db6d3835cbfa38da4f');
console.log(JSON.stringify({ phase: 'ui-content-independent-expected', bytes: expected.byteLength, sha256: expectedFingerprint }));
const inputs = { baseline, localControl, incomingControl, localEdited, incomingEdited, confirmedUntouchedControls: true };
const plan = planControlledProjectMerge(inputs);
assert.equal(plan.status, 'ready', 'Combined UI content plan must be ready');
assert.equal(plan.uiContentEdits?.length, 710);
assert.equal(plan.uiContentEdits?.reduce((count, review) => count + (review.linkedControlCount ?? 1), 0), 712);
assert.equal(plan.uiContentEdits?.filter(review => review.linkedControlCount === 2).length, 2);
assert.equal(plan.uiPropertyEdits?.length, 32);
assert.equal(plan.gameplayValueEdits?.length, 3);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
assert.equal(plan.graphStructureEdits?.length, 0);
const output = resolveControlledProjectMerge(plan, {});
exact(output, expected, 'UI content combined desktop merge');
console.log(JSON.stringify({ phase: 'ui-content-forward', result: 'passed' }));
const reverse = planControlledProjectMerge({ ...inputs, localControl: incomingControl, incomingControl: localControl,
  localEdited: incomingEdited, incomingEdited: localEdited });
assert.equal(reverse.status, 'ready', 'Reversed UI content plan must be ready');
exact(resolveControlledProjectMerge(reverse, {}), expected, 'Reversed UI content contributors');
console.log(JSON.stringify({ phase: 'ui-content-reverse', result: 'passed' }));

const textIdentities = new Set(textMutations.map(mutation => mutation.site.nodeIdentity));
const linkedTextGroups = inspectLinkedUiControlGroups(baseline).groups.filter(group =>
  group.memberIdentities.every(identity => textIdentities.has(identity)));
assert.equal(linkedTextGroups.length, 1);
const linkedTextMembers = new Set(linkedTextGroups[0]!.memberIdentities);
assert.equal(linkedTextMembers.size, 2);
const conflictMutations = textMutations.filter(mutation => linkedTextMembers.has(mutation.site.nodeIdentity))
  .map(mutation => contentMutation(mutation.site, true));
assert.equal(conflictMutations.length, 2);
function competingIncoming(mutations: ContentMutation[]): Uint8Array {
  return mutate(incomingOrdinary, [
    ...gameplayReplacements(incomingOrdinary, nativeValues.edits.filter(edit => edit.original.kind !== 'node-input')),
    ...uiReplacements(incomingOrdinary, [...fontMutations, ...mutations], layoutMutations.slice(16)),
  ]);
}
assert.throws(() => planControlledProjectMerge({ ...inputs, incomingEdited: competingIncoming(conflictMutations.slice(0, 1)) }),
  /Incomplete linked UI content/);
const conflictPlan = planControlledProjectMerge({ ...inputs, incomingEdited: competingIncoming(conflictMutations) });
assert.equal(conflictPlan.status, 'conflicts');
const conflicts = conflictPlan.uiContentEdits!.filter(review => review.source === 'conflict');
assert.equal(conflicts.length, 1);
assert.equal(conflicts[0]!.linkedControlCount, 2);
assert.throws(() => resolveControlledProjectMerge(conflictPlan, {}), /UI content conflict/);
const expectedReplacements = uiReplacements(corrected, contentMutations, layoutMutations);
const conflictReplacements = uiReplacements(corrected, conflictMutations);
const conflictPaths = new Set(conflictReplacements.map(replacement => JSON.stringify(replacement.path)));
const originalTextReplacements = expectedReplacements.filter(replacement => conflictPaths.has(JSON.stringify(replacement.path)));
assert.equal(originalTextReplacements.length, 2);
for (const source of ['base', 'local', 'incoming'] as const) {
  const replacements = expectedReplacements.filter(replacement => !conflictPaths.has(JSON.stringify(replacement.path)));
  if (source === 'local') replacements.push(...originalTextReplacements);
  if (source === 'incoming') replacements.push(...conflictReplacements);
  exact(resolveControlledProjectMerge(conflictPlan, { [conflicts[0]!.id]: source }), mutate(corrected, replacements), 'Complete linked UI text choice ' + source);
  console.log(JSON.stringify({ phase: 'ui-content-source-choice', source, linkedControls: 2, result: 'passed' }));
}
for (const name of Object.keys(fingerprints) as (keyof typeof fingerprints)[]) load(name);
console.log(JSON.stringify({
  result: 'passed', inputFingerprintsVerified: 8, inputsUnchanged: true,
  eligibleTextControls: controls.size, textEdits: textMutations.length, fontSizeEdits: fontMutations.length,
  numericLayoutEditsOnTheSameControls: layoutMutations.length, retainedNativeGameplayEdits: nativeValues.edits.length,
  retainedSceneEdits: 1, retainedLuaEdits: 1, completeGraphPromotions: 0,
  forwardAndReverseExact: true, explicitTextSourceChoicesVerified: 3, linkedTextChoices: 1, linkedTextMembers: 2,
  partialLinkedEditRefused: true,
  expectedBytesConstructedByDirectWireReplacement: true, outputBytes: expected.byteLength, outputFingerprint: expectedFingerprint,
  allAdditionalInputsConstructedInMemory: true, generatedGilFilesWritten: 0,
  nativeTextOrFontImportValidated: false, nativeRenderedTextOrLayoutValidated: false, completeDependencyClosure: false,
}, null, 2));
