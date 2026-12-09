import { containerMetadataEqual, verifyPreservedFields } from './decoration-merge.ts';
import { entityStructure, maximumGilBytes, parseGil, transformProperties } from './gil.ts';
import type { ParsedGil } from './gil.ts';
import { planMerge, resolveMerge } from './merge.ts';
import { mergeLuaSources, resolveLuaSourceChoices } from './lua-source-merge.ts';
import type { LuaSourceEdit, LuaSourceMerge, LuaSourceConflict } from './lua-source-merge.ts';
import { auditNativeDescriptorChanges } from './native-descriptor-audit.ts';
import type { NativeDescriptorAudit } from './native-descriptor-audit.ts';
import type { ControlledProjectSummary } from './controlled-project-inputs.ts';
import type { GameplayValueReview } from './gameplay-value-plan.ts';
import type { GraphStructureReview } from './graph-structure-plan.ts';
import type { GraphPresentationReview } from './graph-presentation-plan.ts';
import type { UiPropertyReview } from './ui-property-plan.ts';
import type { UiContentReview } from './ui-content-plan.ts';
import type { ProjectChangeReport } from './project-change-report.ts';
import { locateStandaloneAdditionSource } from './standalone-addition-source.ts';
import { planDesktopMerge, resolveDesktopMerge } from './unified-standalone.ts';
import type { DesktopMergePlan } from './unified-standalone.ts';
import type { GilChange, MergeChange, MergePlan, MergeResolutions, TransformProperty } from './types.ts';
import { writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { replaceFieldBytes, rewritePaths } from './vendor/scene/fields.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

type EditedSource = 'local' | 'incoming';

export interface ProjectPreservation {
  source: EditedSource;
  overlaySource: EditedSource;
  identicalCopies: boolean;
  changedRootFields: number[];
  preservedRootFields: number[];
  preservedRootCount: number;
  preservedRootBytes: number;
  preservedEntityCount: number;
  preservedEntityBytes: number;
  overlayTransformCount: number;
}

export interface ProjectMergePlan extends DesktopMergePlan {
  projectPreservation?: ProjectPreservation;
  luaSourceEdits?: LuaSourceEdit[];
  luaSourceConflicts?: LuaSourceConflict[];
  nativeDescriptorAudit?: Record<EditedSource, NativeDescriptorAudit>;
  controlledProject?: ControlledProjectSummary;
  gameplayValueEdits?: GameplayValueReview[];
  graphStructureEdits?: GraphStructureReview[];
  graphPresentationEdits?: GraphPresentationReview[];
  uiPropertyEdits?: UiPropertyReview[];
  uiContentEdits?: UiContentReview[];
  projectChangeReports?: { label: string; report: ProjectChangeReport }[];
}

export const projectMergeLimits = Object.freeze({ combinedBytes: maximumGilBytes, overlayTransforms: 4096 });

interface OverlayInspection {
  changes: MergeChange[];
  eligible: boolean;
}

interface ProjectState {
  source: ParsedGil;
  projectedPlan: MergePlan | null;
  targetProperties: Map<string, Set<TransformProperty>>;
}

interface LuaProjectState {
  projectedPlan: DesktopMergePlan;
  scripts: LuaSourceMerge;
}

const luaProjectStates = new WeakMap<ProjectMergePlan, LuaProjectState>();
const projectStates = new WeakMap<ProjectMergePlan, ProjectState>();
const strictPlans = new WeakSet<ProjectMergePlan>();
const blockedPlans = new WeakSet<ProjectMergePlan>();
const sourceLabels: Record<EditedSource, string> = { local: 'your copy', incoming: 'the teammate copy' };

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SceneFormatError(message);
}

function record(entity: LocatedObject): WireField {
  return entity.path.at(-1)!.field;
}

function rootOccurrencesEqual(first: ParsedGil, second: ParsedGil, fieldNumber: number): boolean {
  const firstFields = first.rootFields.filter(field => field.fieldNumber === fieldNumber);
  const secondFields = second.rootFields.filter(field => field.fieldNumber === fieldNumber);
  return firstFields.length === secondFields.length
    && firstFields.every((field, ordinal) => bytesEqual(field.encoded, secondFields[ordinal]!.encoded));
}

function replaceVectors(entity: LocatedObject, replacements: ReadonlyMap<TransformProperty, WireField>): Uint8Array {
  const location = entity.transformLocation;
  requireCondition(location, 'A transferred object no longer has a complete transform.');
  const vectorFields = new Map<WireField, WireField>();
  for (const [property, replacement] of replacements) vectorFields.set(location.vectors[property], replacement);
  const transformPayload = concatenateBytes(location.fields.map(field => vectorFields.get(field)?.encoded ?? field.encoded));
  const componentPayload = replaceFieldBytes(location.component.fields, location.field,
    replaceLengthDelimitedPayload(location.field, transformPayload));
  return replaceFieldBytes(entity.fields, location.component.field,
    replaceLengthDelimitedPayload(location.component.field, componentPayload));
}

function inspectOverlay(base: ParsedGil, overlay: ParsedGil): OverlayInspection {
  if (bytesEqual(base.bytes, overlay.bytes)) return { changes: [], eligible: true };
  if (!containerMetadataEqual(base, overlay)) return { changes: [], eligible: false };
  const stableRoots = base.rootFields.filter(field => ![5, 40, 46].includes(field.fieldNumber));
  const overlayStableRoots = overlay.rootFields.filter(field => ![5, 40, 46].includes(field.fieldNumber));
  if (stableRoots.length !== overlayStableRoots.length || stableRoots.some((field, ordinal) =>
    !bytesEqual(field.encoded, overlayStableRoots[ordinal]!.encoded))) return { changes: [], eligible: false };
  const plan = planMerge(base.bytes, base.bytes, overlay.bytes);
  if (plan.blockers.length || plan.changes.some(change => change.decorationId !== undefined)
    || plan.conflicts.some(conflict => conflict.kind !== 'metadata')) return { changes: [], eligible: false };
  const choices: MergeResolutions = {};
  for (const conflict of plan.conflicts) choices[conflict.id] = 'incoming';
  const reconstructed = resolveMerge(plan, choices);
  return { changes: structuredClone(plan.changes), eligible: bytesEqual(reconstructed, overlay.bytes) };
}

function targetPropertiesFor(changes: readonly MergeChange[]): Map<string, Set<TransformProperty>> {
  const targets = new Map<string, Set<TransformProperty>>();
  for (const change of changes) {
    requireCondition(change.entityId !== undefined && change.decorationId === undefined,
      'Project preservation transfers existing-object transforms only.');
    const properties = targets.get(change.entityId) ?? new Set<TransformProperty>();
    properties.add(change.property);
    targets.set(change.entityId, properties);
  }
  return targets;
}

function requireTargetContext(base: ParsedGil, selected: ParsedGil,
  targets: ReadonlyMap<string, ReadonlySet<TransformProperty>>): void {
  if (targets.size === 0) return;
  for (const fieldNumber of [4, 27]) {
    requireCondition(rootOccurrencesEqual(base, selected, fieldNumber),
      'Project preservation cannot transfer object transforms while prefab definitions or decoration collections change.');
  }
  const originals = new Map(base.entities.map(entity => [entity.object.entityId, entity]));
  const selectedEntities = new Map(selected.entities.map(entity => [entity.object.entityId, entity]));
  for (const identity of targets.keys()) {
    const original = originals.get(identity);
    const current = selectedEntities.get(identity);
    requireCondition(original?.transformLocation && current?.transformLocation,
      'An object edited in the other copy is missing or has an incomplete transform in the retained project.');
    requireCondition(original.object.assetId === current.object.assetId && bytesEqual(entityStructure(original), entityStructure(current)),
      'An object edited in the other copy has changed names, components, references or other non-transform data in the retained project.');
    const vectors = new Map(transformProperties.map(property => [property, current.transformLocation!.vectors[property]]));
    const reconstructed = replaceLengthDelimitedPayload(record(original), replaceVectors(original, vectors));
    requireCondition(bytesEqual(reconstructed, record(current).encoded),
      'An object edited in the other copy has framing or record changes beyond the verified transform vectors.');
  }
  if (rootOccurrencesEqual(base, selected, 6)) return;
  const originalRegistry = locateStandaloneAdditionSource(base);
  const selectedRegistry = locateStandaloneAdditionSource(selected);
  for (const identity of targets.keys()) {
    const original = originalRegistry.membership.get(identity);
    const current = selectedRegistry.membership.get(identity);
    requireCondition(original && current && original.group.identity === current.group.identity
      && bytesEqual(original.field.encoded, current.field.encoded),
    'An object edited in the other copy changed or lost its verified registry membership in the retained project.');
  }
}

function projectVectors(selected: ParsedGil, values: ParsedGil,
  targets: ReadonlyMap<string, ReadonlySet<TransformProperty>>): Uint8Array {
  const valueEntities = new Map(values.entities.map(entity => [entity.object.entityId, entity]));
  const rewrites = selected.entities.flatMap(entity => {
    const properties = targets.get(entity.object.entityId);
    if (!properties) return [];
    const valueEntity = valueEntities.get(entity.object.entityId);
    requireCondition(valueEntity?.transformLocation, 'A transferred transform is missing from its source.');
    const replacements = new Map([...properties].map(property => [property, valueEntity.transformLocation!.vectors[property]]));
    return [{ path: entity.path, payload: replaceVectors(entity, replacements) }];
  });
  return writeContainer(selected.container, rewritePaths(selected.rootFields, rewrites));
}

function changedRoots(base: ParsedGil, selected: ParsedGil): number[] {
  function groupFields(fields: readonly WireField[]) {
    const groups = new Map<number, { field: WireField; ordinal: number }[]>();
    for (const [ordinal, field] of fields.entries()) {
      const occurrences = groups.get(field.fieldNumber) ?? [];
      occurrences.push({ field, ordinal });
      groups.set(field.fieldNumber, occurrences);
    }
    return groups;
  }
  const originalGroups = groupFields(base.rootFields);
  const selectedGroups = groupFields(selected.rootFields);
  const fieldNumbers = new Set([...originalGroups.keys(), ...selectedGroups.keys()]);
  return [...fieldNumbers].filter(fieldNumber => {
    const original = originalGroups.get(fieldNumber) ?? [];
    const current = selectedGroups.get(fieldNumber) ?? [];
    return original.length !== current.length || original.some((entry, occurrence) =>
      entry.ordinal !== current[occurrence]!.ordinal || !bytesEqual(entry.field.encoded, current[occurrence]!.field.encoded));
  });
}

function preservationSummary(base: ParsedGil, selected: ParsedGil, source: EditedSource,
  targets: ReadonlyMap<string, ReadonlySet<TransformProperty>>, identicalCopies: boolean): ProjectPreservation {
  const roots = selected.rootFields.filter(field => targets.size === 0 || field !== selected.collection);
  const entities = selected.entities.filter(entity => !targets.has(entity.object.entityId));
  return {
    source, overlaySource: source === 'local' ? 'incoming' : 'local', identicalCopies,
    changedRootFields: changedRoots(base, selected),
    preservedRootFields: [...new Set(roots.map(field => field.fieldNumber))],
    preservedRootCount: roots.length,
    preservedRootBytes: roots.reduce((total, field) => total + field.encoded.byteLength, 0),
    preservedEntityCount: entities.length,
    preservedEntityBytes: entities.reduce((total, entity) => total + record(entity).encoded.byteLength, 0),
    overlayTransformCount: [...targets.values()].reduce((total, properties) => total + properties.size, 0),
  };
}

function retainedChanges(changes: readonly GilChange[], source: EditedSource): GilChange[] {
  return changes.map(change => change.kind === 'transform' ? structuredClone(change) : {
    ...structuredClone(change), kind: 'metadata',
    label: change.entityId ? 'Retained object data' : change.rootFields?.length
      ? 'Retained save sections ' + change.rootFields.join(', ') : 'Retained project data',
    description: 'Kept exactly with the complete project from ' + sourceLabels[source] + '.',
  });
}

function overlayChanges(changes: readonly GilChange[], source: EditedSource): GilChange[] {
  return changes.map(change => change.kind === 'metadata' ? {
    ...structuredClone(change), label: 'Save information follows the retained project',
    description: 'The complete project from ' + sourceLabels[source] + ' supplies all save information for this result.',
  } : structuredClone(change));
}

function blockedPlan(strict: DesktopMergePlan, message: string): ProjectMergePlan {
  const plan: ProjectMergePlan = {
    ...structuredClone(strict), status: 'blocked',
    blockers: [{ id: 'project-preservation', code: 'project-preservation', message }],
    warnings: ['The three original files remain available. Project preservation requires one complete project copy and a compatible existing-object transform edit.'],
  };
  blockedPlans.add(plan);
  return plan;
}

function replaceLuaRoot(source: ParsedGil, expected: Uint8Array, replacement: Uint8Array): Uint8Array {
  const roots = source.rootFields.filter(field => field.fieldNumber === 50);
  requireCondition(roots.length === 1 && bytesEqual(roots[0]!.encoded, expected),
    'The Lua collection no longer matches the verified merge input.');
  return writeContainer(source.container, concatenateBytes(source.rootFields.map(field =>
    field === roots[0] ? replacement : field.encoded)));
}

function scriptChanges(edits: readonly LuaSourceEdit[], source: EditedSource): GilChange[] {
  return edits.filter(edit => edit.source === source || edit.source === 'both').map(edit => ({
    id: 'lua-source:' + edit.identity, kind: 'script', rootFields: [50],
    label: edit.name || edit.filename, description: 'Existing Lua source changed; script identity and metadata are preserved.',
  }));
}

function planIndependentLuaMerge(sources: Record<'base' | EditedSource, ParsedGil>, scripts: LuaSourceMerge,
  allowControlledSceneEdits: boolean): ProjectMergePlan {
  const local = replaceLuaRoot(sources.local, scripts.localRoot, scripts.baseRoot);
  const incoming = replaceLuaRoot(sources.incoming, scripts.incomingRoot, scripts.baseRoot);
  const projectedLocal = parseGil(local);
  const projectedIncoming = parseGil(incoming);
  requireCondition(allowControlledSceneEdits || (inspectOverlay(sources.base, projectedLocal).eligible && inspectOverlay(sources.base, projectedIncoming).eligible),
    'Independent Lua merging cannot discard other changes: only verified existing-object transforms and ordinary save metadata may accompany source edits.');
  const projectedPlan = planDesktopMerge(sources.base.bytes, local, incoming);
  requireCondition(projectedPlan.blockers.length === 0,
    'The remaining scene edits cannot be combined safely with the Lua sources.');
  const plan: ProjectMergePlan = {
    ...structuredClone(projectedPlan),
    base: structuredClone(sources.base.summary), local: structuredClone(sources.local.summary),
    incoming: structuredClone(sources.incoming.summary),
    localChanges: [...structuredClone(projectedPlan.localChanges), ...scriptChanges(scripts.edits, 'local')],
    incomingChanges: [...structuredClone(projectedPlan.incomingChanges), ...scriptChanges(scripts.edits, 'incoming')],
    luaSourceEdits: structuredClone(scripts.edits),
    ...(scripts.conflicts.length ? { luaSourceConflicts: structuredClone(scripts.conflicts), status: 'conflicts' as const } : {}),
    warnings: [...projectedPlan.warnings,
      'Existing Lua sources are selected independently by script identity. Other script records and metadata remain exact.',
      ...(scripts.edits.some(edit => edit.combinedSource) ? ['Non-overlapping Lua line edits have been combined. Review the complete combined source; code is never executed during merging.'] : []),
      ...(scripts.conflicts.length ? ['Overlapping or ambiguous Lua edits require a complete source choice for each script.'] : []),
      'Lua behavior and inter-script dependencies are not validated. Import and test the combined project in Miliastra.'],
  };
  luaProjectStates.set(plan, { projectedPlan, scripts });
  return plan;
}

function resolveIndependentLuaMerge(state: LuaProjectState, resolutions: MergeResolutions): Uint8Array {
  const resolved = resolveLuaSourceChoices(state.scripts, resolutions);
  const projected = parseGil(resolveDesktopMerge(state.projectedPlan, resolved.ordinary));
  const output = replaceLuaRoot(projected, state.scripts.baseRoot, resolved.mergedRoot);
  const verified = parseGil(output);
  requireCondition(containerMetadataEqual(projected, verified) && verified.rootFields.length === projected.rootFields.length,
    'Lua merge verification failed: save framing changed.');
  requireCondition(projected.rootFields.every((field, ordinal) =>
    bytesEqual(verified.rootFields[ordinal]!.encoded, field.fieldNumber === 50 ? resolved.mergedRoot : field.encoded)),
    'Lua merge verification failed: unrelated save sections changed.');
  return output;
}

/** Independently merges verified Lua sources or preserves one complete project with compatible object transforms. */
export function planProjectMerge(baseBytes: Uint8Array, localBytes: Uint8Array, incomingBytes: Uint8Array,
  allowLuaSourceConflicts = false): ProjectMergePlan {
  const strict = planDesktopMerge(baseBytes, localBytes, incomingBytes);
  const containerMetadataUnchanged = [localBytes, incomingBytes].every(bytes =>
    bytesEqual(baseBytes.subarray(4, 16), bytes.subarray(4, 16)) && bytesEqual(baseBytes.subarray(-4), bytes.subarray(-4)));
  if (strict.blockers.length === 0 && containerMetadataUnchanged) {
    strictPlans.add(strict);
    return strict;
  }
  if (baseBytes.byteLength + localBytes.byteLength + incomingBytes.byteLength > projectMergeLimits.combinedBytes) {
    return blockedPlan(strict, 'Project preservation supports at most 64 MiB across the three source files.');
  }
  let auditSources: Record<'base' | EditedSource, ParsedGil> | undefined;
  try {
    const sources = { base: parseGil(baseBytes), local: parseGil(localBytes), incoming: parseGil(incomingBytes) };
    auditSources = sources;
    let luaBlocker = '';
    try {
      const scripts = mergeLuaSources(sources.base.rootFields, sources.local.rootFields, sources.incoming.rootFields, allowLuaSourceConflicts);
      if (scripts) return planIndependentLuaMerge(sources, scripts, allowLuaSourceConflicts);
    } catch (error) {
      luaBlocker = error instanceof Error ? error.message : 'Independent Lua source verification failed.';
    }
    const identicalCopies = bytesEqual(sources.local.bytes, sources.incoming.bytes);
    const overlays: Record<EditedSource, OverlayInspection> = identicalCopies
      ? { local: { changes: [], eligible: false }, incoming: { changes: [], eligible: true } }
      : { local: inspectOverlay(sources.base, sources.local), incoming: inspectOverlay(sources.base, sources.incoming) };
    requireCondition(overlays.local.eligible !== overlays.incoming.eligible,
      'Both copies contain broader project edits. Keep the originals: this mode requires independently verified Lua sources or one complete project copy and one copy containing only supported object transforms and save metadata.'
      + (luaBlocker ? ' ' + luaBlocker : ''));
    const source: EditedSource = overlays.local.eligible ? 'incoming' : 'local';
    const overlaySource: EditedSource = source === 'local' ? 'incoming' : 'local';
    const selected = sources[source];
    const overlay = overlays[overlaySource];
    requireCondition(overlay.changes.length <= projectMergeLimits.overlayTransforms,
      'Project preservation supports at most 4,096 transferred transform vectors.');
    const targetProperties = targetPropertiesFor(overlay.changes);
    requireTargetContext(sources.base, selected, targetProperties);
    let projectedPlan: MergePlan | null = null;
    if (targetProperties.size > 0) {
      const projectedBase = projectVectors(selected, sources.base, targetProperties);
      const projectedOverlay = projectVectors(selected, sources[overlaySource], targetProperties);
      projectedPlan = source === 'local'
        ? planMerge(projectedBase, selected.bytes, projectedOverlay)
        : planMerge(projectedBase, projectedOverlay, selected.bytes);
      requireCondition(projectedPlan.blockers.length === 0
        && projectedPlan.changes.every(change => change.entityId !== undefined && change.decorationId === undefined)
        && projectedPlan.conflicts.every(conflict => conflict.kind === 'transform'),
      'The transferred transforms cannot be reconstructed in the retained project without unsupported changes.');
    }
    const plan: ProjectMergePlan = {
      base: structuredClone(sources.base.summary), local: structuredClone(sources.local.summary), incoming: structuredClone(sources.incoming.summary),
      localChanges: source === 'local' || identicalCopies ? retainedChanges(strict.localChanges, 'local') : overlayChanges(strict.localChanges, source),
      incomingChanges: source === 'incoming' || identicalCopies ? retainedChanges(strict.incomingChanges, 'incoming') : overlayChanges(strict.incomingChanges, source),
      changes: structuredClone(projectedPlan?.changes ?? []), conflicts: structuredClone(projectedPlan?.conflicts ?? []), blockers: [],
      warnings: [
        'All project content and save metadata are retained together from ' + sourceLabels[source] + '. Only the reviewed existing-object transforms can be transferred from the other copy.',
        'Graph, script, UI, variable and other project data stay as exact source bytes. Their internals and dependencies are not merged independently.',
        'This candidate has local binary checks. A new full-game import and gameplay check in Miliastra remain required.',
      ],
      status: projectedPlan?.conflicts.length ? 'conflicts' : 'ready',
      projectPreservation: preservationSummary(sources.base, selected, source, targetProperties, identicalCopies),
    };
    projectStates.set(plan, { source: selected, projectedPlan, targetProperties });
    return plan;
  } catch (error) {
    const blocked = blockedPlan(strict, error instanceof Error ? error.message : 'Project preservation could not validate these copies.');
    if (auditSources) {
      try {
        const local = auditNativeDescriptorChanges(auditSources.base.rootFields, auditSources.local.rootFields);
        const incoming = auditNativeDescriptorChanges(auditSources.base.rootFields, auditSources.incoming.rootFields);
        if (local.matchedValueChanges > 0 || incoming.matchedValueChanges > 0) {
          blocked.nativeDescriptorAudit = { local, incoming };
          blocked.warnings.push('Some differences match observed native descriptor shapes. No automatic identifier replacement is authorized; matching shapes do not establish reference closure.');
        }
      } catch {
        blocked.warnings.push('The optional native descriptor diagnostic could not complete. Export remains blocked.');
      }
    }
    return blocked;
  }
}

function requireEmptyChoices(resolutions: MergeResolutions): void {
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(resolutions)) || Reflect.ownKeys(resolutions).length !== 0) {
    throw new TypeError('This project copy has no merge choices.');
  }
}

function verifyProjectPreservation(state: ProjectState, output: Uint8Array): void {
  const selected = state.source;
  const verified = parseGil(output);
  requireCondition(containerMetadataEqual(selected, verified), 'Project verification failed: container metadata changed.');
  requireCondition(selected.collection && verified.collection, 'Project verification failed: the object collection is missing.');
  verifyPreservedFields(selected.rootFields, verified.rootFields, new Set([selected.collection]), 'retained project sections');
  const rewrittenRecords = new Set(selected.entities.filter(entity => state.targetProperties.has(entity.object.entityId)).map(record));
  verifyPreservedFields(selected.collectionFields, verified.collectionFields, rewrittenRecords, 'retained project objects');
  requireCondition(selected.entities.length === verified.entities.length && selected.entities.every((entity, ordinal) =>
    entity.object.entityId === verified.entities[ordinal]!.object.entityId), 'Project verification failed: object identities or order changed.');
  const rewrittenEntities = new Map(verified.entities.map(entity => [entity.object.entityId, entity]));
  for (const entity of selected.entities) {
    const properties = state.targetProperties.get(entity.object.entityId);
    if (!properties) continue;
    const result = rewrittenEntities.get(entity.object.entityId)!;
    requireCondition(entity.transformLocation && result.transformLocation && bytesEqual(entityStructure(entity), entityStructure(result)),
      'Project verification failed: transferred object data changed outside its transform vectors.');
    for (const property of transformProperties) {
      if (properties.has(property)) continue;
      requireCondition(bytesEqual(entity.transformLocation.vectors[property].encoded, result.transformLocation.vectors[property].encoded),
        'Project verification failed: an unrelated transform vector changed.');
    }
    const replacements = new Map([...properties].map(property => [property, result.transformLocation!.vectors[property]]));
    requireCondition(bytesEqual(replaceLengthDelimitedPayload(record(entity), replaceVectors(entity, replacements)), record(result).encoded),
      'Project verification failed: an edited object could not be reconstructed exactly.');
  }
}

export function resolveProjectMerge(plan: ProjectMergePlan, resolutions: MergeResolutions): Uint8Array {
  if (blockedPlans.has(plan)) throw new SceneFormatError('This project merge contains unsupported changes and cannot be exported.');
  if (strictPlans.has(plan)) return resolveDesktopMerge(plan, resolutions);
  const luaState = luaProjectStates.get(plan);
  if (luaState) return resolveIndependentLuaMerge(luaState, resolutions);
  const state = projectStates.get(plan);
  if (!state) throw new TypeError('This project merge plan is no longer available. Compare the three source files again.');
  if (!state.projectedPlan) {
    requireEmptyChoices(resolutions);
    return state.source.bytes.slice();
  }
  const output = resolveMerge(state.projectedPlan, resolutions);
  verifyProjectPreservation(state, output);
  return output;
}
