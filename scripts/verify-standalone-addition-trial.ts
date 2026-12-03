import assert from 'node:assert/strict';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { maximumGilBytes, parseGil } from '../src/core/gil.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import { locateStandaloneAdditionSource, requireMinimalStaticAddition } from '../src/core/standalone-addition-source.ts';
import type { StandaloneAdditionSource, VerifiedStandaloneAddition } from '../src/core/standalone-addition-source.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial, standaloneAdditionTrialLimits } from '../src/core/standalone-addition-trial.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { findComponent, replaceFieldBytes, uniqueField } from '../src/core/vendor/scene/fields.ts';
import { allocateNativeObjectIdentity, firstNativeObjectIdentity, isNativeObjectIdentity, lastNativeObjectIdentity } from '../src/core/vendor/scene/identifiers.ts';
import { patchLocatedTransform } from '../src/core/vendor/scene/transforms.ts';

/**
 * Fixture-only cloning and insertion follow MyPingO/Miliastra-Scene-Editor-Tool,
 * revision ca1432b3cf447b495967843afec0dca4177e5ab8:
 * src/scene/registry.ts: 73956c227ca7175522b6ce52da2835fffc4c988e177449183d7fc32a41e1123e
 * src/scene/placement.ts: b1449567153bfd0ebca2df94d02f6f6c3f45c9910c2ec03e6c8b670d223cb59f
 * Production merge admission never calls this fixture builder or allocates identities.
 */

interface FixtureAddition {
  identity: string;
  assetIdentity: string;
  groupIdentity: string;
  record: Uint8Array;
  membership: Uint8Array;
}

interface FixtureAllocationBudget {
  attempts: number;
  screenedBytesUpperBound: number;
}

const maximumFixtureAllocationAttempts = 128;
const maximumFixtureAllocationScanBytes = 512 * 1024 * 1024;

function inspect(bytes: Uint8Array): StandaloneAdditionSource {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function sourceSummary(source: StandaloneAdditionSource) {
  return { byteLength: source.parsed.bytes.length, sha256: source.parsed.summary.fingerprint,
    entityRecords: source.entitiesByIdentity.size, registryMemberships: source.membership.size };
}

function validatedTemplates(source: StandaloneAdditionSource): VerifiedStandaloneAddition[] {
  const templates: VerifiedStandaloneAddition[] = [];
  for (const identity of source.entitiesByIdentity.keys()) {
    try { templates.push(requireMinimalStaticAddition(source, identity)); } catch { /* Other ancestor profiles remain untouched. */ }
  }
  return templates;
}

function shiftedCoordinate(template: VerifiedStandaloneAddition, axis: 'x' | 'z'): number | null {
  const transform = template.entity.object.transform;
  if (!transform || !Object.values(transform.scale).every(value => Number.isFinite(value) && value > 0)) return null;
  const shifted = Math.fround(transform.position[axis] + 30);
  return Number.isFinite(shifted) && shifted !== transform.position[axis] ? shifted : null;
}

function chooseTemplate(templates: readonly VerifiedStandaloneAddition[], axis: 'x' | 'z', differentAsset?: string): VerifiedStandaloneAddition {
  const usable = templates.filter(template => shiftedCoordinate(template, axis) !== null);
  const selected = usable.find(template => differentAsset !== undefined && template.assetId !== differentAsset) ?? usable[0];
  assert.ok(selected, 'A complete positive-scale static template with a representable trial translation is required.');
  return selected;
}

function prototypePayload(template: VerifiedStandaloneAddition, name: string, axis: 'x' | 'z'): Uint8Array {
  const shifted = shiftedCoordinate(template, axis);
  assert.ok(shifted !== null && template.entity.transformLocation, 'The fixture translation must be finite and change its selected axis.');
  const translated = patchLocatedTransform(template.entity.fields, template.entity.transformLocation,
    { position: { [axis]: shifted } });
  const fields = parseWireMessage(translated);
  const nameComponent = findComponent(fields, 5, 1n, 'Fixture name');
  assert.ok(nameComponent, 'The validated fixture name component is absent.');
  const namePayload = uniqueField(nameComponent.fields, 11, 2, 'Fixture name');
  assert.ok(namePayload, 'The validated fixture name payload is absent.');
  const nameFields = parseWireMessage(namePayload.value);
  const nameField = uniqueField(nameFields, 1, 2, 'Fixture name');
  assert.ok(nameField, 'The validated fixture name field is absent.');
  const renamed = replaceFieldBytes(nameFields, nameField,
    replaceLengthDelimitedPayload(nameField, new TextEncoder().encode(name)));
  const component = replaceFieldBytes(nameComponent.fields, namePayload, replaceLengthDelimitedPayload(namePayload, renamed));
  return replaceFieldBytes(fields, nameComponent.field, replaceLengthDelimitedPayload(nameComponent.field, component));
}

function allocateFixtureIdentity(source: StandaloneAdditionSource, knownIdentities: Set<string>,
  prototypes: readonly Uint8Array[], budget: FixtureAllocationBudget): string {
  let candidate = firstNativeObjectIdentity;
  for (const identity of knownIdentities) {
    const value = BigInt(identity);
    if (isNativeObjectIdentity(value) && value >= candidate) candidate = value + 1n;
  }
  const attemptBytes = source.parsed.container.payload.length + prototypes.reduce((total, bytes) => total + bytes.length, 0);
  while (candidate <= lastNativeObjectIdentity) {
    budget.attempts += 1;
    budget.screenedBytesUpperBound += attemptBytes;
    assert.ok(budget.attempts <= maximumFixtureAllocationAttempts
      && budget.screenedBytesUpperBound <= maximumFixtureAllocationScanBytes, 'Fixture identity screening exceeded its bounded work limit.');
    try {
      const allocated = allocateNativeObjectIdentity(source.parsed.container.payload, knownIdentities, candidate.toString(), prototypes);
      knownIdentities.add(allocated);
      return allocated;
    } catch {
      candidate += 1n;
    }
  }
  throw new Error('No bounded native identity is available for fixture construction.');
}

function fixtureAddition(template: VerifiedStandaloneAddition, prototype: Uint8Array, identity: string,
  groupIdentity = template.membership.group.identity): FixtureAddition {
  const fields = parseWireMessage(prototype);
  const identityField = uniqueField(fields, 1, 0, 'Fixture identity');
  assert.ok(identityField, 'The validated fixture identity field is absent.');
  const payload = replaceFieldBytes(fields, identityField, encodeUnsignedField(1, BigInt(identity)));
  return { identity, assetIdentity: template.assetId, groupIdentity,
    record: replaceLengthDelimitedPayload(template.entity.path.at(-1)!.field, payload),
    membership: encodeBytesField(5, concatenateBytes([encodeUnsignedField(1, 200n), encodeUnsignedField(2, BigInt(identity))])) };
}

function insertFields(fields: readonly WireField[], repeatedNumber: number, additions: readonly Uint8Array[]): Uint8Array {
  let insertion = fields.length;
  for (const [ordinal, field] of fields.entries()) if (field.fieldNumber === repeatedNumber) insertion = ordinal + 1;
  const result = fields.map(field => field.encoded);
  result.splice(insertion, 0, ...additions);
  return concatenateBytes(result);
}

function buildFixtureBranch(source: StandaloneAdditionSource, additions: readonly FixtureAddition[]): Uint8Array {
  const groups = new Map<string, Uint8Array[]>();
  for (const addition of additions) {
    assert.ok(source.groups.some(group => group.identity === addition.groupIdentity), 'Fixture insertion requires an existing registry group.');
    const entries = groups.get(addition.groupIdentity) ?? [];
    entries.push(addition.membership);
    groups.set(addition.groupIdentity, entries);
  }
  const replacements = new Map<WireField, Uint8Array>();
  for (const group of source.groups) {
    const entries = groups.get(group.identity);
    if (entries) replacements.set(group.field, replaceLengthDelimitedPayload(group.field, insertFields(group.fields, 5, entries)));
  }
  const tab = replaceLengthDelimitedPayload(source.tab,
    concatenateBytes(source.tabFields.map(field => replacements.get(field) ?? field.encoded)));
  const registry = replaceLengthDelimitedPayload(source.registry, replaceFieldBytes(source.registryFields, source.tab, tab));
  const collection = replaceLengthDelimitedPayload(source.parsed.collection!,
    insertFields(source.parsed.collectionFields, 1, additions.map(addition => addition.record)));
  const payload = concatenateBytes(source.parsed.rootFields.map(field => field === source.parsed.collection ? collection
    : field === source.registry ? registry : field.encoded));
  assert.ok(payload.length + 24 <= maximumGilBytes, 'The constructed fixture exceeds the supported file bound.');
  return writeContainer(source.parsed.container, payload);
}

function assertInsertedFields(before: readonly WireField[], after: readonly WireField[], fieldNumber: number,
  additions: readonly Uint8Array[]): void {
  const retained = [...after];
  let insertion = before.length;
  for (const [ordinal, field] of before.entries()) if (field.fieldNumber === fieldNumber) insertion = ordinal + 1;
  const inserted = retained.splice(insertion, additions.length);
  assert.equal(inserted.length, additions.length, 'An expected fixture insertion is absent.');
  inserted.forEach((field, ordinal) => assert.ok(bytesEqual(field.encoded, additions[ordinal]!), 'An added raw field changed.'));
  assert.equal(retained.length, before.length, 'A retained collection changed field count.');
  retained.forEach((field, ordinal) => assert.ok(bytesEqual(field.encoded, before[ordinal]!.encoded), 'A retained field changed bytes or order.'));
}

function verifyFixtureOutput(source: StandaloneAdditionSource, bytes: Uint8Array, additions: readonly FixtureAddition[]) {
  const actual = inspect(bytes);
  assert.equal(actual.parsed.rootFields.length, source.parsed.rootFields.length, 'The fixture changed the save-section count.');
  assert.ok(bytesEqual(actual.parsed.container.header.subarray(4, 16), source.parsed.container.header.subarray(4, 16)),
    'The fixture changed unmodified container header metadata.');
  assert.ok(bytesEqual(actual.parsed.container.footer, source.parsed.container.footer), 'The fixture changed the container footer.');
  for (const [ordinal, original] of source.parsed.rootFields.entries()) {
    const changed = actual.parsed.rootFields[ordinal]!;
    assert.equal(changed.fieldNumber, original.fieldNumber, 'The fixture changed save-section order.');
    assert.equal(changed.wireType, original.wireType, 'The fixture changed a save-section wire type.');
    if (original.fieldNumber !== 5 && original.fieldNumber !== 6) {
      assert.ok(bytesEqual(changed.encoded, original.encoded), 'An untouched save section changed.');
    }
  }
  assertInsertedFields(source.parsed.collectionFields, actual.parsed.collectionFields, 1, additions.map(addition => addition.record));
  assert.equal(actual.groups.length, source.groups.length, 'Registry groups were created or removed.');
  for (const [ordinal, group] of source.groups.entries()) {
    const changed = actual.groups[ordinal]!;
    assert.equal(changed.identity, group.identity, 'The registry group order changed.');
    assertInsertedFields(group.fields, changed.fields, 5,
      additions.filter(addition => addition.groupIdentity === group.identity).map(addition => addition.membership));
  }
  assert.equal(actual.membership.size, source.membership.size + additions.length, 'The registry membership delta is incorrect.');
  for (const [identity, membership] of source.membership) {
    const changed = actual.membership.get(identity);
    assert.ok(changed && changed.group.identity === membership.group.identity && bytesEqual(changed.field.encoded, membership.field.encoded),
      'An existing registry membership changed.');
  }
  for (const addition of additions) {
    const verified = requireMinimalStaticAddition(actual, addition.identity);
    assert.equal(verified.assetId, addition.assetIdentity, 'A copied model changed.');
    assert.equal(verified.membership.group.identity, addition.groupIdentity, 'A new membership moved groups.');
    assert.ok(bytesEqual(verified.entity.path.at(-1)!.field.encoded, addition.record), 'A copied entity record changed.');
    assert.ok(bytesEqual(verified.membership.field.encoded, addition.membership), 'A new membership changed.');
  }
  assert.ok(bytesEqual(bytes, buildFixtureBranch(source, additions)), 'The output differs from the independent complete fixture union.');
  return sourceSummary(actual);
}

function mergeFixtureBranches(base: Uint8Array, local: Uint8Array, incoming: Uint8Array) {
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready', 'The trial rejected two disjoint, template-bound fixture additions.');
  assert.equal(plan.additions.length, 2, 'The trial must admit exactly two controlled additions.');
  assert.equal(plan.conflicts.length, 0, 'Unchanged save envelopes must not need a choice.');
  assert.equal(plan.blockers.length, 0, 'The controlled trial unexpectedly contains blockers.');
  return { output: resolveStandaloneAdditionTrial(plan, {}), planningIdentityScanBytes: plan.identityScanBytes };
}

function verifyTrialRefusal(base: Uint8Array, local: Uint8Array, incoming: Uint8Array, requiredCode: string): number {
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'blocked', 'A concurrent identity addition must remain blocked.');
  assert.ok(plan.blockers.some(blocker => blocker.code === requiredCode), 'The expected concurrent-addition diagnostic is absent.');
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}), 'A refused concurrent addition was exported.');
  return plan.blockers.length;
}

function verifyOrdinaryRefusal(base: Uint8Array, local: Uint8Array, incoming: Uint8Array): number {
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked', 'Ordinary merge admission must refuse competing additions under one identity.');
  assert.ok(plan.blockers.length > 0, 'The ordinary merge requires visible blockers.');
  assert.throws(() => resolveMerge(plan, {}), 'The ordinary merger exported unadmitted object additions.');
  return plan.blockers.length;
}

/** Constructs controlled copies in memory. The caller alone chooses whether to retain the private buffers. */
export function exerciseStandaloneAdditionTrial(baseBytes: Uint8Array) {
  const source = inspect(baseBytes);
  const inputFingerprint = sha256Fingerprint(baseBytes);
  const templates = validatedTemplates(source);
  const localTemplate = chooseTemplate(templates, 'x');
  const incomingTemplate = chooseTemplate(templates, 'z', localTemplate.assetId);
  const localPrototype = prototypePayload(localTemplate, 'MiliSync Local Addition', 'x');
  const incomingPrototype = prototypePayload(incomingTemplate, 'MiliSync Incoming Addition', 'z');
  const knownIdentities = new Set([...source.entitiesByIdentity.keys(), ...source.membership.keys()]);
  const allocation = { attempts: 0, screenedBytesUpperBound: 0 };
  const prototypes = [localPrototype, incomingPrototype];
  const localAddition = fixtureAddition(localTemplate, localPrototype, allocateFixtureIdentity(source, knownIdentities, prototypes, allocation));
  const incomingAddition = fixtureAddition(incomingTemplate, incomingPrototype, allocateFixtureIdentity(source, knownIdentities, prototypes, allocation));
  const base = source.parsed.bytes;
  const local = buildFixtureBranch(source, [localAddition]);
  const incoming = buildFixtureBranch(source, [incomingAddition]);
  const localSummary = verifyFixtureOutput(source, local, [localAddition]);
  const incomingSummary = verifyFixtureOutput(source, incoming, [incomingAddition]);
  const merged = mergeFixtureBranches(base, local, incoming);
  const output = merged.output;
  const outputSummary = verifyFixtureOutput(source, output, [localAddition, incomingAddition]);
  const collisionAddition = fixtureAddition(incomingTemplate, incomingPrototype, localAddition.identity);
  const collisionBlockers = verifyTrialRefusal(base, local, buildFixtureBranch(source, [collisionAddition]), 'addition-id-collision');
  const matchingBlockers = verifyTrialRefusal(base, local, local, 'matching-concurrent-addition');
  const ordinary = planMerge(base, local, incoming);
  assert.equal(ordinary.status, 'ready');
  assert.equal(ordinary.additions?.length, 2);
  assert.equal(ordinary.changes.length, 0);
  assert.ok(bytesEqual(resolveMerge(ordinary, {}), output), 'Ordinary output must match the exact strict trial output.');
  const ordinaryCollisionBlockers = verifyOrdinaryRefusal(base, local, buildFixtureBranch(source, [collisionAddition]));
  const ordinaryMatchingBlockers = verifyOrdinaryRefusal(base, local, local);
  assert.equal(sha256Fingerprint(baseBytes), inputFingerprint, 'The caller input was mutated.');
  const report = {
    schemaVersion: 2,
    readOnly: true,
    gameFilesWritten: 0,
    constructedBranches: true,
    authenticThreeWayHistory: false,
    nativeImport: 'not performed',
    nativeEditorValidation: 'pending',
    completeDependencyClosure: false,
    productionIdentityAllocation: false,
    fixtureIdentityAllocation: true,
    sources: { base: sourceSummary(source), local: localSummary, incoming: incomingSummary, output: outputSummary },
    templates: { validatedAncestorRecords: templates.length, distinctAncestorModels: new Set(templates.map(template => template.assetId)).size,
      distinctCopiedModels: new Set([localTemplate.assetId, incomingTemplate.assetId]).size },
    additions: { local: 1, incoming: 1, merged: 2 },
    preservation: { exactExpectedUnion: true, ancestorEntityRecords: source.entitiesByIdentity.size,
      ancestorRegistryMemberships: source.membership.size,
      untouchedRootOccurrences: source.parsed.rootFields.filter(field => field.fieldNumber !== 5 && field.fieldNumber !== 6).length,
      oldRecordsByteIdentical: true, oldMembershipsByteIdentical: true, addedRecordsByteIdentical: true,
      addedMembershipsByteIdentical: true, registrySiblingBytesPreserved: true, untouchedRootBytesPreserved: true,
      rootOrderPreserved: true, containerFramingValid: true, inputUnchanged: true },
    ordinaryIntegration: { exactTrialOutput: true, admittedAdditions: 2, transformChanges: 0 },
    refusals: { sameIdentityCollision: true, matchingConcurrentAddition: true, ordinaryCollision: true, ordinaryMatching: true,
      collisionBlockers, matchingBlockers, ordinaryCollisionBlockers, ordinaryMatchingBlockers },
    fixtureAllocation: allocation,
    planningIdentityScanBytes: merged.planningIdentityScanBytes,
    limits: { inputBytes: maximumGilBytes, trialAdditions: standaloneAdditionTrialLimits.additions,
      trialIdentityScanBytes: standaloneAdditionTrialLimits.identityScanBytes,
      fixtureAllocationAttempts: maximumFixtureAllocationAttempts, fixtureAllocationScanBytes: maximumFixtureAllocationScanBytes },
  };
  return { report, base, local, incoming, output };
}

/** Adds one external validated seed for preservation testing only; this does not establish edit ancestry or native acceptance. */
export function augmentStandaloneAdditionTrialBase(baseBytes: Uint8Array, seedBytes: Uint8Array) {
  const destination = inspect(baseBytes);
  const seedSource = inspect(seedBytes);
  const baseFingerprint = sha256Fingerprint(baseBytes);
  const seedFingerprint = sha256Fingerprint(seedBytes);
  assert.ok(destination.groups.some(group => group.identity === '2'), 'Fixture seed import requires the existing default registry group.');
  const seed = chooseTemplate(validatedTemplates(seedSource), 'x');
  const prototype = prototypePayload(seed, 'MiliSync Fixture Seed', 'x');
  const knownIdentities = new Set([...destination.entitiesByIdentity.keys(), ...destination.membership.keys()]);
  const allocation = { attempts: 0, screenedBytesUpperBound: 0 };
  const identity = allocateFixtureIdentity(destination, knownIdentities, [prototype], allocation);
  const addition = fixtureAddition(seed, prototype, identity, '2');
  const base = buildFixtureBranch(destination, [addition]);
  const augmented = verifyFixtureOutput(destination, base, [addition]);
  assert.equal(sha256Fingerprint(baseBytes), baseFingerprint, 'The augmentation changed its destination input.');
  assert.equal(sha256Fingerprint(seedBytes), seedFingerprint, 'The augmentation changed its seed input.');
  return { base, report: {
    performed: true, fixtureOnly: true, augmentedBaseIsNativeExport: false, authenticThreeWayHistory: false,
    nativeImport: 'not performed', nativeEditorValidation: 'pending',
    addedSeedRecords: 1, addedSeedMemberships: 1, productionIdentityAllocation: false,
    original: sourceSummary(destination), seedSource: sourceSummary(seedSource), augmented,
    originalRecordsByteIdentical: true, originalMembershipsByteIdentical: true, untouchedRootBytesPreserved: true,
    inputsUnchanged: true, fixtureAllocation: allocation,
  } };
}

function artificialBase(): Uint8Array {
  const message = (fieldNumber: number, ...fields: Uint8Array[]) => encodeBytesField(fieldNumber, concatenateBytes(fields));
  const identity = firstNativeObjectIdentity;
  const entity = message(1, encodeUnsignedField(1, identity), message(2, encodeUnsignedField(1, 17n), encodeUnsignedField(2, 1n)),
    message(5, encodeUnsignedField(1, 1n), message(11, encodeBytesField(1, new TextEncoder().encode('Artificial static ancestor')), encodeUnsignedField(2, 1n))),
    message(6, encodeUnsignedField(1, 1n), message(11, message(1), message(2),
      message(3, encodeFloat32Field(1, 1), encodeFloat32Field(2, 1), encodeFloat32Field(3, 1)), encodeUnsignedField(501, 4294967295n))),
    encodeUnsignedField(8, 17n));
  const payload = concatenateBytes([message(5, entity), message(6, message(1, encodeUnsignedField(1, 3n),
    message(3, encodeUnsignedField(3, 2n), message(5, encodeUnsignedField(1, 200n), encodeUnsignedField(2, identity)), encodeUnsignedField(90, 7n)))),
  message(27, encodeUnsignedField(90, 3n)), encodeUnsignedField(40, 1n), message(46, encodeUnsignedField(1, 9n))]);
  const header = new Uint8Array(20);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(4, 1, false);
  headerView.setUint32(8, 0x326, false);
  headerView.setUint32(12, 2, false);
  const footer = new Uint8Array(4);
  new DataView(footer.buffer).setUint32(0, 0x679, false);
  return writeContainer({ kind: 'gil', version: 1, header, footer, payload }, payload);
}

function readBoundedStableFile(inputPath: string): Uint8Array {
  const descriptor = openSync(inputPath, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (!before.isFile() || before.size < 24n || before.size > BigInt(maximumGilBytes)) throw new Error('Unsupported regular input.');
    const bytes = new Uint8Array(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const received = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (received === 0) break;
      offset += received;
    }
    const after = fstatSync(descriptor, { bigint: true });
    if (offset !== Number(before.size) || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error('Input changed during its bounded read.');
    }
    return bytes.subarray(0, offset);
  } finally {
    closeSync(descriptor);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const inputs = process.argv.slice(2);
  try {
    if (inputs.length > 2) throw new Error('Invalid argument count.');
    const original = inputs.length ? readBoundedStableFile(inputs[0]!) : artificialBase();
    const augmentation = inputs.length === 2 ? augmentStandaloneAdditionTrialBase(original, readBoundedStableFile(inputs[1]!)) : null;
    const result = exerciseStandaloneAdditionTrial(augmentation?.base ?? original);
    console.log(JSON.stringify({ ...result.report, artificialInput: inputs.length === 0,
      fixtureBaseAugmentation: augmentation?.report ?? { performed: false } }, null, 2));
  } catch {
    process.exitCode = 1;
    console.log(JSON.stringify({ readOnly: true, gameFilesWritten: 0, nativeImport: 'not performed', trialChecksPassed: false,
      error: 'The bounded standalone addition checks failed. Usage: node scripts/verify-standalone-addition-trial.ts [SOURCE.gil] [SEED.gil]' }, null, 2));
  }
}
