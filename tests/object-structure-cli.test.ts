import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { maximumGilBytes } from '../src/core/gil.ts';
import { syntheticGil } from './fixtures/gil-fixtures.ts';

const commandPath = fileURLToPath(new URL('../scripts/inspect-object-structure.ts', import.meta.url));

test('the structural CLI emits aggregate evidence without private paths, names or identities', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-structure-private-'));
  try {
    const privateName = 'Private structural fixture name';
    const base = syntheticGil({ entities: [{ identity: 1077936301n, name: privateName }] });
    const added = syntheticGil({ entities: [{ identity: 1077936301n, name: privateName },
      { identity: 1077936302n, name: 'Private added object' }] });
    const basePath = join(directory, 'private-ancestor.gil');
    const localPath = join(directory, 'private-local.gil');
    writeFileSync(basePath, base);
    writeFileSync(localPath, added);
    const completed = spawnSync(process.execPath, [commandPath, basePath, localPath, basePath], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(completed.status, 0, completed.stderr);
    assert.equal(completed.stderr, '');
    const report = JSON.parse(completed.stdout);
    assert.equal(report.readOnly, true);
    assert.equal(report.nativeEditorImport, 'not performed');
    assert.ok(report.summary);
    for (const privateValue of [directory, privateName, 'Private added object', '1077936301', '1077936302']) {
      assert.ok(!completed.stdout.includes(privateValue), 'The aggregate report exposed private source metadata.');
    }
    assert.deepEqual(new Uint8Array(readFileSync(basePath)), base);
    assert.deepEqual(new Uint8Array(readFileSync(localPath)), added);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the structural CLI rejects missing, malformed, nonregular and oversized inputs without exposing their paths', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-structure-rejection-'));
  try {
    const validPath = join(directory, 'valid.gil');
    const malformedPath = join(directory, 'private-malformed.gil');
    const oversizedPath = join(directory, 'private-oversized.gil');
    writeFileSync(validPath, syntheticGil());
    writeFileSync(malformedPath, new Uint8Array(24));
    writeFileSync(oversizedPath, '');
    truncateSync(oversizedPath, maximumGilBytes + 1);
    const cases = [[], [validPath, validPath], [validPath, malformedPath, validPath],
      [validPath, directory, validPath], [validPath, oversizedPath, validPath],
      [validPath, join(directory, 'private-missing.gil'), validPath]];
    for (const argumentsList of cases) {
      const completed = spawnSync(process.execPath, [commandPath, ...argumentsList], { encoding: 'utf8', timeout: 15_000 });
      assert.equal(completed.status, 1);
      assert.equal(completed.stdout, '');
      assert.match(completed.stderr, /No game files were written/);
      assert.ok(!completed.stderr.includes(directory));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
