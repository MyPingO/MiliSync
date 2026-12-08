import type { ProjectMergePlan } from './core/project-merge.ts';
import type { MergeResolutions } from './core/types.ts';
import { validateControlledProjectInputs } from './core/controlled-project-inputs.ts';
import type { ControlledProjectInputs } from './core/controlled-project-inputs.ts';
import type { ProjectChangeReport } from './core/project-change-report.ts';

export interface ProjectChangeReviewEntry { label: string; report: ProjectChangeReport }

export class MergeAnalysisError extends Error {
  readonly reports: ProjectChangeReviewEntry[];
  constructor(message: string, reports: ProjectChangeReviewEntry[] = []) {
    super(message);
    this.name = 'MergeAnalysisError';
    this.reports = reports;
  }
}

export type MergeMode = 'scene' | 'project' | 'controlled';

export type MergeWorkerRequest = {
  kind: 'analyze'; mode: 'scene' | 'project'; base: Uint8Array; local: Uint8Array; incoming: Uint8Array;
} | { kind: 'analyze'; mode: 'controlled'; inputs: ControlledProjectInputs }
  | { kind: 'export'; resolutions: MergeResolutions };

type MergeWorkerReply = { kind: 'analyzed'; plan: ProjectMergePlan }
  | { kind: 'exported'; bytes: Uint8Array } | { kind: 'failed'; message: string; reports?: ProjectChangeReviewEntry[] };

interface PendingReply {
  kind: 'analyzed' | 'exported';
  resolve: (reply: MergeWorkerReply) => void;
  reject: (error: Error) => void;
}

export class MergeSession {
  private readonly worker: Worker;
  private pendingReply: PendingReply | null = null;
  private closed = false;

  constructor() {
    this.worker = new Worker(new URL('./merge-worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<MergeWorkerReply>) => {
      const pending = this.pendingReply;
      this.pendingReply = null;
      if (!pending) return;
      if (event.data.kind === 'failed') pending.reject(new MergeAnalysisError(event.data.message, event.data.reports));
      else if (event.data.kind !== pending.kind) pending.reject(new Error('The merge reply did not match the requested operation. Compare again.'));
      else pending.resolve(event.data);
    };
    this.worker.onerror = () => this.stopWithError('The merge worker stopped. Compare the versions again.');
    this.worker.onmessageerror = () => this.stopWithError('The merge result could not be read. Compare the versions again.');
  }

  private stopWithError(message: string): void {
    this.closed = true;
    this.worker.terminate();
    this.rejectPending(message);
  }

  private rejectPending(message: string): void {
    const pending = this.pendingReply;
    this.pendingReply = null;
    pending?.reject(new Error(message));
  }

  private request(request: MergeWorkerRequest, expectedKind: PendingReply['kind'], transfer: Transferable[] = []): Promise<MergeWorkerReply> {
    if (this.closed) return Promise.reject(new Error('This comparison has been closed. Compare the versions again.'));
    if (this.pendingReply) return Promise.reject(new Error('A merge operation is already running.'));
    return new Promise((resolve, reject) => {
      this.pendingReply = { kind: expectedKind, resolve, reject };
      try { this.worker.postMessage(request, transfer); }
      catch (error) {
        this.pendingReply = null;
        reject(error);
      }
    });
  }

  async analyze(mode: 'scene' | 'project', base: Uint8Array, local: Uint8Array, incoming: Uint8Array): Promise<ProjectMergePlan> {
    const owned = { base: Uint8Array.from(base), local: Uint8Array.from(local), incoming: Uint8Array.from(incoming) };
    const reply = await this.request({ kind: 'analyze', mode, ...owned }, 'analyzed', [owned.base.buffer, owned.local.buffer, owned.incoming.buffer]);
    if (reply.kind !== 'analyzed') throw new Error('The comparison did not return a merge plan.');
    return reply.plan;
  }

  async analyzeControlled(inputs: ControlledProjectInputs): Promise<ProjectMergePlan> {
    validateControlledProjectInputs(inputs);
    const owned: ControlledProjectInputs = {
      baseline: Uint8Array.from(inputs.baseline),
      localControl: Uint8Array.from(inputs.localControl),
      localEdited: Uint8Array.from(inputs.localEdited),
      incomingControl: Uint8Array.from(inputs.incomingControl),
      incomingEdited: Uint8Array.from(inputs.incomingEdited),
      confirmedUntouchedControls: true,
    };
    const reply = await this.request({ kind: 'analyze', mode: 'controlled', inputs: owned }, 'analyzed', [
      owned.baseline.buffer, owned.localControl.buffer, owned.localEdited.buffer,
      owned.incomingControl.buffer, owned.incomingEdited.buffer,
    ]);
    if (reply.kind !== 'analyzed') throw new Error('The comparison did not return a merge plan.');
    return reply.plan;
  }

  async export(resolutions: MergeResolutions): Promise<Uint8Array> {
    const reply = await this.request({ kind: 'export', resolutions }, 'exported');
    if (reply.kind !== 'exported') throw new Error('The export did not return a merged file.');
    return reply.bytes;
  }

  dispose(): void {
    this.closed = true;
    this.worker.terminate();
    this.rejectPending('This comparison was replaced.');
  }
}
