import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runStandaloneAdditionTrialFiles } from '../scripts/standalone-addition-trial.ts';
import { maximumGilBytes } from '../src/core/gil.ts';
import { standaloneFixtureIdentities, syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';

const privateName = 'Private display label excluded from aggregate reports';
const scriptPath = fileURLToPath(new URL('../scripts/standalone-addition-trial.ts', import.meta.url));

function withFiles(action: (files: { directory: string; basePath: string; localPath: string; incomingPath: string; outputPath: string }) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-addition-cli-'));
  const files = { directory, basePath: join(directory, 'private-ancestor.gil'), localPath: join(directory, 'private-local.gil'),
    incomingPath: join(directory, 'private-incoming.gil'), outputPath: join(directory, 'merged-trial.gil') };
  try {
    writeFileSync(files.basePath, syntheticStandaloneSave({ entities: [{ name: privateName }] }));
    writeFileSync(files.localPath, syntheticStandaloneSave({ entities: [{ name: privateName }, { identity: standaloneFixtureIdentities.local, position: { x: 2 } }] }));
    writeFileSync(files.incomingPath, syntheticStandaloneSave({ entities: [{ name: privateName }, { identity: standaloneFixtureIdentities.incoming, position: { z: 3 } }] }));
    action(files);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('the addition inspector reports counts and fingerprints without private names identities or paths', () => withFiles(files => {
  const originals = [files.basePath, files.localPath, files.incomingPath].map(filename => readFileSync(filename));
  const report = runStandaloneAdditionTrialFiles({ basePath: files.basePath, localPath: files.localPath, incomingPath: files.incomingPath });
  assert.equal(report.status, 'verified');
  assert.equal(report.fileWritten, false);
  assert.equal(report.nativeEditorValidation, 'pending');
  assert.equal(report.completeDependencyClosure, false);
  assert.deepEqual(report.reportedAdditions, { local: 1, incoming: 1, total: 2 });
  assert.deepEqual(report.observedAdditions, { local: 1, incoming: 1, total: 2 });
  assert.ok(report.verifiedOutput?.sha256);
  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes(privateName));
  assert.ok(!serialized.includes(files.directory));
  assert.ok(!serialized.includes(`"${standaloneFixtureIdentities.local}"`));
  assert.ok(!existsSync(files.outputPath));
  for (const [ordinal, filename] of [files.basePath, files.localPath, files.incomingPath].entries()) {
    assert.deepEqual(readFileSync(filename), originals[ordinal]);
  }
}));

test('trial export writes the complete expected union and never replaces an input or existing destination', () => withFiles(files => {
  const report = runStandaloneAdditionTrialFiles(files);
  assert.equal(report.status, 'verified');
  assert.equal(report.fileWritten, true);
  const expected = syntheticStandaloneSave({ entities: [{ name: privateName },
    { identity: standaloneFixtureIdentities.local, position: { x: 2 } },
    { identity: standaloneFixtureIdentities.incoming, position: { z: 3 } }] });
  assert.deepEqual(readFileSync(files.outputPath), Buffer.from(expected));
  const output = readFileSync(files.outputPath);
  assert.throws(() => runStandaloneAdditionTrialFiles(files));
  assert.deepEqual(readFileSync(files.outputPath), output);
  const ancestor = readFileSync(files.basePath);
  assert.throws(() => runStandaloneAdditionTrialFiles({ ...files, outputPath: files.basePath }));
  assert.deepEqual(readFileSync(files.basePath), ancestor);
}));

test('an output link cannot redirect a trial write into an existing original', context => withFiles(files => {
  try {
    symlinkSync(files.basePath, files.outputPath);
  } catch (error) {
    if (error instanceof Error && ['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      context.skip('Symbolic-link creation is unavailable.');
      return;
    }
    throw error;
  }
  const ancestor = readFileSync(files.basePath);
  assert.throws(() => runStandaloneAdditionTrialFiles(files));
  assert.deepEqual(readFileSync(files.basePath), ancestor);
}));

test('blocked additions and unresolved envelopes create no destination', () => withFiles(files => {
  const incoming = readFileSync(files.incomingPath);
  writeFileSync(files.incomingPath, readFileSync(files.localPath));
  const blocked = runStandaloneAdditionTrialFiles(files);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.fileWritten, false);
  assert.ok(!existsSync(files.outputPath));
  writeFileSync(files.incomingPath, incoming);
  writeFileSync(files.localPath, syntheticStandaloneSave({ entities: [{ name: privateName }, { identity: standaloneFixtureIdentities.local, position: { x: 2 } }], metadata: { first: 7n, second: 8n } }));
  const unresolved = runStandaloneAdditionTrialFiles(files);
  assert.equal(unresolved.status, 'conflicts');
  assert.equal(unresolved.envelopeConflictCount, 1);
  assert.ok(!existsSync(files.outputPath));
  const resolved = runStandaloneAdditionTrialFiles({ ...files, envelope: 'local' });
  assert.equal(resolved.status, 'verified');
  assert.deepEqual(readFileSync(files.outputPath), Buffer.from(syntheticStandaloneSave({ entities: [{ name: privateName },
    { identity: standaloneFixtureIdentities.local, position: { x: 2 } },
    { identity: standaloneFixtureIdentities.incoming, position: { z: 3 } }], metadata: { first: 7n, second: 8n } })));
}));

test('CLI arguments and unreadable malformed or oversized inputs fail without private-path output', () => withFiles(files => {
  const command = (argumentsList: string[]) => spawnSync(process.execPath, [scriptPath, ...argumentsList], { encoding: 'utf8', timeout: 15_000 });
  const argumentsList = ['--base', files.basePath, '--local', files.localPath, '--incoming', files.incomingPath, '--output', files.outputPath];
  const directoryPath = join(files.directory, 'input-directory');
  mkdirSync(directoryPath);
  const largePath = join(files.directory, 'oversized.gil');
  const descriptor = openSync(largePath, 'wx');
  try { ftruncateSync(descriptor, maximumGilBytes + 1); } finally { closeSync(descriptor); }
  const malformedPath = join(files.directory, 'malformed.gil');
  writeFileSync(malformedPath, new Uint8Array(24));
  for (const invalidArguments of [[], [...argumentsList, '--base', files.basePath], [...argumentsList, '--envelope', 'both'],
    [...argumentsList, '--unknown', 'value'],
    ...[join(files.directory, 'missing.gil'), directoryPath, largePath, malformedPath].map(filename => ['--base', filename, ...argumentsList.slice(2)])]) {
    const result = command(invalidArguments);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    assert.equal(report.status, 'failed');
    assert.ok(!result.stdout.includes(files.directory));
    assert.ok(!result.stdout.includes(privateName));
    assert.ok(!existsSync(files.outputPath));
  }
}));

test('the CLI exports only when all trial checks pass and reports the written byte fingerprint', () => withFiles(files => {
  const result = spawnSync(process.execPath, [scriptPath, '--base', files.basePath, '--local', files.localPath,
    '--incoming', files.incomingPath, '--output', files.outputPath], { encoding: 'utf8', timeout: 15_000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.equal(report.fileWritten, true);
  assert.equal(report.verifiedOutput.byteLength, readFileSync(files.outputPath).length);
  assert.ok(!result.stdout.includes(files.directory));
  assert.ok(!result.stdout.includes(privateName));
}));
