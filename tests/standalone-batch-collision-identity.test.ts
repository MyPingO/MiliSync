import assert from 'node:assert/strict';
import test from 'node:test';
import { screenIdentityBatch, rewriteIdentityBatch, batchCollisionScreenLimits } from '../src/core/standalone-batch-collision-identity.ts';
import type { BatchIdentityRequest, BatchIdentityReplacement } from '../src/core/standalone-batch-collision-identity.ts';
import { hasUnapprovedIdentityOccurrence, standaloneCollisionIdentityLimits } from '../src/core/standalone-collision-identity.ts';

function identity(offset: number): string { return (0x40400100 + offset).toString(); }
function encode(value: string): Uint8Array {
  let remaining = BigInt(value);
  const bytes: number[] = [];
  do { bytes.push(Number(remaining & 127n) + (remaining >= 128n ? 128 : 0)); remaining >>= 7n; } while (remaining);
  return Uint8Array.from(bytes);
}
function concatenate(parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}
function makeFixture(count: number) {
  const parts: Uint8Array[] = [];
  const replacements: BatchIdentityReplacement[] = [];
  let offset = 0;
  for (let ordinal = 0; ordinal < count; ordinal++) {
    const originalIdentity = identity(ordinal);
    const replacementIdentity = identity(200 + ordinal);
    const encoded = encode(originalIdentity);
    const spans = [{ start: offset + 1, end: offset + 1 + encoded.length }, { start: offset + 2 + encoded.length, end: offset + 2 + 2 * encoded.length }];
    const part = Uint8Array.of(8, ...encoded, 16, ...encoded, 99);
    parts.push(part); replacements.push({ originalIdentity, replacementIdentity, spans }); offset += part.length;
  }
  return { bytes: concatenate(parts), replacements };
}
function reference(bytes: Uint8Array, requests: readonly BatchIdentityRequest[]): string[] {
  return requests.filter(request => hasUnapprovedIdentityOccurrence(bytes, request.identity, request.spans, { screenedBytes: 0 })).map(request => request.identity).sort();
}
function compareScreen(bytes: Uint8Array, requests: readonly BatchIdentityRequest[]): void {
  const budget = { screenedBytes: 0 };
  assert.deepEqual([...screenIdentityBatch(bytes, requests, budget)].sort(), reference(bytes, requests));
  assert.equal(budget.screenedBytes, requests.length ? bytes.length : 0);
}

test('batch scanning agrees with the existing single-identity guard for every supported encoding', () => {
  const { bytes, replacements } = makeFixture(32);
  const requests = replacements.map(replacement => ({ identity: replacement.originalIdentity, spans: replacement.spans }));
  compareScreen(bytes, requests);
  for (const replacement of replacements.slice(0, 4)) {
    const encoded = encode(replacement.originalIdentity);
    const fixed = new Uint8Array(4);
    new DataView(fixed.buffer).setUint32(0, Number(replacement.originalIdentity), true);
    for (const pattern of [encoded, fixed, fixed.slice().reverse(), new TextEncoder().encode(replacement.originalIdentity),
      ...Array.from({ length: 5 }, (_, padding) => Uint8Array.of(...encoded.slice(0, -1), encoded.at(-1)! | 128, ...Array(padding).fill(128), 0))]) {
      compareScreen(concatenate([bytes, pattern]), requests);
    }
  }
});

test('matching across adjacent encoded fields and overlapping byte patterns is not ignored', () => {
  const first = identity(0), second = identity(128);
  const encoded = encode(first);
  const bytes = concatenate([encoded, encode(second), encoded]);
  compareScreen(bytes, [{ identity: first, spans: [{ start: 0, end: 5 }, { start: 10, end: 15 }] }, { identity: second, spans: [] }]);
  const fixed = new Uint8Array(4);
  new DataView(fixed.buffer).setUint32(0, Number(first), false);
  compareScreen(concatenate([fixed.subarray(0, 2), fixed.subarray(2), fixed, encoded]), [{ identity: first, spans: [] }, { identity: second, spans: [] }]);
});

test('deterministic mixed opaque data produces the same refusal set as independent single scans', () => {
  let seed = 34876512;
  function randomByte() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 24; }
  const requests = Array.from({ length: 100 }, (_, ordinal) => ({ identity: identity(ordinal), spans: [] }));
  const data = Uint8Array.from({ length: 65536 }, randomByte);
  for (let ordinal = 0; ordinal < 30; ordinal++) data.set(encode(identity(ordinal)), 110 + ordinal * 793);
  compareScreen(data, requests);
});

test('64 replacements preserve every other byte and both inputs remain independent', () => {
  const { bytes, replacements } = makeFixture(64);
  const original = bytes.slice();
  const budget = { screenedBytes: 0 };
  const output = rewriteIdentityBatch(bytes, replacements, budget);
  const expected = original.slice();
  for (const replacement of replacements) for (const span of replacement.spans) expected.set(encode(replacement.replacementIdentity), span.start);
  assert.deepEqual(output, expected);
  assert.deepEqual(bytes, original);
  assert.equal(budget.screenedBytes, 2 * bytes.length);
  output.fill(0);
  assert.deepEqual(bytes, original);
});

test('unknown references, occupied replacements, duplicate identities and invalid approvals fail closed', () => {
  const { bytes, replacements } = makeFixture(3);
  const first = replacements[0]!;
  assert.throws(() => rewriteIdentityBatch(concatenate([bytes, encode(first.originalIdentity)]), replacements, { screenedBytes: 0 }));
  assert.throws(() => rewriteIdentityBatch(concatenate([bytes, encode(first.replacementIdentity)]), replacements, { screenedBytes: 0 }));
  assert.throws(() => rewriteIdentityBatch(bytes, [first, first], { screenedBytes: 0 }));
  assert.throws(() => rewriteIdentityBatch(bytes, [{ ...first, replacementIdentity: replacements[1]!.originalIdentity }, replacements[1]!], { screenedBytes: 0 }));
  assert.throws(() => rewriteIdentityBatch(bytes, [{ ...first, spans: [first.spans[0]!, first.spans[0]!] }], { screenedBytes: 0 }));
  assert.throws(() => screenIdentityBatch(bytes, [{ identity: first.originalIdentity, spans: [{ start: -1, end: 4 }, first.spans[1]!] }], { screenedBytes: 0 }));
  assert.throws(() => screenIdentityBatch(bytes, [{ identity: '1', spans: [] }], { screenedBytes: 0 }));
});

test('request and byte work limits are enforced and the charged budget is independent of request count', () => {
  const { bytes, replacements } = makeFixture(64);
  const requests = replacements.map(replacement => ({ identity: replacement.originalIdentity, spans: replacement.spans }));
  const budget = { screenedBytes: standaloneCollisionIdentityLimits.screenedBytes - bytes.length };
  assert.equal(screenIdentityBatch(bytes, requests, budget).size, 0);
  assert.equal(budget.screenedBytes, standaloneCollisionIdentityLimits.screenedBytes);
  assert.throws(() => screenIdentityBatch(bytes, requests, budget), /work limit/);
  assert.throws(() => screenIdentityBatch(bytes, Array.from({ length: batchCollisionScreenLimits.identities + 1 }, (_, ordinal) => ({ identity: identity(ordinal), spans: [] })), { screenedBytes: 0 }));
  assert.throws(() => screenIdentityBatch(bytes, requests, { screenedBytes: -1 }));
});

test('Node Buffer inputs are copied rather than rewritten through an aliased slice', () => {
  const { bytes, replacements } = makeFixture(3);
  const buffer = Buffer.from(bytes);
  const output = rewriteIdentityBatch(buffer, replacements, { screenedBytes: 0 });
  assert.deepEqual(new Uint8Array(buffer), bytes);
  assert.notDeepEqual(output, bytes);
});
