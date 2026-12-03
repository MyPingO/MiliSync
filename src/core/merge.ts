import { writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { isNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import { replaceFieldBytes, rewritePaths } from './vendor/scene/fields.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import { collectionStructure, entityStructure, envelopesEqual, metadataBytes, metadataRootFields, parseGil, transformProperties, vectorsEqual } from './gil.ts';
import type { ParsedGil } from './gil.ts';
import { locateDecorationTrialSource } from './decoration-trial-source.ts';
import type { LocatedTrialDecoration, ParsedDecorationTrialSource } from './decoration-trial-source.ts';
import { compareDecorationCollections, containerMetadataEqual, planDecorationVectors, replaceDecorationVectors,
  verifyDecorationCollection, verifyPreservedFields, verifyTransformRecord } from './decoration-merge.ts';
import { tryStandaloneAdditionPlan, standaloneAdditionComparison, resolveStandaloneAdditionPlan } from './standalone-addition-integration.ts';
import type { DecorationTransformTarget, EntityTransformTarget, GilChange, GilComparison, MergeChange, MergeConflict,
  MergeIssue, MergePlan, MergeResolutions, MergeSource, TransformProperty } from './types.ts';

interface PlanState {
  sources: Record<MergeSource, ParsedGil>;
  decorations: Record<MergeSource, ParsedDecorationTrialSource> | null;
  changes: MergeChange[];
  conflicts: MergeConflict[];
  blockers: MergeIssue[];
}

const planStates = new WeakMap<MergePlan, PlanState>();
const metadataWarning = 'Save sections 40 and 46 are not fully understood. Selecting a source keeps its complete save envelope and discards envelope changes from the other versions. All three original files remain available; test the new file in the native editor.';
const decorationParseIssue: MergeIssue = { id: 'decoration-data', code: 'unsupported-decoration-data', rootFields: [27],
  message: 'The changed decoration collection could not be validated within the supported format and inspection limits. Export is blocked; the original files are unchanged.' };

function entityLabel(entity: LocatedObject): string {
  return entity.object.name?.trim() || `Object ${entity.object.entityId}`;
}

function entityTarget(entity: LocatedObject): EntityTransformTarget {
  return { kind: 'entity', entityId: entity.object.entityId, name: entity.object.name };
}

function decorationTarget(decoration: LocatedTrialDecoration,
  parents: ReadonlyMap<string, LocatedObject>): DecorationTransformTarget | undefined {
  const parent = decoration.parentEntityId === null ? undefined : parents.get(decoration.parentEntityId);
  if (!parent) return undefined;
  return { kind: 'decoration', decorationId: decoration.decorationId, name: decoration.name,
    parentEntityId: parent.object.entityId, parentName: parent.object.name, coordinateSpace: 'parent-local' };
}

function decorationLabel(target: DecorationTransformTarget): string {
  return target.name?.trim() || `Decoration ${target.decorationId}`;
}

function decorationCollectionsEqual(first: ParsedGil, second: ParsedGil): boolean {
  const firstCollections = first.rootFields.filter(field => field.fieldNumber === 27);
  const secondCollections = second.rootFields.filter(field => field.fieldNumber === 27);
  return firstCollections.length === secondCollections.length
    && firstCollections.every((field, ordinal) => bytesEqual(field.encoded, secondCollections[ordinal]!.encoded));
}

function parentContextIssues(base: ParsedGil, changedSources: readonly ParsedGil[],
  decorations: readonly LocatedTrialDecoration[], editedIdentities: Iterable<string>): MergeIssue[] {
  const baseParents = new Map(base.entities.map(entity => [entity.object.entityId, entity]));
  const changedParents = changedSources.map(source => new Map(source.entities.map(entity => [entity.object.entityId, entity])));
  const decorationsByIdentity = new Map(decorations.map(decoration => [decoration.decorationId, decoration]));
  const issues: MergeIssue[] = [];
  for (const decorationId of new Set(editedIdentities)) {
    const decoration = decorationsByIdentity.get(decorationId);
    if (!decoration || decoration.parentEntityId === null) continue;
    const parent = baseParents.get(decoration.parentEntityId);
    const changed = !parent || changedParents.some(parents => {
      const candidate = parents.get(decoration.parentEntityId!);
      return !candidate || !bytesEqual(parent.path.at(-1)!.field.encoded, candidate.path.at(-1)!.field.encoded);
    });
    if (!changed) continue;
    const target = decorationTarget(decoration, baseParents);
    issues.push({ id: `decoration-parent-context:${decorationId}`, code: 'decoration-parent-context', decorationId,
      rootFields: [5, 27], ...(target ? { target } : {}),
      message: 'An edited decoration requires its complete parent record to remain unchanged in both copies. Parent transforms, record data and framing cannot change alongside this child edit.' });
  }
  return issues;
}

function fieldGroup(parsed: ParsedGil, fieldNumber: number): Uint8Array {
  return concatenateBytes(parsed.rootFields.filter(field => field.fieldNumber === fieldNumber).map(field => field.encoded));
}

function reconstructChangedCollection(base: ParsedGil, changedEntities: ReadonlyMap<string, LocatedObject>): Uint8Array {
  if (!base.collection) return new Uint8Array();
  const replacements = new Map<WireField, Uint8Array>();
  for (const baseEntity of base.entities) {
    const changedEntity = changedEntities.get(baseEntity.object.entityId);
    if (!baseEntity.object.transform || !changedEntity?.object.transform || !changedEntity.transformLocation) continue;
    const vectors = new Map<TransformProperty, WireField>();
    for (const property of transformProperties) {
      if (!vectorsEqual(baseEntity.object.transform[property], changedEntity.object.transform[property])) {
        vectors.set(property, changedEntity.transformLocation.vectors[property]);
      }
    }
    if (!vectors.size) continue;
    const record = baseEntity.path.at(-1)!.field;
    replacements.set(record, replaceLengthDelimitedPayload(record, replaceVectors(baseEntity, vectors)));
  }
  const payload = concatenateBytes(base.collectionFields.map(field => replacements.get(field) ?? field.encoded));
  return replaceLengthDelimitedPayload(base.collection, payload);
}

function compareParsed(base: ParsedGil, changed: ParsedGil,
  decorations?: { base: ParsedDecorationTrialSource; changed: ParsedDecorationTrialSource }): GilComparison {
  const changes: GilChange[] = [];
  const blockers: MergeIssue[] = [];
  const recordBlocker = (issue: MergeIssue, label: string) => {
    blockers.push(issue);
    changes.push({ id: issue.id, kind: 'unsupported', label, description: issue.message,
      ...(issue.entityId ? { entityId: issue.entityId } : {}), ...(issue.decorationId ? { decorationId: issue.decorationId } : {}),
      ...(issue.target ? { target: issue.target } : {}), ...(issue.rootFields ? { rootFields: issue.rootFields } : {}) });
  };
  const baseEntities = new Map(base.entities.map(entity => [entity.object.entityId, entity]));
  const changedEntities = new Map(changed.entities.map(entity => [entity.object.entityId, entity]));
  for (const entity of base.entities) {
    if (!changedEntities.has(entity.object.entityId)) {
      recordBlocker({ id: `deleted:${entity.object.entityId}`, code: 'entity-deleted', entityId: entity.object.entityId,
        message: `${entityLabel(entity)} was deleted. This version cannot merge object deletion or its dependent references.` }, `${entityLabel(entity)} · deleted`);
    }
  }
  for (const entity of changed.entities) {
    if (!baseEntities.has(entity.object.entityId)) {
      recordBlocker({ id: `added:${entity.object.entityId}`, code: 'entity-added', entityId: entity.object.entityId,
        message: `${entityLabel(entity)} was added. This addition is outside a verified complete standalone-addition merge. Review the structural blockers before exporting.` }, `${entityLabel(entity)} · added`);
    }
  }
  for (const [entityId, baseEntity] of baseEntities) {
    const changedEntity = changedEntities.get(entityId);
    if (!changedEntity) continue;
    if (!bytesEqual(entityStructure(baseEntity), entityStructure(changedEntity))) {
      recordBlocker({ id: `record:${entityId}`, code: 'entity-structure', entityId,
        message: `${entityLabel(baseEntity)} has changes outside supported transform values. Names, references, components and unknown fields must remain unchanged.` }, `${entityLabel(baseEntity)} · unsupported object data`);
    }
    if (!baseEntity.object.transform || !changedEntity.object.transform || !baseEntity.transformLocation || !changedEntity.transformLocation) continue;
    for (const property of transformProperties) {
      const before = baseEntity.object.transform[property];
      const after = changedEntity.object.transform[property];
      const vectorBytesChanged = !bytesEqual(baseEntity.transformLocation.vectors[property].encoded, changedEntity.transformLocation.vectors[property].encoded);
      if (vectorsEqual(before, after)) {
        if (vectorBytesChanged) {
          recordBlocker({ id: `encoding:${entityId}:${property}`, code: 'transform-encoding', entityId,
            message: `${entityLabel(baseEntity)} has a different ${property} representation without a numeric change. This version does not normalize or discard those bytes.` }, `${entityLabel(baseEntity)} · ${property} encoding`);
        }
        continue;
      }
      if (!isNativeObjectIdentity(BigInt(entityId))) {
        recordBlocker({ id: `system:${entityId}:${property}`, code: 'system-transform', entityId,
          message: `${entityLabel(baseEntity)} is outside the verified placed-object identity namespace. Its transform cannot be merged.` }, `${entityLabel(baseEntity)} · unsupported transform`);
        continue;
      }
      changes.push({ id: `transform:${entityId}:${property}`, kind: 'transform', entityId, target: entityTarget(baseEntity), property,
        label: `${entityLabel(baseEntity)} · ${property}`, description: `Changed the complete ${property} vector.`, before: { ...before }, after: { ...after } });
    }
  }
  if (decorations) {
    const comparison = compareDecorationCollections(decorations.base, decorations.changed);
    const baseDecorations = new Map(decorations.base.decorations.map(decoration => [decoration.decorationId, decoration]));
    const changedDecorations = new Map(decorations.changed.decorations.map(decoration => [decoration.decorationId, decoration]));
    function targetFor(decorationId: string | undefined): DecorationTransformTarget | undefined {
      if (decorationId === undefined) return undefined;
      const original = baseDecorations.get(decorationId);
      const current = changedDecorations.get(decorationId);
      return original ? decorationTarget(original, baseEntities) : current ? decorationTarget(current, changedEntities) : undefined;
    }
    for (const change of comparison.changes) {
      const target = targetFor(change.decorationId);
      changes.push({ ...change, id: change.kind === 'transform' ? change.id : `decoration:${change.id}`,
        ...(target ? { target, label: `${decorationLabel(target)} · ${change.property ?? 'unsupported decoration data'}` } : {}) });
    }
    for (const issue of comparison.blockers) {
      const target = targetFor(issue.decorationId);
      blockers.push({ ...issue, id: `decoration:${issue.id}`, ...(target ? { target } : {}) });
    }
    const editedIdentities = comparison.changes.filter(change => change.kind === 'transform').map(change => change.decorationId!);
    for (const issue of parentContextIssues(base, [changed], decorations.base.decorations, editedIdentities)) {
      recordBlocker(issue, 'Decoration parent changed');
    }
    if (!containerMetadataEqual(base, changed)) {
      recordBlocker({ id: 'container-metadata', code: 'container-metadata',
        message: 'Container metadata changed beyond the two required length words.' }, 'Container metadata changed');
    }
  }
  if (baseEntities.size === changedEntities.size && [...baseEntities.keys()].every(identity => changedEntities.has(identity))) {
    const bodyStructureChanged = base.entities.some(entity => !bytesEqual(entityStructure(entity), entityStructure(changedEntities.get(entity.object.entityId)!)));
    if (!bodyStructureChanged && !bytesEqual(collectionStructure(base), collectionStructure(changed))) {
      recordBlocker({ id: 'entity-collection', code: 'entity-collection', rootFields: [5],
        message: 'The entity collection changed order, framing or other opaque data. This version preserves the original collection structure.' }, 'Object collection changed');
    } else if (!bodyStructureChanged && !bytesEqual(reconstructChangedCollection(base, changedEntities), changed.collection?.encoded ?? new Uint8Array())) {
      recordBlocker({ id: 'transform-framing', code: 'transform-framing', rootFields: [5],
        message: 'The object collection contains byte changes beyond the selected transform vectors and required length updates. This version does not discard or normalize those framing changes.' }, 'Object encoding changed');
    }
  }
  const baseRoots = base.rootFields.filter(field => !metadataRootFields.includes(field.fieldNumber));
  const changedRoots = changed.rootFields.filter(field => !metadataRootFields.includes(field.fieldNumber));
  const sameRootLayout = baseRoots.length === changedRoots.length
    && baseRoots.every((field, index) => field.fieldNumber === changedRoots[index]!.fieldNumber && field.wireType === changedRoots[index]!.wireType);
  if (!sameRootLayout) {
    recordBlocker({ id: 'root-layout', code: 'root-layout', message: 'Save sections were added, removed or reordered outside the supported metadata envelope.' }, 'Save structure changed');
  } else {
    for (const [index, field] of baseRoots.entries()) {
      if (field.fieldNumber === 5 || (field.fieldNumber === 27 && decorations)
        || bytesEqual(field.encoded, changedRoots[index]!.encoded)) continue;
      recordBlocker({ id: `root:${field.fieldNumber}:${index}`, code: 'opaque-root', rootFields: [field.fieldNumber],
        message: `Save section ${field.fieldNumber} changed. Its content and dependencies are not supported for merging.` }, `Unsupported save section ${field.fieldNumber}`);
    }
  }
  if (!envelopesEqual(base, changed) && sameRootLayout) {
    const changedFields = metadataRootFields.filter(fieldNumber => !bytesEqual(fieldGroup(base, fieldNumber), fieldGroup(changed, fieldNumber)));
    const rootFields = changedFields.length ? changedFields : [...metadataRootFields];
    changes.push({ id: 'save-envelope', kind: 'metadata', label: 'Other save data', rootFields,
      description: 'Opaque save metadata changed. A merge requires one explicit source for the complete save envelope.' });
  }
  return { base: structuredClone(base.summary), changed: structuredClone(changed.summary), changes, blockers, hasChanges: !bytesEqual(base.bytes, changed.bytes) };
}

export function compareGil(base: Uint8Array, changed: Uint8Array): GilComparison {
  const original = parseGil(base);
  const current = parseGil(changed);
  const additionAttempt = tryStandaloneAdditionPlan({ base: original, local: current, incoming: original });
  if (additionAttempt?.plan) return standaloneAdditionComparison(additionAttempt.plan, original, current);
  function includeAdditionDiagnostics(comparison: GilComparison): GilComparison {
    for (const issue of additionAttempt?.blockers ?? []) {
      comparison.blockers.push(issue);
      comparison.changes.push({ ...issue, kind: 'unsupported', label: 'Unsupported object addition', description: issue.message });
    }
    return comparison;
  }
  if (decorationCollectionsEqual(original, current)) return includeAdditionDiagnostics(compareParsed(original, current));
  let decorations: { base: ParsedDecorationTrialSource; changed: ParsedDecorationTrialSource };
  try {
    decorations = { base: locateDecorationTrialSource(original), changed: locateDecorationTrialSource(current) };
  } catch {
    const comparison = compareParsed(original, current);
    comparison.blockers.push(structuredClone(decorationParseIssue));
    comparison.changes.push({ ...structuredClone(decorationParseIssue), kind: 'unsupported', label: 'Unsupported decoration data',
      description: decorationParseIssue.message });
    return includeAdditionDiagnostics(comparison);
  }
  return includeAdditionDiagnostics(compareParsed(original, current, decorations));
}

export function planMerge(baseBytes: Uint8Array, localBytes: Uint8Array, incomingBytes: Uint8Array): MergePlan {
  const sources = { base: parseGil(baseBytes), local: parseGil(localBytes), incoming: parseGil(incomingBytes) };
  const additionAttempt = tryStandaloneAdditionPlan(sources);
  if (additionAttempt?.plan) return additionAttempt.plan;
  let decorations: PlanState['decorations'] = null;
  let decorationFailure = false;
  if (!decorationCollectionsEqual(sources.base, sources.local) || !decorationCollectionsEqual(sources.base, sources.incoming)) {
    try {
      decorations = { base: locateDecorationTrialSource(sources.base), local: locateDecorationTrialSource(sources.local),
        incoming: locateDecorationTrialSource(sources.incoming) };
    } catch {
      decorationFailure = true;
    }
  }
  const localComparison = compareParsed(sources.base, sources.local,
    decorations ? { base: decorations.base, changed: decorations.local } : undefined);
  const incomingComparison = compareParsed(sources.base, sources.incoming,
    decorations ? { base: decorations.base, changed: decorations.incoming } : undefined);
  const blockers: MergeIssue[] = [
    ...localComparison.blockers.map(issue => ({ ...issue, id: `local:${issue.id}`, message: `Your copy: ${issue.message}` })),
    ...incomingComparison.blockers.map(issue => ({ ...issue, id: `incoming:${issue.id}`, message: `Incoming copy: ${issue.message}` })),
    ...(additionAttempt?.blockers ?? []),
  ];
  if (decorationFailure) blockers.push(structuredClone(decorationParseIssue));
  if (!sources.base.collection) blockers.push({ id: 'missing-collection', code: 'missing-collection', message: 'Choose an initialized GIL save with an entity collection as the common ancestor.' });
  const localEntities = new Map(sources.local.entities.map(entity => [entity.object.entityId, entity]));
  const incomingEntities = new Map(sources.incoming.entities.map(entity => [entity.object.entityId, entity]));
  const baseIdentities = new Set(sources.base.entities.map(entity => entity.object.entityId));
  for (const [entityId, localEntity] of localEntities) {
    if (baseIdentities.has(entityId)) continue;
    const incomingEntity = incomingEntities.get(entityId);
    if (!incomingEntity || bytesEqual(localEntity.path.at(-1)!.field.encoded, incomingEntity.path.at(-1)!.field.encoded)) continue;
    blockers.push({ id: `entity-addition-collision:${entityId}`, code: 'entity-addition-collision', entityId,
      target: entityTarget(localEntity), rootFields: [5, 6],
      message: 'The copies contain different newly observed object records with the same entity ID. Identity and reference planning is required; this version does not remap or export either addition.' });
  }
  const changes: MergeChange[] = [];
  const conflicts: MergeConflict[] = [];
  for (const baseEntity of sources.base.entities) {
    const entityId = baseEntity.object.entityId;
    const localEntity = localEntities.get(entityId);
    const incomingEntity = incomingEntities.get(entityId);
    if (!isNativeObjectIdentity(BigInt(entityId)) || !baseEntity.object.transform || !localEntity?.object.transform || !incomingEntity?.object.transform) continue;
    for (const property of transformProperties) {
      const base = { ...baseEntity.object.transform[property] };
      const local = { ...localEntity.object.transform[property] };
      const incoming = { ...incomingEntity.object.transform[property] };
      const localChanged = !vectorsEqual(base, local);
      const incomingChanged = !vectorsEqual(base, incoming);
      if (!localChanged && !incomingChanged) continue;
      const id = `transform:${entityId}:${property}`;
      const label = `${entityLabel(baseEntity)} · ${property}`;
      const conflict = localChanged && incomingChanged && !vectorsEqual(local, incoming);
      if (localChanged && incomingChanged && !conflict
        && !bytesEqual(localEntity.transformLocation!.vectors[property].encoded, incomingEntity.transformLocation!.vectors[property].encoded)) {
        blockers.push({ id: `concurrent-encoding:${entityId}:${property}`, code: 'concurrent-transform-encoding', entityId,
          message: `${label} has equal numeric edits with different raw encodings. This version cannot choose one encoding without discarding the other.` });
      }
      const source = conflict ? 'conflict' : localChanged && incomingChanged ? 'both' : localChanged ? 'local' : 'incoming';
      changes.push({ id, label, entityId, target: entityTarget(baseEntity), property, base, local, incoming, result: conflict ? null : { ...(localChanged ? local : incoming) }, source });
      if (conflict) conflicts.push({ id, kind: 'transform', label, entityId, target: entityTarget(baseEntity), property, base, local, incoming,
        description: `Both copies changed this object's ${property}. Choose one complete vector; the tool never averages or combines individual axes.` });
    }
  }
  if (decorations) {
    const vectorPlan = planDecorationVectors(decorations);
    const baseDecorations = new Map(decorations.base.decorations.map(decoration => [decoration.decorationId, decoration]));
    const baseParents = new Map(sources.base.entities.map(entity => [entity.object.entityId, entity]));
    function targetFor(decorationId: string): DecorationTransformTarget {
      const decoration = baseDecorations.get(decorationId)!;
      const target = decorationTarget(decoration, baseParents);
      if (!target) throw new SceneFormatError('A supported decoration has no verified parent context');
      return target;
    }
    for (const change of vectorPlan.changes) {
      const target = targetFor(change.decorationId);
      changes.push({ id: change.id, label: `${decorationLabel(target)} · ${change.property}`, decorationId: change.decorationId,
        target, property: change.property, base: change.base, local: change.local, incoming: change.incoming,
        result: change.result, source: change.source });
    }
    for (const conflict of vectorPlan.conflicts) {
      const target = targetFor(conflict.decorationId);
      conflicts.push({ id: conflict.id, kind: 'decoration-transform', label: `${decorationLabel(target)} · ${conflict.property}`,
        decorationId: conflict.decorationId, target, property: conflict.property, base: conflict.base, local: conflict.local,
        incoming: conflict.incoming, description: `Both copies changed this decoration's parent-local ${conflict.property}. Choose one complete vector; individual axes are not combined or averaged.` });
    }
    for (const issue of vectorPlan.blockers) {
      blockers.push({ ...issue, id: `decoration:${issue.id}`,
        ...(issue.decorationId ? { target: targetFor(issue.decorationId) } : {}) });
    }
    const editedIdentities = [...localComparison.changes, ...incomingComparison.changes]
      .filter(change => change.kind === 'transform' && change.decorationId !== undefined).map(change => change.decorationId!);
    for (const issue of parentContextIssues(sources.base, [sources.local, sources.incoming], decorations.base.decorations, editedIdentities)) {
      if (!blockers.some(existing => existing.code === issue.code && existing.decorationId === issue.decorationId)) blockers.push(issue);
    }
  }
  if (!envelopesEqual(sources.base, sources.local) || !envelopesEqual(sources.base, sources.incoming)) {
    const changedFields = metadataRootFields.filter(fieldNumber => !bytesEqual(fieldGroup(sources.base, fieldNumber), fieldGroup(sources.local, fieldNumber))
      || !bytesEqual(fieldGroup(sources.base, fieldNumber), fieldGroup(sources.incoming, fieldNumber)));
    const rootFields = changedFields.length ? changedFields : [...metadataRootFields];
    conflicts.push({ id: 'save-envelope', kind: 'metadata', label: 'Choose the save envelope', description: metadataWarning, rootFields,
      base: `Common ancestor · ${metadataBytes(sources.base).byteLength} metadata bytes`,
      local: `Your copy · ${metadataBytes(sources.local).byteLength} metadata bytes`,
      incoming: `Incoming copy · ${metadataBytes(sources.incoming).byteLength} metadata bytes` });
  }
  const plan: MergePlan = {
    base: structuredClone(sources.base.summary), local: structuredClone(sources.local.summary), incoming: structuredClone(sources.incoming.summary),
    localChanges: localComparison.changes, incomingChanges: incomingComparison.changes, changes, conflicts, blockers,
    warnings: ['This merge supports existing placed-object transforms and eligible parent-local decoration transforms. Decoration parents must remain unchanged. Eligible standalone additions use a separate complete merge path; mixed structural and transform edits, deletion, definitions, inherited decorations, scripts, terrain and other unsupported changes block export.',
      'Export creates a new file. Import it into a disposable native-editor copy and check it before using it as a shared baseline.',
      ...(conflicts.some(conflict => conflict.kind === 'metadata') ? [metadataWarning] : [])],
    status: blockers.length ? 'blocked' : conflicts.length ? 'conflicts' : 'ready',
  };
  planStates.set(plan, { sources, decorations, changes: structuredClone(changes), conflicts: structuredClone(conflicts), blockers: structuredClone(blockers) });
  return plan;
}

function replaceVectors(entity: LocatedObject, replacements: Map<TransformProperty, WireField>): Uint8Array {
  const location = entity.transformLocation;
  if (!location) throw new SceneFormatError(`Entity ${entity.object.entityId} no longer has a complete transform`);
  const targetFields = new Map<WireField, WireField>();
  for (const [property, field] of replacements) targetFields.set(location.vectors[property], field);
  const transformBytes = concatenateBytes(location.fields.map(field => targetFields.get(field)?.encoded ?? field.encoded));
  const componentBytes = replaceFieldBytes(location.component.fields, location.field, replaceLengthDelimitedPayload(location.field, transformBytes));
  return replaceFieldBytes(entity.fields, location.component.field, replaceLengthDelimitedPayload(location.component.field, componentBytes));
}

function verifyEntityCollection(original: ParsedGil, output: ParsedGil,
  selectedVectors: ReadonlyMap<string, ReadonlyMap<TransformProperty, WireField>>): void {
  if (!original.collection || !output.collection) throw new SceneFormatError('Merge verification failed: entity collection is absent');
  if (original.entities.length !== output.entities.length
    || original.entities.some((entity, ordinal) => entity.object.entityId !== output.entities[ordinal]!.object.entityId)
    || !bytesEqual(collectionStructure(original), collectionStructure(output))) {
    throw new SceneFormatError('Merge verification failed: object identities, order or structure changed');
  }
  const selectedRecords = new Set(original.entities.filter(entity => selectedVectors.has(entity.object.entityId)).map(entity => entity.path.at(-1)!.field));
  verifyPreservedFields(original.collectionFields, output.collectionFields, selectedRecords, 'entity collection');
  const outputEntities = new Map(output.entities.map(entity => [entity.object.entityId, entity]));
  for (const entity of original.entities) {
    const replacements = selectedVectors.get(entity.object.entityId);
    if (!replacements) continue;
    const actual = outputEntities.get(entity.object.entityId);
    if (!entity.transformLocation || !actual?.transformLocation) throw new SceneFormatError('Merge verification failed: a selected object lost its transform');
    verifyTransformRecord(entity.fields, entity.transformLocation, actual.fields, actual.transformLocation, replacements);
  }
}

export function resolveMerge(plan: MergePlan, resolutions: MergeResolutions): Uint8Array {
  const additionOutput = resolveStandaloneAdditionPlan(plan, resolutions);
  if (additionOutput !== null) return additionOutput;
  const state = planStates.get(plan);
  if (!state) throw new TypeError('This merge plan is no longer available. Compare the three source files again.');
  if (state.blockers.length) throw new SceneFormatError('This merge contains unsupported changes and cannot be exported');
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(resolutions))) throw new TypeError('Merge choices must be an object of explicit source selections');
  const validSources: readonly MergeSource[] = ['base', 'local', 'incoming'];
  const conflictIds = new Set(state.conflicts.map(conflict => conflict.id));
  const ownedResolutions = new Map<string, MergeSource>();
  for (const key of Reflect.ownKeys(resolutions)) {
    if (typeof key !== 'string' || !conflictIds.has(key)) throw new TypeError(`Unknown merge choice ${String(key)}`);
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key)!;
    if (descriptor.get || descriptor.set || !validSources.includes(descriptor.value)) throw new TypeError(`Choose the common ancestor, your copy or the incoming copy for ${key}`);
    ownedResolutions.set(key, descriptor.value);
  }
  for (const conflict of state.conflicts) {
    if (!ownedResolutions.has(conflict.id)) throw new SceneFormatError(`Resolve “${conflict.label}” before exporting`);
  }
  const envelopeSource = ownedResolutions.get('save-envelope') ?? 'base';
  const envelope = state.sources[envelopeSource];
  const entitiesBySource = Object.fromEntries(validSources.map(source => [source,
    new Map(state.sources[source].entities.map(entity => [entity.object.entityId, entity]))])) as Record<MergeSource, Map<string, LocatedObject>>;
  const decorationsBySource = state.decorations ? Object.fromEntries(validSources.map(source => [source,
    new Map(state.decorations![source].decorations.map(decoration => [decoration.decorationId, decoration]))])) as Record<MergeSource, Map<string, LocatedTrialDecoration>> : null;
  const selectedEntityVectors = new Map<string, Map<TransformProperty, WireField>>();
  const selectedDecorationVectors = new Map<string, Map<TransformProperty, WireField>>();
  for (const change of state.changes) {
    const source: MergeSource = change.source === 'conflict' ? ownedResolutions.get(change.id)!
      : change.source === 'both' ? 'local' : change.source;
    if (change.decorationId !== undefined) {
      const vector = decorationsBySource![source].get(change.decorationId)!.transformLocation!.vectors[change.property];
      const replacements = selectedDecorationVectors.get(change.decorationId) ?? new Map<TransformProperty, WireField>();
      replacements.set(change.property, vector);
      selectedDecorationVectors.set(change.decorationId, replacements);
    } else {
      const vector = entitiesBySource[source].get(change.entityId)!.transformLocation!.vectors[change.property];
      const replacements = selectedEntityVectors.get(change.entityId) ?? new Map<TransformProperty, WireField>();
      replacements.set(change.property, vector);
      selectedEntityVectors.set(change.entityId, replacements);
    }
  }
  const rewrites = envelope.entities.flatMap(entity => {
    const replacements = selectedEntityVectors.get(entity.object.entityId);
    return replacements ? [{ path: entity.path, payload: replaceVectors(entity, replacements) }] : [];
  });
  const decorationEnvelope = state.decorations?.[envelopeSource];
  if (decorationEnvelope) {
    for (const decoration of decorationEnvelope.decorations) {
      const replacements = selectedDecorationVectors.get(decoration.decorationId);
      if (replacements) rewrites.push({ path: decoration.path, payload: replaceDecorationVectors(decoration, replacements) });
    }
  }
  const payload = rewrites.length ? rewritePaths(envelope.rootFields, rewrites) : envelope.container.payload;
  const output = writeContainer(envelope.container, payload);
  const verified = parseGil(output);
  if (!containerMetadataEqual(envelope, verified)) throw new SceneFormatError('Merge verification failed: container metadata changed');
  const changedRoots = new Set<WireField>();
  if (selectedEntityVectors.size && envelope.collection) changedRoots.add(envelope.collection);
  if (selectedDecorationVectors.size && decorationEnvelope?.collection) changedRoots.add(decorationEnvelope.collection);
  verifyPreservedFields(envelope.rootFields, verified.rootFields, changedRoots, 'save sections');
  verifyEntityCollection(envelope, verified, selectedEntityVectors);
  if (decorationEnvelope) {
    const verifiedDecorations = locateDecorationTrialSource(verified);
    verifyDecorationCollection(decorationEnvelope, verifiedDecorations, selectedDecorationVectors);
    if (parentContextIssues(state.sources.base, [verified], state.decorations!.base.decorations, selectedDecorationVectors.keys()).length) {
      throw new SceneFormatError('Merge verification failed: an edited decoration parent changed');
    }
  }
  return output;
}
