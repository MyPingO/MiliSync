import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { hasUnapprovedIdentityOccurrence, rewriteIsolatedIdentityValues, standaloneCollisionIdentityLimits } from '../src/core/standalone-collision-identity.ts';
import type { IdentityValueSpan } from '../src/core/standalone-collision-identity.ts';

const original = '1077936385';
const replacement = '1077936386';
const originalBytes = Uint8Array.of(129, 130, 128, 130, 4);
const replacementBytes = Uint8Array.of(130, 130, 128, 130, 4);
const spans = [{ start: 1, end: 6 }, { start: 8, end: 13 }];
const fixture = Uint8Array.of(8, ...originalBytes, 99, 16, ...originalBytes, 77);
const freshBudget = () => ({ screenedBytes: 0 });
const screen = (bytes: Uint8Array, identity = original, allowed: readonly IdentityValueSpan[] = []) => hasUnapprovedIdentityOccurrence(bytes, identity, allowed, freshBudget());
const fixed = (identity: string, littleEndian: boolean) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, Number(identity), littleEndian);
  return bytes;
};
const append = (first: Uint8Array, second: Uint8Array) => Uint8Array.of(...first, ...second);

test('only the two canonical approved values are ignored, regardless of span input order', () => {
  assert.equal(screen(fixture, original, spans), false);
  assert.equal(screen(fixture, original, [...spans].reverse()), false);
  assert.equal(screen(fixture), true);
  assert.equal(screen(append(fixture, originalBytes), original, spans), true);
});

test('all valid zero-padded varint lengths are refused', () => {
  for (let padding = 1; padding <= 5; padding++) {
    const padded = Uint8Array.of(...originalBytes.slice(0, -1), originalBytes.at(-1)! | 128, ...Array(padding - 1).fill(128), 0);
    assert.equal(screen(padded), true);
    assert.equal(screen(append(fixture, padded), original, spans), true);
  }
  assert.equal(screen(Uint8Array.of(...originalBytes.slice(0, -1), originalBytes.at(-1)! | 128, 1)), false);
});

test('fixed-width little-endian, big-endian and decimal text matches are refused', () => {
  for (const encoded of [fixed(original, true), fixed(original, false), new TextEncoder().encode(original)]) {
    assert.equal(screen(encoded), true);
    assert.equal(screen(append(fixture, encoded), original, spans), true);
  }
});

test('invalid, overlapping, partial, duplicate and false approval spans are rejected', () => {
  for (const invalid of [[spans[0]], [spans[0], spans[0]], [{ start: 0, end: 5 }, spans[1]], [{ start: -1, end: 4 }, spans[1]], [{ start: 1, end: 5 }, spans[1]], [spans[0], { start: 8, end: 100 }]]) {
    assert.throws(() => screen(fixture, original, invalid));
  }
  for (const identity of ['0', '01', '1', '1077936128', '1077936129.0', '4294967296', ' 1077936385']) assert.throws(() => screen(fixture, identity));
});

test('rewrite changes exactly two canonical value spans and returns independent bytes', () => {
  const source = fixture.slice();
  const output = rewriteIsolatedIdentityValues(source, original, replacement, spans, freshBudget());
  assert.deepEqual(output, Uint8Array.of(8, ...replacementBytes, 99, 16, ...replacementBytes, 77));
  assert.deepEqual(source, fixture);
  assert.equal(screen(output, original), false);
  assert.equal(screen(output, replacement, spans), false);
  output.fill(0);
  assert.deepEqual(source, fixture);
});

test('a pre-existing replacement occurrence in any screened encoding blocks the rewrite', () => {
  for (const encoded of [replacementBytes, fixed(replacement, true), fixed(replacement, false), new TextEncoder().encode(replacement)]) {
    assert.throws(() => rewriteIsolatedIdentityValues(append(fixture, encoded), original, replacement, spans, freshBudget()), /outside the approved/);
  }
  assert.throws(() => rewriteIsolatedIdentityValues(fixture, original, original, spans, freshBudget()));
});

test('invalid source bytes or budgets and exhausted work budgets fail before a write', () => {
  assert.throws(() => screen([1, 2] as unknown as Uint8Array));
  for (const screenedBytes of [-1, NaN, 1.5, Infinity]) assert.throws(() => hasUnapprovedIdentityOccurrence(fixture, original, spans, { screenedBytes }));
  const budget = { screenedBytes: standaloneCollisionIdentityLimits.screenedBytes - 4 * fixture.length };
  assert.equal(hasUnapprovedIdentityOccurrence(fixture, original, spans, budget), false);
  assert.equal(budget.screenedBytes, standaloneCollisionIdentityLimits.screenedBytes);
  assert.throws(() => hasUnapprovedIdentityOccurrence(fixture, original, spans, budget), /work limit/);
});

const fixtureDirectory = process.env.MILISYNC_COLLISION_FIXTURE_DIRECTORY;
test('a constructed native collision restores the accepted incoming source exactly', { skip: !fixtureDirectory }, () => {
  const manifest = JSON.parse(readFileSync(fixtureDirectory + '/fixture.json', 'utf8'));
  const files = Object.fromEntries(['base', 'local', 'incoming', 'collision'].map(name => [name, new Uint8Array(readFileSync(fixtureDirectory + '/' + name + '.gil'))]));
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  for (const [name, bytes] of Object.entries(files)) assert.equal(hash(bytes), manifest.hashes[name]);
  const budget = freshBudget();
  assert.equal(hasUnapprovedIdentityOccurrence(files.base!, manifest.originalIdentity, [], budget), false);
  assert.equal(hasUnapprovedIdentityOccurrence(files.local!, manifest.originalIdentity, manifest.localSpans, budget), false);
  assert.equal(hasUnapprovedIdentityOccurrence(files.collision!, manifest.originalIdentity, manifest.incomingSpans, budget), false);
  for (const bytes of [files.base, files.local, files.collision]) assert.equal(hasUnapprovedIdentityOccurrence(bytes, manifest.replacementIdentity, [], budget), false);
  const output = rewriteIsolatedIdentityValues(files.collision!, manifest.originalIdentity, manifest.replacementIdentity, manifest.incomingSpans, budget);
  assert.deepEqual(output, files.incoming);
  for (const [name, bytes] of Object.entries(files)) assert.equal(hash(bytes), manifest.hashes[name]);
});
