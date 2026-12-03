import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, ftruncateSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { augmentStandaloneAdditionTrialBase, exerciseStandaloneAdditionTrial } from '../scripts/verify-standalone-addition-trial.ts';
import { maximumGilBytes, parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource, requireMinimalStaticAddition } from '../src/core/standalone-addition-source.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { firstNativeObjectIdentity } from '../src/core/vendor/scene/identifiers.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

const scriptPath = fileURLToPath(new URL('../scripts/verify-standalone-addition-trial.ts', import.meta.url));
const artificialPrivateName = 'Artificial private label for output-redaction testing';

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

interface FixtureOptions {
  models?: bigint[];
  staticFlag?: bigint;
  membership?: boolean;
  group?: bigint;
  position?: number;
  scale?: number;
  opaqueFields?: Uint8Array[];
}

function fixture(options: FixtureOptions = {}): Uint8Array {
  const models = options.models ?? [17n, 19n];
  const entities = models.map((model, ordinal) => message(1,
    encodeUnsignedField(1, firstNativeObjectIdentity + BigInt(ordinal)),
    message(2, encodeUnsignedField(1, model), encodeUnsignedField(2, 1n)),
    message(5, encodeUnsignedField(1, 1n), message(11,
      encodeBytesField(1, new TextEncoder().encode(artificialPrivateName)), encodeUnsignedField(2, options.staticFlag ?? 1n))),
    message(6, encodeUnsignedField(1, 1n), message(11,
      message(1, encodeFloat32Field(1, options.position ?? 7), encodeFloat32Field(2, 8), encodeFloat32Field(3, options.position ?? 9)),
      message(2, encodeFloat32Field(2, 15)),
      message(3, encodeFloat32Field(1, options.scale ?? 1), encodeFloat32Field(2, options.scale ?? 1), encodeFloat32Field(3, options.scale ?? 1)),
      encodeUnsignedField(501, 4294967295n))),
    encodeUnsignedField(8, model)));
  const memberships = options.membership === false ? [] : models.map((_, ordinal) => message(5,
    encodeUnsignedField(1, 200n), encodeUnsignedField(2, firstNativeObjectIdentity + BigInt(ordinal))));
  return syntheticContainer(concatenateBytes([
    encodeBytesField(2, new TextEncoder().encode(artificialPrivateName)),
    message(4, encodeUnsignedField(90, 73n)),
    message(5, ...entities),
    message(6,
      message(1, encodeUnsignedField(1, 3n), encodeUnsignedField(99, 13n),
        message(3, encodeUnsignedField(3, options.group ?? 2n), ...memberships, encodeUnsignedField(90, 11n)),
        encodeUnsignedField(98, 23n)),
      message(1, encodeUnsignedField(1, 9n), encodeUnsignedField(100, 41n)), encodeUnsignedField(99, 37n)),
    message(27, encodeBytesField(99, Uint8Array.of(0, 255, 128, 42))),
    encodeUnsignedField(40, 5n), message(46, encodeUnsignedField(1, 7n)),
    ...(options.opaqueFields ?? []),
  ]));
}

function inspect(bytes: Uint8Array) {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function runCli(argumentsList: string[], timeout = 10_000) {
  return spawnSync(process.execPath, [scriptPath, ...argumentsList], { encoding: 'utf8', timeout });
}

test('the harness constructs two distinct model copies and verifies exact union without mutating inputs', () => {
  const input = fixture();
  const original = input.slice();
  const result = exerciseStandaloneAdditionTrial(input);
  const base = inspect(result.base);
  const output = inspect(result.output);
  assert.deepEqual(input, original);
  assert.deepEqual(result.base, original);
  assert.equal(result.report.templates.distinctCopiedModels, 2);
  assert.deepEqual(result.report.additions, { local: 1, incoming: 1, merged: 2 });
  assert.equal(output.entitiesByIdentity.size, base.entitiesByIdentity.size + 2);
  const copies = [...output.entitiesByIdentity.values()].filter(entity => !base.entitiesByIdentity.has(entity.object.entityId));
  assert.equal(copies.length, 2);
  const local = copies.find(entity => entity.object.name === 'MiliSync Local Addition')!;
  const incoming = copies.find(entity => entity.object.name === 'MiliSync Incoming Addition')!;
  assert.equal(local.object.assetId, '17');
  assert.equal(incoming.object.assetId, '19');
  assert.deepEqual(local.object.transform, { position: { x: 37, y: 8, z: 9 }, rotation: { x: 0, y: 15, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
  assert.deepEqual(incoming.object.transform, { position: { x: 7, y: 8, z: 39 }, rotation: { x: 0, y: 15, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
  for (const [identity, entity] of base.entitiesByIdentity) {
    assert.ok(bytesEqual(entity.path.at(-1)!.field.encoded, output.entitiesByIdentity.get(identity)!.path.at(-1)!.field.encoded));
  }
  for (const originalRoot of base.parsed.rootFields.filter(field => field.fieldNumber !== 5 && field.fieldNumber !== 6)) {
    assert.ok(bytesEqual(originalRoot.encoded, output.parsed.rootFields.find(field => field.fieldNumber === originalRoot.fieldNumber)!.encoded));
  }
  for (const [name, bytes] of Object.entries({ base: result.base, local: result.local, incoming: result.incoming, output: result.output })) {
    assert.equal(sha256Fingerprint(bytes), result.report.sources[name as keyof typeof result.report.sources].sha256);
  }
  assert.equal(result.report.refusals.sameIdentityCollision, true);
  assert.equal(result.report.refusals.matchingConcurrentAddition, true);
  assert.equal(result.report.ordinaryIntegration.exactTrialOutput, true);
  assert.equal(result.report.refusals.ordinaryCollision, true);
  assert.equal(result.report.refusals.ordinaryMatching, true);
  assert.equal(result.report.completeDependencyClosure, false);
  assert.equal(result.report.authenticThreeWayHistory, false);
  assert.equal(result.report.nativeEditorValidation, 'pending');
  const summary = JSON.stringify(result.report);
  for (const forbidden of [artificialPrivateName, firstNativeObjectIdentity.toString(), 'MiliSync Local Addition', 'MiliSync Incoming Addition', 'position', 'rotation']) {
    assert.equal(summary.includes(forbidden), false);
  }
  input.fill(0);
  assert.deepEqual(result.base, original);
  result.base.fill(0);
  assert.equal(sha256Fingerprint(result.local), result.report.sources.local.sha256);
  assert.equal(sha256Fingerprint(result.incoming), result.report.sources.incoming.sha256);
  assert.equal(sha256Fingerprint(result.output), result.report.sources.output.sha256);
});

test('one eligible model can supply both additions, but unchecked or unrepresentable templates cannot', () => {
  assert.equal(exerciseStandaloneAdditionTrial(fixture({ models: [17n] })).report.templates.distinctCopiedModels, 1);
  for (const input of [fixture({ staticFlag: 0n }), fixture({ membership: false }), fixture({ scale: 0 }), fixture({ position: 3e38 })]) {
    assert.throws(() => exerciseStandaloneAdditionTrial(input), /template/);
  }
});

test('fixture allocation skips canonical and padded possible identities retained in opaque roots', () => {
  const canonicalCollision = firstNativeObjectIdentity + 1n;
  const paddedCollision = firstNativeObjectIdentity + 2n;
  const encoded = encodeUnsignedVarint(paddedCollision);
  const padded = concatenateBytes([encoded.subarray(0, -1), Uint8Array.of(encoded.at(-1)! | 128, 0)]);
  const input = fixture({ models: [17n], opaqueFields: [message(100,
    encodeUnsignedField(1, canonicalCollision), encodeBytesField(2, padded))] });
  const result = exerciseStandaloneAdditionTrial(input);
  const output = inspect(result.output);
  assert.equal(output.entitiesByIdentity.has(canonicalCollision.toString()), false);
  assert.equal(output.entitiesByIdentity.has(paddedCollision.toString()), false);
  assert.equal(result.report.fixtureAllocation.attempts, 4);
  assert.ok(output.entitiesByIdentity.has((firstNativeObjectIdentity + 3n).toString()));
  assert.ok(output.entitiesByIdentity.has((firstNativeObjectIdentity + 4n).toString()));
});

test('external seed augmentation is explicit fixture construction and preserves the destination exactly outside one insertion', () => {
  const destination = fixture({ models: [23n], staticFlag: 0n });
  const seed = fixture({ models: [17n] });
  const destinationBefore = destination.slice();
  const seedBefore = seed.slice();
  const result = augmentStandaloneAdditionTrialBase(destination, seed);
  const original = inspect(destination);
  const augmented = inspect(result.base);
  assert.equal(result.report.fixtureOnly, true);
  assert.equal(result.report.augmentedBaseIsNativeExport, false);
  assert.equal(result.report.authenticThreeWayHistory, false);
  assert.equal(result.report.addedSeedRecords, 1);
  assert.equal(result.report.original.entityRecords, 1);
  assert.equal(result.report.augmented.entityRecords, 2);
  assert.equal(result.report.original.sha256, sha256Fingerprint(destination));
  assert.equal(result.report.seedSource.sha256, sha256Fingerprint(seed));
  assert.deepEqual(destination, destinationBefore);
  assert.deepEqual(seed, seedBefore);
  const oldEntity = [...original.entitiesByIdentity.values()][0]!;
  assert.ok(bytesEqual(oldEntity.path.at(-1)!.field.encoded, augmented.entitiesByIdentity.get(oldEntity.object.entityId)!.path.at(-1)!.field.encoded));
  const imported = [...augmented.entitiesByIdentity.keys()].find(identity => !original.entitiesByIdentity.has(identity))!;
  assert.equal(requireMinimalStaticAddition(augmented, imported).assetId, '17');
  const exercised = exerciseStandaloneAdditionTrial(result.base);
  assert.equal(exercised.report.sources.output.entityRecords, 4);
  assert.equal(exercised.report.templates.validatedAncestorRecords, 1);
  assert.equal(JSON.stringify(result.report).includes(artificialPrivateName), false);
});

test('seed augmentation refuses an absent existing default group or an unvalidated source seed', () => {
  assert.throws(() => augmentStandaloneAdditionTrialBase(fixture({ group: 7n }), fixture()), /existing default registry group/);
  assert.throws(() => augmentStandaloneAdditionTrialBase(fixture(), fixture({ staticFlag: 0n })), /template/);
  assert.throws(() => augmentStandaloneAdditionTrialBase(fixture(), fixture({ membership: false })), /template/);
});

test('the no-argument CLI reports a clearly artificial, read-only completed trial', () => {
  const execution = runCli([]);
  assert.equal(execution.error, undefined);
  assert.equal(execution.status, 0);
  const report = JSON.parse(execution.stdout);
  assert.equal(report.artificialInput, true);
  assert.equal(report.readOnly, true);
  assert.equal(report.gameFilesWritten, 0);
  assert.equal(report.nativeImport, 'not performed');
  assert.equal(report.fixtureBaseAugmentation.performed, false);
  assert.equal(report.preservation.exactExpectedUnion, true);
});

test('the source-and-seed CLI emits aggregate reports and does not write game files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-addition-harness-'));
  try {
    const destinationPath = join(directory, 'private-destination.gil');
    const seedPath = join(directory, 'private-seed.gil');
    writeFileSync(destinationPath, fixture({ models: [23n], staticFlag: 0n }));
    writeFileSync(seedPath, fixture({ models: [17n] }));
    const originalFiles = readdirSync(directory);
    const execution = runCli([destinationPath, seedPath]);
    assert.equal(execution.error, undefined);
    assert.equal(execution.status, 0);
    assert.deepEqual(readdirSync(directory), originalFiles);
    const report = JSON.parse(execution.stdout);
    assert.equal(report.artificialInput, false);
    assert.equal(report.fixtureBaseAugmentation.performed, true);
    assert.equal(report.fixtureBaseAugmentation.original.entityRecords, 1);
    assert.equal(report.sources.base.entityRecords, 2);
    assert.equal(report.sources.output.entityRecords, 4);
    for (const forbidden of [directory, destinationPath, seedPath, artificialPrivateName, firstNativeObjectIdentity.toString()]) {
      assert.equal(execution.stdout.includes(forbidden), false);
      assert.equal(execution.stderr.includes(forbidden), false);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI errors refuse malformed, oversized, nonregular and excess inputs without disclosing paths', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-addition-refusal-'));
  try {
    const shortPath = join(directory, 'private-short.gil');
    const oversizedPath = join(directory, 'private-oversized.gil');
    writeFileSync(shortPath, Uint8Array.of(1, 2, 3));
    const descriptor = openSync(oversizedPath, 'w');
    try { ftruncateSync(descriptor, maximumGilBytes + 1); } finally { closeSync(descriptor); }
    for (const argumentsList of [[shortPath], [oversizedPath], [directory], [shortPath, shortPath, shortPath]]) {
      const execution = runCli(argumentsList);
      assert.equal(execution.error, undefined);
      assert.equal(execution.status, 1);
      assert.equal(JSON.parse(execution.stdout).trialChecksPassed, false);
      assert.equal(execution.stdout.includes(directory), false);
      assert.equal(execution.stderr.includes(directory), false);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a FIFO is refused before a blocking read', { skip: process.platform === 'win32' }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-addition-fifo-'));
  try {
    const fifoPath = join(directory, 'private-pipe.gil');
    const creation = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
    assert.equal(creation.status, 0);
    const execution = runCli([fifoPath], 2_000);
    assert.equal(execution.error, undefined);
    assert.equal(execution.status, 1);
    assert.equal(JSON.parse(execution.stdout).trialChecksPassed, false);
    assert.equal(execution.stdout.includes(fifoPath), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
