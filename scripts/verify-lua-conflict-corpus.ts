import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { mergeLuaSources, resolveLuaSourceChoices } from '../src/core/lua-source-merge.ts';
import type { LuaConflictSource } from '../src/core/lua-source-merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-lua-conflict-corpus.ts <directory-containing-the-Conquest-files>');
const originals = {
  'Conquest_Baseline.gil': [21833440, '045c286a73fa8fb2f117d901b6f941d6edafe398031fb14973d945356fd48b6c'],
  'Control_A.gil': [21833395, '8bf48f497d4a2575aad2854256105053edcf8bc76eff8883e4ded3476a466a73'],
  'Edited_A.gil': [21833395, '6ab90bc1b097727ffc21d3e9bafd584d1d2d39ce405f8377714b6c47725e370f'],
  'Control_B.gil': [21833395, 'a75958911ee1f8e550f0dad2f15a744affcdf05451ee647264ee824eb5f9024d'],
  'Edited_B.gil': [21833421, '675bb94e5522eafd873a02f18269e51416d1b2b07721ce5bb6314c1629f4f278'],
  'Conquest_Control_Assisted_Merged.gil': [21833466, '8ec2037810135edc64a509a839f889b92384489fe8bd542456953074dea20a7d'],
  'Conquest_Gameplay_Scalar_Corrected.gil': [21833466, '51a22032ef5a8a03e6f057caaab070aa98e71115defb6b54f2354cef58768bfe'],
  'Conquest_Gameplay_Scalar_Corrected Re-Export.gil': [21833466, '47ea9297434bcf25640bf345cd22e9830bd6f95d4dba8a86eb6327d091931536'],
} as const;
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function load(name: keyof typeof originals) {
  const path = join(directory!, name);
  assert.equal(statSync(path).size, originals[name][0], 'Original length changed: ' + name);
  const bytes = new Uint8Array(readFileSync(path));
  assert.equal(fingerprint(bytes), originals[name][1], 'Original fingerprint changed: ' + name);
  return bytes;
}
function exact(actual: Uint8Array, expected: Uint8Array) {
  assert.ok(bytesEqual(actual, expected), 'Selected source bytes differ from the independently constructed expectation.');
}
function collection(roots: readonly WireField[]) {
  const matches = roots.filter(field => field.fieldNumber === 50 && field.wireType === 2);
  assert.equal(matches.length, 1);
  return matches[0]!;
}
const files = new Map(Object.keys(originals).map(name => [name, load(name as keyof typeof originals)]));
const baseline = readContainer(files.get('Conquest_Baseline.gil')!);
const baselineRoots = parseWireMessage(baseline.payload);
const controlA = parseWireMessage(readContainer(files.get('Control_A.gil')!).payload);
const controlB = parseWireMessage(readContainer(files.get('Control_B.gil')!).payload);
exact(collection(controlA).encoded, collection(baselineRoots).encoded);
exact(collection(controlB).encoded, collection(baselineRoots).encoded);
const prior = readContainer(files.get('Conquest_Gameplay_Scalar_Corrected.gil')!);
const roots = parseWireMessage(prior.payload);
const scriptRoot = collection(roots);
const records = parseWireMessage(scriptRoot.value);
const eligible = records.flatMap((record, ordinal) => {
  if (record.fieldNumber !== 1 || record.wireType !== 2) return [];
  const fields = parseWireMessage(record.value);
  if (fields.length !== 4 || !fields.every(field => [1, 2, 3, 5].includes(field.fieldNumber))) return [];
  const identity = readUnsignedValue(fields.find(field => field.fieldNumber === 1)!);
  const source = fields.find(field => field.fieldNumber === 5)!;
  return [{ ordinal, identity, record, fields, source }];
});
assert.equal(eligible.length, 13);
const encoder = new TextEncoder();
function branch(suffix: string) {
  const replacements = new Map(eligible.map(script => [script.ordinal, replaceLengthDelimitedPayload(script.record,
    concatenateBytes(script.fields.map(field => field === script.source
      ? replaceLengthDelimitedPayload(field, concatenateBytes([field.value, encoder.encode(suffix)])) : field.encoded)))]));
  const root = replaceLengthDelimitedPayload(scriptRoot, concatenateBytes(records.map((field, ordinal) => replacements.get(ordinal) ?? field.encoded)));
  return { root, replacements };
}
const local = branch('\n-- constructed collaboration test: local\n');
const incoming = branch('\n-- constructed collaboration test: incoming\n');
const choices = Object.fromEntries(eligible.map((script, ordinal) => ['lua-conflict:' + script.identity,
  (['base', 'local', 'incoming'] as const)[ordinal % 3]!])) as Record<string, LuaConflictSource>;
const expectedRoot = replaceLengthDelimitedPayload(scriptRoot, concatenateBytes(records.map((record, ordinal) => {
  const script = eligible.find(candidate => candidate.ordinal === ordinal);
  const source = script && choices['lua-conflict:' + script.identity];
  return source === 'local' ? local.replacements.get(ordinal)! : source === 'incoming' ? incoming.replacements.get(ordinal)! : record.encoded;
})));
const selected = mergeLuaSources(roots, parseWireMessage(local.root), parseWireMessage(incoming.root), true)!;
assert.equal(selected.conflicts.length, eligible.length);
assert.throws(() => resolveLuaSourceChoices(selected, {}), /Resolve every Lua source/);
const result = resolveLuaSourceChoices(selected, choices);
assert.equal(Object.keys(result.ordinary).length, 0);
exact(result.mergedRoot, expectedRoot);
const reverse = mergeLuaSources(roots, parseWireMessage(incoming.root), parseWireMessage(local.root), true)!;
const reverseChoices = Object.fromEntries(Object.entries(choices).map(([identity, source]) => [identity, source === 'local' ? 'incoming' : source === 'incoming' ? 'local' : 'base'])) as Record<string, LuaConflictSource>;
exact(resolveLuaSourceChoices(reverse, reverseChoices).mergedRoot, expectedRoot);
for (const [source, expected] of [['base', scriptRoot.encoded], ['local', local.root], ['incoming', incoming.root]] as const) {
  exact(resolveLuaSourceChoices(selected, Object.fromEntries(eligible.map(script => ['lua-conflict:' + script.identity, source]))).mergedRoot, expected);
}
const resultBytes = writeContainer(prior, concatenateBytes(roots.map(field => field === scriptRoot ? result.mergedRoot : field.encoded)));
const resultRoots = parseWireMessage(readContainer(resultBytes).payload);
assert.equal(resultRoots.length, roots.length);
for (const [ordinal, field] of roots.entries()) exact(resultRoots[ordinal]!.encoded, field === scriptRoot ? expectedRoot : field.encoded);
for (const name of Object.keys(originals)) load(name as keyof typeof originals);
console.log(JSON.stringify({ status: 'passed', inputFingerprintsVerified: files.size, inputsUnchanged: true,
  inspectedScripts: records.filter(record => record.fieldNumber === 1).length, eligibleSimpleScripts: eligible.length,
  constructedConflicts: selected.conflicts.length, largestEligibleSourceBytes: Math.max(...eligible.map(script => script.source.value.byteLength)),
  bothContributorOrdersExact: true, completeSourceChoicesVerified: 3, mixedPerScriptChoicesExact: true,
  allUnrelatedRootFieldsExact: true, priorAcceptedSceneLuaGameplayBytesPreservedOutsideSelectedScripts: true,
  constructedOutputBytes: resultBytes.length, constructedOutputSha256: fingerprint(resultBytes),
  fullControlledPlannerExercised: false, nativeImportOrGameplayValidated: false, generatedGilFilesWritten: 0 }, null, 2));
