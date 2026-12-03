import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createManifest } from './update-manifest.mjs';

const testVersion = '0.3.1';
const testInstaller = 'MiliSync_0.3.1_x64-setup.exe';
const testDate = '2026-12-01T00:00:00.000Z';
const makeSignature = version => Buffer.from(`untrusted comment: artificial test fixture\nAAAA\ntrusted comment: timestamp:0\tfile:${testInstaller}\tversion:${version}\nAAAA\n`).toString('base64');

test('generates the exact Windows release destination', () => {
  const manifest = createManifest(testVersion, testInstaller, makeSignature(testVersion), 'Release notes', testDate);
  assert.equal(manifest.version, testVersion);
  assert.equal(manifest.platforms['windows-x86_64'].url, `https://github.com/MyPingO/MiliSync/releases/download/v${testVersion}/${testInstaller}`);
  assert.equal(manifest.platforms['windows-x86_64'].signature, makeSignature(testVersion));
});
test('rejects an old or missing signed version', () => {
  assert.throws(() => createManifest(testVersion, testInstaller, makeSignature('0.3.0'), '', testDate), /expected release version/);
  assert.throws(() => createManifest(testVersion, testInstaller, makeSignature(''), '', testDate), /expected release version/);
});
test('rejects invalid versions, installer names, signature encodings and dates', () => {
  assert.throws(() => createManifest('0.3.1-beta', testInstaller, makeSignature(testVersion), '', testDate));
  assert.throws(() => createManifest(testVersion, '../other.exe', makeSignature(testVersion), '', testDate));
  assert.throws(() => createManifest(testVersion, testInstaller, 'bad signature', '', testDate));
  assert.throws(() => createManifest(testVersion, testInstaller, makeSignature(testVersion), '', 'invalid date'));
});
