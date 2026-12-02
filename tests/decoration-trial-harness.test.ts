import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createDecorationTrialCases } from '../scripts/verify-decoration-trial.ts';
import { parseDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import { maximumGilBytes } from '../src/core/gil.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

const entityIdentity = 0x40400001n;
const firstDecorationIdentity = 0x40000001n;
const secondDecorationIdentity = 0x40000002n;
const definitionIdentity = 0x40000003n;
const modelIdentity = 20001219n;
const harnessPath = fileURLToPath(new URL('../scripts/verify-decoration-trial.ts', import.meta.url));

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function decoration(identity: bigint, name: string, position = 2, scale = 1, metadata: Uint8Array = new Uint8Array()): Uint8Array {
  return concatenateBytes([
    encodeUnsignedField(1, identity), encodeUnsignedField(2, modelIdentity),
    message(4, encodeUnsignedField(1, 1n), message(11, encodeBytesField(1, new TextEncoder().encode(name)))),
    message(4, encodeUnsignedField(1, 40n), message(50, encodeUnsignedField(502, entityIdentity))),
    message(5, encodeUnsignedField(1, 1n), message(11,
      message(1, encodeFloat32Field(1, position), encodeUnsignedField(91, 7n)), message(2),
      message(3, encodeFloat32Field(1, scale), encodeFloat32Field(2, scale), encodeFloat32Field(3, scale)),
      encodeBytesField(92, Uint8Array.from([0, 255, 17])))),
    encodeBytesField(12, metadata), encodeUnsignedField(90, 18014398509481987n),
  ]);
}

function fixture(firstPosition = 2, firstScale = 1, secondScale = 1, firstMetadata: Uint8Array = new Uint8Array()): Uint8Array {
  const parent = concatenateBytes([encodeUnsignedField(1, entityIdentity), message(2, encodeUnsignedField(1, modelIdentity)),
    message(5, encodeUnsignedField(1, 40n), message(50,
      encodeBytesField(501, concatenateBytes([encodeUnsignedVarint(firstDecorationIdentity), encodeUnsignedVarint(secondDecorationIdentity)]))))]);
  const definition = concatenateBytes([encodeUnsignedField(1, definitionIdentity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(3, 1n), encodeBytesField(11, new Uint8Array())]);
  return syntheticContainer(concatenateBytes([
    message(5, encodeBytesField(1, parent)),
    message(27, encodeBytesField(1, definition),
      encodeBytesField(2, decoration(firstDecorationIdentity, 'Artificial first child', firstPosition, firstScale, firstMetadata)),
      encodeBytesField(2, decoration(secondDecorationIdentity, 'Artificial second child', 4, secondScale))),
    encodeBytesField(100, Uint8Array.from([255, 128, 0, 17])),
  ]));
}

test('trial harness constructs three vector edits, proves preservation and exercises refusal gates', () => {
  const input = fixture();
  const original = input.slice();
  const cases = createDecorationTrialCases(input);
  assert.deepEqual(input, original);
  assert.deepEqual(cases.base, original);
  assert.notEqual(cases.base.buffer, input.buffer);
  assert.equal(cases.target.decorationId, firstDecorationIdentity.toString());
  assert.deepEqual(cases.target.mergedTransform, {
    position: { x: 3, y: 0, z: 0 }, rotation: { x: 0, y: 15, z: 0 }, scale: { x: 1.25, y: 1.25, z: 1.25 },
  });
  const merged = parseDecorationTrialSource(cases.merged);
  assert.deepEqual(merged.decorations[0]!.transform, cases.target.mergedTransform);
  assert.equal(merged.decorations[1]!.transform!.position.x, 4);
  assert.equal(cases.report.mergedWholeVectors, 3);
  assert.equal(cases.report.selectedDecorations, 1);
  assert.equal(cases.report.unresolvedConflictRefusals, 1);
  assert.equal(cases.report.explicitConflictChoicesVerified, 3);
  assert.equal(cases.report.schemaVersion, 2);
  assert.equal('defaultMergeBlockers' in cases.report, false);
  assert.equal(cases.report.ordinaryMerge.mergeChecks, 'passed');
  assert.equal(cases.report.ordinaryMerge.mergedWholeVectors, 3);
  assert.equal(cases.report.ordinaryMerge.byteIdenticalToTrial, true);
  assert.equal(cases.report.ordinaryMerge.unresolvedConflictRefusals, 1);
  assert.equal(cases.report.ordinaryMerge.explicitConflictChoicesVerified, 3);
  assert.ok(cases.report.ordinaryMerge.opaqueRootBlockers > 0);
  assert.ok(cases.report.ordinaryMerge.ineligibleRecordBlockers > 0);
  assert.ok(cases.report.opaqueRootBlockers > 0);
  assert.ok(cases.report.ineligibleRecordBlockers > 0);
  assert.equal(cases.report.definitionDecorationsPreserved, 1);
  assert.equal(cases.report.unmodifiedCollectionRecords, 2);
  assert.equal(cases.report.nativeImport, 'not performed');
  assert.equal(cases.report.mergeChecks, 'passed');
  assert.equal(cases.report.readOnly, true);
  input.fill(0);
  assert.deepEqual(cases.base, original);
});

test('the opaque refusal check does not mistake selectable save metadata for an unsupported root', () => {
  const container = readContainer(fixture());
  const rootFields = parseWireMessage(container.payload).filter(field => field.fieldNumber !== 100);
  const input = writeContainer(container, concatenateBytes([
    ...rootFields.map(field => field.encoded),
    encodeBytesField(40, Uint8Array.from([9, 11, 13])),
    encodeBytesField(46, Uint8Array.from([17, 19, 23])),
  ]));
  const cases = createDecorationTrialCases(input);
  assert.equal(cases.report.ordinaryMerge.byteIdenticalToTrial, true);
  assert.ok(cases.report.opaqueRootBlockers > 0);
  assert.ok(cases.report.ordinaryMerge.opaqueRootBlockers > 0);
});

test('an explicit second target retains the first child and never enters the public receipt', () => {
  const cases = createDecorationTrialCases(fixture(), secondDecorationIdentity.toString());
  assert.equal(cases.target.decorationId, secondDecorationIdentity.toString());
  assert.equal(cases.target.name, 'Artificial second child');
  assert.equal(cases.target.mergedTransform.position.x, 5);
  const merged = parseDecorationTrialSource(cases.merged);
  assert.equal(merged.decorations[0]!.transform!.position.x, 2);
  assert.equal(merged.decorations[1]!.transform!.position.x, 5);
  const receipt = JSON.stringify(cases.report);
  for (const privateValue of ['Artificial', firstDecorationIdentity.toString(), secondDecorationIdentity.toString(),
    entityIdentity.toString(), 'position', 'rotation', 'collectionRecordIndex']) assert.ok(!receipt.includes(privateValue));
  for (const source of Object.values(cases.report.sources)) {
    assert.match(source.sha256, /^[a-f0-9]{64}$/);
    assert.ok(source.byteLength > 0);
  }
});

test('automatic selection skips unrepresentable, nonpositive-scale and ineligible targets', () => {
  for (const input of [fixture(2 ** 24), fixture(2, 0), fixture(2, 1, 1, encodeUnsignedField(1, 1n))]) {
    assert.equal(createDecorationTrialCases(input).target.decorationId, secondDecorationIdentity.toString());
    assert.throws(() => createDecorationTrialCases(input, firstDecorationIdentity.toString()), /ineligible|finite float32/);
  }
  assert.throws(() => createDecorationTrialCases(fixture(2, 0, 0)), /No eligible decoration/);
  assert.throws(() => createDecorationTrialCases(fixture(), 'absent'), /No eligible decoration/);
});

test('CLI is read-only and prints only its aggregate receipt', () => {
  const directory = mkdtempSync(join(tmpdir(), 'decoration-trial-harness-'));
  try {
    const sourcePath = join(directory, 'Do not log this filename.gil');
    const input = fixture();
    writeFileSync(sourcePath, input, { flag: 'wx' });
    const before = statSync(sourcePath);
    const result = spawnSync(process.execPath, [harnessPath, sourcePath], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    assert.equal(report.mergeChecks, 'passed');
    assert.equal(report.nativeImport, 'not performed');
    assert.equal(report.mergedWholeVectors, 3);
    assert.equal(report.schemaVersion, 2);
    assert.equal(report.ordinaryMerge.mergeChecks, 'passed');
    assert.equal(report.ordinaryMerge.byteIdenticalToTrial, true);
    assert.ok(!result.stdout.includes(sourcePath));
    assert.ok(!result.stdout.includes('Artificial'));
    assert.ok(!result.stdout.includes(firstDecorationIdentity.toString()));
    assert.deepEqual(readFileSync(sourcePath), Buffer.from(input));
    assert.deepEqual(readdirSync(directory), ['Do not log this filename.gil']);
    const after = statSync(sourcePath);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(after.ctimeMs, before.ctimeMs);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI errors hide input paths and reject oversized files before allocation', () => {
  const directory = mkdtempSync(join(tmpdir(), 'decoration-trial-errors-'));
  try {
    const malformedPath = join(directory, 'Malformed source name.gil');
    const oversizedPath = join(directory, 'Oversized source name.gil');
    writeFileSync(malformedPath, Uint8Array.from([1, 2, 3]));
    writeFileSync(oversizedPath, new Uint8Array());
    truncateSync(oversizedPath, maximumGilBytes + 1);
    for (const inputPath of [malformedPath, oversizedPath, directory, join(directory, 'Missing private name.gil')]) {
      const result = spawnSync(process.execPath, [harnessPath, inputPath], { encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.equal(result.stderr, '');
      const report = JSON.parse(result.stdout);
      assert.equal(report.mergeChecks, 'failed');
      assert.equal(report.nativeImport, 'not performed');
      assert.ok(!result.stdout.includes(inputPath));
    }
    const usage = spawnSync(process.execPath, [harnessPath], { encoding: 'utf8' });
    assert.equal(usage.status, 1);
    assert.equal(JSON.parse(usage.stdout).mergeChecks, 'failed');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI refuses a named pipe without waiting for a writer', { skip: process.platform === 'win32' }, context => {
  const directory = mkdtempSync(join(tmpdir(), 'decoration-trial-pipe-'));
  try {
    const pipePath = join(directory, 'private-pipe.gil');
    const created = spawnSync('mkfifo', [pipePath], { encoding: 'utf8' });
    if (created.error && 'code' in created.error && created.error.code === 'ENOENT') {
      context.skip('The platform does not provide mkfifo.');
      return;
    }
    assert.equal(created.status, 0, created.stderr);
    const result = spawnSync(process.execPath, [harnessPath, pipePath], { encoding: 'utf8', timeout: 2_000 });
    assert.equal(result.error, undefined, 'Opening a nonregular source blocked before validation.');
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '');
    assert.equal(JSON.parse(result.stdout).mergeChecks, 'failed');
    assert.ok(!result.stdout.includes(pipePath));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
