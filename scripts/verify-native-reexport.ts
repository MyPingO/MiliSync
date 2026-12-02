import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseGil } from '../src/core/gil.ts';
import { compareGil } from '../src/core/merge.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual, parseWireMessage, readUnsignedValue } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

function describeBytes(bytes: Uint8Array) {
  return { byteLength: bytes.byteLength, sha256: sha256Fingerprint(bytes) };
}

function describeField(field: WireField | undefined) {
  return field ? { fieldNumber: field.fieldNumber, wireType: field.wireType, ...describeBytes(field.encoded) } : null;
}

function compareFieldLists(expected: readonly WireField[], returned: readonly WireField[]) {
  return Array.from({ length: Math.max(expected.length, returned.length) }, (_unusedEntry, ordinal) => {
    const expectedField = expected[ordinal];
    const returnedField = returned[ordinal];
    return {
      ordinal,
      expected: describeField(expectedField),
      returned: describeField(returnedField),
      byteIdentical: Boolean(expectedField && returnedField && bytesEqual(expectedField.encoded, returnedField.encoded)),
    };
  });
}

function readChildren(field: WireField | undefined): readonly WireField[] | null {
  if (!field || field.wireType !== 2) return null;
  try {
    return parseWireMessage(field.value);
  } catch {
    return null;
  }
}

function registryKind(field: WireField): string | null {
  const identityFields = readChildren(field)?.filter(child => child.fieldNumber === 1 && child.wireType === 0);
  return identityFields?.length === 1 ? readUnsignedValue(identityFields[0]!).toString() : null;
}

function describeNestedComparison(expected: WireField | undefined, returned: WireField | undefined) {
  const expectedChildren = readChildren(expected);
  const returnedChildren = readChildren(returned);
  if (!expectedChildren || !returnedChildren) return { inspectable: false as const };
  const comparisons = compareFieldLists(expectedChildren, returnedChildren);
  const registry = expected?.fieldNumber === 6 && returned?.fieldNumber === 6;
  const entries = comparisons.map(comparison => ({
    ...comparison,
    ...(registry ? {
      expectedKind: expectedChildren[comparison.ordinal] ? registryKind(expectedChildren[comparison.ordinal]!) : null,
      returnedKind: returnedChildren[comparison.ordinal] ? registryKind(returnedChildren[comparison.ordinal]!) : null,
    } : {}),
  }));
  return {
    inspectable: true as const,
    expectedEntryCount: expectedChildren.length,
    returnedEntryCount: returnedChildren.length,
    byteIdenticalOrdinals: entries.filter(entry => entry.byteIdentical).map(entry => entry.ordinal),
    changedEntries: entries.filter(entry => !entry.byteIdentical),
    ...(registry ? {
      kind3Entries: entries.filter(entry => entry.expectedKind === '3' || entry.returnedKind === '3'),
    } : {}),
  };
}

function headerWords(header: Uint8Array): number[] {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  return Array.from({ length: header.byteLength / 4 }, (_unusedEntry, ordinal) => view.getUint32(ordinal * 4, false));
}

/** Reports byte evidence without returning project names, unknown payloads or input paths. */
export function compareNativeReexport(expectedBytes: Uint8Array, returnedBytes: Uint8Array) {
  const expected = parseGil(expectedBytes);
  const returned = parseGil(returnedBytes);
  const roots = compareFieldLists(expected.rootFields, returned.rootFields);
  const rootLayoutUnchanged = roots.every(root => root.expected !== null && root.returned !== null
    && root.expected.fieldNumber === root.returned.fieldNumber && root.expected.wireType === root.returned.wireType);
  const expectedHeader = headerWords(expected.container.header);
  const returnedHeader = headerWords(returned.container.header);
  const changedHeaderWordOffsets = expectedHeader.flatMap((word, ordinal) => word === returnedHeader[ordinal] ? [] : [ordinal * 4]);
  const nonLengthHeaderWordsUnchanged = changedHeaderWordOffsets.every(offset => offset === 0 || offset === 16);
  const footerByteIdentical = bytesEqual(expected.container.footer, returned.container.footer);
  const returnedEntities = new Map(returned.entities.map(entity => [entity.object.entityId, entity]));
  const expectedEntities = new Map(expected.entities.map(entity => [entity.object.entityId, entity]));
  const identities = [...new Set([...expectedEntities.keys(), ...returnedEntities.keys()])];
  const entities = identities.map(entityId => {
    const expectedEntity = expectedEntities.get(entityId);
    const returnedEntity = returnedEntities.get(entityId);
    const expectedRecord = expectedEntity?.path.at(-1)?.field;
    const returnedRecord = returnedEntity?.path.at(-1)?.field;
    return {
      entityId,
      expected: expectedRecord ? describeBytes(expectedRecord.encoded) : null,
      returned: returnedRecord ? describeBytes(returnedRecord.encoded) : null,
      recordByteIdentical: Boolean(expectedRecord && returnedRecord && bytesEqual(expectedRecord.encoded, returnedRecord.encoded)),
      summaryIdentical: Boolean(expectedEntity && returnedEntity && isDeepStrictEqual(expectedEntity.object, returnedEntity.object)),
    };
  });
  const identityOrderUnchanged = isDeepStrictEqual(expected.summary.entities.map(entity => entity.entityId), returned.summary.entities.map(entity => entity.entityId));
  const collectionByteIdentical = Boolean(expected.collection && returned.collection && bytesEqual(expected.collection.encoded, returned.collection.encoded));
  const comparison = compareGil(expected.bytes, returned.bytes);
  const changedRootFields = [...new Set(roots.filter(root => !root.byteIdentical).flatMap(root => [root.expected?.fieldNumber, root.returned?.fieldNumber])
    .filter((fieldNumber): fieldNumber is number => fieldNumber !== undefined))];
  return {
    schemaVersion: 1,
    expected: { ...describeBytes(expected.bytes), entityCount: expected.entities.length, transformEntityCount: expected.summary.transformEntityCount },
    returned: { ...describeBytes(returned.bytes), entityCount: returned.entities.length, transformEntityCount: returned.summary.transformEntityCount },
    byteLengthDifference: returned.bytes.byteLength - expected.bytes.byteLength,
    entireFileByteIdentical: bytesEqual(expected.bytes, returned.bytes),
    container: {
      expectedHeaderWords: expectedHeader,
      returnedHeaderWords: returnedHeader,
      changedHeaderWordOffsets,
      nonLengthHeaderWordsUnchanged,
      footerByteIdentical,
      expectedLosslessRoundTrip: bytesEqual(expectedBytes, expected.bytes),
      returnedLosslessRoundTrip: bytesEqual(returnedBytes, returned.bytes),
    },
    roots: {
      expectedOrder: expected.rootFields.map(field => field.fieldNumber),
      returnedOrder: returned.rootFields.map(field => field.fieldNumber),
      layoutUnchanged: rootLayoutUnchanged,
      byteIdenticalCount: roots.filter(root => root.byteIdentical).length,
      changedRootFields,
      occurrences: roots,
      inspectedSections: roots.filter(root => root.expected?.fieldNumber === root.returned?.fieldNumber
        && [6, 29].includes(root.expected?.fieldNumber ?? -1)).map(root => ({
        ordinal: root.ordinal,
        fieldNumber: root.expected!.fieldNumber,
        ...describeNestedComparison(expected.rootFields[root.ordinal], returned.rootFields[root.ordinal]),
      })),
    },
    entityCollection: {
      expected: expected.collection ? describeBytes(expected.collection.encoded) : null,
      returned: returned.collection ? describeBytes(returned.collection.encoded) : null,
      byteIdentical: collectionByteIdentical,
      identityOrderUnchanged,
      allRecordsByteIdentical: entities.every(entity => entity.recordByteIdentical),
      allSummariesIdentical: entities.every(entity => entity.summaryIdentical),
      records: entities,
    },
    coreCompatibility: {
      blockedAgainstExpected: comparison.blockers.length > 0,
      blockers: comparison.blockers.map(issue => ({ code: issue.code, ...(issue.rootFields ? { rootFields: issue.rootFields } : {}), ...(issue.entityId ? { entityId: issue.entityId } : {}) })),
      metadataSourceSelectionRequired: comparison.changes.some(change => change.kind === 'metadata'),
    },
    preservationCheckPassed: expected.summary.transformEntityCount > 0 && rootLayoutUnchanged
      && collectionByteIdentical && identityOrderUnchanged && nonLengthHeaderWordsUnchanged && footerByteIdentical,
    nativeAcceptance: 'Requires separate owner confirmation of official-editor import and visual inspection; this report proves binary comparisons only.',
  };
}

function run() {
  const argumentsByName = new Map<string, string>();
  const commandArguments = process.argv.slice(2);
  for (let argumentIndex = 0; argumentIndex < commandArguments.length; argumentIndex += 2) {
    const argumentName = commandArguments[argumentIndex]!;
    const argumentValue = commandArguments[argumentIndex + 1];
    if (!['--expected', '--returned', '--output'].includes(argumentName) || !argumentValue || argumentValue.startsWith('--') || argumentsByName.has(argumentName)) {
      throw new Error('Usage: node scripts/verify-native-reexport.ts --expected <merged.gil> --returned <reexport.gil> [--output <new-report.json>]');
    }
    argumentsByName.set(argumentName, argumentValue);
  }
  const expectedPath = argumentsByName.get('--expected');
  const returnedPath = argumentsByName.get('--returned');
  if (!expectedPath || !returnedPath) throw new Error('Both --expected and --returned are required.');
  const report = compareNativeReexport(readFileSync(expectedPath), readFileSync(returnedPath));
  const serializedReport = `${JSON.stringify(report, null, 2)}\n`;
  const outputPath = argumentsByName.get('--output');
  if (outputPath) writeFileSync(outputPath, serializedReport, { flag: 'wx' });
  else process.stdout.write(serializedReport);
  process.exitCode = report.preservationCheckPassed ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
