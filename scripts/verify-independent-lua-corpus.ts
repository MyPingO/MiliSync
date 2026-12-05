import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGil } from '../src/core/gil.ts';
import type { ParsedGil } from '../src/core/gil.ts';
import { planProjectMerge, resolveProjectMerge } from '../src/core/project-merge.ts';
import { mergeLuaSources } from '../src/core/lua-source-merge.ts';
import { auditNativeDescriptorChanges } from '../src/core/native-descriptor-audit.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const [baselinePath, candidatePath, nativeReturnPath] = process.argv.slice(2);
assert.ok(baselinePath && candidatePath && nativeReturnPath,
  'Usage: node scripts/verify-independent-lua-corpus.ts <baseline.gil> <merged-candidate.gil> <native-return.gil>');

function load(path: string): ParsedGil {
  return parseGil(new Uint8Array(readFileSync(path)));
}

function scriptRoot(project: ParsedGil): WireField {
  const roots = project.rootFields.filter(field => field.fieldNumber === 50);
  assert.equal(roots.length, 1);
  return roots[0]!;
}

function replaceRoot(project: ParsedGil, replacement: Uint8Array): Uint8Array {
  const original = scriptRoot(project);
  return writeContainer(project.container, concatenateBytes(project.rootFields.map(field =>
    field === original ? replacement : field.encoded)));
}

const baseline = load(baselinePath);
const candidate = load(candidatePath);
const nativeReturn = load(nativeReturnPath);
const originalScripts = scriptRoot(baseline);
const candidateScripts = scriptRoot(candidate);
const originalRecords = parseWireMessage(originalScripts.value);
const candidateRecords = parseWireMessage(candidateScripts.value);
assert.equal(originalRecords.length, candidateRecords.length);
const changedOrdinals = originalRecords.flatMap((record, ordinal) =>
  bytesEqual(record.encoded, candidateRecords[ordinal]!.encoded) ? [] : [ordinal]);
assert.equal(changedOrdinals.length, 1);
const anotherOrdinal = originalRecords.findIndex((record, ordinal) => record.fieldNumber === 1
  && ordinal !== changedOrdinals[0] && parseWireMessage(record.value).length === 4);
assert.ok(anotherOrdinal >= 0);

const anotherRecord = originalRecords[anotherOrdinal]!;
const fields = parseWireMessage(anotherRecord.value);
const sourceFields = fields.filter(field => field.fieldNumber === 5 && field.wireType === 2);
assert.equal(sourceFields.length, 1);
const source = sourceFields[0]!;
const comment = new TextEncoder().encode('\n-- Independent collaboration validation\n');
const updatedSource = replaceLengthDelimitedPayload(source, concatenateBytes([source.value, comment]));
const updatedRecord = replaceLengthDelimitedPayload(anotherRecord, concatenateBytes(fields.map(field =>
  field === source ? updatedSource : field.encoded)));

function withSecondEdit(root: WireField, records: readonly WireField[]): Uint8Array {
  return replaceLengthDelimitedPayload(root, concatenateBytes(records.map((record, ordinal) =>
    ordinal === anotherOrdinal ? updatedRecord : record.encoded)));
}

const incoming = replaceRoot(baseline, withSecondEdit(originalScripts, originalRecords));
const expected = replaceRoot(candidate, withSecondEdit(candidateScripts, candidateRecords));
const scriptMerge = mergeLuaSources(baseline.rootFields, candidate.rootFields, parseGil(incoming).rootFields);
assert.equal(scriptMerge?.edits.length, 2);
assert.ok(bytesEqual(scriptMerge.mergedRoot, scriptRoot(parseGil(expected)).encoded));

const plan = planProjectMerge(baseline.bytes, candidate.bytes, incoming);
assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
assert.equal(plan.luaSourceEdits?.length, 2);
assert.ok(plan.changes.length > 0, 'The existing scene transform must be retained.');
assert.ok(bytesEqual(resolveProjectMerge(plan, {}), expected), 'The full output must match the independently constructed expected file.');
const reverse = planProjectMerge(baseline.bytes, incoming, candidate.bytes);
assert.equal(reverse.status, 'ready', JSON.stringify(reverse.blockers));
assert.ok(bytesEqual(resolveProjectMerge(reverse, {}), expected));
const audit = auditNativeDescriptorChanges(candidate.rootFields, nativeReturn.rootFields);
assert.equal(audit.matchedValueChanges, 409);
assert.deepEqual(audit.roots.map(root => [root.rootField, root.matchedValueChanges, root.descriptorOnlyReconstruction]),
  [[4, 5, true], [5, 141, true], [10, 263, true]]);
assert.equal(audit.referenceClosureVerified, false);
console.log(JSON.stringify({
  result: 'passed', independentSources: plan.luaSourceEdits.length, sceneChanges: plan.changes.length,
  outputByteIdenticalToExpected: true, reversedBranchesByteIdentical: true, nativeDescriptorAudit: audit,
}, null, 2));
