import assert from 'node:assert/strict';
import test from 'node:test';
import { ControlDiscoverySession, discoverHistoryControls } from '../src/control-discovery-session.ts';
import type { ControlDiscoveryReply, ControlDiscoveryRequest } from '../src/control-discovery-session.ts';
import { createNativeControlInspector } from '../src/core/native-control-discovery.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';

function save(identity: bigint, value: bigint): Uint8Array {
  const header = new Uint8Array(20);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(4, 1, false);
  headerView.setUint32(8, 0x0326, false);
  headerView.setUint32(12, 2, false);
  return writeContainer({ kind: 'gil', version: 1, header, footer: new Uint8Array([0, 0, 6, 121]),
    payload: concatenateBytes([encodeUnsignedField(1, identity), encodeUnsignedField(9, value)]) });
}
const baseline = save(100n, 1n), local = save(101n, 2n), incoming = save(102n, 3n);
const localControl = save(101n, 1n), incomingControl = save(102n, 1n);

class LoopbackWorker {
  onmessage: ((event: MessageEvent<ControlDiscoveryReply>) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  inspector: ReturnType<typeof createNativeControlInspector> | undefined;
  terminated = false;
  holdReplies = false;
  requests: ControlDiscoveryRequest['kind'][] = [];
  postMessage(request: ControlDiscoveryRequest, transfer: Transferable[]): void {
    const received = structuredClone(request, { transfer });
    this.requests.push(received.kind);
    queueMicrotask(() => {
      if (this.terminated || this.holdReplies) return;
      let reply: ControlDiscoveryReply;
      try {
        if (received.kind === 'prepare') {
          this.inspector = createNativeControlInspector(received.baseline, received.local, received.incoming);
          reply = { kind: 'ready' };
        } else {
          if (!this.inspector) throw new Error('Not prepared');
          reply = { kind: 'checked', matches: this.inspector(received.candidate) };
        }
      } catch (error) { reply = { kind: 'failed', message: error instanceof Error ? error.message : 'Search failed' }; }
      this.onmessage?.({ data: reply } as MessageEvent<ControlDiscoveryReply>);
    });
  }
  terminate(): void { this.terminated = true; }
}

function nativeSession(worker: LoopbackWorker): ControlDiscoverySession {
  return new ControlDiscoverySession(worker as unknown as Worker);
}

test('session transfers owned copies and checks both contributors using the retained selected versions', async () => {
  const worker = new LoopbackWorker(), session = nativeSession(worker);
  const original = baseline.slice();
  await session.prepare(baseline, local, incoming);
  assert.deepEqual(await session.check(localControl), { local: true, incoming: false });
  assert.deepEqual(await session.check(incomingControl), { local: false, incoming: true });
  assert.deepEqual(baseline, original);
  assert.ok(localControl.byteLength > 0 && incomingControl.byteLength > 0);
  assert.deepEqual(worker.requests, ['prepare', 'check', 'check']);
  session.dispose();
  assert.equal(worker.terminated, true);
});

test('disposal rejects outstanding checks and prevents later messages from reopening a session', async () => {
  const worker = new LoopbackWorker(), session = nativeSession(worker);
  await session.prepare(baseline, local, incoming);
  worker.holdReplies = true;
  const pending = session.check(localControl);
  await assert.rejects(session.check(incomingControl), /already running/);
  session.dispose();
  await assert.rejects(pending, /closed/);
  worker.onmessage?.({ data: { kind: 'checked', matches: { local: true, incoming: true } } } as MessageEvent<ControlDiscoveryReply>);
  await assert.rejects(session.check(localControl), /closed/);
});

test('a failed worker reply is surfaced and no completed result is fabricated', async () => {
  const worker = new LoopbackWorker(), session = nativeSession(worker);
  await assert.rejects(session.check(localControl), /Not prepared/);
  await session.prepare(baseline, local, incoming);
  const damaged = localControl.slice(); damaged[8] = 255;
  await assert.rejects(session.check(damaged), /header marker/);
  session.dispose();
});

test('history search reuses one worker, reads each snapshot once and disposes on success or cancellation', async () => {
  const oldWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const workers: LoopbackWorker[] = [];
  class CapturedWorker extends LoopbackWorker { constructor() { super(); workers.push(this); } }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: CapturedWorker });
  const saves = new Map([['base', baseline], ['local', local], ['incoming', incoming], ['local-control', localControl], ['incoming-control', incomingControl]]);
  const revisions = [...saves].map(([revisionId, bytes], ordinal) => ({ revisionId, byteLength: bytes.length, contentHash: ordinal.toString(16).padStart(64, '0') }));
  const selection = { baseline: 'base', local: 'local', incoming: 'incoming' };
  const reads: string[] = [];
  const read = async (revisionId: string) => { reads.push(revisionId); return saves.get(revisionId)!.slice(); };
  try {
    const result = await discoverHistoryControls(revisions, selection, read, new AbortController().signal);
    assert.deepEqual(result, { status: 'complete', local: ['local-control'], incoming: ['incoming-control'], checked: 2 });
    assert.deepEqual(reads, ['base', 'local', 'incoming', 'local-control', 'incoming-control']);
    assert.deepEqual(workers[0]!.requests, ['prepare', 'check', 'check']);
    assert.equal(workers[0]!.terminated, true);
    const cancellation = new AbortController();
    await assert.rejects(discoverHistoryControls(revisions, selection, async revisionId => {
      const bytes = await read(revisionId);
      if (revisionId === 'local-control') cancellation.abort(new Error('Cancelled test search'));
      return bytes;
    }, cancellation.signal), /Cancelled test search/);
    assert.equal(workers[1]!.terminated, true);
    assert.deepEqual(workers[1]!.requests, ['prepare']);
  } finally {
    if (oldWorker) Object.defineProperty(globalThis, 'Worker', oldWorker);
    else Reflect.deleteProperty(globalThis, 'Worker');
  }
});
