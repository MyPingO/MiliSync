import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTransformNumber } from '../src/ui/format.ts';

test('transform display removes float32 serialization noise without changing its meaning', () => {
  assert.equal(formatTransformNumber(Math.fround(0.15)), '0.15');
  assert.equal(formatTransformNumber(Math.fround(-0.15)), '-0.15');
  assert.equal(formatTransformNumber(Math.fround(1.1)), '1.1');
  assert.equal(formatTransformNumber(90), '90');
  assert.equal(formatTransformNumber(0), '0');
  assert.equal(formatTransformNumber(0.1234567890123), '0.1234567890123');
});

test('transform display preserves float32 round trips even for adjacent values and extremes', () => {
  const values = new DataView(new ArrayBuffer(4));
  for (const pattern of [1, 2, 0x3e199999, 0x3e19999a, 0x3e19999b, 0x3f800001, 0x3f800002, 0x00800000, 0x7f7fffff, 0xbe19999a, 0xff7fffff]) {
    values.setUint32(0, pattern);
    const value = values.getFloat32(0);
    assert.equal(Math.fround(Number(formatTransformNumber(value))), value);
  }
  assert.notEqual(formatTransformNumber(Math.fround(0.15)), formatTransformNumber(Math.fround(0.15000002)));
});
