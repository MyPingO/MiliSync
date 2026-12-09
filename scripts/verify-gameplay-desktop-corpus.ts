import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { inspectGameplayValues, stripGameplayValueEdits, applyGameplayValueEdits, sameGameplayEncoding } from '../src/core/gameplay-values.ts';
import type { GameplayValue, GameplayValueMember, GameplayValueSite } from '../src/core/gameplay-values.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-gameplay-desktop-corpus.ts <directory-containing-the-Conquest-files>');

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
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function load(name: keyof typeof fingerprints): Uint8Array {
  const path = join(directory!, name + '.gil');
  const expected = fingerprints[name];
  assert.equal(statSync(path).size, expected.bytes, name + ': incorrect file length');
  const bytes = new Uint8Array(readFileSync(path));
  assert.equal(fingerprint(bytes), expected.sha256, name + ': incorrect fingerprint');
  return bytes;
}
const baseline = load('Conquest_Baseline');
const localControl = load('Control_A'), incomingControl = load('Control_B');
const localOrdinary = load('Edited_A'), incomingOrdinary = load('Edited_B');
const previous = load('Conquest_Control_Assisted_Merged');
const corrected = load('Conquest_Gameplay_Scalar_Corrected');
const nativeReturn = load('Conquest_Gameplay_Scalar_Corrected Re-Export');
const inputs = { baseline, localControl, incomingControl, confirmedUntouchedControls: true };

function exact(actual: Uint8Array, expected: Uint8Array, label: string): void {
  assert.equal(fingerprint(actual), fingerprint(expected), label + ': fingerprint differs');
  assert.ok(bytesEqual(actual, expected), label + ': output differs');
}

const sample = stripGameplayValueEdits(baseline, baseline, corrected);
assert.equal(sample.edits.length, 3);
assert.equal(sample.edits.reduce((total, edit) => total + edit.original.members.length, 0), 5);
exact(sample.stripped, previous, 'Strip native-observed gameplay changes');
const localEdited = applyGameplayValueEdits(localOrdinary, sample.edits.filter(edit => edit.original.kind === 'node-input'));
const incomingEdited = applyGameplayValueEdits(incomingOrdinary, sample.edits.filter(edit => edit.original.kind !== 'node-input'));
assert.equal(fingerprint(localEdited), 'e71e1816b98d0cc153f8268718723b48af8693419287d8657850eabd7565325e');
assert.equal(fingerprint(incomingEdited), '63e58c9ca5c197731c33398be1fc0f5d408a8870375052abe7eb17858b481295');
const plan = planControlledProjectMerge({ ...inputs, localEdited, incomingEdited });
assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
assert.equal(plan.controlledProject?.local.descriptorChanges, 409);
assert.equal(plan.controlledProject?.incoming.descriptorChanges, 409);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
assert.equal(plan.gameplayValueEdits?.length, 3);
assert.equal(plan.gameplayValueEdits?.find(edit => edit.kind === 'custom-variable')?.memberCount, 3);
exact(resolveControlledProjectMerge(plan, {}), corrected, 'Full five-edit pipeline');
const reverse = planControlledProjectMerge({ ...inputs, localControl: incomingControl, incomingControl: localControl,
  localEdited: incomingEdited, incomingEdited: localEdited });
assert.equal(reverse.status, 'ready', JSON.stringify(reverse.blockers));
exact(resolveControlledProjectMerge(reverse, {}), corrected, 'Reversed five-edit pipeline');
const returned = new Map(inspectGameplayValues(nativeReturn).map(site => [site.identity, site]));
for (const edit of sample.edits) assert.ok(returned.has(edit.edited.identity) && sameGameplayEncoding(returned.get(edit.edited.identity)!, edit.edited));
console.log('PASS: full five-edit planner reproduces the corrected native-accepted candidate in both contributor orders.');

function valueEncoding(member: GameplayValueMember, value: GameplayValue): Uint8Array {
  assert.ok(typeof value !== 'object', 'The retained primitive encoder requires a scalar value.');
  const field = parseWireMessage(member.encoded)[0]!;
  const parts = parseWireMessage(field.value);
  const payload = parts.at(-1)!;
  const leaf = typeof value === 'boolean' ? value ? encodeUnsignedField(1, 1n) : new Uint8Array()
    : typeof value === 'string' ? value.length ? encodeBytesField(1, new TextEncoder().encode(value)) : new Uint8Array()
      : value === 0 ? new Uint8Array() : [104, 15].includes(payload.fieldNumber) ? encodeFloat32Field(1, value)
        : encodeUnsignedField(1, BigInt.asUintN(64, BigInt(value)));
  const graph = parts.some(part => part.fieldNumber === 4);
  const body = parts.filter(part => part !== payload && (!graph || part.fieldNumber !== 2)).map(part => part.encoded);
  if (graph && leaf.length) body.splice(1, 0, encodeUnsignedField(2, 1n));
  body.push(encodeBytesField(payload.fieldNumber, leaf));
  return encodeBytesField(field.fieldNumber, concatenateBytes(body));
}
interface Replacement { path: number[]; encoded: Uint8Array }
interface RewriteTree extends Map<number, RewriteTree | Uint8Array> {}
function mutate(bytes: Uint8Array, replacements: readonly Replacement[]): Uint8Array {
  const container = readContainer(bytes);
  const tree: RewriteTree = new Map();
  for (const { path, encoded } of replacements) {
    let level = tree;
    for (const index of path.slice(0, -1)) {
      if (!level.has(index)) level.set(index, new Map());
      const child = level.get(index);
      assert.ok(child instanceof Map);
      level = child;
    }
    level.set(path.at(-1)!, encoded);
  }
  function rewrite(payload: Uint8Array, level: RewriteTree): Uint8Array {
    return concatenateBytes(parseWireMessage(payload).map((field, index) => {
      const next = level.get(index);
      return next === undefined ? field.encoded : next instanceof Map
        ? replaceLengthDelimitedPayload(field, rewrite(field.value, next)) : next;
    }));
  }
  return writeContainer(container, rewrite(container.payload, tree));
}
function change(site: GameplayValueSite): GameplayValue {
  assert.ok(typeof site.value !== 'object', 'The retained primitive stress case must only include scalar values.');
  if (typeof site.value === 'boolean') return !site.value;
  if (typeof site.value === 'string') return site.value + ' [test 1]';
  if (site.value === 0) return 1;
  const next = Math.fround(site.value + 1);
  return site.value === 1 || next === site.value ? 0 : next;
}
function replacements(sites: readonly GameplayValueSite[]): Replacement[] {
  return sites.flatMap(site => site.members.map(member => ({ path: member.path, encoded: valueEncoding(member, change(site)) })));
}
function retainedPrimitiveSite(site: GameplayValueSite): boolean {
  return typeof site.value !== 'object' && (site.kind !== 'custom-variable' || site.members.length === 3);
}
const sites = inspectGameplayValues(baseline).filter(retainedPrimitiveSite);
assert.equal(sites.length, 763);
for (const bytes of [localControl, incomingControl, localOrdinary, incomingOrdinary]) {
  const current = new Map(inspectGameplayValues(bytes).filter(retainedPrimitiveSite).map(site => [site.identity, site]));
  assert.equal(current.size, sites.length);
  assert.ok(sites.every(site => current.has(site.identity) && sameGameplayEncoding(site, current.get(site.identity)!)));
}
const firstSites = sites.filter((_, index) => index % 2 === 0);
const secondSites = sites.filter((_, index) => index % 2 === 1);
const allChanges = replacements(sites);
assert.equal(allChanges.length, 813);
const firstLarge = mutate(localOrdinary, replacements(firstSites));
const secondLarge = mutate(incomingOrdinary, replacements(secondSites));
const expectedLarge = mutate(previous, allChanges);
assert.equal(fingerprint(expectedLarge), 'f528615fe68e1cdaacafea95cd18f51bb4e78e4a66cda934c80f07f477bcb99b');
const large = planControlledProjectMerge({ ...inputs, localEdited: firstLarge, incomingEdited: secondLarge });
assert.equal(large.status, 'ready', JSON.stringify(large.blockers));
assert.equal(large.gameplayValueEdits?.length, 763);
assert.equal(large.controlledProject?.local.gameplayChanges, 382);
assert.equal(large.controlledProject?.incoming.gameplayChanges, 381);
assert.equal(large.changes.length, 1);
assert.equal(large.luaSourceEdits?.length, 1);
exact(resolveControlledProjectMerge(large, {}), expectedLarge, 'Full stress pipeline');
const reverseLarge = planControlledProjectMerge({ ...inputs, localControl: incomingControl, incomingControl: localControl,
  localEdited: secondLarge, incomingEdited: firstLarge });
assert.equal(reverseLarge.status, 'ready', JSON.stringify(reverseLarge.blockers));
exact(resolveControlledProjectMerge(reverseLarge, {}), expectedLarge, 'Reversed stress pipeline');
assert.throws(() => planControlledProjectMerge({ ...inputs, localControl: incomingControl, localEdited, incomingEdited }), /My copy:/);
for (const name of Object.keys(fingerprints) as (keyof typeof fingerprints)[]) load(name);
console.log(JSON.stringify({
  result: 'passed', inputFingerprintsVerified: 8, inputsUnchanged: true,
  nativeCandidateExact: true, bothOrdersExact: true, logicalGameplayEdits: 763, physicalValueWrites: 813,
  retainedSceneEdits: 1, retainedLuaEdits: 1, stressOutputFingerprint: fingerprint(expectedLarge),
  stressInputsAreConstructed: true, nativeGameplayNotExercisedByStressCase: true,
}, null, 2));
