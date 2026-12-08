import { planDesktopMerge, resolveDesktopMerge } from './core/unified-standalone.ts';
import { planProjectMerge, resolveProjectMerge } from './core/project-merge.ts';
import type { ProjectMergePlan } from './core/project-merge.ts';
import type { MergeMode, MergeWorkerRequest, ProjectChangeReviewEntry } from './merge-session.ts';
import { planControlledProjectMerge, resolveControlledProjectMerge } from './core/controlled-project-merge.ts';
import { inspectProjectChanges } from './core/project-change-report.ts';

let activePlan: ProjectMergePlan | null = null;
let activeMode: MergeMode = 'scene';

function changedResourceReports(request: MergeWorkerRequest): ProjectChangeReviewEntry[] {
  if (request.kind !== 'analyze') return [];
  const pairs = request.mode === 'controlled' ? [
    { label: 'My copy', before: request.inputs.localControl, after: request.inputs.localEdited },
    { label: 'Teammate copy', before: request.inputs.incomingControl, after: request.inputs.incomingEdited },
  ] : [
    { label: 'My copy', before: request.base, after: request.local },
    { label: 'Teammate copy', before: request.base, after: request.incoming },
  ];
  const reports: ProjectChangeReviewEntry[] = [];
  for (const pair of pairs) {
    try { reports.push({ label: pair.label, report: inspectProjectChanges(pair.before, pair.after) }); }
    catch { /* The original blocker remains authoritative if bounded inspection cannot complete. */ }
  }
  return reports;
}

self.addEventListener('message', (event: MessageEvent<MergeWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.kind === 'analyze') {
      activePlan = null;
      activeMode = request.mode;
      activePlan = request.mode === 'controlled' ? planControlledProjectMerge(request.inputs)
        : request.mode === 'project' ? planProjectMerge(request.base, request.local, request.incoming)
        : planDesktopMerge(request.base, request.local, request.incoming);
      if (activePlan.status === 'blocked') activePlan.projectChangeReports = changedResourceReports(request);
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
    self.postMessage({ kind: 'failed', message: error instanceof Error ? error.message : 'The merge could not be completed.',
      reports: changedResourceReports(request) });
  }
});
