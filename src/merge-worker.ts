import { planDesktopMerge, resolveDesktopMerge } from './core/unified-standalone.ts';
import { planProjectMerge, resolveProjectMerge } from './core/project-merge.ts';
import type { ProjectMergePlan } from './core/project-merge.ts';
import type { MergeMode, MergeWorkerRequest } from './merge-session.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from './core/controlled-project-merge.ts';

let activePlan: ProjectMergePlan | null = null;
let activeMode: MergeMode = 'scene';

self.addEventListener('message', (event: MessageEvent<MergeWorkerRequest>) => {
  try {
    const request = event.data;
    if (request.kind === 'analyze') {
      activePlan = null;
      activeMode = request.mode;
      activePlan = request.mode === 'controlled' ? planControlledProjectMerge(request.inputs)
        : request.mode === 'project' ? planProjectMerge(request.base, request.local, request.incoming)
        : planDesktopMerge(request.base, request.local, request.incoming);
      self.postMessage({ kind: 'analyzed', plan: activePlan });
    } else {
      if (!activePlan) throw new Error('Compare the three versions before exporting.');
      const result = activeMode === 'scene' ? resolveDesktopMerge(activePlan, request.resolutions)
        : activeMode === 'controlled' ? resolveControlledProjectMerge(activePlan, request.resolutions)
        : resolveProjectMerge(activePlan, request.resolutions);
      const ownedBytes = Uint8Array.from(result);
      self.postMessage({ kind: 'exported', bytes: ownedBytes }, { transfer: [ownedBytes.buffer] });
    }
  } catch (error) {
    self.postMessage({ kind: 'failed', message: error instanceof Error ? error.message : 'The merge could not be completed.' });
  }
});
