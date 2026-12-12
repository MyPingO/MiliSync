import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { maximumChangePackageSaveBytes, maximumIndependentChangePackageBytes, readChangePackage, readIndependentChangePackage, writeChangePackage, writeIndependentChangePackage } from '../src/core/change-package.ts';
import { writeContainer } from '../src/core/binary/container.ts';

function save(value: number): Uint8Array {
  const header = new Uint8Array(20);
  const view = new DataView(header.buffer);
  view.setUint32(4, 1, false);
  view.setUint32(8, 0x0326, false);
  view.setUint32(12, 2, false);
  return writeContainer({ kind: 'gil', version: 1, header, payload: Uint8Array.from([8, value]), footer: Uint8Array.from([0, 0, 6, 121]) });
}

const options = {
  projectName: 'Synthetic sharing project', label: 'Synthetic revision', createdAt: '2026-01-02T03:04:05.006Z',
  baseBytes: save(1), controlBytes: save(3), revisionBytes: save(2),
};
const encode = () => writeIndependentChangePackage(options);
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function manifestLength(bytes: Uint8Array): number { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true); }
function replaceManifest(bytes: Uint8Array, change: (manifest: string) => string): Uint8Array {
  const originalLength = manifestLength(bytes);
  const replacement = new TextEncoder().encode(change(new TextDecoder().decode(bytes.subarray(12, 12 + originalLength))));
  const output = new Uint8Array(bytes.length - originalLength + replacement.length);
  output.set(bytes.subarray(0, 8));
  new DataView(output.buffer).setUint32(8, replacement.length, true);
  output.set(replacement, 12);
  output.set(bytes.subarray(12 + originalLength), 12 + replacement.length);
  return output;
}
function changeField(change: (manifest: Record<string, unknown>) => void): Uint8Array {
  return replaceManifest(encode(), text => {
    const manifest = JSON.parse(text) as Record<string, unknown>;
    change(manifest);
    return JSON.stringify(manifest);
  });
}

test('independent packages preserve three owned exact native saves and their independent SHA-256 fingerprints', () => {
  const bytes = encode();
  const parsed = readIndependentChangePackage(bytes);
  assert.equal(parsed.manifest.version, 2);
  for (const [name, result, expected] of [
    ['base', parsed.baseBytes, options.baseBytes], ['control', parsed.controlBytes, options.controlBytes], ['revision', parsed.revisionBytes, options.revisionBytes],
  ] as const) {
    assert.deepEqual(result, expected);
    assert.equal(parsed.manifest[name].contentHash, fingerprint(expected));
    assert.equal(parsed.manifest[name].byteLength, expected.length);
  }
  bytes.fill(0);
  assert.deepEqual(parsed.controlBytes, options.controlBytes);
  parsed.controlBytes.fill(0);
  assert.deepEqual(parsed.baseBytes, options.baseBytes);
  assert.deepEqual(parsed.revisionBytes, options.revisionBytes);
});

test('version-one packages remain byte-for-byte identical to independently assembled legacy framing', () => {
  const manifest = {
    format: 'milisync-change-package', version: 1, projectName: options.projectName, label: options.label, createdAt: options.createdAt,
    base: { contentHash: fingerprint(options.baseBytes), byteLength: options.baseBytes.length },
    revision: { contentHash: fingerprint(options.revisionBytes), byteLength: options.revisionBytes.length },
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const header = Buffer.alloc(12);
  header.write('MILISYNC');
  header.writeUInt32LE(manifestBytes.length, 8);
  const expected = Uint8Array.from(Buffer.concat([header, manifestBytes, options.baseBytes, options.revisionBytes]));
  assert.deepEqual(writeChangePackage(options), expected);
  assert.deepEqual(readChangePackage(expected).revisionBytes, options.revisionBytes);
  assert.throws(() => readIndependentChangePackage(expected), /missing or unsupported/);
  assert.throws(() => readChangePackage(encode()), /missing or unsupported/);
});

test('independent package supports nonzero-offset byte views and deterministic re-encoding', () => {
  const bytes = encode();
  const enclosingBytes = new Uint8Array(bytes.length + 8);
  enclosingBytes.set(bytes, 3);
  const parsed = readIndependentChangePackage(enclosingBytes.subarray(3, -5));
  assert.deepEqual(writeIndependentChangePackage({ ...parsed.manifest, ...parsed }), bytes);
});

test('all three payloads are screened against their own hashes', () => {
  for (const [ordinal, name] of ['base', 'control', 'revision'].entries()) {
    const bytes = encode();
    const changedOffset = 12 + manifestLength(bytes) + ordinal * options.baseBytes.length + 21;
    bytes[changedOffset] = bytes[changedOffset]! ^ 1;
    assert.throws(() => readIndependentChangePackage(bytes), new RegExp(`${name} failed its SHA-256`));
  }
});

test('invalid native control framing is rejected even when its fingerprint matches', () => {
  const invalid = options.controlBytes.slice();
  invalid[15] = 3;
  assert.throws(() => writeIndependentChangePackage({ ...options, controlBytes: invalid }), /GIA/);
  const bytes = changeField(manifest => { (manifest.control as Record<string, unknown>).contentHash = fingerprint(invalid); });
  bytes.set(invalid, 12 + manifestLength(bytes) + options.baseBytes.length);
  assert.throws(() => readIndependentChangePackage(bytes), /GIA/);
});

test('truncated and extended packages, invalid magic, and invalid manifest lengths are rejected', () => {
  const bytes = encode();
  assert.throws(() => readIndependentChangePackage(bytes.subarray(0, -1)), /length/);
  const extended = new Uint8Array(bytes.length + 1);
  extended.set(bytes);
  assert.throws(() => readIndependentChangePackage(extended), /trailing/);
  const invalidMagic = bytes.slice();
  invalidMagic[0] = 0;
  assert.throws(() => readIndependentChangePackage(invalidMagic), /not a MiliSync/);
  new DataView(bytes.buffer).setUint32(8, 0xffffffff, true);
  assert.throws(() => readIndependentChangePackage(bytes), /manifest length/);
});

test('strict version-two schema rejects missing controls, unexpected metadata, invalid descriptors, and versions', () => {
  for (const change of [
    (manifest: Record<string, unknown>) => { delete manifest.control; },
    (manifest: Record<string, unknown>) => { manifest.version = 3; },
    (manifest: Record<string, unknown>) => { manifest.sourcePath = 'private.gil'; },
    (manifest: Record<string, unknown>) => { (manifest.control as Record<string, unknown>).byteLength = -1; },
    (manifest: Record<string, unknown>) => { (manifest.control as Record<string, unknown>).contentHash = 'A'.repeat(64); },
  ]) assert.throws(() => readIndependentChangePackage(changeField(change)));
});

test('duplicate control and escaped descriptor keys are rejected', () => {
  for (const change of [
    (text: string) => text.replace('"control":', '"control":{},"control":'),
    (text: string) => text.replace('"byteLength":26', '"\\u0062yteLength":24,"byteLength":26'),
  ]) assert.throws(() => readIndependentChangePackage(replaceManifest(encode(), change)), /duplicate field/);
});

test('combined contributor size is bounded before processing payloads', () => {
  assert.throws(() => writeIndependentChangePackage({ ...options, controlBytes: new Uint8Array(maximumChangePackageSaveBytes) }), /total at most 64 MiB/);
  assert.throws(() => readIndependentChangePackage(changeField(manifest => {
    (manifest.control as Record<string, unknown>).byteLength = maximumChangePackageSaveBytes;
  })), /total at most 64 MiB/);
  assert.throws(() => readIndependentChangePackage(new Uint8Array(maximumIndependentChangePackageBytes + 1)), /size limit/);
});

test('package metadata still requires canonical date and valid bounded Unicode', () => {
  assert.throws(() => writeIndependentChangePackage({ ...options, createdAt: '2026-02-30T03:04:05.006Z' }), /creation date/);
  assert.throws(() => writeIndependentChangePackage({ ...options, label: 'é'.repeat(257) }), /label/);
  assert.throws(() => readIndependentChangePackage(changeField(manifest => { manifest.label = ''; })), /label/);
});

test('version-two output matches the independently generated shared Rust fixture', () => {
  const fixture = JSON.parse(readFileSync(new URL('../crates/milisync-store/tests/fixtures/change-package-v2.json', import.meta.url), 'utf8'));
  const expected = Uint8Array.from(Buffer.from(fixture.packageHex, 'hex'));
  assert.deepEqual(encode(), expected);
  assert.equal(fingerprint(expected), fixture.sha256);
  const parsed = readIndependentChangePackage(expected);
  assert.equal(Buffer.from(parsed.controlBytes).toString('hex'), fixture.controlHex);
});
