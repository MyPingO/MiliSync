import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maximumGilBytes } from '../src/core/gil.ts';
import { readContainer } from '../src/core/vendor/binary/container.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual, parseWireMessage, readUnsignedValue } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';

const observedRootNumbers = [1, 2, 6, 29, 40, 46] as const;
const maximumParsedFields = 1_000_000;
const maximumReportedDifferences = 2_000;
const registrySchemaSource = {
  repository: 'MyPingO/Miliastra-Scene-Editor-Tool',
  revision: '8cb508d9c18f9358e8ed3b598594fc8fbbaf85ca',
  file: 'src/scene/registry.ts',
  sha256: '73956c227ca7175522b6ce52da2835fffc4c988e177449183d7fc32a41e1123e',
};

interface InspectionBudget { parsedFields: number; reportedDifferences: number }
interface FieldPathEntry { fieldNumber: number; ordinal: number }
type FieldPath = readonly FieldPathEntry[];
type RootStatus = 'absent' | 'ambiguous' | 'unexpected-wire-type' | 'unique';
interface RootInspection { status: RootStatus; count: number; field: WireField | null; ordinal: number | null }
class InspectionLimitError extends RangeError {}

function describeBytes(bytes: Uint8Array) {
  return { byteLength: bytes.byteLength, sha256: sha256Fingerprint(bytes) };
}

function describeField(field: WireField | undefined | null) {
  return field ? { fieldNumber: field.fieldNumber, wireType: field.wireType, ...describeBytes(field.encoded) } : null;
}

function parseFields(bytes: Uint8Array, budget: InspectionBudget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.parsedFields += fields.length;
  if (budget.parsedFields > maximumParsedFields) throw new InspectionLimitError('Inspection field limit exceeded.');
  return fields;
}

function tryReadFields(field: WireField, budget: InspectionBudget): readonly WireField[] | null {
  if (field.wireType !== 2) return null;
  try {
    return parseFields(field.value, budget);
  } catch (error) {
    if (error instanceof InspectionLimitError) throw error;
    return null;
  }
}

function inspectRoot(fields: readonly WireField[], fieldNumber: number, wireType: number): RootInspection {
  const matches = fields.flatMap((field, ordinal) => field.fieldNumber === fieldNumber ? [{ field, ordinal }] : []);
  if (!matches.length) return { status: 'absent', count: 0, field: null, ordinal: null };
  if (matches.length !== 1) return { status: 'ambiguous', count: matches.length, field: null, ordinal: null };
  const match = matches[0]!;
  return { status: match.field.wireType === wireType ? 'unique' : 'unexpected-wire-type', count: 1, ...match };
}

function rootPath(root: RootInspection): FieldPath {
  return root.field && root.ordinal !== null ? [{ fieldNumber: root.field.fieldNumber, ordinal: root.ordinal }] : [];
}

function describeRoot(root: RootInspection) {
  return { status: root.status, occurrenceCount: root.count, ordinal: root.ordinal, field: describeField(root.field) };
}

function compareFields(before: readonly WireField[], after: readonly WireField[], beforePath: FieldPath,
  afterPath: FieldPath, budget: InspectionBudget) {
  const differences: {
    ordinal: number;
    beforePath: FieldPath | null;
    afterPath: FieldPath | null;
    before: ReturnType<typeof describeField>;
    after: ReturnType<typeof describeField>;
    layoutMatches: boolean;
    valueBytesIdentical: boolean;
  }[] = [];
  let identicalCount = 0;
  let differenceCount = 0;
  let layoutUnchanged = before.length === after.length;
  for (let ordinal = 0; ordinal < Math.max(before.length, after.length); ordinal += 1) {
    const beforeField = before[ordinal];
    const afterField = after[ordinal];
    const layoutMatches = Boolean(beforeField && afterField && beforeField.fieldNumber === afterField.fieldNumber
      && beforeField.wireType === afterField.wireType);
    if (!layoutMatches) layoutUnchanged = false;
    if (beforeField && afterField && bytesEqual(beforeField.encoded, afterField.encoded)) {
      identicalCount += 1;
      continue;
    }
    differenceCount += 1;
    if (budget.reportedDifferences >= maximumReportedDifferences) continue;
    budget.reportedDifferences += 1;
    differences.push({ ordinal,
      beforePath: beforeField ? [...beforePath, { fieldNumber: beforeField.fieldNumber, ordinal }] : null,
      afterPath: afterField ? [...afterPath, { fieldNumber: afterField.fieldNumber, ordinal }] : null,
      before: describeField(beforeField), after: describeField(afterField), layoutMatches,
      valueBytesIdentical: Boolean(layoutMatches && beforeField && afterField && bytesEqual(beforeField.value, afterField.value)),
    });
  }
  return { beforeCount: before.length, afterCount: after.length, layoutUnchanged, identicalCount, differenceCount,
    differences, omittedDifferenceCount: differenceCount - differences.length };
}

function singleUnsigned(fields: readonly WireField[], fieldNumber: number): WireField | null {
  const matches = fields.filter(field => field.fieldNumber === fieldNumber);
  return matches.length === 1 && matches[0]!.wireType === 0 ? matches[0]! : null;
}

function inspectRegistry(root: RootInspection, budget: InspectionBudget) {
  const fields = root.status === 'unique' && root.field ? tryReadFields(root.field, budget) : null;
  const placedTabs: { field: WireField; fields: readonly WireField[]; ordinal: number }[] = [];
  let tabCount = 0;
  let opaqueTabCount = 0;
  let tabsWithoutKind = 0;
  let invalidTabCount = 0;
  let unknownCollectionFieldCount = 0;
  for (const [ordinal, field] of (fields ?? []).entries()) {
    if (field.fieldNumber !== 1) { unknownCollectionFieldCount += 1; continue; }
    tabCount += 1;
    const children = tryReadFields(field, budget);
    if (!children) { invalidTabCount += 1; continue; }
    const kindFields = children.filter(child => child.fieldNumber === 1);
    if (!kindFields.length) { tabsWithoutKind += 1; opaqueTabCount += 1; continue; }
    const kind = singleUnsigned(children, 1);
    if (!kind) { invalidTabCount += 1; continue; }
    if (readUnsignedValue(kind) === 3n) placedTabs.push({ field, fields: children, ordinal });
    else opaqueTabCount += 1;
  }
  let groupCount = 0;
  let membershipCount = 0;
  let invalidGroupCount = 0;
  let invalidMembershipCount = 0;
  let duplicateGroupIdentityCount = 0;
  let duplicateMembershipIdentityCount = 0;
  const groupIdentities = new Set<string>();
  const memberIdentities = new Set<string>();
  const placedTab = placedTabs.length === 1 ? placedTabs[0]! : null;
  for (const group of placedTab?.fields.filter(field => field.fieldNumber === 3) ?? []) {
    groupCount += 1;
    const groupFields = tryReadFields(group, budget);
    const identity = groupFields && singleUnsigned(groupFields, 3);
    if (!groupFields || !identity) { invalidGroupCount += 1; continue; }
    const identityValue = readUnsignedValue(identity).toString();
    if (groupIdentities.has(identityValue)) duplicateGroupIdentityCount += 1;
    groupIdentities.add(identityValue);
    for (const entry of groupFields.filter(field => field.fieldNumber === 5)) {
      const entryFields = tryReadFields(entry, budget);
      const kind = entryFields && singleUnsigned(entryFields, 1);
      if (!entryFields || !kind) { invalidMembershipCount += 1; continue; }
      if (readUnsignedValue(kind) !== 200n) continue;
      const member = singleUnsigned(entryFields, 2);
      if (!member) { invalidMembershipCount += 1; continue; }
      membershipCount += 1;
      const memberValue = readUnsignedValue(member).toString();
      if (memberIdentities.has(memberValue)) duplicateMembershipIdentityCount += 1;
      memberIdentities.add(memberValue);
    }
  }
  const knownTabUnambiguous = fields !== null && unknownCollectionFieldCount === 0 && invalidTabCount === 0
    && placedTabs.length === 1 && groupCount > 0 && invalidGroupCount === 0 && invalidMembershipCount === 0
    && duplicateGroupIdentityCount === 0 && duplicateMembershipIdentityCount === 0;
  return { fields, placedTab, summary: { ...describeRoot(root), messageInspectable: fields !== null,
    tabCount, opaqueTabCount, tabsWithoutKind, invalidTabCount, unknownCollectionFieldCount,
    placedEntityTabCount: placedTabs.length, knownTabUnambiguous, groupCount, membershipCount,
    invalidGroupCount, invalidMembershipCount, duplicateGroupIdentityCount, duplicateMembershipIdentityCount } };
}

function inspectOpaqueStrings(root: RootInspection, budget: InspectionBudget) {
  const fields = root.status === 'unique' && root.field ? tryReadFields(root.field, budget) : null;
  const matchesObservedShape = fields !== null && fields.length === 5
    && [1, 2, 3, 4, 5].every(fieldNumber => fields.filter(field => field.fieldNumber === fieldNumber && field.wireType === 2).length === 1);
  return { fields, summary: { ...describeRoot(root), messageInspectable: fields !== null,
    childFieldCount: fields?.length ?? null, matchesObservedShape } };
}

function inspectOpaquePairs(root: RootInspection, budget: InspectionBudget) {
  const fields = root.status === 'unique' && root.field ? tryReadFields(root.field, budget) : null;
  const records: { field: WireField; ordinal: number; fields: readonly WireField[] | null; matchesObservedShape: boolean }[] = [];
  let unknownCollectionFieldCount = 0;
  let invalidRecordCount = 0;
  let unsignedFieldCount = 0;
  let valuesAboveSafeIntegerCount = 0;
  for (const [ordinal, field] of (fields ?? []).entries()) {
    if (field.fieldNumber !== 1) { unknownCollectionFieldCount += 1; continue; }
    const recordFields = tryReadFields(field, budget);
    const first = recordFields && singleUnsigned(recordFields, 1);
    const second = recordFields && singleUnsigned(recordFields, 2);
    const matchesObservedShape = Boolean(recordFields && recordFields.length === 2 && first && second);
    records.push({ field, ordinal, fields: recordFields, matchesObservedShape });
    if (!recordFields || recordFields.length !== 2 || !first || !second) { invalidRecordCount += 1; continue; }
    unsignedFieldCount += 2;
    valuesAboveSafeIntegerCount += [first, second].filter(value => readUnsignedValue(value) > BigInt(Number.MAX_SAFE_INTEGER)).length;
  }
  return { fields, records, summary: { ...describeRoot(root), messageInspectable: fields !== null,
    recordCount: records.length, unknownCollectionFieldCount, invalidRecordCount, unsignedFieldCount,
    valuesAboveSafeIntegerCount, matchesObservedShape: fields !== null && records.length > 0
      && unknownCollectionFieldCount === 0 && invalidRecordCount === 0 } };
}

function compareProtectedCollection(before: readonly WireField[], after: readonly WireField[], fieldNumber: number) {
  const beforeRoot = inspectRoot(before, fieldNumber, 2);
  const afterRoot = inspectRoot(after, fieldNumber, 2);
  const absentOnBoth = beforeRoot.status === 'absent' && afterRoot.status === 'absent';
  const byteIdentical = Boolean(beforeRoot.status === 'unique' && afterRoot.status === 'unique'
    && beforeRoot.field && afterRoot.field && bytesEqual(beforeRoot.field.encoded, afterRoot.field.encoded));
  return { fieldNumber, before: describeRoot(beforeRoot), after: describeRoot(afterRoot), absentOnBoth, byteIdentical,
    unchanged: absentOnBoth || byteIdentical };
}

function readSave(input: Uint8Array, budget: InspectionBudget) {
  if (!(input instanceof Uint8Array) || input.byteLength < 24 || input.byteLength > maximumGilBytes) {
    throw new RangeError('A GIL byte array between 24 bytes and 64 MiB is required.');
  }
  const container = readContainer(input);
  if (container.kind !== 'gil') throw new Error('A GIL save is required.');
  const bytes = new Uint8Array(container.header.buffer, container.header.byteOffset, input.byteLength);
  return { bytes, container, roots: parseFields(container.payload, budget) };
}

/** Compares native wire structure without granting merge permission or inferring unknown field meanings. */
export function classifyNativeRewrite(beforeBytes: Uint8Array, afterBytes: Uint8Array) {
  const budget: InspectionBudget = { parsedFields: 0, reportedDifferences: 0 };
  const before = readSave(beforeBytes, budget);
  const after = readSave(afterBytes, budget);
  const roots = compareFields(before.roots, after.roots, [], [], budget);
  const changedRootNumbers = new Set<number>();
  for (let ordinal = 0; ordinal < Math.max(before.roots.length, after.roots.length); ordinal += 1) {
    const beforeField = before.roots[ordinal];
    const afterField = after.roots[ordinal];
    if (beforeField && afterField && bytesEqual(beforeField.encoded, afterField.encoded)) continue;
    if (beforeField) changedRootNumbers.add(beforeField.fieldNumber);
    if (afterField) changedRootNumbers.add(afterField.fieldNumber);
  }
  const changedRootFields = [...changedRootNumbers].sort((first, second) => first - second);
  const observedRoots = new Set<number>(observedRootNumbers);
  const changedObservedRoots = changedRootFields.filter(fieldNumber => observedRoots.has(fieldNumber));
  const changedOtherRoots = changedRootFields.filter(fieldNumber => !observedRoots.has(fieldNumber));
  const beforeRegistryRoot = inspectRoot(before.roots, 6, 2);
  const afterRegistryRoot = inspectRoot(after.roots, 6, 2);
  const beforeRegistry = inspectRegistry(beforeRegistryRoot, budget);
  const afterRegistry = inspectRegistry(afterRegistryRoot, budget);
  const registryComparison = beforeRegistry.fields && afterRegistry.fields
    ? compareFields(beforeRegistry.fields, afterRegistry.fields, rootPath(beforeRegistryRoot), rootPath(afterRegistryRoot), budget) : null;
  const beforeStringsRoot = inspectRoot(before.roots, 29, 2);
  const afterStringsRoot = inspectRoot(after.roots, 29, 2);
  const beforeStrings = inspectOpaqueStrings(beforeStringsRoot, budget);
  const afterStrings = inspectOpaqueStrings(afterStringsRoot, budget);
  const stringsComparison = beforeStrings.fields && afterStrings.fields
    ? compareFields(beforeStrings.fields, afterStrings.fields, rootPath(beforeStringsRoot), rootPath(afterStringsRoot), budget) : null;
  const beforePairsRoot = inspectRoot(before.roots, 46, 2);
  const afterPairsRoot = inspectRoot(after.roots, 46, 2);
  const beforePairs = inspectOpaquePairs(beforePairsRoot, budget);
  const afterPairs = inspectOpaquePairs(afterPairsRoot, budget);
  const pairsComparison = beforePairs.fields && afterPairs.fields
    ? compareFields(beforePairs.fields, afterPairs.fields, rootPath(beforePairsRoot), rootPath(afterPairsRoot), budget) : null;
  let comparablePairCount = 0;
  let changedScalarCount = 0;
  let identicalPairCount = 0;
  let scalarDifferenceCount = 0;
  const scalarDifferences: ReturnType<typeof compareFields>['differences'] = [];
  for (let ordinal = 0; ordinal < Math.min(beforePairs.records.length, afterPairs.records.length); ordinal += 1) {
    const beforeRecord = beforePairs.records[ordinal]!;
    const afterRecord = afterPairs.records[ordinal]!;
    if (beforeRecord.ordinal !== afterRecord.ordinal) continue;
    if (bytesEqual(beforeRecord.field.encoded, afterRecord.field.encoded)) identicalPairCount += 1;
    if (!beforeRecord.matchesObservedShape || !afterRecord.matchesObservedShape || !beforeRecord.fields || !afterRecord.fields) continue;
    comparablePairCount += 1;
    const comparison = compareFields(beforeRecord.fields, afterRecord.fields,
      [...rootPath(beforePairsRoot), { fieldNumber: 1, ordinal: beforeRecord.ordinal }],
      [...rootPath(afterPairsRoot), { fieldNumber: 1, ordinal: afterRecord.ordinal }], budget);
    changedScalarCount += comparison.differenceCount;
    scalarDifferenceCount += comparison.differenceCount;
    scalarDifferences.push(...comparison.differences);
  }
  const headerBefore = new DataView(before.container.header.buffer, before.container.header.byteOffset, before.container.header.byteLength);
  const headerAfter = new DataView(after.container.header.buffer, after.container.header.byteOffset, after.container.header.byteLength);
  const changedHeaderWordOffsets = [0, 4, 8, 12, 16].filter(offset => headerBefore.getUint32(offset, false) !== headerAfter.getUint32(offset, false));
  const protectedCollections = [4, 5, 27].map(fieldNumber => compareProtectedCollection(before.roots, after.roots, fieldNumber));
  const allProtectedCollectionsUnchanged = protectedCollections.every(collection => collection.unchanged);
  const nonLengthHeaderWordsUnchanged = changedHeaderWordOffsets.every(offset => offset === 0 || offset === 16);
  const footerByteIdentical = bytesEqual(before.container.footer, after.container.footer);
  const scalarRoots = [1, 2, 40].map(fieldNumber => {
    const expectedWireType = fieldNumber === 2 ? 2 : 0;
    const beforeRoot = inspectRoot(before.roots, fieldNumber, expectedWireType);
    const afterRoot = inspectRoot(after.roots, fieldNumber, expectedWireType);
    return { fieldNumber, meaning: 'unestablished' as const, expectedObservedWireType: expectedWireType,
      before: describeRoot(beforeRoot), after: describeRoot(afterRoot) };
  });
  return {
    schemaVersion: 1,
    before: describeBytes(before.bytes), after: describeBytes(after.bytes),
    entireFileByteIdentical: bytesEqual(before.bytes, after.bytes),
    byteLengthDifference: after.bytes.byteLength - before.bytes.byteLength,
    observations: { observedRootNumbers, changedObservedRoots, changedOtherRoots,
      changesConfinedToObservedRoots: changedRootFields.length > 0 && roots.layoutUnchanged && changedOtherRoots.length === 0,
      observedRootSetIsNotASemanticSchema: true },
    container: { changedHeaderWordOffsets, nonLengthHeaderWordsUnchanged, footerByteIdentical },
    roots: { ...roots, changedRootFields },
    protectedCollections: { scope: 'Exact optional root 4, root 5 and root 27 bytes; no semantic resource validation.',
      collections: protectedCollections, allUnchanged: allProtectedCollectionsUnchanged,
      framingAndOrderAlsoUnchanged: allProtectedCollectionsUnchanged && roots.layoutUnchanged && nonLengthHeaderWordsUnchanged && footerByteIdentical },
    opaqueValues: scalarRoots,
    registry: { meaning: 'Partially mapped editor registry; other tab meanings and native rewrites remain unresolved.',
      knownPlacedEntityPath: '6.1[kind=3].3.5[kind=200]', schemaSource: registrySchemaSource,
      before: beforeRegistry.summary, after: afterRegistry.summary, comparison: registryComparison,
      placedEntityTabByteIdentical: Boolean(beforeRegistry.summary.knownTabUnambiguous && afterRegistry.summary.knownTabUnambiguous
        && beforeRegistry.placedTab && afterRegistry.placedTab && bytesEqual(beforeRegistry.placedTab.field.encoded, afterRegistry.placedTab.field.encoded)),
      placedEntityTabOrdinalUnchanged: Boolean(beforeRegistry.placedTab && afterRegistry.placedTab
        && beforeRegistry.placedTab.ordinal === afterRegistry.placedTab.ordinal) },
    opaqueRoot29: { meaning: 'Unestablished; only the observed five length-delimited children are compared.',
      before: beforeStrings.summary, after: afterStrings.summary, comparison: stringsComparison },
    opaqueRoot46: { meaning: 'Unestablished; repeated two-varint records are a structural observation, not timestamps or history semantics.',
      before: beforePairs.summary, after: afterPairs.summary, comparison: pairsComparison,
      comparablePairCount, identicalPairCount, changedScalarCount,
      existingPrefixByteIdentical: beforePairs.summary.matchesObservedShape && afterPairs.summary.matchesObservedShape
        && beforePairs.records.length <= afterPairs.records.length && identicalPairCount === beforePairs.records.length,
      scalarDifferences, omittedScalarDifferenceCount: scalarDifferenceCount - scalarDifferences.length },
    inspection: { parsedFieldCount: budget.parsedFields, maximumParsedFields,
      reportedDifferenceCount: budget.reportedDifferences, maximumReportedDifferences,
      allDifferencesReported: roots.omittedDifferenceCount === 0 && (registryComparison?.omittedDifferenceCount ?? 0) === 0
        && (stringsComparison?.omittedDifferenceCount ?? 0) === 0 && (pairsComparison?.omittedDifferenceCount ?? 0) === 0
        && scalarDifferenceCount === scalarDifferences.length },
    mergeAuthorization: { granted: false, changedRootsMayBeDiscarded: false, mergePolicyChanged: false },
    nativeAcceptance: 'Not performed by this classifier; provenance and official-editor acceptance require separate evidence.',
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
  for (let ordinal = 0; ordinal < commandArguments.length; ordinal += 2) {
    const name = commandArguments[ordinal]!;
    const value = commandArguments[ordinal + 1];
    if (!['--before', '--after'].includes(name) || !value || value.startsWith('--') || argumentsByName.has(name)) {
      throw new Error('Invalid classifier arguments.');
    }
    argumentsByName.set(name, value);
  }
  const beforePath = argumentsByName.get('--before');
  const afterPath = argumentsByName.get('--after');
  if (!beforePath || !afterPath) throw new Error('Before and after inputs are required.');
  const report = classifyNativeRewrite(readBoundedSave(beforePath), readBoundedSave(afterPath));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch {
    process.stderr.write('Native rewrite classification could not be completed. No files were written.\n');
    process.exitCode = 1;
  }
}
