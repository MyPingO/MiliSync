import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { compareNativeReexport } from '../scripts/verify-native-reexport.ts';
import { parseGil } from '../src/core/gil.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { syntheticGil } from './fixtures/gil-fixtures.ts';

function replaceRoot(bytes: Uint8Array, fieldNumber: number, encodedReplacement: Uint8Array): Uint8Array {
  const parsed = parseGil(bytes);
  return writeContainer(parsed.container, concatenateBytes(parsed.rootFields.map(field => field.fieldNumber === fieldNumber ? encodedReplacement : field.encoded)));
}

function registryEntry(kind: bigint, value: bigint): Uint8Array {
  return encodeBytesField(1, concatenateBytes([encodeUnsignedField(1, kind), encodeUnsignedField(3, value)]));
}

test('re-export report separates entity preservation from opaque-root merge blockers and omits private payloads', () => {
  const original = syntheticGil({
    entities: [{ name: 'Private scene object name' }],
    otherRoots: [encodeBytesField(29, encodeBytesField(4, new TextEncoder().encode('Private unknown payload')))],
  });
  const expected = replaceRoot(original, 6, encodeBytesField(6, concatenateBytes([registryEntry(3n, 1n), registryEntry(109n, 2n)])));
  const returned = replaceRoot(expected, 6, encodeBytesField(6, concatenateBytes([registryEntry(3n, 1n), registryEntry(109n, 3n), registryEntry(36n, 4n)])));
  const expectedCopy = expected.slice();
  const returnedCopy = returned.slice();
  const report = compareNativeReexport(expected, returned);
  assert.equal(report.preservationCheckPassed, true);
  assert.equal(report.entireFileByteIdentical, false);
  assert.equal(report.entityCollection.byteIdentical, true);
  assert.deepEqual(report.roots.changedRootFields, [6]);
  assert.equal(report.coreCompatibility.blockedAgainstExpected, true);
  assert.deepEqual(report.coreCompatibility.blockers, [{ code: 'opaque-root', rootFields: [6] }]);
  const registry = report.roots.inspectedSections.find(section => section.fieldNumber === 6)!;
  assert.equal(registry.inspectable, true);
  if (registry.inspectable) {
    assert.deepEqual(registry.byteIdenticalOrdinals, [0]);
    assert.deepEqual(registry.changedEntries.map(entry => entry.ordinal), [1, 2]);
    assert.equal(registry.kind3Entries?.[0]?.byteIdentical, true);
  }
  assert.doesNotMatch(JSON.stringify(report), /Private scene object name|Private unknown payload/);
  assert.deepEqual(expected, expectedCopy);
  assert.deepEqual(returned, returnedCopy);
});

test('repeated roots are compared at each ordinal instead of being collapsed by field number', () => {
  const firstOccurrence = encodeUnsignedField(100, 1n);
  const secondOccurrence = encodeUnsignedField(100, 2n);
  const expected = syntheticGil({ otherRoots: [firstOccurrence, secondOccurrence] });
  const returned = syntheticGil({ otherRoots: [secondOccurrence, firstOccurrence] });
  const report = compareNativeReexport(expected, returned);
  assert.deepEqual(report.roots.changedRootFields, [100]);
  assert.equal(report.roots.layoutUnchanged, true);
  assert.equal(report.roots.occurrences.filter(root => root.expected?.fieldNumber === 100 && !root.byteIdentical).length, 2);
  assert.equal(report.coreCompatibility.blockedAgainstExpected, true);
  assert.equal(report.entityCollection.byteIdentical, true);
});

test('changed transforms, deleted objects and reordered records fail entity preservation', () => {
  const firstEntity = { identity: 1077936130n, name: 'First synthetic entity' };
  const secondEntity = { identity: 1077936131n, name: 'Second synthetic entity' };
  const expected = syntheticGil({ entities: [firstEntity, secondEntity] });
  for (const returned of [
    syntheticGil({ entities: [{ ...firstEntity, position: { x: 7 } }, secondEntity] }),
    syntheticGil({ entities: [firstEntity] }),
    syntheticGil({ entities: [secondEntity, firstEntity] }),
  ]) {
    assert.equal(compareNativeReexport(expected, returned).preservationCheckPassed, false);
  }
  const reordered = compareNativeReexport(expected, syntheticGil({ entities: [secondEntity, firstEntity] }));
  assert.equal(reordered.entityCollection.allRecordsByteIdentical, true);
  assert.equal(reordered.entityCollection.identityOrderUnchanged, false);
  assert.equal(compareNativeReexport(syntheticGil({ entities: [] }), syntheticGil({ entities: [] })).preservationCheckPassed, false);
});

test('verification command writes a new report and refuses to overwrite an input file', () => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'milisync-reexport-test-'));
  try {
    const expectedPath = join(temporaryDirectory, 'expected.gil');
    const returnedPath = join(temporaryDirectory, 'returned.gil');
    const reportPath = join(temporaryDirectory, 'report.json');
    const bytes = syntheticGil();
    writeFileSync(expectedPath, bytes);
    writeFileSync(returnedPath, bytes);
    const command = ['scripts/verify-native-reexport.ts', '--expected', expectedPath, '--returned', returnedPath, '--output'];
    const successful = spawnSync(process.execPath, [...command, reportPath], { encoding: 'utf8' });
    assert.equal(successful.status, 0, successful.stderr);
    assert.equal(JSON.parse(readFileSync(reportPath, 'utf8')).preservationCheckPassed, true);
    const overwrite = spawnSync(process.execPath, [...command, expectedPath], { encoding: 'utf8' });
    assert.equal(overwrite.status, 1);
    assert.match(overwrite.stderr, /EEXIST/);
    assert.deepEqual(new Uint8Array(readFileSync(expectedPath)), bytes);
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

const nativeExpectedPath = process.env.MILISYNC_NATIVE_MERGE_INPUT;
const nativeReturnedPath = process.env.MILISYNC_NATIVE_MERGE_REEXPORT;

test('retained official-editor torch re-export reproduces the public metadata receipt', {
  skip: !nativeExpectedPath && !nativeReturnedPath ? 'Set both native re-export paths to verify the privately retained pair.' : false,
}, () => {
  assert.ok(nativeExpectedPath && nativeReturnedPath, 'Both MILISYNC_NATIVE_MERGE_INPUT and MILISYNC_NATIVE_MERGE_REEXPORT must be provided.');
  const expectedBytes = new Uint8Array(readFileSync(nativeExpectedPath));
  const returnedBytes = new Uint8Array(readFileSync(nativeReturnedPath));
  const receipt = JSON.parse(readFileSync(new URL('../validation/native-editor/torch-merge-reexport.json', import.meta.url), 'utf8'));
  const report = compareNativeReexport(expectedBytes, returnedBytes);
  assert.deepEqual(report, receipt.binaryComparison);
  assert.equal(report.preservationCheckPassed, true);
  assert.deepEqual(report.roots.changedRootFields, [1, 2, 6, 29, 40, 46]);
  assert.equal(report.roots.byteIdenticalCount, 39);
  assert.equal(report.entityCollection.records.length, 12);
  assert.equal(report.entityCollection.allRecordsByteIdentical, true);
  assert.equal(report.coreCompatibility.blockedAgainstExpected, true);
  for (const bytes of [expectedBytes, returnedBytes]) {
    const torch = parseGil(bytes).summary.entities.find(entity => entity.entityId === receipt.testedEntity.entityId);
    assert.ok(torch);
    assert.equal(torch.assetId, receipt.testedEntity.assetId);
    assert.deepEqual(torch.transform, receipt.testedEntity.transform);
  }
});
