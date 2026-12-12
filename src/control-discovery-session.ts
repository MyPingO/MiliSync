import { findSavedControlSnapshots } from './core/control-discovery.ts';
import type { ControlCandidateMatch, ControlSearchResult, ControlSearchRevision, ControlSearchSelection } from './core/control-discovery.ts';

export type ControlDiscoveryRequest = { kind: 'prepare'; baseline: Uint8Array; local: Uint8Array; incoming: Uint8Array }
  | { kind: 'check'; candidate: Uint8Array };
export type ControlDiscoveryReply = { kind: 'ready' } | { kind: 'checked'; matches: ControlCandidateMatch }
  | { kind: 'failed'; message: string };

interface PendingReply {
  expected: 'ready' | 'checked';
  resolve: (reply: ControlDiscoveryReply) => void;
  reject: (error: Error) => void;
}

export class ControlDiscoverySession {
  private pending: PendingReply | null = null;
  private closed = false;
  private readonly worker: Worker;

  constructor(worker = new Worker(new URL('./control-discovery-worker.ts', import.meta.url), { type: 'module' })) {
    this.worker = worker;
    this.worker.onmessage = (event: MessageEvent<ControlDiscoveryReply>) => {
      const pending = this.pending;
      this.pending = null;
      if (!pending) return;
      if (event.data.kind === 'failed') pending.reject(new Error(event.data.message));
      else if (event.data.kind !== pending.expected) pending.reject(new Error('The saved-control search returned an unexpected result.'));
      else pending.resolve(event.data);
    };
    this.worker.onerror = () => this.dispose('The saved-control search stopped. Try again or select the controls manually.');
    this.worker.onmessageerror = () => this.dispose('The saved-control search result could not be read.');
  }

  private request(request: ControlDiscoveryRequest, expected: PendingReply['expected'], transfers: Transferable[]): Promise<ControlDiscoveryReply> {
    if (this.closed) return Promise.reject(new Error('The saved-control search was closed.'));
    if (this.pending) return Promise.reject(new Error('A saved-control check is already running.'));
    return new Promise((resolve, reject) => {
      this.pending = { expected, resolve, reject };
      try { this.worker.postMessage(request, transfers); }
      catch (error) { this.pending = null; reject(error); }
    });
  }

  async prepare(baseline: Uint8Array, local: Uint8Array, incoming: Uint8Array): Promise<void> {
    const owned = { baseline: Uint8Array.from(baseline), local: Uint8Array.from(local), incoming: Uint8Array.from(incoming) };
    await this.request({ kind: 'prepare', ...owned }, 'ready', [owned.baseline.buffer, owned.local.buffer, owned.incoming.buffer]);
  }

  async check(candidate: Uint8Array): Promise<ControlCandidateMatch> {
    const owned = Uint8Array.from(candidate);
    const reply = await this.request({ kind: 'check', candidate: owned }, 'checked', [owned.buffer]);
    if (reply.kind !== 'checked') throw new Error('The saved-control check did not complete.');
    return reply.matches;
  }

  dispose(message = 'The saved-control search was closed.'): void {
    if (this.closed) return;
    this.closed = true;
    const pending = this.pending;
    this.pending = null;
    this.worker.terminate();
    pending?.reject(new Error(message));
  }
}

/** Keep native comparisons in a worker and read each candidate separately from immutable history. */
export async function discoverHistoryControls(
  revisions: readonly ControlSearchRevision[], selection: ControlSearchSelection,
  readRevision: (revisionId: string) => Promise<Uint8Array>, signal: AbortSignal,
): Promise<ControlSearchResult> {
  signal.throwIfAborted();
  const session = new ControlDiscoverySession();
  const cancel = () => session.dispose('The saved-control search was cancelled.');
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const selectedIds = [selection.baseline, selection.local, selection.incoming];
    const selected = selectedIds.map(identity => revisions.find(revision => revision.revisionId === identity));
    if (selected.some(revision => !revision)) throw new Error('Choose the shared version and both edited copies before finding controls.');
    if (selected.some(revision => !Number.isSafeInteger(revision!.byteLength) || revision!.byteLength < 24 || revision!.byteLength > 64 * 1024 * 1024)
      || selected.reduce((total, revision) => total + revision!.byteLength, 0) > 128 * 1024 * 1024) {
      throw new Error('The selected versions exceed the saved-control search size limit.');
    }
    const [baseline, local, incoming] = await Promise.all(selectedIds.map(async (identity, ordinal) => {
      signal.throwIfAborted();
      const bytes = await readRevision(identity);
      signal.throwIfAborted();
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== selected[ordinal]!.byteLength) {
        throw new Error('A selected saved version could not be read completely. Refresh History before searching.');
      }
      return bytes;
    }));
    await session.prepare(baseline!, local!, incoming!);
    signal.throwIfAborted();
    return await findSavedControlSnapshots(revisions, selection, async identity => {
      signal.throwIfAborted();
      const bytes = await readRevision(identity);
      signal.throwIfAborted();
      return bytes;
    }, async candidate => {
      signal.throwIfAborted();
      const matches = await session.check(candidate);
      signal.throwIfAborted();
      return matches;
    });
  } finally {
    signal.removeEventListener('abort', cancel);
    session.dispose();
  }
}
