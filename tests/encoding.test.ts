import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeBytes, decodeBytes } from '../src/encoding.ts';

test('desktop transport retains every byte across chunk boundaries', () => {
  const bytes = Uint8Array.from({ length: 100_003 }, (_, offset) => offset % 256);
  assert.deepEqual(decodeBytes(encodeBytes(bytes)), bytes);
});

test('desktop transport rejects malformed base64', () => {
  assert.throws(() => decodeBytes('this is not base64@'));
});

test('desktop transport preserves an empty byte sequence', () => {
  assert.deepEqual(decodeBytes(encodeBytes(new Uint8Array())), new Uint8Array());
});
