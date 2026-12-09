import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { inspectGameplayValues, sameGameplayEncoding, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import type { GameplayValueEdit, GameplayValueMember, GameplayValueSite } from '../src/core/gameplay-values.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extraArguments] = process.argv.slice(2);
assert.ok(directory && extraArguments.length === 0, 'Usage: node scripts/verify-prefab-variable-corpus.ts <directory-containing-the-Conquest-files>');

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
  Control_A: originalReceipt.local.control,
  Edited_A: originalReceipt.local.edited,
  Control_B: originalReceipt.incoming.control,
  Edited_B: originalReceipt.incoming.edited,
  Conquest_Control_Assisted_Merged: originalReceipt.candidate,
  Conquest_Gameplay_Scalar_Corrected: correctedReceipt.correction.correctedCandidate,
  'Conquest_Gameplay_Scalar_Corrected Re-Export': correctedReceipt.correction.nativeReturn,
};
function fingerprint(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function load(name: keyof typeof fingerprints): Uint8Array {
  const filename = join(directory!, name + '.gil');
  const expected = fingerprints[name];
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
function replaceFields(bytes: Uint8Array, replacements: readonly Replacement[]): Uint8Array {
  const container = readContainer(bytes);
  const tree: RewriteTree = new Map();
  for (const replacement of replacements) {
    let level = tree;
    for (const ordinal of replacement.path.slice(0, -1)) {
      if (!level.has(ordinal)) level.set(ordinal, new Map());
      const child = level.get(ordinal);
      assert.ok(child instanceof Map, 'Constructed replacement paths overlap');
      level = child;
    }
    const ordinal = replacement.path.at(-1)!;
    assert.ok(!level.has(ordinal), 'Constructed replacement path is duplicated');
    level.set(ordinal, replacement.encoded);
  }
  function rewrite(payload: Uint8Array, level: RewriteTree): Uint8Array {
    const fields = parseWireMessage(payload);
    assert.ok([...level.keys()].every(ordinal => ordinal >= 0 && ordinal < fields.length), 'Constructed replacement path is missing');
    return concatenateBytes(fields.map((field, ordinal) => {
      const replacement = level.get(ordinal);
      if (replacement === undefined) return field.encoded;
      if (!(replacement instanceof Map)) return replacement;
      assert.equal(field.wireType, 2, 'Constructed replacement traverses an opaque field');
      return replaceLengthDelimitedPayload(field, rewrite(field.value, replacement));
    }));
  }
  return writeContainer(container, rewrite(container.payload, tree));
}

function customValueEncoding(member: GameplayValueMember, original: GameplayValueSite, variant: number): Uint8Array {
  const fields = parseWireMessage(member.encoded);
  assert.equal(fields.length, 1);
  const field = fields[0]!;
  assert.equal(field.fieldNumber, 4);
  const parts = parseWireMessage(field.value);
  assert.equal(parts.length, 3);
  const payload = parts[2]!;
  let leaf: Uint8Array;
  if (typeof original.value === 'boolean') {
    assert.equal(payload.fieldNumber, 14);
    leaf = original.value ? new Uint8Array() : encodeUnsignedField(1, 1n);
  } else {
    assert.equal(typeof original.value, 'string', 'The retained newly eligible prefab values require a Boolean or string');
    assert.equal(payload.fieldNumber, 16);
    leaf = encodeBytesField(1, new TextEncoder().encode(original.value + ' [prefab validation ' + variant + ']'));
  }
  return replaceLengthDelimitedPayload(field, concatenateBytes([
    parts[0]!.encoded, parts[1]!.encoded, replaceLengthDelimitedPayload(payload, leaf),
  ]));
}
function replacements(bytes: Uint8Array, selected: readonly GameplayValueSite[], variant = 1,
  nativeEdits: readonly GameplayValueEdit[] = []): Replacement[] {
  const currentSites = new Map(inspectGameplayValues(bytes).map(site => [site.identity, site]));
  const result: Replacement[] = [];
  for (const original of selected) {
    const current = currentSites.get(original.identity);
    assert.ok(current && sameGameplayEncoding(current, original), 'Prefab source membership or value changed');
    for (const member of current.members) {
      result.push({ path: member.path, encoded: customValueEncoding(member, original, variant) });
    }
  }
  for (const edit of nativeEdits) {
    const current = currentSites.get(edit.original.identity);
    assert.ok(current && sameGameplayEncoding(current, edit.original), 'Native-observed source value changed');
    assert.equal(current.members.length, edit.edited.members.length);
    current.members.forEach((member, ordinal) => result.push({ path: member.path, encoded: edit.edited.members[ordinal]!.encoded }));
  }
  return result;
}

const baseline = load('Conquest_Baseline');
const localControl = load('Control_A'), incomingControl = load('Control_B');
const localOrdinary = load('Edited_A'), incomingOrdinary = load('Edited_B');
const previous = load('Conquest_Control_Assisted_Merged'), corrected = load('Conquest_Gameplay_Scalar_Corrected');
load('Conquest_Gameplay_Scalar_Corrected Re-Export');
const inventory = inspectGameplayValues(baseline);
const selected = inventory.filter(site => site.kind === 'custom-variable' && site.members.length > 3);
assert.equal(selected.length, 9);
assert.equal(inventory.filter(site => site.kind === 'custom-variable' && site.members.length === 3).length, 25);
assert.equal(selected.reduce((total, site) => total + site.members.length, 0), 115);
assert.equal(Math.max(...selected.map(site => site.members.length)), 35);
for (const bytes of [localControl, incomingControl, localOrdinary, incomingOrdinary]) {
  const sites = new Map(inspectGameplayValues(bytes).map(site => [site.identity, site]));
  assert.ok(selected.every(original => sites.has(original.identity) && sameGameplayEncoding(original, sites.get(original.identity)!)),
    'Every complete prefab group must match across the untouched imports');
}

const native = stripGameplayValueEdits(baseline, baseline, corrected);
assert.equal(native.edits.length, 3);
exact(native.stripped, previous, 'Previously accepted gameplay reconstruction');
const nativeLocal = native.edits.filter(edit => edit.original.kind === 'node-input');
const nativeIncoming = native.edits.filter(edit => edit.original.kind !== 'node-input');
const localSelected = selected.filter((_, ordinal) => ordinal % 2 === 0);
const incomingSelected = selected.filter((_, ordinal) => ordinal % 2 === 1);
const localEdited = replaceFields(localOrdinary, replacements(localOrdinary, localSelected, 1, nativeLocal));
const incomingEdited = replaceFields(incomingOrdinary, replacements(incomingOrdinary, incomingSelected, 1, nativeIncoming));
const expected = replaceFields(corrected, replacements(corrected, selected));
assert.equal(expected.length, 21_835_900);
assert.equal(fingerprint(expected), '290dc5aae5eb6e17e530766342603c733238e62553ca4cbfec85ccd17d15345b');
const inputs = { baseline, localControl, localEdited, incomingControl, incomingEdited, confirmedUntouchedControls: true };
const plan = planControlledProjectMerge(inputs);
assert.equal(plan.status, 'ready', 'The complete prefab groups should merge automatically');
assert.equal(plan.gameplayValueEdits?.length, 12);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
exact(resolveControlledProjectMerge(plan, {}), expected, 'Full prefab pipeline');
const reversed = planControlledProjectMerge({ ...inputs, localControl: incomingControl, localEdited: incomingEdited,
  incomingControl: localControl, incomingEdited: localEdited });
assert.equal(reversed.status, 'ready');
exact(resolveControlledProjectMerge(reversed, {}), expected, 'Reversed prefab pipeline');

const conflictSite = selected.find(site => typeof site.value === 'string')!;
assert.ok(conflictSite, 'The retained corpus must contain a string conflict target');
const conflictLocal = replaceFields(localOrdinary, replacements(localOrdinary, selected, 1, nativeLocal));
const conflictIncoming = replaceFields(incomingOrdinary, replacements(incomingOrdinary, [conflictSite], 2, nativeIncoming));
const conflictPlan = planControlledProjectMerge({ ...inputs, localEdited: conflictLocal, incomingEdited: conflictIncoming });
assert.equal(conflictPlan.status, 'conflicts');
const conflicts = conflictPlan.gameplayValueEdits!.filter(edit => edit.source === 'conflict');
assert.equal(conflicts.length, 1);
assert.equal(conflicts[0]!.memberCount, conflictSite.members.length);
assert.throws(() => resolveControlledProjectMerge(conflictPlan, {}), /Resolve every gameplay value conflict/);
for (const source of ['base', 'local', 'incoming'] as const) {
  const ordinaryChanges = selected.filter(site => site.identity !== conflictSite.identity);
  const selectedChanges = source === 'base' ? ordinaryChanges : selected;
  const expectedChanges = replacements(corrected, selectedChanges).map(replacement => {
    const conflictMember = conflictSite.members.find(member => member.path.join('/') === replacement.path.join('/'));
    return source === 'incoming' && conflictMember
      ? { ...replacement, encoded: customValueEncoding(conflictMember, conflictSite, 2) } : replacement;
  });
  exact(resolveControlledProjectMerge(conflictPlan, { [conflicts[0]!.id]: source }),
    replaceFields(corrected, expectedChanges), 'Complete prefab conflict choice');
}

const partialChanges = replacements(incomingOrdinary, [conflictSite]);
const partialEdited = replaceFields(incomingOrdinary, partialChanges.slice(0, -1));
assert.throws(() => planControlledProjectMerge({ ...inputs, incomingEdited: partialEdited }), /Teammate copy:/);
const rootsBefore = parseWireMessage(readContainer(corrected).payload);
const rootsAfter = parseWireMessage(readContainer(expected).payload);
assert.equal(rootsAfter.length, rootsBefore.length);
rootsBefore.forEach((root, ordinal) => {
  assert.equal(rootsAfter[ordinal]!.fieldNumber, root.fieldNumber);
  if (![4, 5, 8].includes(root.fieldNumber)) assert.ok(bytesEqual(root.encoded, rootsAfter[ordinal]!.encoded), 'An unrelated root changed');
});
for (const name of Object.keys(fingerprints) as (keyof typeof fingerprints)[]) load(name);
console.log(JSON.stringify({
  result: 'passed', inputFingerprintsVerified: 8, inputsUnchanged: true,
  newlyEligibleVariables: selected.length, physicalValueWrites: 115, maximumLinkedRecords: 35,
  retainedSingleInstanceVariables: 25, retainedNativeGameplayEdits: 3, retainedSceneEdits: 1, retainedLuaEdits: 1,
  fullPlannerBothOrdersExact: true, allConflictChoicesExact: true, incompleteGroupRejected: true,
  unrelatedRootsExact: true, constructedOutput: { bytes: expected.length, sha256: fingerprint(expected) },
  inputsAreConstructed: true, nativeAcceptance: false, gilFilesWritten: false,
}, null, 2));
