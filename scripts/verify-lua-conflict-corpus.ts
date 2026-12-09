import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { mergeLuaSources, resolveLuaSourceChoices } from '../src/core/lua-source-merge.ts';
import type { LuaConflictSource, LuaSourceEdit } from '../src/core/lua-source-merge.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { inspectGameplayValues, sameGameplayEncoding, stripGameplayValueEdits } from '../src/core/gameplay-values.ts';
import type { GameplayValueEdit } from '../src/core/gameplay-values.ts';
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
function replaceScriptCollection(bytes: Uint8Array, encoded: Uint8Array): Uint8Array {
  const container = readContainer(bytes);
  const fields = parseWireMessage(container.payload);
  const original = collection(fields);
  return writeContainer(container, concatenateBytes(fields.map(field => field === original ? encoded : field.encoded)));
}
function replaceObservedGameplay(bytes: Uint8Array, edits: readonly GameplayValueEdit[]): Uint8Array {
  const sites = new Map(inspectGameplayValues(bytes).map(site => [site.identity, site]));
  const replacements = edits.flatMap(edit => {
    const site = sites.get(edit.original.identity);
    assert.ok(site && sameGameplayEncoding(site, edit.original), 'The constructed gameplay source context changed.');
    assert.equal(site.members.length, edit.edited.members.length);
    return site.members.map((member, ordinal) => ({ path: member.path, encoded: edit.edited.members[ordinal]!.encoded }));
  });
  function rewrite(payload: Uint8Array, prefix: readonly number[]): Uint8Array {
    const fields = parseWireMessage(payload);
    return concatenateBytes(fields.map((field, ordinal) => {
      const path = [...prefix, ordinal];
      const matching = replacements.filter(replacement => path.every((part, index) => replacement.path[index] === part));
      if (!matching.length) return field.encoded;
      const exactMatch = matching.find(replacement => replacement.path.length === path.length);
      if (exactMatch) {
        assert.equal(matching.length, 1, 'Constructed gameplay replacements overlap.');
        return exactMatch.encoded;
      }
      assert.equal(field.wireType, 2);
      return replaceLengthDelimitedPayload(field, rewrite(field.value, path));
    }));
  }
  const container = readContainer(bytes);
  return writeContainer(container, rewrite(container.payload, []));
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
assert.equal(resultBytes.byteLength, 21_833_814);
assert.equal(fingerprint(resultBytes), '3cc7cd0380b1547bfd2b9a2b8edba1451ea741d158902cad714b7a1669df8f7b');
const resultRoots = parseWireMessage(readContainer(resultBytes).payload);
assert.equal(resultRoots.length, roots.length);
for (const [ordinal, field] of roots.entries()) exact(resultRoots[ordinal]!.encoded, field === scriptRoot ? expectedRoot : field.encoded);

const baselineBytes = files.get('Conquest_Baseline.gil')!;
const correctedBytes = files.get('Conquest_Gameplay_Scalar_Corrected.gil')!;
const nativeValues = stripGameplayValueEdits(baselineBytes, baselineBytes, correctedBytes);
assert.equal(nativeValues.edits.length, 3);
exact(nativeValues.stripped, files.get('Conquest_Control_Assisted_Merged.gil')!);
const localEdited = replaceObservedGameplay(replaceScriptCollection(files.get('Edited_A.gil')!, local.root),
  nativeValues.edits.filter(edit => edit.original.kind === 'node-input'));
const incomingEdited = replaceObservedGameplay(replaceScriptCollection(files.get('Edited_B.gil')!, incoming.root),
  nativeValues.edits.filter(edit => edit.original.kind !== 'node-input'));
const controlledInputs = {
  baseline: baselineBytes, localControl: files.get('Control_A.gil')!, incomingControl: files.get('Control_B.gil')!,
  localEdited, incomingEdited, confirmedUntouchedControls: true,
};
const controlledPlan = planControlledProjectMerge(controlledInputs);
assert.equal(controlledPlan.status, 'conflicts', 'The constructed desktop merge must require complete Lua decisions.');
assert.equal(controlledPlan.luaSourceConflicts?.length, eligible.length);
assert.equal(controlledPlan.luaSourceEdits?.length, eligible.length);
assert.equal(controlledPlan.gameplayValueEdits?.length, nativeValues.edits.length);
assert.equal(controlledPlan.changes.length, 1);
assert.throws(() => resolveControlledProjectMerge(controlledPlan, {}), /Resolve every Lua source/);
const baselineScriptRoot = collection(baselineRoots);
const baselineRecords = parseWireMessage(baselineScriptRoot.value);
assert.equal(baselineRecords.length, records.length);
function expectedControlledOutput(selections: Readonly<Record<string, LuaConflictSource>>): Uint8Array {
  const expectedRecords = records.map((record, ordinal) => {
    const script = eligible.find(candidate => candidate.ordinal === ordinal);
    if (!script) {
      exact(record.encoded, baselineRecords[ordinal]!.encoded);
      return record.encoded;
    }
    const source = selections['lua-conflict:' + script.identity];
    assert.ok(source, 'Every constructed script needs an expected source.');
    return source === 'local' ? local.replacements.get(ordinal)!
      : source === 'incoming' ? incoming.replacements.get(ordinal)! : baselineRecords[ordinal]!.encoded;
  });
  return replaceScriptCollection(correctedBytes, replaceLengthDelimitedPayload(baselineScriptRoot, concatenateBytes(expectedRecords)));
}
const controlledExpected = expectedControlledOutput(choices);
assert.equal(controlledExpected.byteLength, 21_833_788);
assert.equal(fingerprint(controlledExpected), 'e0fe21259ff56e9ae137978b154a3a8f63edbc8b1337eb7535d9dc2339d13278');
const controlledOutput = resolveControlledProjectMerge(controlledPlan, choices);
exact(controlledOutput, controlledExpected);
const reversedControlledPlan = planControlledProjectMerge({ ...controlledInputs,
  localControl: controlledInputs.incomingControl, incomingControl: controlledInputs.localControl,
  localEdited: controlledInputs.incomingEdited, incomingEdited: controlledInputs.localEdited });
assert.equal(reversedControlledPlan.status, 'conflicts');
exact(resolveControlledProjectMerge(reversedControlledPlan, reverseChoices), controlledExpected);
for (const source of ['base', 'local', 'incoming'] as const) {
  const selections = Object.fromEntries(eligible.map(script => ['lua-conflict:' + script.identity, source]));
  exact(resolveControlledProjectMerge(controlledPlan, selections), expectedControlledOutput(selections));
}
const controlledRoots = parseWireMessage(readContainer(controlledOutput).payload);
assert.equal(controlledRoots.length, roots.length);
for (const [ordinal, field] of roots.entries()) {
  if (field.fieldNumber !== 50) exact(controlledRoots[ordinal]!.encoded, field.encoded);
}

const automaticPrefix = encoder.encode('-- constructed independent beginning edit\n');
const automaticSuffix = encoder.encode('-- constructed independent ending edit\n');
function automaticallyEditedRoot(original: WireField, prefix: Uint8Array, suffix: Uint8Array) {
  const originalRecords = parseWireMessage(original.value);
  assert.equal(originalRecords.length, records.length);
  const sources = new Map<number, Uint8Array>();
  const replacements = new Map(eligible.map(script => {
    const record = originalRecords[script.ordinal]!;
    const fields = parseWireMessage(record.value);
    const source = fields.find(field => field.fieldNumber === 5)!;
    const combinedSource = concatenateBytes([prefix, source.value, suffix]);
    sources.set(script.ordinal, combinedSource);
    return [script.ordinal, replaceLengthDelimitedPayload(record, concatenateBytes(fields.map(field => field === source
      ? replaceLengthDelimitedPayload(field, combinedSource) : field.encoded)))] as const;
  }));
  const root = replaceLengthDelimitedPayload(original,
    concatenateBytes(originalRecords.map((record, ordinal) => replacements.get(ordinal) ?? record.encoded)));
  return { root, sources };
}
const emptyAddition = new Uint8Array();
const automaticLocal = automaticallyEditedRoot(scriptRoot, automaticPrefix, emptyAddition);
const automaticIncoming = automaticallyEditedRoot(scriptRoot, emptyAddition, automaticSuffix);
const automaticExpected = automaticallyEditedRoot(scriptRoot, automaticPrefix, automaticSuffix);
const automaticPlan = mergeLuaSources(roots, parseWireMessage(automaticLocal.root), parseWireMessage(automaticIncoming.root), true)!;
assert.equal(automaticPlan.conflicts.length, 0, 'Separated constructed edits should not require complete-source choices.');
assert.equal(automaticPlan.edits.length, eligible.length);
assert.equal(automaticPlan.edits.filter(edit => edit.combinedSource).length, eligible.length);
const automaticResult = resolveLuaSourceChoices(automaticPlan, {}).mergedRoot;
exact(automaticResult, automaticExpected.root);
for (const script of eligible) {
  const edit: LuaSourceEdit = automaticPlan.edits.find(candidate => candidate.identity === script.identity.toString())!;
  assert.equal(edit.source, 'both');
  assert.ok(edit.combinedSource, 'Every constructed automatic result needs complete source review data.');
  exact(encoder.encode(edit.combinedSource.text), automaticExpected.sources.get(script.ordinal)!);
  assert.equal(edit.combinedSource.bytes, automaticExpected.sources.get(script.ordinal)!.byteLength);
  assert.equal(edit.combinedSource.localChangeCount, 1);
  assert.equal(edit.combinedSource.incomingChangeCount, 1);
}
const automaticReverse = mergeLuaSources(roots, parseWireMessage(automaticIncoming.root), parseWireMessage(automaticLocal.root), true)!;
assert.equal(automaticReverse.conflicts.length, 0);
exact(resolveLuaSourceChoices(automaticReverse, {}).mergedRoot, automaticExpected.root);
const automaticBytes = replaceScriptCollection(correctedBytes, automaticResult);
const automaticExpectedBytes = replaceScriptCollection(correctedBytes, automaticExpected.root);
exact(automaticBytes, automaticExpectedBytes);
assert.equal(automaticBytes.byteLength, 21_834_519);
assert.equal(fingerprint(automaticBytes), 'cd1fff42e6c024cc9b50f9d109a39e9a64cdfa143bc486ebdf566efa806e0563');
const automaticRoots = parseWireMessage(readContainer(automaticBytes).payload);
assert.equal(automaticRoots.length, roots.length);
for (const [ordinal, field] of roots.entries()) {
  exact(automaticRoots[ordinal]!.encoded, field === scriptRoot ? automaticExpected.root : field.encoded);
}

const automaticControlledIncoming = automaticallyEditedRoot(baselineScriptRoot, emptyAddition, automaticSuffix);
const automaticControlledInputs = {
  ...controlledInputs,
  localEdited: replaceObservedGameplay(replaceScriptCollection(files.get('Edited_A.gil')!, automaticLocal.root),
    nativeValues.edits.filter(edit => edit.original.kind === 'node-input')),
  incomingEdited: replaceObservedGameplay(replaceScriptCollection(files.get('Edited_B.gil')!, automaticControlledIncoming.root),
    nativeValues.edits.filter(edit => edit.original.kind !== 'node-input')),
};
const automaticControlledPlan = planControlledProjectMerge(automaticControlledInputs);
assert.equal(automaticControlledPlan.status, 'ready', 'Separated constructed edits should be ready for source review.');
assert.equal(automaticControlledPlan.luaSourceConflicts?.length ?? 0, 0);
assert.equal(automaticControlledPlan.luaSourceEdits?.filter(edit => edit.combinedSource).length, eligible.length);
assert.equal(automaticControlledPlan.gameplayValueEdits?.length, nativeValues.edits.length);
assert.equal(automaticControlledPlan.changes.length, 1);
for (const script of eligible) {
  const edit: LuaSourceEdit = automaticControlledPlan.luaSourceEdits!.find(candidate => candidate.identity === script.identity.toString())!;
  assert.equal(edit.source, 'both');
  assert.ok(edit.combinedSource);
  exact(encoder.encode(edit.combinedSource.text), automaticExpected.sources.get(script.ordinal)!);
  assert.equal(edit.combinedSource.bytes, automaticExpected.sources.get(script.ordinal)!.byteLength);
}
const automaticControlledBytes = resolveControlledProjectMerge(automaticControlledPlan, {});
exact(automaticControlledBytes, automaticExpectedBytes);
const automaticReversedControlledPlan = planControlledProjectMerge({ ...automaticControlledInputs,
  localControl: automaticControlledInputs.incomingControl, incomingControl: automaticControlledInputs.localControl,
  localEdited: automaticControlledInputs.incomingEdited, incomingEdited: automaticControlledInputs.localEdited });
assert.equal(automaticReversedControlledPlan.status, 'ready');
exact(resolveControlledProjectMerge(automaticReversedControlledPlan, {}), automaticExpectedBytes);
const automaticControlledRoots = parseWireMessage(readContainer(automaticControlledBytes).payload);
assert.equal(automaticControlledRoots.length, roots.length);
for (const [ordinal, field] of roots.entries()) {
  if (field.fieldNumber !== 50) exact(automaticControlledRoots[ordinal]!.encoded, field.encoded);
}
for (const name of Object.keys(originals)) load(name as keyof typeof originals);
console.log(JSON.stringify({ status: 'passed', inputFingerprintsVerified: files.size, inputsUnchanged: true,
  inspectedScripts: records.filter(record => record.fieldNumber === 1).length, eligibleSimpleScripts: eligible.length,
  constructedConflicts: selected.conflicts.length, largestEligibleSourceBytes: Math.max(...eligible.map(script => script.source.value.byteLength)),
  bothContributorOrdersExact: true, completeSourceChoicesVerified: 3, mixedPerScriptChoicesExact: true,
  allUnrelatedRootFieldsExact: true, priorAcceptedSceneLuaGameplayBytesPreservedOutsideSelectedScripts: true,
  constructedOutputBytes: resultBytes.length, constructedOutputSha256: fingerprint(resultBytes),
  fullControlledPlannerExercised: true, controlledPlannerBothContributorOrdersExact: true,
  controlledPlannerCompleteSourceChoicesVerified: 3, controlledPlannerMixedPerScriptChoicesExact: true,
  controlledPlannerUnresolvedSourcesRefuseExport: true, retainedNativeGameplayEdits: nativeValues.edits.length,
  retainedExistingObjectEdits: controlledPlan.changes.length,
  controlledOutputBytes: controlledOutput.byteLength, controlledOutputSha256: fingerprint(controlledOutput),
  automaticallyCombinedScripts: automaticPlan.edits.length, automaticallyCombinedSourcesReviewedExactly: true,
  automaticBothContributorOrdersExact: true, automaticFullControlledPlannerExercised: true,
  automaticControlledBothContributorOrdersExact: true, automaticUnrelatedRootFieldsExact: true,
  automaticPriorAcceptedSceneLuaGameplayBytesPreserved: true,
  automaticOutputBytes: automaticBytes.byteLength, automaticOutputSha256: fingerprint(automaticBytes),
  automaticControlledOutputBytes: automaticControlledBytes.byteLength,
  automaticControlledOutputSha256: fingerprint(automaticControlledBytes),
  nativeImportOrGameplayValidated: false, generatedGilFilesWritten: 0 }, null, 2));
