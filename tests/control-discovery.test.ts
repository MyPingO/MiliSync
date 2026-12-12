import assert from 'node:assert/strict';
import test from 'node:test';
import { controlSearchLimits, findSavedControlSnapshots } from '../src/core/control-discovery.ts';
import type { ControlSearchRevision } from '../src/core/control-discovery.ts';
import { createNativeControlInspector } from '../src/core/native-control-discovery.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';

function save(identity: bigint, descriptor: bigint, changed = false, extraRoots: Uint8Array[] = [], title = 'Project'): Uint8Array {
  const header = new Uint8Array(20);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(4, 1, false);
  headerView.setUint32(8, 0x0326, false);
  headerView.setUint32(12, 2, false);
  const descriptorRoot = [4, 1, 8, 11, 1, 4, 35, 502].reduceRight((payload, field) => encodeBytesField(field, payload),
    concatenateBytes([encodeUnsignedField(2, 28n), encodeUnsignedField(4, descriptor)]));
  return writeContainer({ kind: 'gil', version: 1, header, footer: new Uint8Array([0, 0, 6, 121]),
    payload: concatenateBytes([encodeUnsignedField(1, identity), encodeBytesField(2, new TextEncoder().encode(title)), descriptorRoot,
      encodeUnsignedField(9, changed ? 2n : 1n), encodeUnsignedField(40, 100n), ...extraRoots]) });
}
const baseline = save(100n, 200n);
const localControl = save(101n, 201n);
const incomingControl = save(102n, 202n);
const local = save(101n, 201n, true);
const incoming = save(102n, 202n, true);
const selection = { baseline: 'base', local: 'local', incoming: 'incoming' };
function history(entries: [string, Uint8Array, string?][]) {
  const revisionBytes = new Map(entries.map(([identity, bytes]) => [identity, bytes]));
  const revisions = entries.map(([revisionId, bytes, fingerprint], ordinal) => ({ revisionId,
    contentHash: fingerprint ?? ordinal.toString(16).padStart(64, '0'), byteLength: bytes.length }));
  const reads: string[] = [];
  const readRevision = async (revisionId: string) => { reads.push(revisionId); return revisionBytes.get(revisionId)!.slice(); };
  return { revisions, readRevision, reads };
}
const selectedEntries: [string, Uint8Array][] = [['base', baseline], ['local', local], ['incoming', incoming]];
const checkCandidate = async (bytes: Uint8Array) => createNativeControlInspector(baseline, local, incoming)(bytes);

test('candidate compatibility requires exact project identity and descriptor-only baseline changes', () => {
  const inspect = createNativeControlInspector(baseline, local, incoming);
  assert.deepEqual(inspect(localControl), { local: true, incoming: false });
  assert.deepEqual(inspect(incomingControl), { local: false, incoming: true });
  assert.deepEqual(inspect(baseline), { local: false, incoming: false });
  assert.deepEqual(inspect(local), { local: false, incoming: false });
  assert.deepEqual(inspect(save(101n, 201n, false, [], 'Wrong title')), { local: false, incoming: false });
});

test('unsupported extra roots, descriptor changes with invalid values, and invalid framing are not suggested', () => {
  const inspect = createNativeControlInspector(baseline, local, incoming);
  assert.deepEqual(inspect(save(101n, 0n)), { local: false, incoming: false });
  assert.deepEqual(inspect(save(101n, 201n, false, [encodeUnsignedField(100, 1n)])), { local: false, incoming: false });
  const damaged = localControl.slice(); damaged[8] = 255;
  assert.throws(() => inspect(damaged), /header marker/);
  assert.throws(() => inspect(save(101n, 201n, false, [encodeUnsignedField(1, 123n)])), /ambiguous/);
});

test('history search finds both controls regardless of import order and coalesces identical snapshots', async () => {
  const duplicateHash = 'a'.repeat(64);
  const source = history([...selectedEntries, ['incoming-control', incomingControl], ['local-control', localControl, duplicateHash],
    ['duplicate-local', localControl, duplicateHash], ['other-edit', save(101n, 203n, true)]]);
  const result = await findSavedControlSnapshots(source.revisions, selection, source.readRevision, checkCandidate);
  assert.deepEqual(result, { status: 'complete', local: ['local-control'], incoming: ['incoming-control'], checked: 3 });
  assert.deepEqual(source.reads, ['incoming-control', 'local-control', 'other-edit']);
});

test('distinct plausible controls are reported without choosing the earliest or latest', async () => {
  const source = history([...selectedEntries, ['first', localControl], ['second', save(101n, 211n)]]);
  assert.deepEqual(await findSavedControlSnapshots(source.revisions, selection, source.readRevision, checkCandidate),
    { status: 'complete', local: ['first', 'second'], incoming: [], checked: 2 });
});

test('copies of the selected saves never become suggestions', async () => {
  const source = history(selectedEntries);
  source.revisions.push({ ...source.revisions[1]!, revisionId: 'duplicate-edit' });
  const result = await findSavedControlSnapshots(source.revisions, selection, source.readRevision, checkCandidate);
  assert.deepEqual(result, { status: 'complete', local: [], incoming: [], checked: 0 });
  assert.equal(source.reads.length, 0);
});

test('search returns no partial recommendations when either candidate budget is exceeded', async () => {
  const source = history(selectedEntries);
  const extra = Array.from({ length: controlSearchLimits.candidateCount + 1 }, (_, ordinal): ControlSearchRevision => ({
    revisionId: 'extra-' + ordinal, byteLength: 24, contentHash: (ordinal + 100).toString(16).padStart(64, '0'),
  }));
  for (const candidates of [extra, extra.slice(0, 16).map(revision => ({ ...revision, byteLength: 40 * 1024 * 1024 }))]) {
    const result = await findSavedControlSnapshots([...source.revisions, ...candidates], selection, source.readRevision, checkCandidate);
    assert.deepEqual(result, { status: 'limited', local: [], incoming: [], checked: 0 });
  }
  assert.equal(source.reads.length, 0);
});

test('a missing or damaged history read stops search instead of claiming uniqueness', async () => {
  const source = history([...selectedEntries, ['control', localControl]]);
  await assert.rejects(findSavedControlSnapshots(source.revisions, selection, async () => new Uint8Array(24), checkCandidate), /read completely/);
  await assert.rejects(findSavedControlSnapshots(source.revisions, selection, async () => { throw new Error('Corrupt snapshot'); }, checkCandidate), /Corrupt snapshot/);
  await assert.rejects(findSavedControlSnapshots(source.revisions, { ...selection, incoming: 'missing' }, source.readRevision, checkCandidate), /Choose the shared/);
  await assert.rejects(findSavedControlSnapshots([...source.revisions, source.revisions[0]!], selection, source.readRevision, checkCandidate), /invalid or duplicate/);
});

test('a candidate exceeding either contributor limit cannot be suggested for that contributor', async () => {
  const source = history([...selectedEntries, ['control', localControl]]);
  source.revisions[1]!.byteLength = controlSearchLimits.individualBytes;
  const result = await findSavedControlSnapshots(source.revisions, selection, source.readRevision, async () => ({ local: true, incoming: true }));
  assert.deepEqual(result, { status: 'complete', local: [], incoming: ['control'], checked: 1 });
});
