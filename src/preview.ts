import type { DesktopBridge, ProjectSummary, RevisionSummary } from './contracts.ts';
import { readContainer } from './core/binary/container.ts';
import { maximumChangePackageBytes, readSharedChangePackage, writeChangePackage, writeIndependentChangePackage } from './core/change-package.ts';
import { bytesEqual } from './core/vendor/binary/wire.ts';

const maximumFileSize = 64 * 1024 * 1024;

async function selectFile(acceptedExtensions = '.gil'): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = acceptedExtensions;
    input.setAttribute('aria-label', 'Select a project file');
    input.style.display = 'none';
    document.body.append(input);
    const finish = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    input.click();
  });
}

async function readFile(file: File): Promise<Uint8Array> {
  if (!file.name.toLowerCase().endsWith('.gil')) throw new Error('Choose a Miliastra .gil save.');
  if (file.size > maximumFileSize) throw new Error('GIL files must be 64 MiB or smaller.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (readContainer(bytes).kind !== 'gil') throw new Error('Choose a GIL project, rather than a GIA asset.');
  return bytes;
}

async function contentHash(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
}

function downloadFile(bytes: Uint8Array, filename: string): string {
  const downloadUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }));
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000);
  return `Download requested: ${filename}`;
}

export function createPreviewBridge(): DesktopBridge {
  const projects = new Map<string, ProjectSummary>();
  const archivedProjectIds = new Set<string>();
  const revisions = new Map<string, Uint8Array>();
  const listeners = new Set<() => void>();

  function getProject(projectId: string): ProjectSummary {
    const project = projects.get(projectId);
    if (!project) throw new Error('This preview project is no longer available. Open the GIL save again.');
    if (archivedProjectIds.has(projectId)) throw new Error('Restore this archived project before using its versions.');
    return project;
  }

  function readRevisionBytes(projectId: string, revisionId: string): Uint8Array {
    const project = getProject(projectId);
    if (!project.revisions.some(revision => revision.revisionId === revisionId)) throw new Error('This revision does not belong to this project.');
    const bytes = revisions.get(`${projectId}/${revisionId}`);
    if (!bytes) throw new Error('The revision is no longer available.');
    return new Uint8Array(bytes);
  }

  async function addRevision(project: ProjectSummary, bytes: Uint8Array, label: string, kind: RevisionSummary['kind'], startingVersion?: RevisionSummary): Promise<void> {
    const hash = await contentHash(bytes);
    if ((kind === 'checkpoint' || kind === 'automatic') && [...project.revisions].reverse().find(revision => revision.kind !== 'incoming' && revision.kind !== 'merge')?.contentHash === hash) return;
    const revisionId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    revisions.set(`${project.projectId}/${revisionId}`, new Uint8Array(bytes));
    project.revisions.push({ revisionId, contentHash: hash, createdAt, label: label.trim() || 'Saved version', kind, byteLength: bytes.length,
      ...(startingVersion ? { baseRevisionId: startingVersion.revisionId, baseContentHash: startingVersion.contentHash } : {}),
    });
    project.updatedAt = createdAt;
    for (const listener of listeners) listener();
  }

  return {
    mode: 'preview',
    getWorkspace: async () => ({
      projects: structuredClone([...projects.values()].filter(project => !archivedProjectIds.has(project.projectId))),
      archivedProjects: structuredClone([...projects.values()].filter(project => archivedProjectIds.has(project.projectId))),
      storagePath: 'Browser preview · temporary session only',
    }),
    archiveProject: async projectId => {
      const project = getProject(projectId);
      project.monitoring = false;
      archivedProjectIds.add(projectId);
      for (const listener of listeners) listener();
    },
    restoreProject: async projectId => {
      const project = projects.get(projectId);
      if (!project) throw new Error('This preview project is no longer available.');
      archivedProjectIds.delete(projectId);
      for (const listener of listeners) listener();
      return structuredClone(project);
    },
    createProject: async () => {
      const file = await selectFile();
      if (!file) return null;
      const bytes = await readFile(file);
      const timestamp = new Date().toISOString();
      const project: ProjectSummary = {
        projectId: crypto.randomUUID(),
        name: file.name.replace(/\.gil$/i, ''),
        sourcePath: file.name,
        createdAt: timestamp,
        updatedAt: timestamp,
        monitoring: false,
        revisions: [],
      };
      projects.set(project.projectId, project);
      await addRevision(project, bytes, 'Starting version', 'baseline');
      return structuredClone(project);
    },
    captureRevision: async (projectId, label) => {
      const project = getProject(projectId);
      const file = await selectFile();
      if (!file) return structuredClone(project);
      if (file.name !== project.sourcePath) throw new Error(`Choose the updated ${project.sourcePath} file. Use Import copy for a teammate's file.`);
      await addRevision(project, await readFile(file), label, 'checkpoint');
      return structuredClone(project);
    },
    importRevision: async projectId => {
      const project = getProject(projectId);
      const file = await selectFile('.gil,.milisync');
      if (!file) return null;
      if (file.name.toLowerCase().endsWith('.milisync')) {
        if (file.size > maximumChangePackageBytes) throw new Error('This sharing file is too large. Each included GIL must be 64 MiB or smaller.');
        const shared = readSharedChangePackage(new Uint8Array(await file.arrayBuffer()));
        const startingVersion = project.revisions.find(revision => revision.contentHash === shared.manifest.base.contentHash && revision.byteLength === shared.baseBytes.length);
        if (!startingVersion) throw new Error('The starting version in this sharing file is missing from this project. Open the shared starting GIL as a project, or ask your teammate to use a version already in your history.');
        const storedBase = readRevisionBytes(projectId, startingVersion.revisionId);
        if (await contentHash(storedBase) !== shared.manifest.base.contentHash || !bytesEqual(storedBase, shared.baseBytes)) throw new Error('The saved starting version failed its integrity check.');
        if ('controlBytes' in shared) {
          const createdAt = new Date().toISOString();
          const control: RevisionSummary = {
            revisionId: crypto.randomUUID(), contentHash: shared.manifest.control.contentHash, byteLength: shared.controlBytes.length,
            label: 'Untouched import (shared package)', kind: 'incoming', createdAt,
          };
          const edited: RevisionSummary = {
            revisionId: crypto.randomUUID(), contentHash: shared.manifest.revision.contentHash, byteLength: shared.revisionBytes.length,
            label: shared.manifest.label.trim(), kind: 'incoming', createdAt,
            baseRevisionId: startingVersion.revisionId, baseContentHash: startingVersion.contentHash,
            controlRevisionId: control.revisionId, controlContentHash: control.contentHash,
          };
          const controlBytes = new Uint8Array(shared.controlBytes);
          const editedBytes = new Uint8Array(shared.revisionBytes);
          revisions.set(`${projectId}/${control.revisionId}`, controlBytes);
          revisions.set(`${projectId}/${edited.revisionId}`, editedBytes);
          project.revisions.push(control, edited);
          project.updatedAt = createdAt;
          for (const listener of listeners) listener();
        } else {
          await addRevision(project, shared.revisionBytes, shared.manifest.label, 'incoming', startingVersion);
        }
      } else {
        await addRevision(project, await readFile(file), file.name, 'incoming');
      }
      return structuredClone(project);
    },
    readRevision: async (projectId, revisionId) => readRevisionBytes(projectId, revisionId),
    exportRevision: async (projectId, revisionId) => {
      const project = getProject(projectId);
      return downloadFile(readRevisionBytes(projectId, revisionId), `${project.name}-copy-${revisionId.slice(0, 8)}.gil`);
    },
    exportChangePackage: async (projectId, baseRevisionId, revisionId, label, controlRevisionId) => {
      const project = getProject(projectId);
      const options = { projectName: project.name, label, createdAt: new Date().toISOString(),
        baseBytes: readRevisionBytes(projectId, baseRevisionId), revisionBytes: readRevisionBytes(projectId, revisionId),
      };
      const bytes = controlRevisionId
        ? writeIndependentChangePackage({ ...options, controlBytes: readRevisionBytes(projectId, controlRevisionId) })
        : writeChangePackage(options);
      return downloadFile(bytes, `${project.name}-changes.milisync`);
    },
    exportMerge: async (projectId, bytes, label) => {
      const project = getProject(projectId);
      if (bytes.length > maximumFileSize || readContainer(bytes).kind !== 'gil') throw new Error('The merged file is not a supported GIL save.');
      const result = downloadFile(bytes, `${project.name}-merged.gil`);
      await addRevision(project, bytes, label, 'merge');
      return result;
    },
    setMonitoring: async () => { throw new Error('Automatic save detection is available in the desktop app.'); },
    subscribe: async listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
