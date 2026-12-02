import { parseDecorationTrialSource } from './decoration-trial-source.ts';
import type { LocatedTrialDecoration, ParsedDecorationTrialSource } from './decoration-trial-source.ts';
import { transformProperties, vectorsEqual } from './gil.ts';
import type { MergeResolutions, MergeSource, TransformProperty, Vector3 } from './types.ts';
import { writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { replaceFieldBytes, rewritePaths } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

export interface DecorationTrialIssue {
  id: string;
  code: string;
  message: string;
  decorationId?: string;
  rootFields?: number[];
}

export interface DecorationTrialSourceChange {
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

export interface DecorationTrialMergeChange {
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

export interface DecorationTrialConflict {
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

export interface DecorationTransformTrialPlan {
  kind: 'decoration-transform-trial';
  schemaVersion: 1;
  nativeEditorValidation: 'pending';
  base: ParsedDecorationTrialSource['summary'];
  local: ParsedDecorationTrialSource['summary'];
  incoming: ParsedDecorationTrialSource['summary'];
  localChanges: DecorationTrialSourceChange[];
  incomingChanges: DecorationTrialSourceChange[];
  changes: DecorationTrialMergeChange[];
  conflicts: DecorationTrialConflict[];
  blockers: DecorationTrialIssue[];
  warnings: string[];
  status: 'ready' | 'conflicts' | 'blocked';
}

interface TrialPlanState {
  sources: Record<MergeSource, ParsedDecorationTrialSource>;
  changes: DecorationTrialMergeChange[];
  conflicts: DecorationTrialConflict[];
  blockers: DecorationTrialIssue[];
}

const trialPlanStates = new WeakMap<DecorationTransformTrialPlan, TrialPlanState>();
const structureCache = new WeakMap<LocatedTrialDecoration, Uint8Array>();
const mergeSources: readonly MergeSource[] = ['base', 'local', 'incoming'];

function decorationLabel(decoration: LocatedTrialDecoration): string {
  return `Decoration ${decoration.decorationId}`;
}

function recordField(decoration: LocatedTrialDecoration): WireField {
  return decoration.path.at(-1)!.field;
}

function replaceVectors(decoration: LocatedTrialDecoration, replacements: ReadonlyMap<TransformProperty, WireField>): Uint8Array {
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
  if (!decoration.eligible || !location) return recordField(decoration).value;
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

function collectionStructure(source: ParsedDecorationTrialSource): Uint8Array {
  if (!source.collection) return new Uint8Array();
  const decorationsByStart = new Map(source.decorations.map(decoration => [recordField(decoration).start, decoration]));
  const payload = concatenateBytes(source.collectionFields.map(field => {
    const decoration = field.fieldNumber === 2 ? decorationsByStart.get(field.start) : undefined;
    return decoration ? replaceLengthDelimitedPayload(field, decorationStructure(decoration)) : field.encoded;
  }));
  return replaceLengthDelimitedPayload(source.collection, payload);
}

function reconstructChangedCollection(base: ParsedDecorationTrialSource,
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
    const original = recordField(decoration);
    recordReplacements.set(original, replaceLengthDelimitedPayload(original, replaceVectors(decoration, replacements)));
  }
  return replaceLengthDelimitedPayload(base.collection,
    concatenateBytes(base.collectionFields.map(field => recordReplacements.get(field) ?? field.encoded)));
}

function containerMetadataEqual(base: ParsedDecorationTrialSource, changed: ParsedDecorationTrialSource): boolean {
  return bytesEqual(base.container.header.subarray(4, 16), changed.container.header.subarray(4, 16))
    && bytesEqual(base.container.footer, changed.container.footer);
}

function compareSources(base: ParsedDecorationTrialSource, changed: ParsedDecorationTrialSource): {
  changes: DecorationTrialSourceChange[];
  blockers: DecorationTrialIssue[];
} {
  const changes: DecorationTrialSourceChange[] = [];
  const blockers: DecorationTrialIssue[] = [];
  function block(issue: DecorationTrialIssue, label: string): void {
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
        message: 'Decoration deletion and dependent reference changes are outside this trial.' }, `${label} · deleted`);
      continue;
    }
    if (bytesEqual(recordField(decoration).encoded, recordField(changedDecoration).encoded)) continue;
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
            message: 'A transform representation changed without a numeric change; this trial does not normalize or discard those bytes.' }, `${label} · ${property} encoding`);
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
      message: 'Decoration creation, identity allocation and dependent reference changes are outside this trial.' }, `${decorationLabel(decoration)} · added`);
  }
  if (!bytesEqual(collectionStructure(base), collectionStructure(changed))) {
    block({ id: 'decoration-collection', code: 'decoration-collection', rootFields: [27],
      message: 'The decoration collection changed definitions, order, unsupported records or other data outside verified numeric axes.' }, 'Unsupported decoration collection changes');
  } else if (!bytesEqual(reconstructChangedCollection(base, changedDecorations), changed.collection?.encoded ?? new Uint8Array())) {
    block({ id: 'decoration-framing', code: 'transform-framing', rootFields: [27],
      message: 'The changed collection cannot be reconstructed using only the selected transform vectors and required length updates.' }, 'Unsupported decoration framing changes');
  }
  const sameRootLayout = base.rootFields.length === changed.rootFields.length
    && base.rootFields.every((field, index) => field.fieldNumber === changed.rootFields[index]!.fieldNumber
      && field.wireType === changed.rootFields[index]!.wireType);
  if (!sameRootLayout) {
    block({ id: 'root-layout', code: 'root-layout',
      message: 'Save sections must retain their exact order, occurrence and wire type.' }, 'Save structure changed');
  } else {
    for (const [index, field] of base.rootFields.entries()) {
      if (field.fieldNumber === 27 || bytesEqual(field.encoded, changed.rootFields[index]!.encoded)) continue;
      block({ id: `root:${field.fieldNumber}:${index}`, code: 'immutable-root', rootFields: [field.fieldNumber],
        message: `Save section ${field.fieldNumber} changed. This trial requires all non-decoration sections, including parents and save metadata, to remain exact.` }, `Unsupported save section ${field.fieldNumber}`);
    }
  }
  if (!containerMetadataEqual(base, changed)) {
    block({ id: 'container-metadata', code: 'container-metadata',
      message: 'Container metadata changed beyond the two required length words.' }, 'Container metadata changed');
  }
  return { changes, blockers };
}

/** Explicit developer trial; the ordinary merge API does not admit decoration changes. */
export function planDecorationTransformTrial(baseBytes: Uint8Array, localBytes: Uint8Array,
  incomingBytes: Uint8Array): DecorationTransformTrialPlan {
  const sources = { base: parseDecorationTrialSource(baseBytes), local: parseDecorationTrialSource(localBytes),
    incoming: parseDecorationTrialSource(incomingBytes) };
  const localComparison = compareSources(sources.base, sources.local);
  const incomingComparison = compareSources(sources.base, sources.incoming);
  const blockers: DecorationTrialIssue[] = [
    ...localComparison.blockers.map(issue => ({ ...issue, id: `local:${issue.id}`, message: `Local copy: ${issue.message}` })),
    ...incomingComparison.blockers.map(issue => ({ ...issue, id: `incoming:${issue.id}`, message: `Incoming copy: ${issue.message}` })),
  ];
  if (!sources.base.collection) blockers.push({ id: 'missing-decoration-collection', code: 'missing-decoration-collection', rootFields: [27],
    message: 'The common ancestor must contain an initialized decoration collection.' });
  const localDecorations = new Map(sources.local.decorations.map(decoration => [decoration.decorationId, decoration]));
  const incomingDecorations = new Map(sources.incoming.decorations.map(decoration => [decoration.decorationId, decoration]));
  const changes: DecorationTrialMergeChange[] = [];
  const conflicts: DecorationTrialConflict[] = [];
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
          message: 'Both copies make the same numeric edit with different raw encodings; this trial cannot discard either representation.' });
      }
      const source = conflict ? 'conflict' : localChanged && incomingChanged ? 'both' : localChanged ? 'local' : 'incoming';
      changes.push({ id, label, decorationId, parentEntityId: decoration.parentEntityId!, property, base, local, incoming,
        result: conflict ? null : { ...(localChanged ? local : incoming) }, source });
      if (conflict) conflicts.push({ id, kind: 'decoration-transform', label, decorationId,
        parentEntityId: decoration.parentEntityId!, property, base, local, incoming,
        description: `Both copies changed the stored ${property}. Choose one complete vector; individual axes are not combined or averaged.` });
    }
  }
  const plan: DecorationTransformTrialPlan = {
    kind: 'decoration-transform-trial', schemaVersion: 1, nativeEditorValidation: 'pending',
    base: structuredClone(sources.base.summary), local: structuredClone(sources.local.summary), incoming: structuredClone(sources.incoming.summary),
    localChanges: localComparison.changes, incomingChanges: incomingComparison.changes, changes, conflicts, blockers,
    warnings: [
      'This developer trial merges stored parent-local transforms on eligible existing GIL decoration instances only.',
      'All parents, definitions, references, metadata and unknown bytes must remain unchanged.',
      'Native-editor import and re-export validation for this merge path is pending; use a disposable native-editor copy.',
    ],
    status: blockers.length ? 'blocked' : conflicts.length ? 'conflicts' : 'ready',
  };
  trialPlanStates.set(plan, { sources, changes: structuredClone(changes), conflicts: structuredClone(conflicts), blockers: structuredClone(blockers) });
  return plan;
}

function readResolutions(state: TrialPlanState, resolutions: MergeResolutions): Map<string, MergeSource> {
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(resolutions))) {
    throw new TypeError('Trial merge choices must be an object of explicit source selections');
  }
  const conflictIds = new Set(state.conflicts.map(conflict => conflict.id));
  const ownedResolutions = new Map<string, MergeSource>();
  for (const key of Reflect.ownKeys(resolutions)) {
    if (typeof key !== 'string' || !conflictIds.has(key)) throw new TypeError(`Unknown trial merge choice ${String(key)}`);
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key)!;
    if (descriptor.get || descriptor.set || !mergeSources.includes(descriptor.value)) {
      throw new TypeError(`Choose the common ancestor, local copy or incoming copy for ${key}`);
    }
    ownedResolutions.set(key, descriptor.value);
  }
  for (const conflict of state.conflicts) {
    if (!ownedResolutions.has(conflict.id)) throw new SceneFormatError(`Resolve “${conflict.label}” before exporting the trial`);
  }
  return ownedResolutions;
}

function verifyFields(original: readonly WireField[], output: readonly WireField[], changedFields: ReadonlySet<WireField>,
  context: string): void {
  if (original.length !== output.length) throw new SceneFormatError(`Trial verification failed: ${context} field count changed`);
  for (const [index, field] of original.entries()) {
    const actual = output[index]!;
    if (field.fieldNumber !== actual.fieldNumber || field.wireType !== actual.wireType) {
      throw new SceneFormatError(`Trial verification failed: ${context} field order or type changed`);
    }
    const expected = changedFields.has(field) ? replaceLengthDelimitedPayload(field, actual.value) : field.encoded;
    if (!bytesEqual(expected, actual.encoded)) throw new SceneFormatError(`Trial verification failed: ${context} changed unselected bytes or framing`);
  }
}

function verifyOutput(base: ParsedDecorationTrialSource, verified: ParsedDecorationTrialSource,
  selectedVectors: ReadonlyMap<string, ReadonlyMap<TransformProperty, WireField>>): void {
  if (!containerMetadataEqual(base, verified)) throw new SceneFormatError('Trial verification failed: container metadata changed');
  verifyFields(base.rootFields, verified.rootFields, new Set(base.collection ? [base.collection] : []), 'save sections');
  if (!base.collection || !verified.collection) throw new SceneFormatError('Trial verification failed: decoration collection is absent');
  if (base.decorations.length !== verified.decorations.length
    || base.decorations.some((decoration, index) => decoration.decorationId !== verified.decorations[index]!.decorationId)
    || !bytesEqual(collectionStructure(base), collectionStructure(verified))) {
    throw new SceneFormatError('Trial verification failed: decoration identities, order or collection structure changed');
  }
  const selectedRecords = new Set(base.decorations.filter(decoration => selectedVectors.has(decoration.decorationId)).map(recordField));
  verifyFields(base.collectionFields, verified.collectionFields, selectedRecords, 'decoration collection');
  const verifiedDecorations = new Map(verified.decorations.map(decoration => [decoration.decorationId, decoration]));
  for (const decoration of base.decorations) {
    const replacements = selectedVectors.get(decoration.decorationId);
    if (!replacements) continue;
    const actual = verifiedDecorations.get(decoration.decorationId);
    if (!actual?.eligible || !actual.transformLocation || !decoration.transformLocation) {
      throw new SceneFormatError('Trial verification failed: a selected decoration lost eligibility');
    }
    const location = decoration.transformLocation;
    const actualLocation = actual.transformLocation;
    verifyFields(decoration.fields, actual.fields, new Set([location.component.field]), 'decoration record');
    verifyFields(location.component.fields, actualLocation.component.fields, new Set([location.field]), 'transform component');
    const selectedFields = new Set([...replacements.keys()].map(property => location.vectors[property]));
    if (location.fields.length !== actualLocation.fields.length) throw new SceneFormatError('Trial verification failed: transform field count changed');
    for (const [index, field] of location.fields.entries()) {
      const outputField = actualLocation.fields[index]!;
      if (field.fieldNumber !== outputField.fieldNumber || field.wireType !== outputField.wireType
        || (!selectedFields.has(field) && !bytesEqual(field.encoded, outputField.encoded))) {
        throw new SceneFormatError('Trial verification failed: an unselected transform field changed');
      }
    }
    for (const property of transformProperties) {
      const expected = replacements.get(property) ?? location.vectors[property];
      if (!bytesEqual(expected.encoded, actualLocation.vectors[property].encoded)) {
        throw new SceneFormatError('Trial verification failed: a transform vector does not match its selected source');
      }
    }
    if (!bytesEqual(decorationStructure(decoration), decorationStructure(actual))) {
      throw new SceneFormatError('Trial verification failed: decoration structure changed');
    }
  }
}

/** Produces a new file buffer only after every conflict and preservation check succeeds. */
export function resolveDecorationTransformTrial(plan: DecorationTransformTrialPlan, resolutions: MergeResolutions): Uint8Array {
  const state = trialPlanStates.get(plan);
  if (!state) throw new TypeError('This decoration trial plan is no longer available. Compare the three source files again.');
  if (state.blockers.length) throw new SceneFormatError('This decoration trial contains unsupported changes and cannot be exported');
  const ownedResolutions = readResolutions(state, resolutions);
  const decorationsBySource = Object.fromEntries(mergeSources.map(source => [source,
    new Map(state.sources[source].decorations.map(decoration => [decoration.decorationId, decoration]))])) as Record<MergeSource, Map<string, LocatedTrialDecoration>>;
  const selectedVectors = new Map<string, Map<TransformProperty, WireField>>();
  for (const change of state.changes) {
    const source: MergeSource = change.source === 'conflict' ? ownedResolutions.get(change.id)!
      : change.source === 'both' ? 'local' : change.source;
    const vector = decorationsBySource[source].get(change.decorationId)!.transformLocation!.vectors[change.property];
    const replacements = selectedVectors.get(change.decorationId) ?? new Map<TransformProperty, WireField>();
    replacements.set(change.property, vector);
    selectedVectors.set(change.decorationId, replacements);
  }
  const base = state.sources.base;
  const rewrites = base.decorations.flatMap(decoration => {
    const replacements = selectedVectors.get(decoration.decorationId);
    return replacements ? [{ path: decoration.path, payload: replaceVectors(decoration, replacements) }] : [];
  });
  const payload = rewrites.length ? rewritePaths(base.rootFields, rewrites) : base.container.payload;
  const output = writeContainer(base.container, payload);
  verifyOutput(base, parseDecorationTrialSource(output), selectedVectors);
  return output;
}
