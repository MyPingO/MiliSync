import { bytesEqual, concatenateBytes, encodeUnsignedField, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export interface NativeDescriptorRootAudit {
  rootField: number;
  matchedValueChanges: number;
  descriptorOnlyReconstruction: boolean;
}

export interface NativeDescriptorAudit {
  matchedValueChanges: number;
  roots: NativeDescriptorRootAudit[];
  referenceClosureVerified: false;
}

const descriptorPaths = [
  '4/1/8/11/1/4/35/502',
  '4/1/8/11/1/4/35/1/35/502',
  '4/1/8/11/1/4/36/1/35/502',
  '4/1/8/11/1/4/37/1/35/502',
  '4/1/7/13/1/2/4/35/502',
  '4/1/8/11/1/4/35/1/35/1/35/502',
  '5/1/7/11/1/4/35/502',
  '5/1/7/11/1/4/37/1/35/502',
  '5/1/7/11/1/4/35/1/35/502',
  '5/1/7/11/1/4/36/1/35/502',
  '5/1/7/11/1/4/37/1/35/1/35/502',
  '5/1/7/11/1/4/37/502/35/502',
  '5/1/7/11/1/4/35/1/37/1/35/502',
  '5/1/7/11/1/4/35/1/35/1/35/502',
  '5/1/6/13/1/2/4/35/502',
  ...[1, 2].flatMap(branch => [
    '10/6/' + branch + '/3/3/37/1/35/502',
    '10/6/' + branch + '/3/3/37/1/35/1/35/502',
    '10/6/' + branch + '/3/3/37/502/35/502',
    '10/6/' + branch + '/3/3/35/502',
    '10/6/' + branch + '/3/3/35/1/35/502',
  ]),
];
const exactPaths = new Set(descriptorPaths);
const parentPaths = new Set(descriptorPaths.flatMap(path => {
  const segments = path.split('/');
  return segments.slice(1).map((_, ordinal) => segments.slice(0, ordinal + 1).join('/'));
}));
const maximumVisitedPairs = 200_000;
interface ComparisonBudget { remaining: number }
interface FieldComparison { encoded: Uint8Array; matches: number }

function compareFields(original: WireField, changed: WireField, path: string, budget: ComparisonBudget): FieldComparison {
  const untouched = { encoded: original.encoded, matches: 0 };
  budget.remaining -= 1;
  if (budget.remaining < 0) throw new RangeError('Native descriptor diagnostic limit exceeded.');
  if (bytesEqual(original.encoded, changed.encoded) || original.wireType !== 2 || changed.wireType !== 2
    || (!exactPaths.has(path) && !parentPaths.has(path))) return untouched;
  let originalFields: readonly WireField[];
  let changedFields: readonly WireField[];
  try {
    originalFields = parseWireMessage(original.value);
    changedFields = parseWireMessage(changed.value);
  } catch {
    return untouched;
  }
  if (exactPaths.has(path)) {
    if (![originalFields, changedFields].every(fields => fields.length === 2
      && fields[0]!.fieldNumber === 2 && fields[0]!.wireType === 0 && readUnsignedValue(fields[0]!) === 28n
      && fields[1]!.fieldNumber === 4 && fields[1]!.wireType === 0)) return untouched;
    const originalValue = readUnsignedValue(originalFields[1]!);
    const changedValue = readUnsignedValue(changedFields[1]!);
    if (originalValue === 0n || changedValue === 0n || originalValue === changedValue
      || !bytesEqual(originalFields[1]!.encoded, encodeUnsignedField(4, originalValue))
      || !bytesEqual(changedFields[1]!.encoded, encodeUnsignedField(4, changedValue))) return untouched;
    const reconstructed = replaceLengthDelimitedPayload(original,
      concatenateBytes([originalFields[0]!.encoded, changedFields[1]!.encoded]));
    return bytesEqual(reconstructed, changed.encoded) ? { encoded: reconstructed, matches: 1 } : untouched;
  }
  if (originalFields.length !== changedFields.length || originalFields.some((field, ordinal) =>
    field.fieldNumber !== changedFields[ordinal]!.fieldNumber || field.wireType !== changedFields[ordinal]!.wireType)) return untouched;
  const comparisons = originalFields.map((field, ordinal) =>
    compareFields(field, changedFields[ordinal]!, path + '/' + field.fieldNumber, budget));
  const matches = comparisons.reduce((total, comparison) => total + comparison.matches, 0);
  return matches === 0 ? untouched : {
    encoded: replaceLengthDelimitedPayload(original, concatenateBytes(comparisons.map(comparison => comparison.encoded))), matches,
  };
}

/** Reports observed descriptor shapes; never establishes reference closure or authorizes a rewrite. */
export function auditNativeDescriptorChanges(baseFields: readonly WireField[], editedFields: readonly WireField[]): NativeDescriptorAudit {
  const roots: NativeDescriptorRootAudit[] = [];
  const budget: ComparisonBudget = { remaining: maximumVisitedPairs };
  for (const rootField of [4, 5, 10]) {
    const original = baseFields.filter(field => field.fieldNumber === rootField);
    const changed = editedFields.filter(field => field.fieldNumber === rootField);
    if (original.length !== 1 || changed.length !== 1 || bytesEqual(original[0]!.encoded, changed[0]!.encoded)) continue;
    const comparison = compareFields(original[0]!, changed[0]!, String(rootField), budget);
    roots.push({ rootField, matchedValueChanges: comparison.matches,
      descriptorOnlyReconstruction: comparison.matches > 0 && bytesEqual(comparison.encoded, changed[0]!.encoded) });
  }
  return { matchedValueChanges: roots.reduce((total, root) => total + root.matchedValueChanges, 0),
    roots, referenceClosureVerified: false };
}
