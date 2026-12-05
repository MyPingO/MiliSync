import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import { auditNativeDescriptorChanges } from './native-descriptor-audit.ts';
import { mergeLuaSources } from './lua-source-merge.ts';
import type { LuaSourceEdit } from './lua-source-merge.ts';

const maximumBytes = 64 * 1024 * 1024;
const importMetadata = new Set([1, 2, 40, 46]);
const editMetadata = new Set([40, 46]);
const descriptorRoots = new Set([4, 5, 10]);
const registryTypes = new Map([[4500n, 1n], [5200n, 3n]]);
const vectorPaths = new Set(['5/1/6/11/1', '5/1/6/11/2', '5/1/6/11/3']);
const vectorParents = new Set(['5', '5/1', '5/1/6', '5/1/6/11']);

export interface NativeControlProjection {
  bytes: Uint8Array;
  controlChangedRoots: number[];
  descriptorChanges: number;
  replacedRegistryRecords: number;
  transformChanges: number;
  scriptChanges: LuaSourceEdit[];
  referenceClosureVerified: false;
}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SceneFormatError(message);
}

function sameLayout(first: readonly WireField[], second: readonly WireField[]): boolean {
  return first.length === second.length && first.every((field, ordinal) =>
    field.fieldNumber === second[ordinal]!.fieldNumber && field.wireType === second[ordinal]!.wireType);
}

function exactFields(first: readonly WireField[], second: readonly WireField[]): boolean {
  return first.length === second.length && first.every((field, ordinal) => bytesEqual(field.encoded, second[ordinal]!.encoded));
}

function children(field: WireField): readonly WireField[] {
  requireCondition(field.wireType === 2, 'Expected a length-delimited control record.');
  return parseWireMessage(field.value);
}

function shape(fields: readonly WireField[], expected: readonly (readonly [number, number])[]): boolean {
  return fields.length === expected.length && fields.every((field, ordinal) =>
    field.fieldNumber === expected[ordinal]![0] && field.wireType === expected[ordinal]![1]);
}

function validateMetadata(field: WireField): void {
  if (field.fieldNumber === 1 || field.fieldNumber === 40) {
    requireCondition(field.wireType === 0 && readUnsignedValue(field) > 0n, 'Unsupported native scalar metadata.');
  } else if (field.fieldNumber === 2) {
    requireCondition(field.wireType === 2, 'Unsupported native project title.');
    new TextDecoder('utf-8', { fatal: true }).decode(field.value);
  } else {
    const pairs = children(field);
    requireCondition(pairs.length > 0 && pairs.length <= 4096 && pairs.every(pair =>
      pair.fieldNumber === 1 && pair.wireType === 2 && shape(children(pair), [[1, 0], [2, 0]])),
      'Unsupported native save-history metadata.');
  }
}

interface RegistryRecord {
  identity: string;
  type: bigint;
  field: WireField;
}

function registryRecords(root: WireField): { records: Map<string, RegistryRecord>; other: WireField[] } {
  const records = new Map<string, RegistryRecord>();
  const other: WireField[] = [];
  for (const field of children(root)) {
    if (field.fieldNumber !== 3) { other.push(field); continue; }
    const fields = children(field);
    requireCondition(fields.length >= 2 && fields[0]!.fieldNumber === 1 && fields[0]!.wireType === 0
      && fields[1]!.fieldNumber === 2 && fields[1]!.wireType === 0, 'Unsupported section 31 record identity.');
    const identity = readUnsignedValue(fields[0]!).toString();
    requireCondition(!records.has(identity), 'Duplicate section 31 record identity.');
    records.set(identity, { identity, type: readUnsignedValue(fields[1]!), field });
  }
  return { records, other };
}

function referenceType(field: WireField): { identity: string; type: bigint } {
  const fields = children(field);
  requireCondition(shape(fields, [[1, 0], [2, 0]]), 'Unsupported registry reference.');
  const type = registryTypes.get(readUnsignedValue(fields[0]!));
  requireCondition(type !== undefined, 'Unknown generated registry reference category.');
  return { identity: readUnsignedValue(fields[1]!).toString(), type };
}

function registryReferenceChanges(original: WireField, control: WireField): { before: Map<string, bigint>; after: Map<string, bigint> } {
  const before = new Map<string, bigint>();
  const after = new Map<string, bigint>();
  const originalRecords = children(original);
  const controlRecords = children(control);
  requireCondition(sameLayout(originalRecords, controlRecords), 'Section 6 registry structure changed.');
  for (const [ordinal, originalRecord] of originalRecords.entries()) {
    const controlRecord = controlRecords[ordinal]!;
    if (bytesEqual(originalRecord.encoded, controlRecord.encoded)) continue;
    requireCondition(originalRecord.fieldNumber === 1, 'An unrelated registry field changed.');
    const originalFields = children(originalRecord);
    const controlFields = children(controlRecord);
    requireCondition(shape(originalFields, [[1, 0], [2, 2], [3, 2]]) && sameLayout(originalFields, controlFields),
      'Unsupported generated registry record shape.');
    const originalGroup = children(originalFields[1]!);
    const controlGroup = children(controlFields[1]!);
    requireCondition(shape(originalGroup, [[1, 2], [3, 0], [4, 2]]) && sameLayout(originalGroup, controlGroup),
      'Unsupported generated registry group shape.');
    const originalEntries = children(originalGroup[2]!);
    const controlEntries = children(controlGroup[2]!);
    const originalRefs = originalEntries.slice(2, -1);
    const controlRefs = controlEntries.slice(2, -1);
    for (const entries of [originalEntries, controlEntries]) {
      requireCondition(entries.length >= 4 && shape(entries.slice(0, 2), [[1, 2], [3, 0]])
        && shape(entries.slice(-1), [[6, 2]]) && entries.slice(2, -1).every(field => field.fieldNumber === 5 && field.wireType === 2),
        'Unexpected generated registry reference layout.');
    }
    for (const timestamp of [originalEntries[0]!, controlEntries[0]!]) {
      const value = new TextDecoder('utf-8', { fatal: true }).decode(timestamp.value);
      requireCondition(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value), 'Unsupported registry timestamp.');
    }
    const rewrittenEntries = concatenateBytes([controlEntries[0]!.encoded, originalEntries[1]!.encoded,
      ...controlRefs.map(field => field.encoded), originalEntries.at(-1)!.encoded]);
    const rewrittenGroup = replaceLengthDelimitedPayload(originalGroup[2]!, rewrittenEntries);
    const rewrittenMiddle = replaceLengthDelimitedPayload(originalFields[1]!, concatenateBytes([
      originalGroup[0]!.encoded, originalGroup[1]!.encoded, rewrittenGroup]));
    const reconstructed = replaceLengthDelimitedPayload(originalRecord, concatenateBytes([
      originalFields[0]!.encoded, rewrittenMiddle, originalFields[2]!.encoded]));
    requireCondition(bytesEqual(reconstructed, controlRecord.encoded), 'Registry changes include data outside the generated reference list.');
    for (const [references, inventory] of [[originalRefs, before], [controlRefs, after]] as const) {
      for (const field of references) {
        const reference = referenceType(field);
        requireCondition(!inventory.has(reference.identity), 'Generated registry references are ambiguous.');
        inventory.set(reference.identity, reference.type);
      }
    }
  }
  const reconstructed = replaceLengthDelimitedPayload(original, concatenateBytes(controlRecords.map(field => field.encoded)));
  requireCondition(bytesEqual(reconstructed, control.encoded), 'Section 6 registry framing changed.');
  return { before, after };
}

function validateRegistryDrift(baseRegistry: WireField, controlRegistry: WireField, baseRecords: WireField, controlRecords: WireField): number {
  const references = registryReferenceChanges(baseRegistry, controlRegistry);
  const original = registryRecords(baseRecords);
  const control = registryRecords(controlRecords);
  requireCondition(exactFields(original.other, control.other), 'Unrelated section 31 fields changed.');
  const removed = [...original.records.values()].filter(record => !control.records.has(record.identity));
  const added = [...control.records.values()].filter(record => !original.records.has(record.identity));
  const retainedOriginal = [...original.records.values()].filter(record => control.records.has(record.identity));
  const retainedControl = [...control.records.values()].filter(record => original.records.has(record.identity));
  requireCondition(exactFields(retainedOriginal.map(record => record.field), retainedControl.map(record => record.field)),
    'An existing section 31 record was edited or reordered.');
  for (const [records, inventory] of [[removed, references.before], [added, references.after]] as const) {
    requireCondition(records.length > 0 && records.length === inventory.size && records.every(record =>
      inventory.get(record.identity) === record.type && shape(children(record.field), [[1, 0], [2, 0], [record.type === 1n ? 100 : 102, 2]])),
      'Section 31 replacement records do not match the observed registry reference changes.');
  }
  const originalTypes = new Set(removed.map(record => record.type));
  requireCondition(originalTypes.size === new Set(added.map(record => record.type)).size
    && added.every(record => originalTypes.has(record.type)), 'Generated registry record types changed.');
  return added.length;
}

interface VectorProjection { projected: Uint8Array; count: number }

function projectVectors(baseline: WireField, control: WireField, edited: WireField, path: string): VectorProjection {
  if (bytesEqual(control.encoded, edited.encoded)) return { projected: baseline.encoded, count: 0 };
  requireCondition(baseline.wireType === 2 && control.wireType === 2 && edited.wireType === 2,
    'An unsupported object field changed after the control export.');
  if (vectorPaths.has(path)) {
    requireCondition(bytesEqual(baseline.encoded, control.encoded)
      && bytesEqual(replaceLengthDelimitedPayload(control, edited.value), edited.encoded),
      'A transform vector has changed native context or framing.');
    for (const vector of [control, edited]) {
      const axes = children(vector);
      requireCondition(axes.every(axis => axis.fieldNumber >= 1 && axis.fieldNumber <= 3 && axis.wireType === 5
        && Number.isFinite(readFloat32Value(axis))) && new Set(axes.map(axis => axis.fieldNumber)).size === axes.length,
        'The edited transform contains unsupported or nonfinite vector data.');
    }
    return { projected: edited.encoded, count: 1 };
  }
  requireCondition(vectorParents.has(path), 'An object changed outside its existing transform vectors.');
  const baselineFields = children(baseline);
  const controlFields = children(control);
  const editedFields = children(edited);
  requireCondition(sameLayout(baselineFields, controlFields) && sameLayout(controlFields, editedFields),
    'Object records were added, removed or reordered after the control export.');
  if (path === '5/1/6') {
    const componentTypes = controlFields.filter(field => field.fieldNumber === 1);
    requireCondition(componentTypes.length === 1 && componentTypes[0]!.wireType === 0 && readUnsignedValue(componentTypes[0]!) === 1n,
      'The edited object component is not a verified transform component.');
  }
  const projected = baselineFields.map((field, ordinal) => projectVectors(field, controlFields[ordinal]!, editedFields[ordinal]!, path + '/' + field.fieldNumber));
  requireCondition(bytesEqual(replaceLengthDelimitedPayload(control, concatenateBytes(editedFields.map(field => field.encoded))), edited.encoded),
    'Object framing changed outside the verified transform edits.');
  return { projected: replaceLengthDelimitedPayload(baseline, concatenateBytes(projected.map(field => field.projected))),
    count: projected.reduce((total, field) => total + field.count, 0) };
}

/** Research-only projection. The control must be the untouched export of this creator's own imported copy. */
export function projectNativeControlEdits(baselineBytes: Uint8Array, controlBytes: Uint8Array, editedBytes: Uint8Array,
  confirmedUntouchedControl: boolean): NativeControlProjection {
  requireCondition(confirmedUntouchedControl === true, 'Confirm the control was exported before any edits in the same imported project.');
  requireCondition([baselineBytes, controlBytes, editedBytes].every(bytes => bytes.length <= maximumBytes)
    && baselineBytes.length + controlBytes.length + editedBytes.length <= maximumBytes, 'Native projection exceeds the 64 MiB combined limit.');
  const baseline = readContainer(baselineBytes);
  const control = readContainer(controlBytes);
  const edited = readContainer(editedBytes);
  requireCondition([baseline, control, edited].every(container => container.kind === 'gil'), 'Native control projection requires GIL saves.');
  const baselineRoots = parseWireMessage(baseline.payload);
  const controlRoots = parseWireMessage(control.payload);
  const editedRoots = parseWireMessage(edited.payload);
  requireCondition(sameLayout(baselineRoots, controlRoots) && sameLayout(controlRoots, editedRoots), 'Native project root layout changed.');
  requireCondition(new Set(baselineRoots.map(field => field.fieldNumber)).size === baselineRoots.length, 'Repeated project root fields are not supported by this trial.');
  const controlChangedRoots = baselineRoots.flatMap((field, ordinal) => bytesEqual(field.encoded, controlRoots[ordinal]!.encoded) ? [] : [field.fieldNumber]);
  const descriptorAudit = auditNativeDescriptorChanges(baselineRoots, controlRoots);
  for (const root of controlChangedRoots) {
    requireCondition(importMetadata.has(root) || descriptorRoots.has(root) || root === 6 || root === 31,
      'Unexplained differences in untouched control section ' + root + '.');
    if (descriptorRoots.has(root)) requireCondition(descriptorAudit.roots.some(audit => audit.rootField === root && audit.descriptorOnlyReconstruction),
      'Untouched control section ' + root + ' contains more than observed descriptor changes.');
    if (importMetadata.has(root)) {
      validateMetadata(baselineRoots.find(field => field.fieldNumber === root)!);
      validateMetadata(controlRoots.find(field => field.fieldNumber === root)!);
    }
  }
  let replacedRegistryRecords = 0;
  if (controlChangedRoots.includes(6) || controlChangedRoots.includes(31)) {
    requireCondition(controlChangedRoots.includes(6) && controlChangedRoots.includes(31), 'Generated registry changes must be corroborated in both sections 6 and 31.');
    const rootAt = (fields: readonly WireField[], root: number) => fields.find(field => field.fieldNumber === root)!;
    replacedRegistryRecords = validateRegistryDrift(rootAt(baselineRoots, 6), rootAt(controlRoots, 6), rootAt(baselineRoots, 31), rootAt(controlRoots, 31));
  }
  const scriptMerge = mergeLuaSources(baselineRoots, controlRoots, editedRoots);
  let transformChanges = 0;
  const projectedRoots = baselineRoots.map((field, ordinal) => {
    const controlField = controlRoots[ordinal]!;
    const editedField = editedRoots[ordinal]!;
    if (bytesEqual(controlField.encoded, editedField.encoded)) return field.encoded;
    if (editMetadata.has(field.fieldNumber)) {
      validateMetadata(controlField);
      validateMetadata(editedField);
      return field.encoded;
    }
    if (field.fieldNumber === 50 && scriptMerge) return scriptMerge.mergedRoot;
    requireCondition(field.fieldNumber === 5, 'Unsupported edit after control export in section ' + field.fieldNumber + '.');
    const projected = projectVectors(field, controlField, editedField, '5');
    transformChanges += projected.count;
    return projected.projected;
  });
  const output = writeContainer(baseline, concatenateBytes(projectedRoots));
  const verified = parseWireMessage(readContainer(output).payload);
  requireCondition(sameLayout(baselineRoots, verified) && baselineRoots.every((_, ordinal) =>
    bytesEqual(verified[ordinal]!.encoded, projectedRoots[ordinal]!)), 'Native control projection failed exact output verification.');
  return { bytes: output, controlChangedRoots, descriptorChanges: descriptorAudit.matchedValueChanges,
    replacedRegistryRecords, transformChanges, scriptChanges: scriptMerge?.edits ?? [], referenceClosureVerified: false };
}
