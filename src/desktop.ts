import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { DesktopBridge, ProjectSummary, WorkspaceState } from './contracts.ts';
import { decodeBytes, encodeBytes } from './encoding.ts';
import { createPreviewBridge } from './preview.ts';

export function createDesktopBridge(): DesktopBridge {
  if (!isTauri()) return createPreviewBridge();
  return {
    mode: 'desktop',
    getWorkspace: () => invoke<WorkspaceState>('get_workspace'),
    createProject: () => invoke<ProjectSummary | null>('create_project'),
    archiveProject: projectId => invoke<void>('archive_project', { projectId }),
    restoreProject: projectId => invoke<ProjectSummary>('restore_project', { projectId }),
    captureRevision: (projectId, label) => invoke<ProjectSummary>('capture_revision', { projectId, label }),
    importRevision: projectId => invoke<ProjectSummary | null>('import_revision', { projectId }),
    readRevision: async (projectId, revisionId) => decodeBytes(await invoke<string>('read_revision', { projectId, revisionId })),
    exportRevision: (projectId, revisionId) => invoke<string | null>('export_revision', { projectId, revisionId }),
    exportMerge: (projectId, bytes, label) => invoke<string | null>('export_merge', { projectId, bytesBase64: encodeBytes(bytes), label }),
    exportChangePackage: (projectId, baseRevisionId, revisionId, label, controlRevisionId) => invoke<string | null>('export_change_package', { projectId, baseRevisionId, revisionId, label, controlRevisionId: controlRevisionId ?? null }),
    setMonitoring: (projectId, monitoring) => invoke<ProjectSummary>('set_monitoring', { projectId, monitoring }),
    subscribe: listener => listen('workspace-changed', listener),
  };
}
