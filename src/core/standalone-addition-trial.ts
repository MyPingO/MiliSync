import { maximumGilBytes, metadataBytes, metadataRootFields, envelopesEqual, parseGil } from './gil.ts';
import { containerMetadataEqual } from './decoration-merge.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource, VerifiedStandaloneAddition, StandaloneStaticProfile } from './standalone-addition-source.ts';
import { screenIdentityBatch } from './standalone-batch-collision-identity.ts';
import type { BatchIdentityRequest } from './standalone-batch-collision-identity.ts';
import type { IdentityScreenBudget } from './standalone-collision-identity.ts';
import type { MergeResolutions, MergeSource, MetadataConflict } from './types.ts';
import { writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { containsNativeObjectIdentity } from './vendor/scene/identifiers.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

export const standaloneAdditionTrialLimits = Object.freeze({
  additions: 128,
  identityScanBytes: 512 * 1024 * 1024,
});

type ChangedSource = 'local' | 'incoming';

export interface StandaloneAdditionTrialSourceSummary {
  byteLength: number;
  fingerprint: string;
  entityRecords: number;
  registryMemberships: number;
}

export interface StandaloneAdditionTrialAddition {
  id: string;
  kind: 'addition';
  source: ChangedSource;
  entityId: string;
  assetId: string;
  name: string | null;
  registryGroupId: string;
  profile: StandaloneStaticProfile;
}

export interface StandaloneAdditionTrialIssue {
  id: string;
  code: string;
  message: string;
  entityId?: string;
  rootFields?: number[];
  source?: MergeSource;
}

export interface StandaloneAdditionTrialPlan {
  kind: 'standalone-addition-trial';
  schemaVersion: 1;
  nativeEditorValidation: 'pending';
  completeDependencyClosure: false;
  base: StandaloneAdditionTrialSourceSummary;
  local: StandaloneAdditionTrialSourceSummary;
  incoming: StandaloneAdditionTrialSourceSummary;
  observedAdditions: Record<ChangedSource, number>;
  additions: StandaloneAdditionTrialAddition[];
  conflicts: MetadataConflict[];
  blockers: StandaloneAdditionTrialIssue[];
  identityScanBytes: number;
  warnings: string[];
  status: 'ready' | 'conflicts' | 'blocked';
}

interface BranchAdditions {
  entities: VerifiedStandaloneAddition[];
  memberships: VerifiedStandaloneAddition[];
}

interface MergedCollections {
  entities: Uint8Array;
  registry: Uint8Array;
}

interface TrialPlanState {
  sources: Record<MergeSource, StandaloneAdditionSource>;
  additions: VerifiedStandaloneAddition[];
  memberships: VerifiedStandaloneAddition[];
  templateKeys: ReadonlySet<string>;
  collections: MergedCollections | null;
  conflicts: MetadataConflict[];
  blockers: StandaloneAdditionTrialIssue[];
  identityScanBytes: number;
  expandedScreenBytes: number;
}

const trialStates = new WeakMap<StandaloneAdditionTrialPlan, TrialPlanState>();
const mergeSources: readonly MergeSource[] = ['base', 'local', 'incoming'];
const changedSources: readonly ChangedSource[] = ['local', 'incoming'];
const metadataWarning = 'Sections 40 and 46 remain opaque. Select one source for their complete envelope and layout; their contents are not semantically combined.';

function recordField(addition: VerifiedStandaloneAddition): WireField {
  return addition.entity.path.at(-1)!.field;
}

function appendAfterFields(fields: readonly WireField[], fieldNumber: number, additions: readonly Uint8Array[]): Uint8Array {
  let insertion = fields.length;
  for (let ordinal = fields.length - 1; ordinal >= 0; ordinal -= 1) {
    if (fields[ordinal]!.fieldNumber === fieldNumber) {
      insertion = ordinal + 1;
      break;
    }
  }
  return concatenateBytes([
    ...fields.slice(0, insertion).map(field => field.encoded),
    ...additions,
    ...fields.slice(insertion).map(field => field.encoded),
  ]);
}

function serializeCollections(base: StandaloneAdditionSource, additions: readonly VerifiedStandaloneAddition[],
  memberships: readonly VerifiedStandaloneAddition[]): MergedCollections {
  const byGroup = new Map<string, Uint8Array[]>();
  const knownGroups = new Set(base.groups.map(group => group.identity));
  for (const addition of memberships) {
    const groupId = addition.membership.group.identity;
    if (!knownGroups.has(groupId)) throw new SceneFormatError('An addition requires an existing ancestor registry group.');
    const entries = byGroup.get(groupId) ?? [];
    entries.push(addition.membership.field.encoded);
    byGroup.set(groupId, entries);
  }
  const groupReplacements = new Map<WireField, Uint8Array>();
  for (const group of base.groups) {
    const entries = byGroup.get(group.identity);
    if (entries?.length) {
      groupReplacements.set(group.field, replaceLengthDelimitedPayload(group.field, appendAfterFields(group.fields, 5, entries)));
    }
  }
  const tabPayload = concatenateBytes(base.tabFields.map(field => groupReplacements.get(field) ?? field.encoded));
  const tab = replaceLengthDelimitedPayload(base.tab, tabPayload);
  const registryPayload = concatenateBytes(base.registryFields.map(field => field === base.tab ? tab : field.encoded));
  const entityPayload = appendAfterFields(base.parsed.collectionFields, 1, additions.map(addition => recordField(addition).encoded));
  return {
    entities: replaceLengthDelimitedPayload(base.parsed.collection!, entityPayload),
    registry: replaceLengthDelimitedPayload(base.registry, registryPayload),
  };
}

function compareBranch(base: StandaloneAdditionSource, changed: StandaloneAdditionSource, source: ChangedSource,
  newIdentities: readonly string[], templateKeys: ReadonlySet<string>, inspectAdditions: boolean,
  blockers: StandaloneAdditionTrialIssue[]): BranchAdditions {
  function block(code: string, message: string, entityId?: string, rootFields?: number[]): void {
    blockers.push({ id: source + ':' + code + (entityId ? ':' + entityId : '') + (rootFields ? ':' + rootFields.join(',') : ''), code, source, message,
      ...(entityId ? { entityId } : {}), ...(rootFields ? { rootFields } : {}) });
  }
  for (const [entityId, entity] of base.entitiesByIdentity) {
    const current = changed.entitiesByIdentity.get(entityId);
    if (!current) block('entity-deleted', 'Every ancestor entity must remain present in an addition trial.', entityId, [5]);
    else if (!bytesEqual(entity.path.at(-1)!.field.encoded, current.path.at(-1)!.field.encoded)) {
      block('entity-modified', 'Existing entity records, including transforms and framing, must remain byte-identical.', entityId, [5]);
    }
  }
  const entities: VerifiedStandaloneAddition[] = [];
  const baseGroups = new Set(base.groups.map(group => group.identity));
  if (inspectAdditions) for (const entityId of newIdentities) {
    let addition: VerifiedStandaloneAddition;
    try {
      addition = requireStandaloneStaticRecord(changed, entityId);
    } catch {
      block('unsupported-addition-profile', 'An added record or its registry entry is outside a complete supported static profile.', entityId, [5, 6]);
      continue;
    }
    if (!templateKeys.has(addition.templateKey)) {
      block('unverified-addition-model', 'An addition requires an exact supported model and component-profile template in the common ancestor.', entityId, [5, 6]);
    }
    if (!baseGroups.has(addition.membership.group.identity)) {
      block('new-registry-group', 'Additions must use an existing ancestor registry group; creating or changing groups is unsupported.', entityId, [6]);
    }
    entities.push(addition);
  }
  const memberships = [...entities].sort((first, second) => first.membership.field.encoded.byteOffset - second.membership.field.encoded.byteOffset);
  if (inspectAdditions && entities.length === newIdentities.length
    && entities.every(addition => baseGroups.has(addition.membership.group.identity))) {
    const expected = serializeCollections(base, entities, memberships);
    if (!bytesEqual(expected.entities, changed.parsed.collection!.encoded)) {
      block('entity-collection', 'The entity collection must be exactly the ancestor fields followed at the verified insertion point by complete added records.', undefined, [5]);
    }
    if (!bytesEqual(expected.registry, changed.registry.encoded)) {
      block('registry-structure', 'Only matching membership fields at the verified insertion points may change the existing registry; all other fields, order and framing must stay exact.', undefined, [6]);
    }
  }
  const originalRoots = base.parsed.rootFields.filter(field => !metadataRootFields.includes(field.fieldNumber));
  const changedRoots = changed.parsed.rootFields.filter(field => !metadataRootFields.includes(field.fieldNumber));
  const sameLayout = originalRoots.length === changedRoots.length
    && originalRoots.every((field, ordinal) => field.fieldNumber === changedRoots[ordinal]!.fieldNumber
      && field.wireType === changedRoots[ordinal]!.wireType);
  if (!sameLayout) block('root-layout', 'Save sections outside the complete metadata envelope must retain their occurrences, wire types and order.');
  else for (const [ordinal, field] of originalRoots.entries()) {
    if (field.fieldNumber === 5 || field.fieldNumber === 6 || bytesEqual(field.encoded, changedRoots[ordinal]!.encoded)) continue;
    block('immutable-root', 'A save section outside entities, their registry and the explicit metadata envelope changed.', undefined, [field.fieldNumber]);
  }
  if (!containerMetadataEqual(base.parsed, changed.parsed)) {
    block('container-metadata', 'Container metadata and footer bytes must remain exact except for required length words.');
  }
  return { entities, memberships };
}

interface ScanBudget {
  bytes: number;
}

function containsUnapprovedIdentity(source: StandaloneAdditionSource, entityId: string,
  allowed: VerifiedStandaloneAddition | undefined, budget: ScanBudget): boolean {
  const payload = source.parsed.container.payload;
  const ranges = allowed ? [allowed.identityField, allowed.membership.identityField].map(field => {
    const start = field.value.byteOffset - payload.byteOffset;
    const end = start + field.value.byteLength;
    if (field.value.buffer !== payload.buffer || start < 0 || end > payload.length) {
      throw new SceneFormatError('An approved identity span does not belong to its owned source.');
    }
    return { start, end };
  }).sort((first, second) => first.start - second.start) : [];
  let position = 0;
  for (const range of [...ranges, { start: payload.length, end: payload.length }]) {
    if (range.start < position) throw new SceneFormatError('Approved identity spans overlap.');
    const section = payload.subarray(position, range.start);
    budget.bytes += section.length;
    if (budget.bytes > standaloneAdditionTrialLimits.identityScanBytes) {
      throw new RangeError('Standalone addition identity screening exceeds the supported work limit.');
    }
    if (containsNativeObjectIdentity(section, entityId)) return true;
    position = range.end;
  }
  return false;
}

function screenExpandedAdditions(source: StandaloneAdditionSource, identities: readonly string[], budget: IdentityScreenBudget): Set<string> {
  const bytes = source.parsed.bytes;
  const requests: BatchIdentityRequest[] = identities.map(identity => {
    if (!source.entitiesByIdentity.has(identity)) return { identity, spans: [] };
    const record = requireStandaloneStaticRecord(source, identity);
    return { identity, spans: [record.identityField, record.membership.identityField].map(field => {
      const start = field.value.byteOffset - bytes.byteOffset;
      const end = start + field.value.length;
      if (field.value.buffer !== bytes.buffer || start < 20 || end > bytes.length - 4) {
        throw new SceneFormatError('Expanded identity span is outside the owned source.');
      }
      return { start, end };
    }) };
  });
  return screenIdentityBatch(bytes, requests, budget);
}

function sourceSummary(source: StandaloneAdditionSource): StandaloneAdditionTrialSourceSummary {
  return { byteLength: source.parsed.bytes.length, fingerprint: source.parsed.summary.fingerprint,
    entityRecords: source.entitiesByIdentity.size, registryMemberships: source.membership.size };
}

/** Separate developer trial; normal structural merge admission remains unchanged. */
export function planStandaloneAdditionTrial(baseBytes: Uint8Array, localBytes: Uint8Array,
  incomingBytes: Uint8Array): StandaloneAdditionTrialPlan {
  const sources = {
    base: locateStandaloneAdditionSource(parseGil(baseBytes)),
    local: locateStandaloneAdditionSource(parseGil(localBytes)),
    incoming: locateStandaloneAdditionSource(parseGil(incomingBytes)),
  };
  const blockers: StandaloneAdditionTrialIssue[] = [];
  const templateKeys = new Set<string>();
  for (const entityId of sources.base.entitiesByIdentity.keys()) {
    try { templateKeys.add(requireStandaloneStaticRecord(sources.base, entityId).templateKey); } catch { /* Unchanged unsupported ancestor records are preserved. */ }
  }
  const newIdentities = Object.fromEntries(changedSources.map(source => [source,
    [...sources[source].entitiesByIdentity.keys()].filter(identity => !sources.base.entitiesByIdentity.has(identity)),
  ])) as Record<ChangedSource, string[]>;
  const observedAdditions = { local: newIdentities.local.length, incoming: newIdentities.incoming.length };
  const inspectAdditions = observedAdditions.local + observedAdditions.incoming <= standaloneAdditionTrialLimits.additions;
  if (!inspectAdditions) blockers.push({ id: 'addition-limit', code: 'addition-limit',
    message: 'This trial supports at most 128 added records across the two copies.' });
  const incomingNew = new Set(newIdentities.incoming);
  for (const entityId of newIdentities.local) {
    if (!incomingNew.has(entityId)) continue;
    const local = sources.local.entitiesByIdentity.get(entityId)!;
    const incoming = sources.incoming.entitiesByIdentity.get(entityId)!;
    const localMembership = sources.local.membership.get(entityId);
    const incomingMembership = sources.incoming.membership.get(entityId);
    const matching = bytesEqual(local.path.at(-1)!.field.encoded, incoming.path.at(-1)!.field.encoded)
      && localMembership !== undefined && incomingMembership !== undefined
      && localMembership.group.identity === incomingMembership.group.identity
      && bytesEqual(localMembership.field.encoded, incomingMembership.field.encoded);
    blockers.push({ id: 'concurrent-addition:' + entityId,
      code: matching ? 'matching-concurrent-addition' : 'addition-id-collision', entityId, rootFields: [5, 6],
      message: matching
        ? 'Both copies introduce identical records under one identity. Shared creation history is not established; this disjoint-addition trial does not deduplicate them.'
        : 'The copies introduce incompatible entity or registry records under one identity. This trial does not select, remap or discard either addition.' });
  }
  const branches = {
    local: compareBranch(sources.base, sources.local, 'local', newIdentities.local, templateKeys, inspectAdditions, blockers),
    incoming: compareBranch(sources.base, sources.incoming, 'incoming', newIdentities.incoming, templateKeys, inspectAdditions, blockers),
  };
  const additions = [...branches.local.entities, ...branches.incoming.entities];
  const memberships = [...branches.local.memberships, ...branches.incoming.memberships];
  const scanBudget: ScanBudget = { bytes: 0 };
  const expandedBudget: IdentityScreenBudget = { screenedBytes: 0 };
  let collections: MergedCollections | null = null;
  if (blockers.length === 0) {
    const addedBytes = additions.reduce((total, addition) => total + recordField(addition).encoded.length + addition.membership.field.encoded.length, 0);
    const affectedGroups = new Set(additions.map(addition => addition.membership.group.identity)).size;
    const envelopeGrowth = Math.max(...mergeSources.map(source => metadataBytes(sources[source].parsed).length))
      - metadataBytes(sources.base.parsed).length;
    const outputUpperBound = sources.base.parsed.bytes.length + addedBytes
      + (additions.length ? 9 * (affectedGroups + 3) : 0) + envelopeGrowth;
    const scanUpperBound = additions.length * (mergeSources.reduce((total, source) => total + sources[source].parsed.container.payload.length, 0) + outputUpperBound);
    if (outputUpperBound > maximumGilBytes || sources.base.entitiesByIdentity.size + additions.length > 100_000) {
      blockers.push({ id: 'output-size-limit', code: 'output-size-limit', message: 'The combined addition output exceeds the supported container or entity-count limit.' });
    } else if (scanUpperBound > standaloneAdditionTrialLimits.identityScanBytes) {
      blockers.push({ id: 'identity-scan-limit', code: 'identity-scan-limit',
        message: 'Screening every new identity across the inputs and final output would exceed the 512 MiB work limit.' });
    } else {
      const branchMaps = {
        local: new Map(branches.local.entities.map(addition => [addition.entityId, addition])),
        incoming: new Map(branches.incoming.entities.map(addition => [addition.entityId, addition])),
      };
      for (const addition of additions) for (const source of mergeSources) {
        const allowed = source === 'base' ? undefined : branchMaps[source].get(addition.entityId);
        if (containsUnapprovedIdentity(sources[source], addition.entityId, allowed, scanBudget)) {
          blockers.push({ id: 'identity-occurrence:' + source + ':' + addition.entityId, code: 'identity-occurrence', source,
            entityId: addition.entityId,
            message: 'A new identity also occurs outside its verified entity and membership identity fields. The conservative byte screen refuses this input without interpreting or rewriting that occurrence.' });
        }
      }
      if (blockers.length === 0 && additions.some(addition => addition.profile === 'expanded-static')) {
        // Screen every added identity, including minimal companions, in complete owned sources.
        const identities = additions.map(addition => addition.entityId);
        for (const source of mergeSources) {
          for (const identity of screenExpandedAdditions(sources[source], identities, expandedBudget)) {
            blockers.push({ id: 'expanded-identity:' + source + ':' + identity, code: 'identity-occurrence', source, entityId: identity,
              message: 'An identity occurs outside its approved fields in the expanded static addition trial.' });
          }
        }
      }
      if (blockers.length === 0) collections = serializeCollections(sources.base, additions, memberships);
    }
  }
  const conflicts: MetadataConflict[] = [];
  if (!envelopesEqual(sources.base.parsed, sources.local.parsed) || !envelopesEqual(sources.base.parsed, sources.incoming.parsed)) {
    conflicts.push({ id: 'save-envelope', kind: 'metadata', label: 'Choose the complete save envelope', description: metadataWarning,
      rootFields: [...metadataRootFields], base: 'Common ancestor', local: 'Local copy', incoming: 'Incoming copy' });
  }
  const publicAdditions = changedSources.flatMap(source => branches[source].entities.map(addition => ({
    id: 'addition:' + source + ':' + addition.entityId, kind: 'addition' as const, source, entityId: addition.entityId,
    assetId: addition.assetId, name: addition.entity.object.name, registryGroupId: addition.membership.group.identity, profile: addition.profile,
  })));
  const plan: StandaloneAdditionTrialPlan = {
    kind: 'standalone-addition-trial', schemaVersion: 1, nativeEditorValidation: 'pending', completeDependencyClosure: false,
    base: sourceSummary(sources.base), local: sourceSummary(sources.local), incoming: sourceSummary(sources.incoming),
    observedAdditions, additions: publicAdditions, conflicts, blockers, identityScanBytes: scanBudget.bytes,
    warnings: [
      'This developer trial copies disjoint supported static additions with an exact model and component-profile template in the ancestor.',
      'Ancestor records and registry data remain exact. Additions retain local order followed by incoming order at verified insertion points.',
      'Identity screening is a conservative byte-level refusal guard, not complete dependency closure. No identity is allocated or remapped.',
      'The combined addition trial has not passed native-editor validation. Use a new file and a disposable editor copy.',
    ],
    status: blockers.length ? 'blocked' : conflicts.length ? 'conflicts' : 'ready',
  };
  trialStates.set(plan, { sources, additions, memberships, templateKeys, collections,
    conflicts: structuredClone(conflicts), blockers: structuredClone(blockers), identityScanBytes: scanBudget.bytes,
    expandedScreenBytes: expandedBudget.screenedBytes });
  return plan;
}

function readResolutions(state: TrialPlanState, resolutions: MergeResolutions): MergeSource {
  if (!resolutions || typeof resolutions !== 'object' || Array.isArray(resolutions)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(resolutions))) {
    throw new TypeError('Addition trial choices must be a plain object of explicit source selections.');
  }
  const conflictIds = new Set<string>(state.conflicts.map(conflict => conflict.id));
  const choices = new Map<string, MergeSource>();
  for (const key of Reflect.ownKeys(resolutions)) {
    if (typeof key !== 'string' || !conflictIds.has(key)) throw new TypeError('Unknown addition trial choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key)!;
    if (descriptor.get || descriptor.set || !mergeSources.includes(descriptor.value)) throw new TypeError('Select an explicit ancestor, local or incoming envelope.');
    choices.set(key, descriptor.value);
  }
  for (const conflict of state.conflicts) if (!choices.has(conflict.id)) {
    throw new SceneFormatError('Resolve the complete save-envelope choice before exporting the addition trial.');
  }
  return choices.get('save-envelope') ?? 'base';
}

function verifyInsertion(original: readonly WireField[], actual: readonly WireField[],
  additions: readonly WireField[], fieldNumber: number, context: string): void {
  let insertion = original.length;
  for (const [ordinal, field] of original.entries()) if (field.fieldNumber === fieldNumber) insertion = ordinal + 1;
  if (actual.length !== original.length + additions.length) throw new SceneFormatError('Addition verification failed: ' + context + ' field count changed.');
  for (let ordinal = 0; ordinal < actual.length; ordinal += 1) {
    const expected = ordinal >= insertion && ordinal < insertion + additions.length
      ? additions[ordinal - insertion]!
      : original[ordinal < insertion ? ordinal : ordinal - additions.length]!;
    if (!bytesEqual(expected.encoded, actual[ordinal]!.encoded)) {
      throw new SceneFormatError('Addition verification failed: ' + context + ' order or bytes changed.');
    }
  }
}

function verifyOutput(state: TrialPlanState, envelope: StandaloneAdditionSource, output: Uint8Array): void {
  const verified = locateStandaloneAdditionSource(parseGil(output));
  const base = state.sources.base;
  const originalRoots = envelope.parsed.rootFields;
  const actualRoots = verified.parsed.rootFields;
  if (!containerMetadataEqual(envelope.parsed, verified.parsed) || originalRoots.length !== actualRoots.length) {
    throw new SceneFormatError('Addition verification failed: container metadata or root layout changed.');
  }
  for (const [ordinal, original] of originalRoots.entries()) {
    const actual = actualRoots[ordinal]!;
    if (original.fieldNumber !== actual.fieldNumber || original.wireType !== actual.wireType) {
      throw new SceneFormatError('Addition verification failed: root order changed.');
    }
    const expected = original.fieldNumber === 5 ? state.collections!.entities
      : original.fieldNumber === 6 ? state.collections!.registry : original.encoded;
    if (!bytesEqual(expected, actual.encoded)) throw new SceneFormatError('Addition verification failed: save-section bytes changed.');
  }
  const expectedIdentities = [...base.entitiesByIdentity.keys(), ...state.additions.map(addition => addition.entityId)];
  const actualIdentities = [...verified.entitiesByIdentity.keys()];
  if (expectedIdentities.length !== actualIdentities.length
    || expectedIdentities.some((identity, ordinal) => identity !== actualIdentities[ordinal])) {
    throw new SceneFormatError('Addition verification failed: entity identity order changed.');
  }
  verifyInsertion(base.parsed.collectionFields, verified.parsed.collectionFields, state.additions.map(recordField), 1, 'entity collection');
  if (base.groups.length !== verified.groups.length
    || base.groups.some((group, ordinal) => group.identity !== verified.groups[ordinal]!.identity)) {
    throw new SceneFormatError('Addition verification failed: registry groups changed.');
  }
  for (const [ordinal, group] of base.groups.entries()) {
    const entries = state.memberships.filter(addition => addition.membership.group.identity === group.identity).map(addition => addition.membership.field);
    verifyInsertion(group.fields, verified.groups[ordinal]!.fields, entries, 5, 'registry group');
  }
  if (verified.membership.size !== base.membership.size + state.additions.length) {
    throw new SceneFormatError('Addition verification failed: registry membership count changed.');
  }
  for (const [entityId, membership] of base.membership) {
    const actual = verified.membership.get(entityId);
    if (!actual || membership.group.identity !== actual.group.identity || !bytesEqual(membership.field.encoded, actual.field.encoded)) {
      throw new SceneFormatError('Addition verification failed: an ancestor registry membership changed.');
    }
  }
  const budget = { bytes: state.identityScanBytes };
  for (const addition of state.additions) {
    const actual = requireStandaloneStaticRecord(verified, addition.entityId);
    if (!state.templateKeys.has(actual.templateKey) || actual.templateKey !== addition.templateKey || actual.assetId !== addition.assetId
      || actual.membership.group.identity !== addition.membership.group.identity
      || !bytesEqual(recordField(actual).encoded, recordField(addition).encoded)
      || !bytesEqual(actual.membership.field.encoded, addition.membership.field.encoded)) {
      throw new SceneFormatError('Addition verification failed: a copied record or its membership changed.');
    }
    if (containsUnapprovedIdentity(verified, actual.entityId, actual, budget)) {
      throw new SceneFormatError('Addition verification failed: an identity occurs outside its approved fields.');
    }
  }
  if (state.additions.some(addition => addition.profile === 'expanded-static')
    && screenExpandedAdditions(verified, state.additions.map(addition => addition.entityId), { screenedBytes: state.expandedScreenBytes }).size) {
    throw new SceneFormatError('Addition verification failed: expanded-profile identity screen refused the final output.');
  }
}

/** Returns a new buffer only after complete source, identity and output checks. */
export function resolveStandaloneAdditionTrial(plan: StandaloneAdditionTrialPlan, resolutions: MergeResolutions): Uint8Array {
  const state = trialStates.get(plan);
  if (!state) throw new TypeError('This standalone addition trial plan is unavailable. Compare the source files again.');
  if (state.blockers.length || !state.collections) throw new SceneFormatError('This addition trial contains unsupported changes and cannot be exported.');
  const envelope = state.sources[readResolutions(state, resolutions)];
  const payload = concatenateBytes(envelope.parsed.rootFields.map(field => field.fieldNumber === 5 ? state.collections!.entities
    : field.fieldNumber === 6 ? state.collections!.registry : field.encoded));
  const output = writeContainer(envelope.parsed.container, payload);
  verifyOutput(state, envelope, output);
  return output;
}
