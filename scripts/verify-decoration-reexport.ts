import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maximumGilBytes } from '../src/core/gil.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual, parseWireMessage, readFloat32Value, readUnsignedValue } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { requireWireType, uniqueField } from '../src/core/vendor/scene/fields.ts';

const vectorProperties = ['position', 'rotation', 'scale'] as const;
const maximumParsedFields = 5_000_000;
const maximumReportedOrdinals = 2_000;
type VectorProperty = typeof vectorProperties[number];
type RawVectors = Record<VectorProperty, WireField>;

interface InspectionBudget { parsedFields: number }
interface DecorationRecord {
  ordinal: number;
  field: WireField;
  identity: string | null;
  vectors: RawVectors | null;
  transformStatus: 'complete' | 'absent' | 'invalid';
  ownership: WireField | null;
  ownershipStatus: 'present' | 'absent' | 'invalid';
}

class InspectionLimitError extends RangeError {}

function parseFields(bytes: Uint8Array, budget: InspectionBudget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.parsedFields += fields.length;
  if (budget.parsedFields > maximumParsedFields) throw new InspectionLimitError('Inspection field limit exceeded.');
  return fields;
}

function describeBytes(bytes: Uint8Array) {
  return { byteLength: bytes.byteLength, sha256: sha256Fingerprint(bytes) };
}

function describeField(field: WireField | undefined) {
  return field ? { fieldNumber: field.fieldNumber, wireType: field.wireType, ...describeBytes(field.encoded) } : null;
}

function findComponentFields(fields: readonly WireField[], collectionNumber: number, componentType: bigint,
  budget: InspectionBudget): readonly WireField[] | null {
  let found: readonly WireField[] | null = null;
  for (const field of fields) {
    if (field.fieldNumber !== collectionNumber) continue;
    requireWireType(field, 2, 'Decoration component');
    const component = parseFields(field.value, budget);
    const type = uniqueField(component, 1, 0, 'Decoration component type');
    if (!type || readUnsignedValue(type) !== componentType) continue;
    if (found) throw new Error('Duplicate decoration component.');
    found = component;
  }
  return found;
}

function readRecord(field: WireField, ordinal: number, budget: InspectionBudget): DecorationRecord {
  const record: DecorationRecord = { ordinal, field, identity: null, vectors: null,
    transformStatus: 'invalid', ownership: null, ownershipStatus: 'invalid' };
  let fields: readonly WireField[];
  try {
    requireWireType(field, 2, 'Decoration record');
    fields = parseFields(field.value, budget);
    const identity = uniqueField(fields, 1, 0, 'Decoration identity');
    if (!identity || readUnsignedValue(identity) === 0n) throw new Error('Missing positive decoration identity.');
    record.identity = readUnsignedValue(identity).toString();
  } catch (error) {
    if (error instanceof InspectionLimitError) throw error;
    return record;
  }
  try {
    const component = findComponentFields(fields, 5, 1n, budget);
    if (!component) record.transformStatus = 'absent';
    else {
      const transform = uniqueField(component, 11, 2, 'Decoration transform');
      if (!transform) throw new Error('Missing decoration transform.');
      const transformFields = parseFields(transform.value, budget);
      const vectors = {} as RawVectors;
      for (const [ordinal, property] of vectorProperties.entries()) {
        const vector = uniqueField(transformFields, ordinal + 1, 2, 'Decoration transform vector');
        if (!vector) throw new Error('Incomplete decoration transform.');
        const axes = parseFields(vector.value, budget);
        for (const axisNumber of [1, 2, 3]) {
          const axis = uniqueField(axes, axisNumber, 5, 'Decoration transform axis');
          if (axis && !Number.isFinite(readFloat32Value(axis))) throw new Error('Nonfinite decoration transform.');
        }
        vectors[property] = vector;
      }
      record.vectors = vectors;
      record.transformStatus = 'complete';
    }
  } catch (error) {
    if (error instanceof InspectionLimitError) throw error;
  }
  try {
    const component = findComponentFields(fields, 4, 40n, budget);
    if (!component) record.ownershipStatus = 'absent';
    else {
      const ownership = uniqueField(component, 50, 2, 'Decoration ownership');
      if (!ownership) throw new Error('Missing decoration ownership payload.');
      const ownershipFields = parseFields(ownership.value, budget);
      uniqueField(ownershipFields, 502, 0, 'Decoration owner');
      record.ownership = ownership;
      record.ownershipStatus = 'present';
    }
  } catch (error) {
    if (error instanceof InspectionLimitError) throw error;
  }
  return record;
}

function readSave(input: Uint8Array) {
  if (!(input instanceof Uint8Array) || input.byteLength > maximumGilBytes) {
    throw new RangeError('A GIL byte array within the 64 MiB limit is required.');
  }
  const container = readContainer(input);
  if (container.kind !== 'gil') throw new Error('A GIL save is required.');
  const bytes = new Uint8Array(container.header.buffer, container.header.byteOffset, input.byteLength);
  const budget: InspectionBudget = { parsedFields: 0 };
  const roots = parseFields(container.payload, budget);
  const collections = roots.filter(field => field.fieldNumber === 27);
  const entities = roots.filter(field => field.fieldNumber === 5);
  const prefabs = roots.filter(field => field.fieldNumber === 4);
  const records: DecorationRecord[] = [];
  let unknownEntries = 0;
  for (const collection of collections) {
    requireWireType(collection, 2, 'Decoration collection');
    for (const field of parseFields(collection.value, budget)) {
      if (field.fieldNumber === 1 || field.fieldNumber === 2) records.push(readRecord(field, records.length, budget));
      else unknownEntries += 1;
    }
  }
  const identities = new Map<string, DecorationRecord[]>();
  for (const record of records) {
    if (record.identity === null) continue;
    const matching = identities.get(record.identity) ?? [];
    matching.push(record);
    identities.set(record.identity, matching);
  }
  return { bytes, container, roots, collections, entities, prefabs, records, identities, unknownEntries,
    invalidIdentities: records.filter(record => record.identity === null).length,
    duplicateIdentities: [...identities.values()].filter(matching => matching.length !== 1).length };
}

function cappedOrdinals(ordinals: number[]) {
  return { ordinals: ordinals.slice(0, maximumReportedOrdinals), omittedCount: Math.max(0, ordinals.length - maximumReportedOrdinals) };
}

/** Compares preserved binary evidence without exposing resource identities, names or payloads. */
export function compareDecorationReexport(expectedBytes: Uint8Array, returnedBytes: Uint8Array) {
  const expected = readSave(expectedBytes);
  const returned = readSave(returnedBytes);
  const pairs: { expected: DecorationRecord; returned: DecorationRecord }[] = [];
  let missingIdentities = 0;
  let addedIdentities = 0;
  let ambiguousIdentities = 0;
  for (const identity of new Set([...expected.identities.keys(), ...returned.identities.keys()])) {
    const expectedRecords = expected.identities.get(identity) ?? [];
    const returnedRecords = returned.identities.get(identity) ?? [];
    if (!expectedRecords.length) addedIdentities += 1;
    if (!returnedRecords.length) missingIdentities += 1;
    if (expectedRecords.length > 1 || returnedRecords.length > 1) ambiguousIdentities += 1;
    if (expectedRecords.length === 1 && returnedRecords.length === 1) {
      pairs.push({ expected: expectedRecords[0]!, returned: returnedRecords[0]! });
    }
  }
  const identitySetUnchanged = expected.invalidIdentities === 0 && returned.invalidIdentities === 0
    && expected.duplicateIdentities === 0 && returned.duplicateIdentities === 0
    && missingIdentities === 0 && addedIdentities === 0;
  const identityOrderUnchanged = identitySetUnchanged && expected.records.length === returned.records.length
    && expected.records.every((record, ordinal) => record.identity === returned.records[ordinal]!.identity
      && record.field.fieldNumber === returned.records[ordinal]!.field.fieldNumber);
  const identicalRecords = pairs.filter(pair => bytesEqual(pair.expected.field.encoded, pair.returned.field.encoded));
  const matchedExpected = new Set(pairs.filter(pair => pair.expected.ordinal === pair.returned.ordinal
    && bytesEqual(pair.expected.field.encoded, pair.returned.field.encoded)).map(pair => pair.expected.ordinal));
  const matchedReturned = new Set(pairs.filter(pair => pair.expected.ordinal === pair.returned.ordinal
    && bytesEqual(pair.expected.field.encoded, pair.returned.field.encoded)).map(pair => pair.returned.ordinal));
  const completePairs = pairs.filter(pair => pair.expected.vectors && pair.returned.vectors);
  const vectorComparisons = Object.fromEntries(vectorProperties.map(property => {
    const identical = completePairs.filter(pair => bytesEqual(pair.expected.vectors![property].encoded, pair.returned.vectors![property].encoded));
    return [property, { comparablePairs: completePairs.length, byteIdenticalPairs: identical.length,
      changedPairs: completePairs.length - identical.length }];
  })) as Record<VectorProperty, { comparablePairs: number; byteIdenticalPairs: number; changedPairs: number }>;
  const identicalTransformPairs = completePairs.filter(pair => vectorProperties.every(property =>
    bytesEqual(pair.expected.vectors![property].encoded, pair.returned.vectors![property].encoded)));
  const presentOwnershipPairs = pairs.filter(pair => pair.expected.ownership && pair.returned.ownership);
  const identicalOwnershipPairs = presentOwnershipPairs.filter(pair => bytesEqual(pair.expected.ownership!.encoded, pair.returned.ownership!.encoded));
  const absentOwnershipPairs = pairs.filter(pair => pair.expected.ownershipStatus === 'absent' && pair.returned.ownershipStatus === 'absent');
  const changedRoots = [];
  let identicalRootCount = 0;
  let layoutUnchanged = expected.roots.length === returned.roots.length;
  for (let ordinal = 0; ordinal < Math.max(expected.roots.length, returned.roots.length); ordinal += 1) {
    const expectedField = expected.roots[ordinal];
    const returnedField = returned.roots[ordinal];
    if (!expectedField || !returnedField || expectedField.fieldNumber !== returnedField.fieldNumber
      || expectedField.wireType !== returnedField.wireType) layoutUnchanged = false;
    if (expectedField && returnedField && bytesEqual(expectedField.encoded, returnedField.encoded)) identicalRootCount += 1;
    else changedRoots.push({ ordinal, expected: describeField(expectedField), returned: describeField(returnedField) });
  }
  const changedRootFields = [...new Set(changedRoots.flatMap(root => [root.expected?.fieldNumber, root.returned?.fieldNumber])
    .filter((fieldNumber): fieldNumber is number => fieldNumber !== undefined))];
  const expectedHeader = new DataView(expected.container.header.buffer, expected.container.header.byteOffset, expected.container.header.byteLength);
  const returnedHeader = new DataView(returned.container.header.buffer, returned.container.header.byteOffset, returned.container.header.byteLength);
  const changedHeaderWordOffsets = [0, 4, 8, 12, 16].filter(offset => expectedHeader.getUint32(offset, false) !== returnedHeader.getUint32(offset, false));
  const nonLengthHeaderUnchanged = changedHeaderWordOffsets.every(offset => offset === 0 || offset === 16);
  const footerByteIdentical = bytesEqual(expected.container.footer, returned.container.footer);
  const collectionByteIdentical = expected.collections.length === 1 && returned.collections.length === 1
    && bytesEqual(expected.collections[0]!.encoded, returned.collections[0]!.encoded);
  const entityCollectionByteIdentical = expected.entities.length === 1 && returned.entities.length === 1
    && expected.entities[0]!.wireType === 2 && returned.entities[0]!.wireType === 2
    && bytesEqual(expected.entities[0]!.encoded, returned.entities[0]!.encoded);
  const prefabsAbsentOnBoth = expected.prefabs.length === 0 && returned.prefabs.length === 0;
  const prefabCollectionUnchanged = prefabsAbsentOnBoth || (expected.prefabs.length === 1 && returned.prefabs.length === 1
    && expected.prefabs[0]!.wireType === 2 && returned.prefabs[0]!.wireType === 2
    && bytesEqual(expected.prefabs[0]!.encoded, returned.prefabs[0]!.encoded));
  const invalidKnownRecords = (records: DecorationRecord[]) => records.filter(record => record.identity === null
    || record.transformStatus === 'invalid' || record.ownershipStatus === 'invalid').length;
  const countState = (records: DecorationRecord[], key: 'transformStatus' | 'ownershipStatus', value: string) => records.filter(record => record[key] === value).length;
  return {
    schemaVersion: 1,
    expected: { ...describeBytes(expected.bytes), decorationCount: expected.records.length },
    returned: { ...describeBytes(returned.bytes), decorationCount: returned.records.length },
    byteLengthDifference: returned.bytes.length - expected.bytes.length,
    entireFileByteIdentical: bytesEqual(expected.bytes, returned.bytes),
    container: { changedHeaderWordOffsets, nonLengthHeaderUnchanged, footerByteIdentical,
      expectedLosslessRoundTrip: bytesEqual(writeContainer(expected.container), expected.bytes),
      returnedLosslessRoundTrip: bytesEqual(writeContainer(returned.container), returned.bytes) },
    roots: { expectedCount: expected.roots.length, returnedCount: returned.roots.length, layoutUnchanged,
      byteIdenticalCount: identicalRootCount, changedRootFields,
      changedOccurrences: changedRoots.slice(0, maximumReportedOrdinals),
      omittedChangedOccurrenceCount: Math.max(0, changedRoots.length - maximumReportedOrdinals) },
    decorationCollection: { expectedCollectionCount: expected.collections.length, returnedCollectionCount: returned.collections.length,
      expected: describeField(expected.collections.length === 1 ? expected.collections[0] : undefined),
      returned: describeField(returned.collections.length === 1 ? returned.collections[0] : undefined),
      byteIdentical: collectionByteIdentical, identitySetUnchanged, identityOrderUnchanged,
      expectedDefinitions: expected.records.filter(record => record.field.fieldNumber === 1).length,
      returnedDefinitions: returned.records.filter(record => record.field.fieldNumber === 1).length,
      expectedInstances: expected.records.filter(record => record.field.fieldNumber === 2).length,
      returnedInstances: returned.records.filter(record => record.field.fieldNumber === 2).length,
      expectedUnknownEntries: expected.unknownEntries, returnedUnknownEntries: returned.unknownEntries,
      expectedInvalidIdentities: expected.invalidIdentities, returnedInvalidIdentities: returned.invalidIdentities,
      expectedDuplicateIdentities: expected.duplicateIdentities, returnedDuplicateIdentities: returned.duplicateIdentities,
      expectedInvalidKnownRecords: invalidKnownRecords(expected.records), returnedInvalidKnownRecords: invalidKnownRecords(returned.records),
      matchedIdentityCount: pairs.length, missingIdentityCount: missingIdentities, addedIdentityCount: addedIdentities,
      ambiguousIdentityCount: ambiguousIdentities, byteIdenticalRecordCount: identicalRecords.length,
      allRecordsByteIdentical: identitySetUnchanged && identicalRecords.length === expected.records.length,
      reorderedRecordCount: pairs.filter(pair => pair.expected.ordinal !== pair.returned.ordinal).length,
      changedExpectedRecords: cappedOrdinals(expected.records.filter(record => !matchedExpected.has(record.ordinal)).map(record => record.ordinal)),
      changedReturnedRecords: cappedOrdinals(returned.records.filter(record => !matchedReturned.has(record.ordinal)).map(record => record.ordinal)) },
    transforms: { expectedCompleteCount: countState(expected.records, 'transformStatus', 'complete'),
      returnedCompleteCount: countState(returned.records, 'transformStatus', 'complete'),
      expectedAbsentCount: countState(expected.records, 'transformStatus', 'absent'),
      returnedAbsentCount: countState(returned.records, 'transformStatus', 'absent'),
      expectedInvalidCount: countState(expected.records, 'transformStatus', 'invalid'),
      returnedInvalidCount: countState(returned.records, 'transformStatus', 'invalid'),
      completeMatchedPairs: completePairs.length, byteIdenticalCompletePairs: identicalTransformPairs.length,
      allCompleteVectorsByteIdentical: identitySetUnchanged && expected.records.length > 0
        && identicalTransformPairs.length === expected.records.length,
      vectors: vectorComparisons },
    ownership: { scope: 'Child ownership payloads at component 4/type 40/field 50; owner collections are compared separately.',
      expectedPresentCount: countState(expected.records, 'ownershipStatus', 'present'),
      returnedPresentCount: countState(returned.records, 'ownershipStatus', 'present'),
      expectedAbsentCount: countState(expected.records, 'ownershipStatus', 'absent'),
      returnedAbsentCount: countState(returned.records, 'ownershipStatus', 'absent'),
      expectedInvalidCount: countState(expected.records, 'ownershipStatus', 'invalid'),
      returnedInvalidCount: countState(returned.records, 'ownershipStatus', 'invalid'),
      presentMatchedPairs: presentOwnershipPairs.length, byteIdenticalPresentPairs: identicalOwnershipPairs.length,
      changedPresentPairs: presentOwnershipPairs.length - identicalOwnershipPairs.length,
      absentOnBothPairs: absentOwnershipPairs.length,
      allFieldsByteIdentical: identitySetUnchanged && expected.records.length > 0
        && identicalOwnershipPairs.length + absentOwnershipPairs.length === expected.records.length },
    entityCollection: { expectedCollectionCount: expected.entities.length, returnedCollectionCount: returned.entities.length,
      expected: describeField(expected.entities.length === 1 ? expected.entities[0] : undefined),
      returned: describeField(returned.entities.length === 1 ? returned.entities[0] : undefined), byteIdentical: entityCollectionByteIdentical },
    prefabCollection: { expectedCollectionCount: expected.prefabs.length, returnedCollectionCount: returned.prefabs.length,
      expected: describeField(expected.prefabs.length === 1 ? expected.prefabs[0] : undefined),
      returned: describeField(returned.prefabs.length === 1 ? returned.prefabs[0] : undefined),
      absentOnBoth: prefabsAbsentOnBoth, unchanged: prefabCollectionUnchanged },
    mergeAuthorization: { granted: false, rootRewritesWhitelisted: false },
    preservationCheckPassed: expected.records.length > 0 && identitySetUnchanged && identityOrderUnchanged
      && invalidKnownRecords(expected.records) === 0 && invalidKnownRecords(returned.records) === 0
      && collectionByteIdentical && entityCollectionByteIdentical && prefabCollectionUnchanged
      && layoutUnchanged && nonLengthHeaderUnchanged && footerByteIdentical,
    nativeAcceptance: { status: 'pending-owner-confirmation',
      requiredConfirmation: 'Official-editor import and visual inspection of the intended result must be confirmed separately.' },
  };
}

function readBoundedSave(filename: string): Uint8Array {
  const descriptor = openSync(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (!before.isFile() || before.size < 24n || before.size > BigInt(maximumGilBytes)) throw new Error('Unsupported input file.');
    const bytes = new Uint8Array(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error('Input changed during read.');
      offset += count;
    }
    if (readSync(descriptor, new Uint8Array(1), 0, 1, null) !== 0) throw new Error('Input grew during read.');
    const after = fstatSync(descriptor, { bigint: true });
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error('Input changed during read.');
    }
    return bytes;
  } finally {
    closeSync(descriptor);
  }
}

function run(): void {
  const argumentsByName = new Map<string, string>();
  const commandArguments = process.argv.slice(2);
  for (let argumentIndex = 0; argumentIndex < commandArguments.length; argumentIndex += 2) {
    const name = commandArguments[argumentIndex]!;
    const value = commandArguments[argumentIndex + 1];
    if (!['--expected', '--returned', '--report'].includes(name) || !value || value.startsWith('--') || argumentsByName.has(name)) {
      throw new Error('Invalid verification arguments.');
    }
    argumentsByName.set(name, value);
  }
  const expectedPath = argumentsByName.get('--expected');
  const returnedPath = argumentsByName.get('--returned');
  const reportPath = argumentsByName.get('--report');
  if (!expectedPath || !returnedPath) throw new Error('Expected and returned inputs are required.');
  if (reportPath && [expectedPath, returnedPath].some(filename => resolve(filename) === resolve(reportPath))) {
    throw new Error('A report cannot replace an input.');
  }
  const report = compareDecorationReexport(readBoundedSave(expectedPath), readBoundedSave(returnedPath));
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (reportPath) writeFileSync(reportPath, serialized, { flag: 'wx', mode: 0o600 });
  else process.stdout.write(serialized);
  process.exitCode = report.preservationCheckPassed ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch {
    process.stderr.write('Decoration re-export verification could not be completed. Inputs and existing reports were not overwritten.\n');
    process.exitCode = 1;
  }
}
