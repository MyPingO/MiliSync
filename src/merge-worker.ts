import { planDesktopMerge, resolveDesktopMerge } from './core/unified-standalone.ts';
import { planProjectMerge, resolveProjectMerge } from './core/project-merge.ts';
import type { ProjectMergePlan } from './core/project-merge.ts';
import type { MergeWorkerRequest } from './merge-session.ts';

let activePlan: ProjectMergePlan | null = null;
let activeMode: 'scene' | 'project' = 'scene';

self.addEventListener('message', (event: MessageEvent<MergeWorkerRequest>) => {
  try {
    const request = event.data;
    if (request.kind === 'analyze') {
      activePlan = null;
      activeMode = request.mode;
      activePlan = activeMode === 'project'
        ? planProjectMerge(request.base, request.local, request.incoming)
        : planDesktopMerge(request.base, request.local, request.incoming);
      self.postMessage({ kind: 'analyzed', plan: activePlan });
    } else {
      if (!activePlan) throw new Error('Compare the three versions before exporting.');
      const result = activeMode === 'project' ? resolveProjectMerge(activePlan, request.resolutions)
        : resolveDesktopMerge(activePlan, request.resolutions);
      const ownedBytes = Uint8Array.from(result);
      self.postMessage({ kind: 'exported', bytes: ownedBytes }, { transfer: [ownedBytes.buffer] });
    }
  } catch (error) {
    self.postMessage({ kind: 'failed', message: error instanceof Error ? error.message : 'The merge could not be completed.' });
  }
});
