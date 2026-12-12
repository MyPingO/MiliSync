export interface RevisionSummary {
  revisionId: string;
  contentHash: string;
  createdAt: string;
  label: string;
  kind: 'baseline' | 'checkpoint' | 'automatic' | 'incoming' | 'merge';
  byteLength: number;
  baseRevisionId?: string;
  baseContentHash?: string;
  controlRevisionId?: string;
  controlContentHash?: string;
}

export interface ProjectSummary {
  projectId: string;
  name: string;
  sourcePath: string;
  createdAt: string;
  updatedAt: string;
  monitoring: boolean;
  revisions: RevisionSummary[];
  sourceStatus?: string;
}

export interface WorkspaceState {
  projects: ProjectSummary[];
  archivedProjects: ProjectSummary[];
  storagePath: string;
}

export interface DesktopBridge {
  readonly mode: 'desktop' | 'preview';
  getWorkspace(): Promise<WorkspaceState>;
  createProject(): Promise<ProjectSummary | null>;
  archiveProject(projectId: string): Promise<void>;
  restoreProject(projectId: string): Promise<ProjectSummary>;
  captureRevision(projectId: string, label: string): Promise<ProjectSummary>;
  importRevision(projectId: string): Promise<ProjectSummary | null>;
  readRevision(projectId: string, revisionId: string): Promise<Uint8Array>;
  exportRevision(projectId: string, revisionId: string): Promise<string | null>;
  exportMerge(projectId: string, bytes: Uint8Array, label: string): Promise<string | null>;
  exportChangePackage(projectId: string, baseRevisionId: string, revisionId: string, label: string, controlRevisionId?: string): Promise<string | null>;
  setMonitoring(projectId: string, monitoring: boolean): Promise<ProjectSummary>;
  subscribe(listener: () => void): Promise<() => void>;
}
