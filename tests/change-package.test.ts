import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  maximumChangePackageManifestBytes,
  maximumChangePackageSaveBytes,
  readChangePackage,
  writeChangePackage,
} from '../src/core/change-package.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

const options = {
  projectName: 'Synthetic sharing project',
  label: 'Synthetic revision',
  createdAt: '2026-01-02T03:04:05.006Z',
  baseBytes: syntheticContainer(Uint8Array.from([8, 1])),
  revisionBytes: syntheticContainer(Uint8Array.from([8, 2])),
};

function replaceManifest(packageBytes: Uint8Array, change: (manifest: Record<string, unknown>) => void): Uint8Array {
  const originalLength = new DataView(packageBytes.buffer, packageBytes.byteOffset, packageBytes.byteLength).getUint32(8, true);
  const manifest = JSON.parse(new TextDecoder().decode(packageBytes.subarray(12, 12 + originalLength))) as Record<string, unknown>;
  change(manifest);
  const replacement = new TextEncoder().encode(JSON.stringify(manifest));
  const result = new Uint8Array(packageBytes.length - originalLength + replacement.length);
  result.set(packageBytes.subarray(0, 8));
  new DataView(result.buffer).setUint32(8, replacement.length, true);
  result.set(replacement, 12);
  result.set(packageBytes.subarray(12 + originalLength), 12 + replacement.length);
  return result;
}

test('change packages preserve exact base and revision bytes with independent ownership', () => {
  const packageBytes = writeChangePackage(options);
  const parsed = readChangePackage(packageBytes);
  assert.deepEqual(parsed.baseBytes, options.baseBytes);
  assert.deepEqual(parsed.revisionBytes, options.revisionBytes);
  assert.equal(parsed.manifest.base.contentHash, sha256Fingerprint(options.baseBytes));
  assert.equal(parsed.manifest.revision.contentHash, sha256Fingerprint(options.revisionBytes));
  assert.equal(parsed.manifest.label, options.label);
  packageBytes.fill(0);
  assert.deepEqual(parsed.baseBytes, options.baseBytes);
  assert.deepEqual(parsed.revisionBytes, options.revisionBytes);
  parsed.baseBytes.fill(0);
  assert.deepEqual(parsed.revisionBytes, options.revisionBytes);
});

test('TypeScript matches the shared Rust interoperability fixture byte for byte', () => {
  const fixture = JSON.parse(readFileSync(new URL('../crates/milisync-store/tests/fixtures/change-package-v1.json', import.meta.url), 'utf8'));
  const expectedBytes = Uint8Array.from(Buffer.from(fixture.packageHex, 'hex'));
  const writtenBytes = writeChangePackage(options);
  assert.deepEqual(writtenBytes, expectedBytes);
  assert.equal(sha256Fingerprint(writtenBytes), fixture.sha256);
  const parsed = readChangePackage(expectedBytes);
  assert.equal(parsed.manifest.projectName, fixture.projectName);
  assert.equal(Buffer.from(parsed.baseBytes).toString('hex'), fixture.baseHex);
  assert.equal(Buffer.from(parsed.revisionBytes).toString('hex'), fixture.revisionHex);
});

test('package parser supports nonzero-offset byte views', () => {
  const packageBytes = writeChangePackage(options);
  const enclosingBytes = new Uint8Array(packageBytes.length + 11);
  enclosingBytes.set(packageBytes, 7);
  assert.deepEqual(readChangePackage(enclosingBytes.subarray(7, -4)).revisionBytes, options.revisionBytes);
});

test('package framing rejects bad magic, truncated headers, and invalid manifest lengths', () => {
  assert.throws(() => readChangePackage(new Uint8Array(11)), /incomplete/);
  const wrongMagic = writeChangePackage(options);
  wrongMagic[0] = 0;
  assert.throws(() => readChangePackage(wrongMagic), /not a MiliSync/);
  for (const manifestLength of [0, maximumChangePackageManifestBytes + 1, 0xffffffff]) {
    const packageBytes = writeChangePackage(options);
    new DataView(packageBytes.buffer).setUint32(8, manifestLength, true);
    assert.throws(() => readChangePackage(packageBytes), /manifest length/);
  }
  const truncatedManifest = writeChangePackage(options).subarray(0, 30);
  assert.throws(() => readChangePackage(truncatedManifest), /manifest length/);
});

test('package parser rejects trailing and truncated save bytes', () => {
  const packageBytes = writeChangePackage(options);
  assert.throws(() => readChangePackage(packageBytes.subarray(0, -1)), /length/);
  const extended = new Uint8Array(packageBytes.length + 1);
  extended.set(packageBytes);
  assert.throws(() => readChangePackage(extended), /trailing/);
});

test('package schema rejects unsupported versions and extra or missing fields', () => {
  const packageBytes = writeChangePackage(options);
  assert.throws(() => readChangePackage(replaceManifest(packageBytes, manifest => { manifest.version = 2; })), /unsupported/);
  assert.throws(() => readChangePackage(replaceManifest(packageBytes, manifest => { manifest.format = 'other-format'; })), /unsupported/);
  assert.throws(() => readChangePackage(replaceManifest(packageBytes, manifest => { manifest.sourcePath = '/private/source.gil'; })), /unsupported fields/);
  assert.throws(() => readChangePackage(replaceManifest(packageBytes, manifest => { delete manifest.base; })), /missing/);
  assert.throws(() => readChangePackage(replaceManifest(packageBytes, manifest => { manifest.base = []; })), /invalid/);
});

test('duplicate manifest keys are rejected including escaped equivalents and nested descriptors', () => {
  const packageBytes = writeChangePackage(options);
  const originalLength = new DataView(packageBytes.buffer).getUint32(8, true);
  const originalManifest = new TextDecoder().decode(packageBytes.subarray(12, 12 + originalLength));
  for (const [original, replacement] of [
    ['"version":1', '"version":2,"version":1'],
    ['"version":1', '"\\u0076ersion":2,"version":1'],
    ['"byteLength":26', '"byteLength":0,"byteLength":26'],
  ]) {
    const manifestBytes = new TextEncoder().encode(originalManifest.replace(original, replacement));
    const altered = new Uint8Array(12 + manifestBytes.length + options.baseBytes.length + options.revisionBytes.length);
    altered.set(packageBytes.subarray(0, 8));
    new DataView(altered.buffer).setUint32(8, manifestBytes.length, true);
    altered.set(manifestBytes, 12);
    altered.set(packageBytes.subarray(12 + originalLength), 12 + manifestBytes.length);
    assert.throws(() => readChangePackage(altered), /duplicate field/);
  }
  assert.doesNotThrow(() => readChangePackage(writeChangePackage({ ...options, label: 'A "label" with {braces} and \\slashes\\' })));
});

test('package descriptors reject oversized, negative, fractional and invalid-hash content', () => {
  const packageBytes = writeChangePackage(options);
  for (const byteLength of [0, -1, 25.5, maximumChangePackageSaveBytes + 1, Number.MAX_SAFE_INTEGER]) {
    const malformed = replaceManifest(packageBytes, manifest => {
      (manifest.base as Record<string, unknown>).byteLength = byteLength;
    });
    assert.throws(() => readChangePackage(malformed), /24 bytes and 64 MiB/);
  }
  for (const contentHash of ['not-a-hash', 'A'.repeat(64)]) {
    const malformed = replaceManifest(packageBytes, manifest => {
      (manifest.revision as Record<string, unknown>).contentHash = contentHash;
    });
    assert.throws(() => readChangePackage(malformed), /fingerprint/);
  }
});

test('package parser rejects tampering with either embedded save', () => {
  for (const description of ['base', 'revision']) {
    const packageBytes = writeChangePackage(options);
    const manifestLength = new DataView(packageBytes.buffer).getUint32(8, true);
    const saveOffset = 12 + manifestLength + (description === 'revision' ? options.baseBytes.length : 0);
    packageBytes[saveOffset + 21] ^= 1;
    assert.throws(() => readChangePackage(packageBytes), new RegExp(`${description} failed its SHA-256`));
  }
});

test('container validation rejects GIA assets and malformed saves even with matching hashes', () => {
  const wrongContainer = options.revisionBytes.slice();
  wrongContainer[15] = 3;
  assert.throws(() => writeChangePackage({ ...options, revisionBytes: wrongContainer }), /GIA/);
  const packageBytes = writeChangePackage(options);
  const tampered = replaceManifest(packageBytes, manifest => {
    (manifest.revision as Record<string, unknown>).contentHash = sha256Fingerprint(wrongContainer);
  });
  tampered.set(wrongContainer, tampered.length - wrongContainer.length);
  assert.throws(() => readChangePackage(tampered), /GIA/);
  assert.throws(() => writeChangePackage({ ...options, baseBytes: new Uint8Array(24) }), /version/);
});

test('metadata is bounded valid Unicode with a canonical UTC creation date', () => {
  for (const label of ['', '   ', '\0', 'é'.repeat(257), '\ud800']) {
    assert.throws(() => writeChangePackage({ ...options, label }), /label/);
  }
  assert.doesNotThrow(() => writeChangePackage({ ...options, label: 'é'.repeat(256) }));
  for (const createdAt of ['invalid', '2026-02-30T03:04:05.006Z', '2026-01-02T03:04:05Z', '2026-01-02T03:04:05.006+00:00']) {
    assert.throws(() => writeChangePackage({ ...options, createdAt }), /creation date/);
  }
  const packageBytes = writeChangePackage(options);
  packageBytes[12] = 0xff;
  assert.throws(() => readChangePackage(packageBytes), /UTF-8 JSON/);
});
