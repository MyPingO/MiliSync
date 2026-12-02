import { parseDecorationTrialSource } from './decoration-trial-source.ts';
import type { LocatedTrialDecoration, ParsedDecorationTrialSource } from './decoration-trial-source.ts';
import { compareDecorationCollections, containerMetadataEqual, planDecorationVectors, replaceDecorationVectors,
  verifyDecorationCollection, verifyPreservedFields } from './decoration-merge.ts';
import type { DecorationCollectionIssue as DecorationTrialIssue, DecorationCollectionChange as DecorationTrialSourceChange,
  DecorationVectorChange as DecorationTrialMergeChange, DecorationVectorConflict as DecorationTrialConflict } from './decoration-merge.ts';
import type { MergeResolutions, MergeSource, TransformProperty } from './types.ts';
import { writeContainer } from './vendor/binary/container.ts';
import { bytesEqual } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { rewritePaths } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

export type { DecorationCollectionIssue as DecorationTrialIssue, DecorationCollectionChange as DecorationTrialSourceChange,
  DecorationVectorChange as DecorationTrialMergeChange, DecorationVectorConflict as DecorationTrialConflict } from './decoration-merge.ts';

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
const mergeSources: readonly MergeSource[] = ['base', 'local', 'incoming'];

function compareSources(base: ParsedDecorationTrialSource, changed: ParsedDecorationTrialSource): {
  changes: DecorationTrialSourceChange[];
  blockers: DecorationTrialIssue[];
} {
  const { changes, blockers } = compareDecorationCollections(base, changed);
  function block(issue: DecorationTrialIssue, label: string): void {
    blockers.push(issue);
    changes.push({ id: issue.id, kind: 'unsupported', label, description: issue.message,
      ...(issue.decorationId ? { decorationId: issue.decorationId } : {}),
      ...(issue.rootFields ? { rootFields: issue.rootFields } : {}) });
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

/** Strict developer trial; every section outside the decoration collection remains immutable. */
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
  const { changes, conflicts, blockers: vectorBlockers } = planDecorationVectors(sources);
  for (const issue of vectorBlockers) blockers.push(issue);
  const plan: DecorationTransformTrialPlan = {
    kind: 'decoration-transform-trial', schemaVersion: 1, nativeEditorValidation: 'pending',
    base: structuredClone(sources.base.summary), local: structuredClone(sources.local.summary), incoming: structuredClone(sources.incoming.summary),
    localChanges: localComparison.changes, incomingChanges: incomingComparison.changes, changes, conflicts, blockers,
    warnings: [
      'This developer trial merges stored parent-local transforms on eligible existing GIL decoration instances only.',
      'All parents, definitions, references, metadata and unknown bytes must remain unchanged.',
      'This trial output has not been validated in the native editor; use a disposable native-editor copy.',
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

function verifyOutput(base: ParsedDecorationTrialSource, verified: ParsedDecorationTrialSource,
  selectedVectors: ReadonlyMap<string, ReadonlyMap<TransformProperty, WireField>>): void {
  if (!containerMetadataEqual(base, verified)) throw new SceneFormatError('Trial verification failed: container metadata changed');
  verifyPreservedFields(base.rootFields, verified.rootFields, new Set(base.collection ? [base.collection] : []), 'save sections');
  verifyDecorationCollection(base, verified, selectedVectors);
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
    return replacements ? [{ path: decoration.path, payload: replaceDecorationVectors(decoration, replacements) }] : [];
  });
  const payload = rewrites.length ? rewritePaths(base.rootFields, rewrites) : base.container.payload;
  const output = writeContainer(base.container, payload);
  verifyOutput(base, parseDecorationTrialSource(output), selectedVectors);
  return output;
}
