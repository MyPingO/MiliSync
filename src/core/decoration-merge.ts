import type { LocatedTrialDecoration, ParsedDecorationTrialSource } from './decoration-trial-source.ts';
import { transformProperties, vectorsEqual } from './gil.ts';
import type { MergeSource, TransformProperty, Vector3 } from './types.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { replaceFieldBytes } from './vendor/scene/fields.ts';
import type { TransformLocation } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

export interface DecorationCollectionIssue {
  id: string;
  code: string;
  message: string;
  decorationId?: string;
  rootFields?: number[];
}

export interface DecorationCollectionChange {
  id: string;
  kind: 'transform' | 'unsupported';
  label: string;
  description: string;
  decorationId?: string;
  property?: TransformProperty;
  before?: Vector3;
  after?: Vector3;
  rootFields?: number[];
}

export interface DecorationVectorChange {
  id: string;
  label: string;
  decorationId: string;
  parentEntityId: string;
  property: TransformProperty;
  base: Vector3;
  local: Vector3;
  incoming: Vector3;
  result: Vector3 | null;
  source: MergeSource | 'both' | 'conflict';
}

export interface DecorationVectorConflict {
  id: string;
  kind: 'decoration-transform';
  label: string;
  description: string;
  decorationId: string;
  parentEntityId: string;
  property: TransformProperty;
  base: Vector3;
  local: Vector3;
  incoming: Vector3;
}

const structureCache = new WeakMap<LocatedTrialDecoration, Uint8Array>();

function decorationLabel(decoration: LocatedTrialDecoration): string {
  return `Decoration ${decoration.decorationId}`;
}

export function decorationRecordField(decoration: LocatedTrialDecoration): WireField {
  return decoration.path.at(-1)!.field;
}

export function replaceDecorationVectors(decoration: LocatedTrialDecoration, replacements: ReadonlyMap<TransformProperty, WireField>): Uint8Array {
  const location = decoration.transformLocation;
  if (!location || !decoration.eligible) throw new SceneFormatError('A selected decoration no longer has an eligible complete transform');
  const targetFields = new Map<WireField, WireField>();
  for (const [property, replacement] of replacements) targetFields.set(location.vectors[property], replacement);
  const transformPayload = concatenateBytes(location.fields.map(field => targetFields.get(field)?.encoded ?? field.encoded));
  const componentPayload = replaceFieldBytes(location.component.fields, location.field,
    replaceLengthDelimitedPayload(location.field, transformPayload));
  return replaceFieldBytes(decoration.fields, location.component.field,
    replaceLengthDelimitedPayload(location.component.field, componentPayload));
}

/** Only verified numeric axes are removed; unknown vector fields remain part of the structural comparison. */
function decorationStructure(decoration: LocatedTrialDecoration): Uint8Array {
  const cached = structureCache.get(decoration);
  if (cached) return cached;
  const location = decoration.transformLocation;
  if (!decoration.eligible || !location) return decorationRecordField(decoration).value;
  const vectorReplacements = new Map<WireField, Uint8Array>();
  for (const property of transformProperties) {
    const vector = location.vectors[property];
    const unknownFields = parseWireMessage(vector.value).filter(field => ![1, 2, 3].includes(field.fieldNumber));
    vectorReplacements.set(vector, replaceLengthDelimitedPayload(vector,
      concatenateBytes(unknownFields.map(field => field.encoded))));
  }
  const transformPayload = concatenateBytes(location.fields.map(field => vectorReplacements.get(field) ?? field.encoded));
  const componentPayload = replaceFieldBytes(location.component.fields, location.field,
    replaceLengthDelimitedPayload(location.field, transformPayload));
  const structure = replaceFieldBytes(decoration.fields, location.component.field,
    replaceLengthDelimitedPayload(location.component.field, componentPayload));
  structureCache.set(decoration, structure);
  return structure;
}

export function decorationCollectionStructure(source: ParsedDecorationTrialSource): Uint8Array {
  if (!source.collection) return new Uint8Array();
  const decorationsByStart = new Map(source.decorations.map(decoration => [decorationRecordField(decoration).start, decoration]));
  const payload = concatenateBytes(source.collectionFields.map(field => {
    const decoration = field.fieldNumber === 2 ? decorationsByStart.get(field.start) : undefined;
    return decoration ? replaceLengthDelimitedPayload(field, decorationStructure(decoration)) : field.encoded;
  }));
  return replaceLengthDelimitedPayload(source.collection, payload);
}

function reconstructChangedDecorationCollection(base: ParsedDecorationTrialSource,
  changedDecorations: ReadonlyMap<string, LocatedTrialDecoration>): Uint8Array {
  if (!base.collection) return new Uint8Array();
  const recordReplacements = new Map<WireField, Uint8Array>();
  for (const decoration of base.decorations) {
    const changed = changedDecorations.get(decoration.decorationId);
    if (!decoration.eligible || !changed?.eligible || !decoration.transform || !changed.transform
      || !changed.transformLocation) continue;
    const replacements = new Map<TransformProperty, WireField>();
    for (const property of transformProperties) {
      if (!vectorsEqual(decoration.transform[property], changed.transform[property])) {
        replacements.set(property, changed.transformLocation.vectors[property]);
      }
    }
    if (replacements.size === 0) continue;
    const original = decorationRecordField(decoration);
    recordReplacements.set(original, replaceLengthDelimitedPayload(original, replaceDecorationVectors(decoration, replacements)));
  }
  return replaceLengthDelimitedPayload(base.collection,
    concatenateBytes(base.collectionFields.map(field => recordReplacements.get(field) ?? field.encoded)));
}

export function containerMetadataEqual(base: Pick<ParsedDecorationTrialSource, 'container'>, changed: Pick<ParsedDecorationTrialSource, 'container'>): boolean {
  return bytesEqual(base.container.header.subarray(4, 16), changed.container.header.subarray(4, 16))
    && bytesEqual(base.container.footer, changed.container.footer);
}

export function compareDecorationCollections(base: ParsedDecorationTrialSource, changed: ParsedDecorationTrialSource): {
  changes: DecorationCollectionChange[];
  blockers: DecorationCollectionIssue[];
} {
  const changes: DecorationCollectionChange[] = [];
  const blockers: DecorationCollectionIssue[] = [];
  function block(issue: DecorationCollectionIssue, label: string): void {
    blockers.push(issue);
    changes.push({ id: issue.id, kind: 'unsupported', label, description: issue.message,
      ...(issue.decorationId ? { decorationId: issue.decorationId } : {}),
      ...(issue.rootFields ? { rootFields: issue.rootFields } : {}) });
  }
  const baseDecorations = new Map(base.decorations.map(decoration => [decoration.decorationId, decoration]));
  const changedDecorations = new Map(changed.decorations.map(decoration => [decoration.decorationId, decoration]));
  for (const decoration of base.decorations) {
    const changedDecoration = changedDecorations.get(decoration.decorationId);
    const decorationId = decoration.decorationId;
    const label = decorationLabel(decoration);
    if (!changedDecoration) {
      block({ id: `deleted:${decorationId}`, code: 'decoration-deleted', decorationId,
        message: 'Decoration deletion and dependent reference changes are outside verified decoration-transform support.' }, `${label} · deleted`);
      continue;
    }
    if (bytesEqual(decorationRecordField(decoration).encoded, decorationRecordField(changedDecoration).encoded)) continue;
    if (!decoration.eligible || !changedDecoration.eligible) {
      block({ id: `ineligible:${decorationId}`, code: 'ineligible-decoration', decorationId,
        message: 'An edited decoration does not satisfy the verified instance, model, ownership, metadata and transform requirements in both sources.' }, `${label} · unsupported record`);
      continue;
    }
    if (!bytesEqual(decorationStructure(decoration), decorationStructure(changedDecoration))) {
      block({ id: `record:${decorationId}`, code: 'decoration-structure', decorationId,
        message: 'Names, models, parent references, components and unknown bytes must remain unchanged.' }, `${label} · unsupported data`);
    }
    for (const property of transformProperties) {
      const before = decoration.transform![property];
      const after = changedDecoration.transform![property];
      if (vectorsEqual(before, after)) {
        if (!bytesEqual(decoration.transformLocation!.vectors[property].encoded,
          changedDecoration.transformLocation!.vectors[property].encoded)) {
          block({ id: `encoding:${decorationId}:${property}`, code: 'transform-encoding', decorationId,
            message: 'A transform representation changed without a numeric change; this merge does not normalize or discard those bytes.' }, `${label} · ${property} encoding`);
        }
        continue;
      }
      changes.push({ id: `decoration-transform:${decorationId}:${property}`, kind: 'transform', decorationId, property,
        label: `${label} · ${property}`, description: `Changed the complete stored parent-local ${property} vector.`,
        before: { ...before }, after: { ...after } });
    }
  }
  for (const decoration of changed.decorations) {
    if (baseDecorations.has(decoration.decorationId)) continue;
    block({ id: `added:${decoration.decorationId}`, code: 'decoration-added', decorationId: decoration.decorationId,
      message: 'Decoration creation, identity allocation and dependent reference changes are outside verified decoration-transform support.' }, `${decorationLabel(decoration)} · added`);
  }
  if (!bytesEqual(decorationCollectionStructure(base), decorationCollectionStructure(changed))) {
    block({ id: 'decoration-collection', code: 'decoration-collection', rootFields: [27],
      message: 'The decoration collection changed definitions, order, unsupported records or other data outside verified numeric axes.' }, 'Unsupported decoration collection changes');
  } else if (!bytesEqual(reconstructChangedDecorationCollection(base, changedDecorations), changed.collection?.encoded ?? new Uint8Array())) {
    block({ id: 'decoration-framing', code: 'transform-framing', rootFields: [27],
      message: 'The changed collection cannot be reconstructed using only the selected transform vectors and required length updates.' }, 'Unsupported decoration framing changes');
  }
  return { changes, blockers };
}

export function planDecorationVectors(sources: Record<MergeSource, ParsedDecorationTrialSource>): {
  changes: DecorationVectorChange[];
  conflicts: DecorationVectorConflict[];
  blockers: DecorationCollectionIssue[];
} {
  const blockers: DecorationCollectionIssue[] = [];
  const localDecorations = new Map(sources.local.decorations.map(decoration => [decoration.decorationId, decoration]));
  const incomingDecorations = new Map(sources.incoming.decorations.map(decoration => [decoration.decorationId, decoration]));
  const changes: DecorationVectorChange[] = [];
  const conflicts: DecorationVectorConflict[] = [];
  for (const decoration of sources.base.decorations) {
    const decorationId = decoration.decorationId;
    const localDecoration = localDecorations.get(decorationId);
    const incomingDecoration = incomingDecorations.get(decorationId);
    if (!decoration.eligible || !localDecoration?.eligible || !incomingDecoration?.eligible) continue;
    for (const property of transformProperties) {
      const base = { ...decoration.transform![property] };
      const local = { ...localDecoration.transform![property] };
      const incoming = { ...incomingDecoration.transform![property] };
      const localChanged = !vectorsEqual(base, local);
      const incomingChanged = !vectorsEqual(base, incoming);
      if (!localChanged && !incomingChanged) continue;
      const id = `decoration-transform:${decorationId}:${property}`;
      const label = `${decorationLabel(decoration)} · ${property}`;
      const conflict = localChanged && incomingChanged && !vectorsEqual(local, incoming);
      if (localChanged && incomingChanged && !conflict
        && !bytesEqual(localDecoration.transformLocation!.vectors[property].encoded, incomingDecoration.transformLocation!.vectors[property].encoded)) {
        blockers.push({ id: `concurrent-encoding:${decorationId}:${property}`, code: 'concurrent-transform-encoding', decorationId,
          message: 'Both copies make the same numeric edit with different raw encodings; this merge cannot discard either representation.' });
      }
      const source = conflict ? 'conflict' : localChanged && incomingChanged ? 'both' : localChanged ? 'local' : 'incoming';
      changes.push({ id, label, decorationId, parentEntityId: decoration.parentEntityId!, property, base, local, incoming,
        result: conflict ? null : { ...(localChanged ? local : incoming) }, source });
      if (conflict) conflicts.push({ id, kind: 'decoration-transform', label, decorationId,
        parentEntityId: decoration.parentEntityId!, property, base, local, incoming,
        description: `Both copies changed the stored ${property}. Choose one complete vector; individual axes are not combined or averaged.` });
    }
  }
  return { changes, conflicts, blockers };
}

export function verifyPreservedFields(original: readonly WireField[], output: readonly WireField[], changedFields: ReadonlySet<WireField>,
  context: string): void {
  if (original.length !== output.length) throw new SceneFormatError(`Merge verification failed: ${context} field count changed`);
  for (const [index, field] of original.entries()) {
    const actual = output[index]!;
    if (field.fieldNumber !== actual.fieldNumber || field.wireType !== actual.wireType) {
      throw new SceneFormatError(`Merge verification failed: ${context} field order or type changed`);
    }
    const expected = changedFields.has(field) ? replaceLengthDelimitedPayload(field, actual.value) : field.encoded;
    if (!bytesEqual(expected, actual.encoded)) throw new SceneFormatError(`Merge verification failed: ${context} changed unselected bytes or framing`);
  }
}

export function verifyTransformRecord(originalFields: readonly WireField[], location: TransformLocation,
  outputFields: readonly WireField[], actualLocation: TransformLocation,
  replacements: ReadonlyMap<TransformProperty, WireField>): void {
  verifyPreservedFields(originalFields, outputFields, new Set([location.component.field]), 'transform record');
  verifyPreservedFields(location.component.fields, actualLocation.component.fields, new Set([location.field]), 'transform component');
  const selectedFields = new Set([...replacements.keys()].map(property => location.vectors[property]));
  if (location.fields.length !== actualLocation.fields.length) throw new SceneFormatError('Merge verification failed: transform field count changed');
  for (const [index, field] of location.fields.entries()) {
    const outputField = actualLocation.fields[index]!;
    if (field.fieldNumber !== outputField.fieldNumber || field.wireType !== outputField.wireType
      || (!selectedFields.has(field) && !bytesEqual(field.encoded, outputField.encoded))) {
      throw new SceneFormatError('Merge verification failed: an unselected transform field changed');
    }
  }
  for (const property of transformProperties) {
    const expected = replacements.get(property) ?? location.vectors[property];
    if (!bytesEqual(expected.encoded, actualLocation.vectors[property].encoded)) {
      throw new SceneFormatError('Merge verification failed: a transform vector does not match its selected source');
    }
  }
}

export function verifyDecorationCollection(base: ParsedDecorationTrialSource, verified: ParsedDecorationTrialSource,
  selectedVectors: ReadonlyMap<string, ReadonlyMap<TransformProperty, WireField>>): void {
  if (!base.collection || !verified.collection) throw new SceneFormatError('Merge verification failed: decoration collection is absent');
  if (base.decorations.length !== verified.decorations.length
    || base.decorations.some((decoration, index) => decoration.decorationId !== verified.decorations[index]!.decorationId)
    || !bytesEqual(decorationCollectionStructure(base), decorationCollectionStructure(verified))) {
    throw new SceneFormatError('Merge verification failed: decoration identities, order or collection structure changed');
  }
  const selectedRecords = new Set(base.decorations.filter(decoration => selectedVectors.has(decoration.decorationId)).map(decorationRecordField));
  verifyPreservedFields(base.collectionFields, verified.collectionFields, selectedRecords, 'decoration collection');
  const verifiedDecorations = new Map(verified.decorations.map(decoration => [decoration.decorationId, decoration]));
  for (const decoration of base.decorations) {
    const replacements = selectedVectors.get(decoration.decorationId);
    if (!replacements) continue;
    const actual = verifiedDecorations.get(decoration.decorationId);
    if (!actual?.eligible || !actual.transformLocation || !decoration.transformLocation) {
      throw new SceneFormatError('Merge verification failed: a selected decoration lost eligibility');
    }
    verifyTransformRecord(decoration.fields, decoration.transformLocation, actual.fields, actual.transformLocation, replacements);
    if (!bytesEqual(decorationStructure(decoration), decorationStructure(actual))) {
      throw new SceneFormatError('Merge verification failed: decoration structure changed');
    }
  }
}
