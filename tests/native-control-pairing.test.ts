import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNativeControlPair } from '../src/core/native-control-pairing.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';

function projectExport(fields: readonly Uint8Array[], kind: 'gil' | 'gia' = 'gil'): Uint8Array {
  const header = new Uint8Array(20);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(4, 1, false);
  headerView.setUint32(8, 0x0326, false);
  headerView.setUint32(12, kind === 'gil' ? 2 : 3, false);
  const footer = new Uint8Array([0, 0, 6, 121]);
  return writeContainer({ kind, version: 1, header, footer, payload: concatenateBytes(fields) });
}

function titleField(title: string): Uint8Array {
  return encodeBytesField(2, new TextEncoder().encode(title));
}

const projectIdentity = encodeUnsignedField(1, 101n);
const projectTitle = titleField('Fixture project');
const matchingControl = projectExport([projectIdentity, projectTitle, encodeUnsignedField(40, 1n)]);

test('pairing allows unchanged and edited exports with identical saved project metadata', () => {
  assert.doesNotThrow(() => assertNativeControlPair(matchingControl, matchingControl));
  const edited = projectExport([projectIdentity, projectTitle, encodeUnsignedField(40, 2n), encodeUnsignedField(50, 3n)]);
  assert.doesNotThrow(() => assertNativeControlPair(matchingControl, edited));
});

test('pairing rejects another project identity even if the title matches', () => {
  const edited = projectExport([encodeUnsignedField(1, 102n), projectTitle]);
  assert.throws(() => assertNativeControlPair(matchingControl, edited), /same imported project/);
});

test('pairing rejects a different saved title even if the identity matches', () => {
  const edited = projectExport([projectIdentity, titleField('Another project')]);
  assert.throws(() => assertNativeControlPair(matchingControl, edited), /ID or title differs/);
});

test('pairing preserves metadata-free fixture compatibility but rejects asymmetric metadata', () => {
  const withoutMetadata = projectExport([encodeUnsignedField(40, 1n)]);
  assert.doesNotThrow(() => assertNativeControlPair(withoutMetadata, projectExport([encodeUnsignedField(40, 2n)])));
  assert.throws(() => assertNativeControlPair(withoutMetadata, matchingControl), /ID or title differs/);
  assert.throws(() => assertNativeControlPair(matchingControl, projectExport([projectIdentity])), /ID or title differs/);
});

test('pairing refuses repeated identity or title fields', () => {
  const repeatedIdentity = projectExport([projectIdentity, projectIdentity, projectTitle]);
  const repeatedTitle = projectExport([projectIdentity, projectTitle, projectTitle]);
  assert.throws(() => assertNativeControlPair(repeatedIdentity, repeatedIdentity), /ambiguous/);
  assert.throws(() => assertNativeControlPair(matchingControl, repeatedTitle), /ambiguous/);
});

test('pairing refuses damaged framing, non-GIL containers and invalid inputs', () => {
  const damaged = matchingControl.slice();
  damaged[8] = 255;
  assert.throws(() => assertNativeControlPair(damaged, matchingControl), /header marker/);
  assert.throws(() => assertNativeControlPair(matchingControl, projectExport([projectIdentity], 'gia')), /requires GIL/);
  assert.throws(() => assertNativeControlPair(new Uint8Array(), matchingControl), /nonempty GIL/);
  assert.throws(() => assertNativeControlPair(new Uint8Array(64 * 1024 * 1024 + 1), matchingControl), /64 MiB/);
});
