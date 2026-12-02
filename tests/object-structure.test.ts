import assert from 'node:assert/strict';
import test from 'node:test';
import { maximumGilBytes, planMerge, resolveMerge } from '../src/core/index.ts';
import { objectStructureLimits, planObjectStructureMerge, summarizeObjectStructurePlan } from '../src/core/object-structure.ts';
import { buildResourceIndex } from '../src/core/resource-index.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer, syntheticEntity } from './fixtures/gil-fixtures.ts';
import type { SyntheticEntity } from './fixtures/gil-fixtures.ts';

const firstIdentity = 0x40400101n;
const secondIdentity = firstIdentity + 1n;
const thirdIdentity = firstIdentity + 2n;
const decorationIdentity = 0x40000101n;
const nativeModel = 20001219n;

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function ownership(collectionNumber: number, members: bigint[], parent?: bigint): Uint8Array {
  return message(collectionNumber, encodeUnsignedField(1, 40n), message(50,
    ...(members.length ? [encodeBytesField(501, concatenateBytes(members.map(encodeUnsignedVarint)))] : []),
    ...(parent === undefined ? [] : [encodeUnsignedField(502, parent)])));
}

interface FixtureOptions {
  entities?: SyntheticEntity[];
  entityBodies?: Uint8Array[];
  entityExtras?: Uint8Array[];
  entityCollection?: boolean;
  registryMembers?: bigint[];
  registryRoot?: Uint8Array | null;
  prefabBodies?: Uint8Array[];
  extraRegistryEntries?: Uint8Array[];
  decorationRecords?: Uint8Array[];
  otherRoots?: Uint8Array[];
}

function fixture(options: FixtureOptions = {}): Uint8Array {
  const entities = options.entities ?? [{ identity: firstIdentity, name: 'Artificial original object' }];
  const bodies = options.entityBodies ?? entities.map(syntheticEntity);
  const registryMembers = options.registryMembers ?? entities.map(entity => entity.identity ?? firstIdentity);
  const registry = options.registryRoot === undefined ? message(6, message(1, encodeUnsignedField(1, 3n),
    message(3, encodeUnsignedField(3, 2n), ...registryMembers.map(identity => message(5,
      encodeUnsignedField(1, 200n), encodeUnsignedField(2, identity))), ...(options.extraRegistryEntries ?? [])))) : options.registryRoot;
  return syntheticContainer(concatenateBytes([
    encodeBytesField(2, new TextEncoder().encode('Artificial structural fixture')),
    message(4, ...(options.prefabBodies ?? []).map(body => encodeBytesField(1, body))),
    ...(options.entityCollection === false ? [] : [message(5, ...bodies.map(body => encodeBytesField(1, body)), ...(options.entityExtras ?? []))]),
    ...(registry === null ? [] : [registry]),
    message(27, ...(options.decorationRecords ?? [])),
    ...(options.otherRoots ?? [encodeBytesField(100, Uint8Array.of(255, 128, 0))]),
    encodeUnsignedField(40, 1n), message(46, encodeUnsignedField(1, 11n)),
  ]));
}

function addedFixture(second: SyntheticEntity = { identity: secondIdentity, name: 'Artificial addition' }): Uint8Array {
  return fixture({ entities: [{ identity: firstIdentity, name: 'Artificial original object' }, second] });
}

function assertWritesDisabled(plan: ReturnType<typeof planObjectStructureMerge>): void {
  assert.equal(plan.readOnly, true);
  assert.equal(plan.referenceCoverage, 'partial');
  assert.equal(plan.completeDependencyClosure, false);
  assert.deepEqual(plan.writeSupport, { creation: false, deletion: false, identityRemapping: false });
  assert.ok(plan.operations.every(operation => operation.writeSupported === false));
  assert.ok(plan.issues.some(issue => issue.code === 'partial-reference-coverage'));
  assert.throws(() => resolveMerge(plan as unknown as Parameters<typeof resolveMerge>[0], {}), /no longer available/);
}

test('identical owned sources reuse one analysis without aliasing public summaries', () => {
  const base = fixture();
  const original = base.slice();
  const plan = planObjectStructureMerge(base, base.slice(), base);
  assert.equal(plan.analyzedSourceCount, 1);
  assert.equal(plan.status, 'no-structural-changes');
  assert.deepEqual(plan.operations, []);
  assert.equal(plan.sources.base.entityInventoryComplete, true);
  assert.equal(plan.sources.base.observedEntityRecords, 1);
  assert.equal(plan.sources.base.knownRegistryMemberships, 1);
  assert.ok(plan.sources.base.opaqueComponents > 0);
  assert.deepEqual(base, original);
  base.fill(0);
  plan.sources.base.incompleteIdentityNamespaces.push('artificial');
  plan.sources.base.observedEntityRecords = 999;
  assert.equal(plan.sources.local.observedEntityRecords, 1);
  assert.deepEqual(plan.sources.incoming.incompleteIdentityNamespaces, []);
  assertWritesDisabled(plan);
});

test('one-sided additions retain typed record, registry and model-reference observations', () => {
  const base = fixture();
  const local = addedFixture();
  const plan = planObjectStructureMerge(base, local, base);
  assert.equal(plan.analyzedSourceCount, 2);
  assert.equal(plan.status, 'review-required');
  assert.equal(plan.operations.length, 1);
  const operation = plan.operations[0]!;
  assert.equal(operation.kind, 'addition');
  assert.deepEqual(operation.identity, { namespace: 'gil:entity', value: secondIdentity.toString() });
  assert.equal(operation.localChange, 'added');
  assert.equal(operation.incomingChange, 'unchanged');
  assert.equal(operation.records.base.presence, 'absent');
  assert.equal(operation.records.local.presence, 'present');
  assert.equal(operation.dependencies.local.registryMemberships, 1);
  assert.equal(operation.dependencies.local.resolvedRegistryMemberships, 1);
  assert.equal(operation.dependencies.local.outgoingReferences, 1);
  assert.ok(plan.dependencyImpacts.some(impact => impact.kind === 'native-model' && impact.direction === 'outgoing'));
  assert.ok(plan.dependencyImpacts.some(impact => impact.kind === 'registry-entity' && impact.direction === 'registry-membership'));
  assertWritesDisabled(plan);
});

test('matching concurrent additions differ from same-identity record collisions', () => {
  const base = fixture();
  const local = addedFixture();
  const matching = planObjectStructureMerge(base, local, local.slice());
  assert.equal(matching.analyzedSourceCount, 2);
  assert.equal(matching.operations[0]!.kind, 'matching-additions');
  assert.deepEqual(matching.conflicts, []);
  const incoming = addedFixture({ identity: secondIdentity, name: 'Different artificial addition' });
  const collision = planObjectStructureMerge(base, local, incoming);
  assert.equal(collision.operations[0]!.kind, 'addition-collision');
  assert.equal(collision.conflicts[0]!.kind, 'addition-id-collision');
  assert.equal(collision.status, 'conflicts');
  assertWritesDisabled(matching);
  assertWritesDisabled(collision);
});

test('different identities remain independent additions even when record names match', () => {
  const base = fixture();
  const local = addedFixture({ identity: secondIdentity, name: 'Identical artificial name' });
  const incoming = addedFixture({ identity: thirdIdentity, name: 'Identical artificial name' });
  const plan = planObjectStructureMerge(base, local, incoming);
  assert.equal(plan.operationCounts.addition, 2);
  assert.deepEqual(plan.conflicts, []);
  assert.equal(new Set(plan.operations.map(operation => operation.id)).size, 2);
});

test('one-sided and matching deletions are distinguished from deletion versus modification', () => {
  const base = fixture();
  const removed = fixture({ entities: [] });
  const modified = fixture({ entities: [{ identity: firstIdentity, name: 'Artificial original object', position: { x: 9 } }] });
  const oneSide = planObjectStructureMerge(base, removed, base);
  assert.equal(oneSide.operations[0]!.kind, 'deletion');
  assert.equal(oneSide.operations[0]!.dependencies.local.registryMemberships, 0);
  const both = planObjectStructureMerge(base, removed, removed);
  assert.equal(both.operations[0]!.kind, 'matching-deletions');
  const conflict = planObjectStructureMerge(base, removed, modified);
  assert.equal(conflict.operations[0]!.kind, 'delete-modify');
  assert.equal(conflict.conflicts[0]!.kind, 'delete-modify');
  assert.equal(conflict.operations[0]!.incomingChange, 'modified');
  assert.equal(planObjectStructureMerge(base, modified, removed).operations[0]!.kind, 'delete-modify');
  for (const plan of [oneSide, both, conflict]) assertWritesDisabled(plan);
});

test('existing transform changes alone are not mislabeled as structural additions or deletions', () => {
  const base = fixture();
  const local = fixture({ entities: [{ identity: firstIdentity, name: 'Artificial original object', position: { x: 7 } }] });
  const plan = planObjectStructureMerge(base, local, base);
  assert.equal(plan.operations.length, 0);
  assert.equal(plan.status, 'no-structural-changes');
  assertWritesDisabled(plan);
  assert.deepEqual(resolveMerge(planMerge(base, local, base), {}), local);
});

test('retained registry memberships and candidate child references remain visible after an entity disappears', () => {
  const child = message(2, encodeUnsignedField(1, decorationIdentity), encodeUnsignedField(2, nativeModel), ownership(4, [], firstIdentity));
  const base = fixture({ entities: [{ identity: firstIdentity, extraFields: [ownership(5, [decorationIdentity])] }], decorationRecords: [child] });
  const local = fixture({ entities: [], registryMembers: [firstIdentity], decorationRecords: [child] });
  const plan = planObjectStructureMerge(base, local, base);
  const operation = plan.operations[0]!;
  assert.equal(operation.kind, 'deletion');
  assert.equal(operation.dependencies.local.registryMemberships, 1);
  assert.equal(operation.dependencies.local.incomingReferences, 1);
  assert.equal(operation.dependencies.local.candidateIncomingReferences, 1);
  assert.equal(operation.dependencies.local.resolvedIncomingReferences, 0);
  assert.ok(plan.issues.some(issue => issue.code === 'retained-known-registry-membership' && issue.source === 'local'));
  assert.ok(plan.issues.some(issue => issue.code === 'retained-candidate-reference' && issue.source === 'local'));
  assert.ok(plan.dependencyImpacts.some(impact => impact.source === 'local' && impact.kind === 'decoration-parent' && impact.evidence === 'typed-candidate'));
  assertWritesDisabled(plan);
});

test('unreciprocated parent candidates cannot be presented as proven entity ownership', () => {
  const definition = concatenateBytes([encodeUnsignedField(1, firstIdentity), encodeUnsignedField(2, nativeModel), encodeUnsignedField(10, 1n)]);
  const child = message(2, encodeUnsignedField(1, decorationIdentity), encodeUnsignedField(2, nativeModel), ownership(4, [], firstIdentity));
  const common = { prefabBodies: [definition], decorationRecords: [child] };
  const base = fixture(common);
  const local = fixture({ ...common, entities: [] });
  const plan = planObjectStructureMerge(base, local, base);
  const observation = plan.dependencyImpacts.find(impact => impact.source === 'local' && impact.kind === 'decoration-parent')!;
  assert.equal(observation.evidence, 'typed-candidate');
  assert.equal(observation.resolution, 'unresolved');
  assert.ok(observation.targets.some(target => target.namespace === 'gil:prefab'));
  assert.equal(plan.operations[0]!.dependencies.local.resolvedIncomingReferences, 0);
  assert.equal(plan.operations[0]!.dependencies.local.candidateIncomingReferences, 1);
  assert.ok(plan.issues.some(issue => issue.code === 'retained-candidate-reference'));
  assert.ok(!plan.issues.some(issue => issue.code === 'retained-known-reference'));
  assertWritesDisabled(plan);
});

test('missing and duplicate known registry memberships are observations, never deletion permission', () => {
  const base = fixture();
  for (const local of [
    fixture({ entities: [{ identity: firstIdentity }, { identity: secondIdentity }], registryMembers: [firstIdentity] }),
    fixture({ entities: [{ identity: firstIdentity }, { identity: secondIdentity }], registryMembers: [firstIdentity, secondIdentity, secondIdentity] }),
  ]) {
    const plan = planObjectStructureMerge(base, local, base);
    assert.equal(plan.operations[0]!.kind, 'addition');
    assert.ok(plan.issues.some(issue => ['no-known-registry-membership', 'multiple-known-registry-memberships'].includes(issue.code)));
    assertWritesDisabled(plan);
  }
});

test('typed prefab references with the same numeric value do not become entity dependencies or collisions', () => {
  const definition = concatenateBytes([encodeUnsignedField(1, firstIdentity), encodeUnsignedField(2, nativeModel), encodeUnsignedField(10, 1n)]);
  const referencingEntity = concatenateBytes([encodeUnsignedField(1, secondIdentity), message(2, encodeUnsignedField(1, firstIdentity)), encodeUnsignedField(8, nativeModel)]);
  const originalEntity = syntheticEntity({ identity: firstIdentity });
  const common = { prefabBodies: [definition], extraRegistryEntries: [message(5, encodeUnsignedField(1, 100n), encodeUnsignedField(2, firstIdentity))] };
  const base = fixture({ ...common, entityBodies: [originalEntity, referencingEntity], registryMembers: [firstIdentity, secondIdentity] });
  const local = fixture({ ...common, entityBodies: [referencingEntity], registryMembers: [secondIdentity] });
  const index = buildResourceIndex(local);
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'prefab-reference')!.resolution, 'resolved');
  const plan = planObjectStructureMerge(base, local, base);
  const operation = plan.operations[0]!;
  assert.equal(operation.kind, 'deletion');
  assert.equal(operation.dependencies.local.incomingReferences, 0);
  assert.equal(operation.dependencies.local.registryMemberships, 0);
  assert.ok(operation.numericNamespaceOverlaps.every(overlap => overlap.namespaces.includes('gil:prefab')));
  assert.equal(plan.conflicts.length, 0);
  assert.ok(!plan.issues.some(issue => issue.code === 'retained-known-reference'));
});

test('opaque bytes containing an identity remain unknown rather than fabricated reference edges', () => {
  const otherRoots = [message(100, encodeUnsignedField(1, firstIdentity))];
  const base = fixture({ otherRoots });
  const removed = fixture({ entities: [], otherRoots });
  const plan = planObjectStructureMerge(base, removed, base);
  assert.equal(plan.operations[0]!.dependencies.local.incomingReferences, 0);
  assert.ok(plan.sources.local.opaqueSections > 0);
  assertWritesDisabled(plan);
});

test('unknown or malformed identity inventories cannot establish definite addition or deletion', () => {
  const missingIdentity = fixture({ entityBodies: [encodeUnsignedField(2, nativeModel)], registryMembers: [] });
  const opaqueEntry = fixture({ entityExtras: [encodeUnsignedField(99, 1n)] });
  const valid = addedFixture();
  for (const uncertain of [missingIdentity, opaqueEntry, fixture({ entityCollection: false })]) {
    const plan = planObjectStructureMerge(uncertain, valid, uncertain);
    assert.equal(plan.status, 'incomplete');
    assert.equal(plan.sources.base.entityInventoryComplete, false);
    assert.equal(plan.retainedEntityOrderChanged.local, null);
    assert.ok(plan.operations.every(operation => operation.kind === 'unresolved'));
    assert.ok(plan.operations.every(operation => operation.records.base.presence === 'unknown'));
    assert.equal(plan.operationCounts.addition, 0);
    assert.equal(plan.operationCounts.deletion, 0);
    assertWritesDisabled(plan);
  }
  assert.equal(planObjectStructureMerge(missingIdentity, valid, missingIdentity).sources.base.unidentifiedEntityRecords, 1);
});

test('duplicate typed identities stay ambiguous instead of becoming matching additions', () => {
  const base = fixture({ entities: [] });
  const duplicate = fixture({ entities: [{ identity: secondIdentity }, { identity: secondIdentity }], registryMembers: [secondIdentity] });
  const plan = planObjectStructureMerge(base, duplicate, duplicate);
  assert.equal(plan.status, 'incomplete');
  assert.equal(plan.operations[0]!.kind, 'unresolved');
  assert.equal(plan.operations[0]!.records.local.presence, 'ambiguous');
  assert.equal(plan.conflicts[0]!.kind, 'ambiguous-identity');
  assert.equal(plan.sources.local.ambiguousEntityIdentities, 1);
  assert.equal(plan.retainedEntityOrderChanged.local, null);
  assert.equal(plan.operationCounts['matching-additions'], 0);
});

test('system-identity changes and retained-record order changes remain explicitly unsupported', () => {
  const base = fixture({ entities: [{ identity: 1n }, { identity: firstIdentity }] });
  const removed = fixture({ entities: [{ identity: firstIdentity }] });
  const plan = planObjectStructureMerge(base, removed, base);
  assert.equal(plan.operations[0]!.nativePlacedObject, false);
  assert.ok(plan.issues.some(issue => issue.code === 'non-placed-entity'));
  const reordered = fixture({ entities: [{ identity: firstIdentity }, { identity: 1n }] });
  const orderPlan = planObjectStructureMerge(base, reordered, base);
  assert.equal(orderPlan.operations.length, 0);
  assert.equal(orderPlan.retainedEntityOrderChanged.local, true);
  assert.equal(orderPlan.status, 'review-required');
  assert.ok(orderPlan.issues.some(issue => issue.code === 'entity-order-changed'));
});

test('ordinary merge adds a specific collision blocker while preserving all creation gates', () => {
  const base = fixture();
  const local = addedFixture();
  const incoming = addedFixture({ identity: secondIdentity, name: 'Different artificial addition' });
  const conflict = planMerge(base, local, incoming);
  assert.equal(conflict.status, 'blocked');
  assert.equal(conflict.blockers.filter(issue => issue.code === 'entity-added').length, 2);
  const collision = conflict.blockers.find(issue => issue.code === 'entity-addition-collision')!;
  assert.equal(collision.entityId, secondIdentity.toString());
  assert.equal(collision.target?.kind, 'entity');
  assert.deepEqual(collision.rootFields, [5, 6]);
  assert.throws(() => resolveMerge(conflict, {}), /unsupported changes/);
  const matching = planMerge(base, local, local);
  assert.equal(matching.status, 'blocked');
  assert.ok(!matching.blockers.some(issue => issue.code === 'entity-addition-collision'));
  assert.throws(() => resolveMerge(matching, {}), /unsupported changes/);
});

test('ordinary transform merging does not acquire an index dependency from structural diagnostics', () => {
  const registryRoot = encodeBytesField(6, Uint8Array.of(255));
  const otherRoots = [encodeBytesField(27, Uint8Array.of(255))];
  const base = fixture({ registryRoot, otherRoots });
  const local = fixture({ registryRoot, otherRoots, entities: [{ identity: firstIdentity, name: 'Artificial original object', position: { x: 7 } }] });
  const plan = planMerge(base, local, base);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(resolveMerge(plan, {}), local);
});

test('aggregate summaries contain no identities names resource paths or record fingerprints', () => {
  const base = fixture();
  const local = addedFixture({ identity: secondIdentity, name: 'Private artificial sentinel name' });
  const plan = planObjectStructureMerge(base, local, base);
  const serialized = JSON.stringify(summarizeObjectStructurePlan(plan));
  for (const forbidden of [firstIdentity.toString(), secondIdentity.toString(), 'Private artificial sentinel name', 'Artificial structural fixture',
    plan.operations[0]!.id, plan.operations[0]!.records.local.record!.path, plan.operations[0]!.records.local.record!.fingerprint]) {
    assert.ok(!serialized.includes(forbidden));
  }
  const summary = summarizeObjectStructurePlan(plan);
  assert.equal(summary.conflictScope, 'reported-operations');
  assert.equal(summary.dependencyImpactScope, 'reported-operations');
  assert.equal(summary.completeDependencyClosure, false);
  assert.deepEqual(summary.writeSupport, { creation: false, deletion: false, identityRemapping: false });
});

test('report caps preserve exact operation totals and explicit omissions without granting writes', () => {
  const base = fixture({ entities: [] });
  const count = objectStructureLimits.operations + 2;
  const entities = Array.from({ length: count }, (_, ordinal) => ({ identity: firstIdentity + BigInt(ordinal), name: 'Artificial bounded record' }));
  const local = fixture({ entities });
  const plan = planObjectStructureMerge(base, local, local);
  assert.equal(plan.status, 'incomplete');
  assert.equal(plan.operations.length, objectStructureLimits.operations);
  assert.equal(plan.operationCounts['matching-additions'], count);
  assert.equal(plan.omittedOperationCount, 2);
  assert.equal(plan.dependencyImpacts.length, objectStructureLimits.dependencyImpacts);
  assert.ok(plan.omittedDependencyImpactCount > 0);
  assert.equal(plan.conflictScope, 'reported-operations');
  assertWritesDisabled(plan);
});

test('issue truncation stays explicit and missing memberships never become a safe-delete claim', () => {
  const base = fixture({ entities: [] });
  const entities = Array.from({ length: objectStructureLimits.issues / 2 + 2 }, (_, ordinal) => ({ identity: firstIdentity + BigInt(ordinal) }));
  const local = fixture({ entities, registryMembers: [] });
  const plan = planObjectStructureMerge(base, local, local);
  assert.equal(plan.status, 'incomplete');
  assert.equal(plan.issues.length, objectStructureLimits.issues);
  assert.ok(plan.omittedIssueCount > 0);
  assert.equal(plan.issueCount, plan.issues.length + plan.omittedIssueCount);
  assertWritesDisabled(plan);
});

test('invalid containers GIA sources and oversized byte arrays are rejected before a report', () => {
  const base = fixture();
  assert.throws(() => planObjectStructureMerge(base, new Uint8Array(24), base), /container|Container|version/);
  const gia = base.slice();
  new DataView(gia.buffer).setUint32(12, 3, false);
  assert.throws(() => planObjectStructureMerge(base, gia, base), /GIL/);
  assert.throws(() => planObjectStructureMerge(base, new Uint8Array(maximumGilBytes + 1), base), /64 MiB/);
});
