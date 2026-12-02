import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { linkSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareDecorationReexport } from '../scripts/verify-decoration-reexport.ts';
import { maximumGilBytes } from '../src/core/gil.ts';
import { compareGil } from '../src/core/merge.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

const firstDecoration = 1073741825n;
const secondDecoration = 1073741826n;
const parentIdentity = 1077936130n;
const privateMarker = 'Private fixture name and payload';

interface DecorationOptions {
  identity: bigint;
  fieldNumber: 1 | 2;
  position?: number;
  parent?: bigint;
  extras?: Uint8Array[];
  vectorExtras?: Uint8Array[];
  missingScale?: boolean;
}

function decorationRecord(options: DecorationOptions): Uint8Array {
  const vector = (value: number, extras: Uint8Array[] = []) => concatenateBytes([encodeFloat32Field(1, value), ...extras]);
  const transform = concatenateBytes([
    encodeBytesField(1, vector(options.position ?? 1, options.vectorExtras)),
    encodeBytesField(2, vector(0)),
    ...(options.missingScale ? [] : [encodeBytesField(3, concatenateBytes([
      encodeFloat32Field(1, 1), encodeFloat32Field(2, 1), encodeFloat32Field(3, 1),
    ]))]),
    encodeUnsignedField(501, 4294967295n),
  ]);
  return encodeBytesField(options.fieldNumber, concatenateBytes([
    encodeUnsignedField(1, options.identity), encodeUnsignedField(2, 20001219n),
    encodeBytesField(4, concatenateBytes([encodeUnsignedField(1, 1n),
      encodeBytesField(11, encodeBytesField(1, new TextEncoder().encode(privateMarker)))])),
    encodeBytesField(4, concatenateBytes([encodeUnsignedField(1, 40n),
      encodeBytesField(50, encodeUnsignedField(502, options.parent ?? parentIdentity))])),
    encodeBytesField(5, concatenateBytes([encodeUnsignedField(1, 1n), encodeBytesField(11, transform)])),
    ...(options.fieldNumber === 1
      ? [encodeUnsignedField(3, 1n), encodeBytesField(11, new Uint8Array())]
      : [encodeBytesField(12, new Uint8Array())]),
    ...(options.extras ?? []),
  ]));
}

const ordinaryRecords: DecorationOptions[] = [
  { identity: firstDecoration, fieldNumber: 1 },
  { identity: secondDecoration, fieldNumber: 2 },
];

function save(records: DecorationOptions[] = ordinaryRecords, opaqueText = privateMarker): Uint8Array {
  const entity = encodeBytesField(1, concatenateBytes([
    encodeUnsignedField(1, parentIdentity),
    encodeBytesField(5, concatenateBytes([encodeUnsignedField(1, 40n), encodeBytesField(50,
      concatenateBytes(records.map(record => encodeUnsignedField(501, record.identity))))])),
  ]));
  return syntheticContainer(concatenateBytes([
    encodeBytesField(5, entity), encodeBytesField(27, concatenateBytes(records.map(decorationRecord))),
    encodeBytesField(100, new TextEncoder().encode(opaqueText)), encodeUnsignedField(100, 9n),
  ]));
}

function rewriteRoot(bytes: Uint8Array, fieldNumber: number, replacement: Uint8Array): Uint8Array {
  const container = readContainer(bytes);
  return writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(field =>
    field.fieldNumber === fieldNumber ? replacement : field.encoded)));
}

test('independent decoration report preserves both record kinds and emits no identities or private payloads', () => {
  const bytes = save();
  const owned = bytes.slice();
  const padded = new Uint8Array(bytes.length + 9);
  padded.set(bytes, 4);
  const report = compareDecorationReexport(padded.subarray(4, 4 + bytes.length), bytes);
  assert.equal(report.preservationCheckPassed, true);
  assert.equal(report.entireFileByteIdentical, true);
  assert.equal(report.decorationCollection.expectedDefinitions, 1);
  assert.equal(report.decorationCollection.expectedInstances, 1);
  assert.equal(report.decorationCollection.matchedIdentityCount, 2);
  assert.equal(report.decorationCollection.allRecordsByteIdentical, true);
  assert.equal(report.transforms.completeMatchedPairs, 2);
  assert.equal(report.transforms.allCompleteVectorsByteIdentical, true);
  assert.equal(report.ownership.byteIdenticalPresentPairs, 2);
  assert.equal(report.ownership.allFieldsByteIdentical, true);
  assert.equal(report.entityCollection.byteIdentical, true);
  assert.equal(report.nativeAcceptance.status, 'pending-owner-confirmation');
  assert.deepEqual(report.mergeAuthorization, { granted: false, rootRewritesWhitelisted: false });
  const serialized = JSON.stringify(report);
  for (const forbidden of [privateMarker, firstDecoration.toString(), secondDecoration.toString(), parentIdentity.toString()]) {
    assert.equal(serialized.includes(forbidden), false);
  }
  assert.deepEqual(bytes, owned);
});

test('unknown root rewrites are described per occurrence without granting merge permission', () => {
  const expected = save();
  const returned = save(ordinaryRecords, 'Different opaque native-editor bytes with a different length');
  const report = compareDecorationReexport(expected, returned);
  assert.equal(report.preservationCheckPassed, true);
  assert.equal(report.entireFileByteIdentical, false);
  assert.equal(report.container.nonLengthHeaderUnchanged, true);
  assert.deepEqual(report.container.changedHeaderWordOffsets, [0, 16]);
  assert.deepEqual(report.roots.changedRootFields, [100]);
  assert.deepEqual(report.roots.changedOccurrences.map(change => change.ordinal), [2]);
  assert.equal(report.roots.byteIdenticalCount, 3);
  assert.equal(report.mergeAuthorization.rootRewritesWhitelisted, false);
  assert.ok(compareGil(expected, returned).blockers.some(blocker => blocker.code === 'opaque-root'));
  const container = readContainer(expected);
  const roots = parseWireMessage(container.payload);
  const swappedOccurrences = writeContainer(container, concatenateBytes([roots[0]!.encoded, roots[1]!.encoded, roots[3]!.encoded, roots[2]!.encoded]));
  const swapped = compareDecorationReexport(expected, swappedOccurrences);
  assert.equal(swapped.roots.changedOccurrences.length, 2);
  assert.equal(swapped.roots.layoutUnchanged, false);
  assert.equal(swapped.preservationCheckPassed, false);
});

test('a changed raw vector fails preservation while unaffected vectors and ownership remain explicit', () => {
  const expected = save();
  const returned = save([ordinaryRecords[0]!, { ...ordinaryRecords[1]!, position: 7 }]);
  const report = compareDecorationReexport(expected, returned);
  assert.equal(report.preservationCheckPassed, false);
  assert.equal(report.decorationCollection.byteIdenticalRecordCount, 1);
  assert.deepEqual(report.decorationCollection.changedExpectedRecords.ordinals, [1]);
  assert.equal(report.transforms.vectors.position.changedPairs, 1);
  assert.equal(report.transforms.vectors.rotation.byteIdenticalPairs, 2);
  assert.equal(report.transforms.vectors.scale.byteIdenticalPairs, 2);
  assert.equal(report.ownership.allFieldsByteIdentical, true);
  assert.equal(report.entityCollection.byteIdentical, true);
  const differentEncoding = save([ordinaryRecords[0]!, { ...ordinaryRecords[1]!, vectorExtras: [encodeFloat32Field(2, 0)] }]);
  const encoded = compareDecorationReexport(expected, differentEncoding);
  assert.equal(encoded.transforms.vectors.position.changedPairs, 1);
  assert.equal(encoded.preservationCheckPassed, false);
});

test('record and ownership rewrites are distinguished from exact transform preservation', () => {
  const expected = save();
  const recordRewrite = save([ordinaryRecords[0]!, { ...ordinaryRecords[1]!, extras: [encodeUnsignedField(99, 123n)] }]);
  const rewritten = compareDecorationReexport(expected, recordRewrite);
  assert.equal(rewritten.preservationCheckPassed, false);
  assert.equal(rewritten.transforms.allCompleteVectorsByteIdentical, true);
  assert.equal(rewritten.ownership.allFieldsByteIdentical, true);
  const ownershipRewrite = save([ordinaryRecords[0]!, { ...ordinaryRecords[1]!, parent: parentIdentity + 1n }]);
  const reparented = compareDecorationReexport(expected, ownershipRewrite);
  assert.equal(reparented.preservationCheckPassed, false);
  assert.equal(reparented.transforms.allCompleteVectorsByteIdentical, true);
  assert.equal(reparented.ownership.changedPresentPairs, 1);
});

test('prefab owner collection changes cannot pass while child ownership bytes remain equal', () => {
  const container = readContainer(save());
  const prefab = (member: bigint) => encodeBytesField(4, encodeBytesField(1, concatenateBytes([
    encodeUnsignedField(1, parentIdentity), encodeUnsignedField(2, 20001219n),
    encodeBytesField(6, concatenateBytes([encodeUnsignedField(1, 40n),
      encodeBytesField(50, encodeUnsignedField(501, member))])),
  ])));
  const expected = writeContainer(container, concatenateBytes([container.payload, prefab(firstDecoration)]));
  const returned = rewriteRoot(expected, 4, prefab(secondDecoration));
  const report = compareDecorationReexport(expected, returned);
  assert.equal(report.decorationCollection.byteIdentical, true);
  assert.equal(report.ownership.allFieldsByteIdentical, true);
  assert.equal(report.entityCollection.byteIdentical, true);
  assert.equal(report.prefabCollection.unchanged, false);
  assert.equal(report.preservationCheckPassed, false);
  assert.deepEqual(report.roots.changedRootFields, [4]);
  assert.equal(compareDecorationReexport(expected, expected).prefabCollection.unchanged, true);
  assert.equal(compareDecorationReexport(save(), save()).prefabCollection.absentOnBoth, true);
  const duplicated = writeContainer(container, concatenateBytes([container.payload, prefab(firstDecoration), prefab(firstDecoration)]));
  assert.equal(compareDecorationReexport(duplicated, duplicated).preservationCheckPassed, false);
});

test('record additions deletions reordering and shared-namespace duplicates cannot pass', () => {
  const expected = save();
  const added = compareDecorationReexport(expected, save([...ordinaryRecords, { identity: secondDecoration + 1n, fieldNumber: 2 }]));
  assert.equal(added.preservationCheckPassed, false);
  assert.equal(added.decorationCollection.addedIdentityCount, 1);
  const deleted = compareDecorationReexport(expected, save([ordinaryRecords[0]!]));
  assert.equal(deleted.preservationCheckPassed, false);
  assert.equal(deleted.decorationCollection.missingIdentityCount, 1);
  const reordered = compareDecorationReexport(expected, save([...ordinaryRecords].reverse()));
  assert.equal(reordered.preservationCheckPassed, false);
  assert.equal(reordered.decorationCollection.allRecordsByteIdentical, true);
  assert.equal(reordered.decorationCollection.identityOrderUnchanged, false);
  assert.equal(reordered.decorationCollection.reorderedRecordCount, 2);
  const duplicateBytes = save([...ordinaryRecords, { identity: firstDecoration, fieldNumber: 2 }]);
  const duplicated = compareDecorationReexport(expected, duplicateBytes);
  assert.equal(duplicated.preservationCheckPassed, false);
  assert.equal(duplicated.decorationCollection.returnedDuplicateIdentities, 1);
  assert.equal(duplicated.decorationCollection.ambiguousIdentityCount, 1);
  assert.equal(compareDecorationReexport(duplicateBytes, duplicateBytes).preservationCheckPassed, false);
});

test('empty invalid and duplicate collections and changed entity bytes cannot certify preservation', () => {
  const expected = save();
  assert.equal(compareDecorationReexport(save([]), save([])).preservationCheckPassed, false);
  const invalidIdentity = save([{ ...ordinaryRecords[0]!, identity: 0n }, ordinaryRecords[1]!]);
  const invalid = compareDecorationReexport(invalidIdentity, invalidIdentity);
  assert.equal(invalid.preservationCheckPassed, false);
  assert.equal(invalid.decorationCollection.expectedInvalidIdentities, 1);
  const incompleteTransform = save([{ ...ordinaryRecords[0]!, missingScale: true }, ordinaryRecords[1]!]);
  assert.equal(compareDecorationReexport(incompleteTransform, incompleteTransform).preservationCheckPassed, false);
  const duplicateIdentityField = save([{ ...ordinaryRecords[0]!, extras: [encodeUnsignedField(1, firstDecoration)] }, ordinaryRecords[1]!]);
  assert.equal(compareDecorationReexport(duplicateIdentityField, duplicateIdentityField).preservationCheckPassed, false);
  const container = readContainer(expected);
  const repeatedCollection = writeContainer(container, concatenateBytes([container.payload, encodeBytesField(27, new Uint8Array())]));
  assert.equal(compareDecorationReexport(repeatedCollection, repeatedCollection).preservationCheckPassed, false);
  const changedEntity = rewriteRoot(expected, 5, encodeBytesField(5, encodeBytesField(1, encodeUnsignedField(1, parentIdentity + 1n))));
  assert.equal(compareDecorationReexport(expected, changedEntity).entityCollection.byteIdentical, false);
  assert.equal(compareDecorationReexport(expected, changedEntity).preservationCheckPassed, false);
  assert.throws(() => compareDecorationReexport(expected.subarray(0, 15), expected));
  assert.throws(() => compareDecorationReexport(new Uint8Array(maximumGilBytes + 1), expected), /64 MiB/);
});

test('CLI writes only new reports and refuses inputs existing reports and hard-link aliases privately', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-decoration-reexport-'));
  try {
    const expectedPath = join(directory, 'private-expected.gil');
    const returnedPath = join(directory, 'private-returned.gil');
    const reportPath = join(directory, 'report.json');
    const aliasPath = join(directory, 'private-input-alias.gil');
    const bytes = save();
    writeFileSync(expectedPath, bytes);
    writeFileSync(returnedPath, bytes);
    linkSync(expectedPath, aliasPath);
    const command = ['scripts/verify-decoration-reexport.ts', '--expected', expectedPath, '--returned', returnedPath];
    const successful = spawnSync(process.execPath, [...command, '--report', reportPath], { encoding: 'utf8' });
    assert.equal(successful.status, 0, successful.stderr);
    const savedReport = readFileSync(reportPath);
    assert.equal(JSON.parse(savedReport.toString()).preservationCheckPassed, true);
    for (const destination of [expectedPath, returnedPath, reportPath, aliasPath]) {
      const refused = spawnSync(process.execPath, [...command, '--report', destination], { encoding: 'utf8' });
      assert.equal(refused.status, 1);
      assert.equal(refused.stdout, '');
      assert.match(refused.stderr, /could not be completed/);
      assert.equal(refused.stderr.includes(directory), false);
      assert.equal(refused.stderr.includes('private-'), false);
    }
    assert.deepEqual(new Uint8Array(readFileSync(expectedPath)), bytes);
    assert.deepEqual(new Uint8Array(readFileSync(returnedPath)), bytes);
    assert.deepEqual(readFileSync(reportPath), savedReport);
    const stdout = spawnSync(process.execPath, command, { encoding: 'utf8' });
    assert.equal(stdout.status, 0, stdout.stderr);
    assert.equal(JSON.parse(stdout.stdout).nativeAcceptance.status, 'pending-owner-confirmation');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI rejects oversized and nonregular inputs without exposing input paths or creating a report', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-decoration-bounds-'));
  try {
    const expectedPath = join(directory, 'private-oversized.gil');
    const returnedPath = join(directory, 'private-returned.gil');
    const reportPath = join(directory, 'new-report.json');
    writeFileSync(expectedPath, new Uint8Array());
    truncateSync(expectedPath, maximumGilBytes + 1);
    writeFileSync(returnedPath, save());
    for (const input of [expectedPath, directory]) {
      const failed = spawnSync(process.execPath, ['scripts/verify-decoration-reexport.ts', '--expected', input,
        '--returned', returnedPath, '--report', reportPath], { encoding: 'utf8' });
      assert.equal(failed.status, 1);
      assert.equal(failed.stdout, '');
      assert.equal(failed.stderr.includes(directory), false);
      assert.throws(() => statSync(reportPath), { code: 'ENOENT' });
    }
    assert.equal(statSync(expectedPath).size, maximumGilBytes + 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const nativeDecorationInputPath = process.env.MILISYNC_DECORATION_MERGE_INPUT;
const nativeDecorationReturnedPath = process.env.MILISYNC_DECORATION_MERGE_REEXPORT;

test('retained official-editor decoration re-export reproduces the public binary receipt', {
  skip: !nativeDecorationInputPath && !nativeDecorationReturnedPath
    ? 'Set both decoration re-export paths to verify the privately retained pair.' : false,
}, () => {
  assert.ok(nativeDecorationInputPath && nativeDecorationReturnedPath,
    'Both MILISYNC_DECORATION_MERGE_INPUT and MILISYNC_DECORATION_MERGE_REEXPORT must be provided.');
  const expectedBytes = new Uint8Array(readFileSync(nativeDecorationInputPath));
  const returnedBytes = new Uint8Array(readFileSync(nativeDecorationReturnedPath));
  assert.equal(expectedBytes.byteLength, 23278);
  assert.equal(returnedBytes.byteLength, 23323);
  assert.equal(createHash('sha256').update(expectedBytes).digest('hex'),
    '02f07916a3b6d88eaf2cd13bf9c3fc89dedc48ef54a58c7d78a8627dc5870f90');
  assert.equal(createHash('sha256').update(returnedBytes).digest('hex'),
    '0e437b8c759ff447082a8005fc1c231e2b4f26707cfa0bb956f2681ab63c3036');
  const receipt = JSON.parse(readFileSync(new URL('../validation/native-editor/decoration-merge-reexport.json', import.meta.url), 'utf8'));
  const report = compareDecorationReexport(expectedBytes, returnedBytes);
  assert.deepEqual(report, receipt.binaryComparison);
  assert.equal(report.preservationCheckPassed, true);
  assert.equal(report.entireFileByteIdentical, false);
  assert.equal(report.byteLengthDifference, 45);
  assert.equal(report.decorationCollection.expectedInstances, 2);
  assert.equal(report.decorationCollection.returnedInstances, 2);
  assert.equal(report.decorationCollection.expectedDefinitions, 0);
  assert.equal(report.decorationCollection.returnedDefinitions, 0);
  assert.equal(report.decorationCollection.byteIdentical, true);
  assert.equal(report.decorationCollection.allRecordsByteIdentical, true);
  assert.equal(report.decorationCollection.identitySetUnchanged, true);
  assert.equal(report.decorationCollection.identityOrderUnchanged, true);
  assert.equal(report.transforms.completeMatchedPairs, 2);
  assert.equal(report.transforms.allCompleteVectorsByteIdentical, true);
  for (const vector of Object.values(report.transforms.vectors)) {
    assert.equal(vector.byteIdenticalPairs, 2);
    assert.equal(vector.changedPairs, 0);
  }
  assert.equal(report.ownership.allFieldsByteIdentical, true);
  assert.equal(report.entityCollection.byteIdentical, true);
  assert.equal(report.prefabCollection.unchanged, true);
  assert.equal(report.roots.expectedCount, 45);
  assert.equal(report.roots.returnedCount, 45);
  assert.equal(report.roots.byteIdenticalCount, 40);
  assert.equal(report.roots.layoutUnchanged, true);
  assert.deepEqual(report.roots.changedRootFields, [1, 2, 29, 40, 46]);
  assert.deepEqual(report.container.changedHeaderWordOffsets, [0, 16]);
  assert.equal(report.container.nonLengthHeaderUnchanged, true);
  assert.equal(report.container.footerByteIdentical, true);
  assert.deepEqual(report.mergeAuthorization, { granted: false, rootRewritesWhitelisted: false });
  assert.equal(report.nativeAcceptance.status, 'pending-owner-confirmation');
  const comparison = compareGil(expectedBytes, returnedBytes);
  const blockedRootFields = [...new Set(comparison.blockers.filter(blocker => blocker.code === 'opaque-root')
    .flatMap(blocker => blocker.rootFields ?? []))];
  assert.deepEqual(blockedRootFields, [1, 2, 29]);
  assert.ok(comparison.changes.some(change => change.kind === 'metadata'));
});
