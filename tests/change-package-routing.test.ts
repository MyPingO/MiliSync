import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readSharedChangePackage } from '../src/core/change-package.ts';

function packageFixture(version: number): Uint8Array {
  const fixture = JSON.parse(readFileSync(new URL('../crates/milisync-store/tests/fixtures/change-package-v' + version + '.json', import.meta.url), 'utf8'));
  return Uint8Array.from(Buffer.from(fixture.packageHex, 'hex'));
}

test('version routing retains the control only for strict version-two packages', () => {
  const legacy = readSharedChangePackage(packageFixture(1));
  assert.equal(legacy.manifest.version, 1);
  assert.equal('controlBytes' in legacy, false);
  const independent = readSharedChangePackage(packageFixture(2));
  assert.equal(independent.manifest.version, 2);
  assert.ok('controlBytes' in independent);
});

test('version routing never falls back to a legacy interpretation of a damaged independent package', () => {
  const bytes = packageFixture(2);
  bytes[bytes.length - 5] ^= 1;
  assert.throws(() => readSharedChangePackage(bytes), /integrity check/);
});
