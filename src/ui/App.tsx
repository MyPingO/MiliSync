import { useCallback, useEffect, useRef, useState } from 'react';
import type { DesktopBridge, RevisionSummary, WorkspaceState } from '../contracts';
import { BrandMark, Icon } from './Icons';
import { errorMessage, formatBytes, formatTimestamp } from './format';
import { MergeView } from './MergeView';
import { ShareDialog } from './ShareDialog';
import { RemoveProjectDialog } from './RemoveProjectDialog';
import { UpdateControl } from './UpdateControl';
import { ProjectContents } from './ProjectContents';
import { version as applicationVersion } from '../../package.json';
import './styles.css';

type Tab = 'overview' | 'merge' | 'history';
type Notice = { kind: 'success' | 'error' | 'info'; message: string };

export default function App({ bridge }: { bridge: DesktopBridge }) {
  const [workspace, setWorkspace] = useState<WorkspaceState>({ projects: [], archivedProjects: [], storagePath: '' });
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [checkpointLabel, setCheckpointLabel] = useState('');
  const [preferredIncomingId, setPreferredIncomingId] = useState<string | null>(null);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const mounted = useRef(true);
  const refreshSequence = useRef(0);

  const refreshWorkspace = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    const nextWorkspace = await bridge.getWorkspace();
    if (!mounted.current || sequence !== refreshSequence.current) return;
    setWorkspace(nextWorkspace);
    setSelectedProjectId(current => nextWorkspace.projects.some(project => project.projectId === current)
      ? current : nextWorkspace.projects[0]?.projectId ?? null);
  }, [bridge]);

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void refreshWorkspace().catch(error => {
      if (!disposed) setNotice({ kind: 'error', message: errorMessage(error) });
    }).finally(() => { if (!disposed) setLoading(false); });
    void bridge.subscribe(() => {
      if (disposed) return;
      void refreshWorkspace().catch(error => {
        if (!disposed) setNotice({ kind: 'error', message: errorMessage(error) });
      });
    }).then(dispose => {
      if (disposed) dispose();
      else unsubscribe = dispose;
    }).catch(error => { if (!disposed) setNotice({ kind: 'error', message: errorMessage(error) }); });
    return () => {
      disposed = true;
      mounted.current = false;
      refreshSequence.current += 1;
      unsubscribe?.();
    };
  }, [bridge, refreshWorkspace]);

  const selectedProject = workspace.projects.find(project => project.projectId === selectedProjectId);
  const revisions = selectedProject ? [...selectedProject.revisions].sort((first, second) => second.createdAt.localeCompare(first.createdAt)) : [];

  async function runAction(actionName: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(actionName);
    setNotice(null);
    try { await action(); }
    catch (error) { setNotice({ kind: 'error', message: errorMessage(error) }); }
    finally { if (mounted.current) setBusy(null); }
  }

  function selectProject(projectId: string) {
    setSelectedProjectId(projectId);
    setActiveTab('overview');
    setCheckpointLabel('');
    setPreferredIncomingId(null);
    setShareDialogOpen(false);
    setShareError(null);
    setRemoveDialogOpen(false);
    setRemoveError(null);
    setNotice(null);
  }

  function openProject() {
    void runAction('open', async () => {
      const project = await bridge.createProject();
      if (!project) return;
      await refreshWorkspace();
      selectProject(project.projectId);
      setNotice({ kind: 'success', message: bridge.mode === 'preview'
        ? `${project.name} was added to this preview. Its history lasts only for this tab.`
        : `${project.name} is ready. Its saved versions are available in History.` });
    });
  }

  async function removeProject() {
    if (!selectedProject || busy) return;
    const project = selectedProject;
    setBusy('remove-project');
    setRemoveError(null);
    setNotice(null);
    try {
      await bridge.archiveProject(project.projectId);
      setRemoveDialogOpen(false);
      setActiveTab('overview');
      setPreferredIncomingId(null);
      setCheckpointLabel('');
      await refreshWorkspace();
      setNotice({ kind: 'success', message: `${project.name} was removed from the workspace. Its source and history are preserved; restore it from Archived projects.` });
    } catch (error) {
      setRemoveError(errorMessage(error));
      setNotice({ kind: 'error', message: errorMessage(error) });
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  function restoreProject(projectId: string) {
    void runAction('restore-project', async () => {
      const project = await bridge.restoreProject(projectId);
      await refreshWorkspace();
      selectProject(project.projectId);
      setNotice({ kind: 'success', message: `${project.name} was restored with its saved versions. Automatic capture remains paused.` });
    });
  }

  function captureCheckpoint() {
    if (!selectedProject) return;
    void runAction('checkpoint', async () => {
      const previousCount = selectedProject.revisions.length;
      const updated = await bridge.captureRevision(selectedProject.projectId, checkpointLabel.trim() || 'Manual checkpoint');
      await refreshWorkspace();
      setCheckpointLabel('');
      setNotice({ kind: 'success', message: updated.revisions.length > previousCount
        ? bridge.mode === 'preview' ? 'Checkpoint added to this tab. Export a copy to keep it after reload.' : 'Checkpoint saved. You can export this version whenever you need it.'
        : bridge.mode === 'preview' ? 'No new version was added to this preview.' : 'Already up to date. This file matches your latest saved version.' });
    });
  }

  function importCopy() {
    if (!selectedProject) return;
    void runAction('import', async () => {
      const updated = await bridge.importRevision(selectedProject.projectId);
      if (!updated) return;
      await refreshWorkspace();
      const incomingRevision = [...updated.revisions].reverse().find(revision => revision.kind === 'incoming');
      setPreferredIncomingId(incomingRevision?.revisionId ?? null);
      setActiveTab('merge');
      setNotice({ kind: 'success', message: incomingRevision?.controlRevisionId
        ? 'Teammate changes and untouched import added. Confirm both contributors’ untouched imports before comparing.'
        : incomingRevision?.baseRevisionId
        ? 'Teammate changes added. The starting version matched a saved version in this project.'
        : 'Teammate copy added. Choose the common version you both started from to compare your changes.' });
    });
  }

  function exportRevision(revision: RevisionSummary) {
    if (!selectedProject) return;
    void runAction(`export-${revision.revisionId}`, async () => {
      const savedPath = await bridge.exportRevision(selectedProject.projectId, revision.revisionId);
      if (savedPath) setNotice({ kind: 'success', message: `Copy exported: ${savedPath}` });
    });
  }

  function toggleMonitoring() {
    if (!selectedProject) return;
    void runAction('monitoring', async () => {
      await bridge.setMonitoring(selectedProject.projectId, !selectedProject.monitoring);
      await refreshWorkspace();
    });
  }

  async function exportChangePackage(baseRevisionId: string, revisionId: string, label: string, controlRevisionId?: string): Promise<boolean> {
    if (!selectedProject || busy) return false;
    setBusy('share');
    setShareError(null);
    setNotice(null);
    try {
      const savedPath = await bridge.exportChangePackage(selectedProject.projectId, baseRevisionId, revisionId, label, controlRevisionId);
      if (!savedPath) return false;
      setNotice({ kind: 'success', message: `Sharing file exported: ${savedPath}. Send it to your teammate so they can import it into their project.` });
      return true;
    } catch (error) {
      setShareError(errorMessage(error));
      return false;
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  return <div className="application-shell">
    <aside className="sidebar" aria-label="Workspace navigation">
      <div className="brand"><BrandMark /><span>MiliSync<span className="brand-dot">.</span></span></div>
      <div className="sidebar-section-title">YOUR WORKSPACE<span>{workspace.projects.length}</span></div>
      <button className="button add-project-button" onClick={openProject} disabled={Boolean(busy) || loading}><Icon name="add" />{busy === 'open' ? 'Opening…' : 'Add project'}</button>
      <nav className="project-list" aria-label="Projects">
        {workspace.projects.map(project => <button key={project.projectId} className={`project-navigation ${selectedProjectId === project.projectId ? 'selected' : ''}`} onClick={() => selectProject(project.projectId)} disabled={Boolean(busy)} aria-current={selectedProjectId === project.projectId ? 'page' : undefined}>
          <span className="project-icon"><Icon name="folder" size={17} /></span>
          <span className="project-navigation-text"><strong>{project.name}</strong><span>{project.revisions.length} {project.revisions.length === 1 ? 'version' : 'versions'}</span></span>
          {project.monitoring && <span className={`status-dot ${project.sourceStatus ? 'warning-dot' : ''}`} title={project.sourceStatus || 'Automatic capture is on'} />}
        </button>)}
        {!loading && workspace.projects.length === 0 && <p className="sidebar-empty">Your projects will appear here.</p>}
        {workspace.archivedProjects.length > 0 && <details className="archived-projects">
          <summary>Archived projects <span>{workspace.archivedProjects.length}</span></summary>
          {workspace.archivedProjects.map(project => <div className="archived-project" key={project.projectId}>
            <div className="project-navigation-text"><strong title={project.sourcePath}>{project.name}</strong><span>{project.revisions.length} saved {project.revisions.length === 1 ? 'version' : 'versions'}</span></div>
            <button className="text-button" disabled={Boolean(busy)} aria-label={`Restore ${project.name}`} onClick={() => restoreProject(project.projectId)}>Restore</button>
          </div>)}
        </details>}
      </nav>
      <div className="sidebar-bottom">
        <div className="local-label"><span className="status-dot" />{bridge.mode === 'preview' ? 'Temporary preview' : 'Local workspace'}</div>
        <p title={workspace.storagePath}>{bridge.mode === 'preview' ? 'Not saved after reload.' : 'Stored on this computer.'}</p>
        <span className="build-label">MiliSync · {applicationVersion}</span>
        {bridge.mode === 'desktop' && <UpdateControl disabled={Boolean(busy) || loading || shareDialogOpen || removeDialogOpen} />}
      </div>
    </aside>

    <main className="main-content">
      {bridge.mode === 'preview' && <div className="preview-banner"><Icon name="info" size={15} />Browser preview · history lasts only for this tab. Re-select your working file to save a checkpoint.</div>}
      <header className="workspace-header">
        <div className="breadcrumb"><Icon name="folder" size={15} /><span>Workspace</span>{selectedProject && <><Icon name="chevron" size={12} /><span className="current-breadcrumb">{selectedProject.name}</span></>}</div>
        <div className="header-badge"><Icon name="shield" size={14} />Local files</div>
      </header>

      <div className="content-scroll">
        {notice && <div className={`notice notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          <Icon name={notice.kind === 'error' ? 'warning' : notice.kind === 'success' ? 'check' : 'info'} size={18} /><span>{notice.message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><Icon name="close" size={15} /></button>
        </div>}

        {loading ? <div className="loading-state" role="status"><span className="loading-ring" />Opening your workspace…</div>
          : !selectedProject ? <EmptyWorkspace onOpen={openProject} busy={Boolean(busy)} preview={bridge.mode === 'preview'} />
            : <>
              <div className="project-heading">
                <div><div className="eyebrow">MILIASTRA WONDERLAND</div><h1>{selectedProject.name}</h1><p>Every change has a place. Every version has a way back.</p></div>
                <div className="project-actions"><button className="button button-secondary" onClick={() => { setShareError(null); setShareDialogOpen(true); }} disabled={Boolean(busy)}><Icon name="share" />Share changes</button><button className="button button-primary" onClick={importCopy} disabled={Boolean(busy)}><Icon name="upload" />{busy === 'import' ? 'Importing…' : 'Import teammate copy'}</button></div>
              </div>
              <div className="tabs" role="tablist" aria-label="Project sections">
                <button role="tab" aria-selected={activeTab === 'overview'} className={activeTab === 'overview' ? 'active' : ''} onClick={() => setActiveTab('overview')} disabled={Boolean(busy)}><Icon name="folder" size={16} />Overview</button>
                <button role="tab" aria-selected={activeTab === 'merge'} className={activeTab === 'merge' ? 'active' : ''} onClick={() => setActiveTab('merge')} disabled={Boolean(busy)}><Icon name="merge" size={17} />Merge copies</button>
                <button role="tab" aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'active' : ''} onClick={() => setActiveTab('history')} disabled={Boolean(busy)}><Icon name="history" size={17} />History<span className="tab-count">{revisions.length}</span></button>
              </div>

              {activeTab === 'overview' && <section className="tab-content" aria-label="Project overview">
                {selectedProject.sourceStatus && <div className="notice notice-error" role="alert"><Icon name="warning" /><span>{selectedProject.sourceStatus}</span></div>}
                <div className="overview-grid">
                  <section className="panel working-copy-panel">
                    <div className="panel-heading"><div className="title-with-icon"><Icon name="file" /><h2>Your working file</h2></div><span className="subtle-tag">.gil</span></div>
                    <div className="source-file-path" title={selectedProject.sourcePath}>{selectedProject.sourcePath}</div>
                    <p className="help-text">{bridge.mode === 'preview' ? 'Use Save to re-select your exported GIL file and capture an updated version. This preview keeps history only until reload.' : 'Export from Miliastra to this file. MiliSync keeps a version whenever the file is updated while this app is open.'}</p>
                    <div className="monitoring-row"><div><strong>{bridge.mode === 'preview' ? 'Automatic capture needs the desktop app' : selectedProject.monitoring ? 'Automatic capture is on' : 'Automatic capture is paused'}</strong><span>{bridge.mode === 'preview' ? 'Re-select your file when you save a checkpoint.' : selectedProject.monitoring ? 'Saved changes become recoverable versions.' : 'You can still create a checkpoint manually.'}</span></div><button type="button" className={`switch ${selectedProject.monitoring ? 'on' : ''}`} role="switch" aria-checked={selectedProject.monitoring} aria-label="Automatic capture" onClick={toggleMonitoring} disabled={Boolean(busy) || bridge.mode === 'preview'}><span /></button></div>
                    <form className="checkpoint-form" onSubmit={event => { event.preventDefault(); captureCheckpoint(); }}><label htmlFor="checkpoint-label">Create a checkpoint</label><div className="input-action"><input id="checkpoint-label" value={checkpointLabel} onChange={event => setCheckpointLabel(event.target.value)} placeholder="Name this moment (optional)" maxLength={160} disabled={Boolean(busy)} /><button className="button button-secondary" type="submit" disabled={Boolean(busy)}><Icon name="add" size={16} />{busy === 'checkpoint' ? 'Saving…' : 'Save'}</button></div></form>
                  </section>
                  <section className="panel collaborate-panel"><span className="feature-icon"><Icon name="merge" size={24} /></span><h2>Bring your work together</h2><p>Start from the same version, work in your own copies, then compare what changed.</p><ol className="compact-steps"><li><span>1</span>Start from the same GIL file.</li><li><span>2</span>Edit, then use Share changes.</li><li><span>3</span>Import, review, and export a merge.</li></ol><button className="button button-quiet" onClick={() => setActiveTab('merge')}>Open merge workspace<Icon name="arrow" size={16} /></button></section>
                </div>
                <div className="section-heading"><div><h2>Recent versions</h2><p>Your source file and incoming copies stay separate.</p></div><button className="text-button" onClick={() => setActiveTab('history')}>View history<Icon name="arrow" size={15} /></button></div>
                <RevisionList revisions={revisions.slice(0, 4)} busy={busy} onExport={exportRevision} />
                <ProjectContents key={selectedProject.projectId} bridge={bridge} project={selectedProject} disabled={Boolean(busy)} />
                <div className="scope-note"><Icon name="info" size={16} /><p>Combine supported object and decoration transforms, standalone static additions, deletions, and ID collisions. Unsupported edits block export rather than being silently dropped.</p></div>
                <div className="project-management"><button className="text-button remove-project-button" disabled={Boolean(busy)} onClick={() => { setRemoveError(null); setRemoveDialogOpen(true); }}>Remove project</button><span>Remove from the workspace without deleting files.</span></div>
              </section>}

              {activeTab === 'history' && <section className="tab-content" aria-label="Version history"><div className="section-heading history-heading"><div><h2>A version to come back to</h2><p>Export any saved version as a separate GIL file, then import it into Miliastra.</p></div><span className="subtle-tag">{formatBytes(revisions.reduce((total, revision) => total + revision.byteLength, 0))} across versions</span></div><RevisionList revisions={revisions} busy={busy} onExport={exportRevision} /><p className="help-text history-footnote">{bridge.mode === 'preview' ? 'Preview history is temporary and disappears after reload. Export copies you want to keep.' : 'Versions stay on this computer. An exported copy leaves your working file untouched.'}</p></section>}

              {activeTab === 'merge' && <MergeView key={selectedProject.projectId} bridge={bridge} project={selectedProject} preferredIncomingId={preferredIncomingId} disabled={Boolean(busy)} onImport={importCopy} onWorkspaceChanged={refreshWorkspace} onBusyChange={active => setBusy(active ? 'merge' : null)} onNotice={setNotice} />}
            </>}
      </div>
    </main>
    {shareDialogOpen && selectedProject && <ShareDialog key={selectedProject.projectId} bridge={bridge} project={selectedProject} busy={busy === 'share'} error={shareError} onClose={() => setShareDialogOpen(false)} onExport={exportChangePackage} />}
    {removeDialogOpen && selectedProject && <RemoveProjectDialog key={selectedProject.projectId} project={selectedProject} busy={Boolean(busy)} error={removeError} onClose={() => setRemoveDialogOpen(false)} onRemove={removeProject} />}
  </div>;
}

function EmptyWorkspace({ onOpen, busy, preview }: { onOpen: () => void; busy: boolean; preview: boolean }) {
  return <section className="empty-workspace">
    <div className="empty-intro"><div className="eyebrow">A LITTLE LESS COORDINATION. A LOT MORE CREATING.</div><div className="welcome-brand"><BrandMark size={70} /></div><h1>Your next project,<br /><span>together.</span></h1><p>A home for your Miliastra saves. Keep versions, review your teammates’ changes, and combine your work with confidence.</p><button className="button button-primary button-large" onClick={onOpen} disabled={busy}><Icon name="folder" size={19} />{busy ? 'Opening…' : 'Open a GIL save'}<Icon name="arrow" size={18} /></button><span className="local-reassurance"><Icon name="shield" size={14} />{preview ? 'Browser preview only — history is temporary.' : 'Your files stay on this computer.'}</span></div>
    <div className="welcome-features"><div><span className="feature-number">01</span><h2>Keep your progress</h2><p>Capture changes as you export and return to earlier versions.</p></div><div><span className="feature-number">02</span><h2>See what changed</h2><p>Compare your copy with the work a teammate sends you.</p></div><div><span className="feature-number">03</span><h2>Merge with a review</h2><p>Combine supported edits and decide how to handle conflicts.</p></div></div>
    <div className="welcome-footnote"><Icon name="info" size={16} /><span>Start with an exported <strong>.gil</strong> file from the Miliastra editor.</span></div>
  </section>;
}

const revisionKindLabels: Record<RevisionSummary['kind'], string> = { baseline: 'Starting version', checkpoint: 'Checkpoint', automatic: 'Automatic', incoming: 'Teammate copy', merge: 'Merged export' };

function RevisionList({ revisions, busy, onExport }: { revisions: RevisionSummary[]; busy: string | null; onExport: (revision: RevisionSummary) => void }) {
  if (!revisions.length) return <div className="empty-list"><Icon name="history" size={24} /><p>No versions yet.</p></div>;
  return <div className="revision-list">{revisions.map(revision => <div className="revision-row" key={revision.revisionId}>
    <span className={`revision-symbol revision-${revision.kind}`}><Icon name={revision.kind === 'incoming' ? 'upload' : revision.kind === 'merge' ? 'merge' : revision.kind === 'baseline' ? 'folder' : 'clock'} size={17} /></span>
    <div className="revision-description"><div><strong>{revision.label}</strong><span className={`revision-kind kind-${revision.kind}`}>{revisionKindLabels[revision.kind]}</span></div><span>{formatTimestamp(revision.createdAt)}<span className="metadata-dot">·</span>{formatBytes(revision.byteLength)}<span className="metadata-dot">·</span><code title={revision.contentHash}>{revision.contentHash.slice(0, 8)}</code></span></div>
    <button className="button button-small button-quiet" onClick={() => onExport(revision)} disabled={Boolean(busy)} aria-label={`Export copy of ${revision.label}`}><Icon name="download" size={16} />{busy === `export-${revision.revisionId}` ? 'Exporting…' : 'Export copy'}</button>
  </div>)}</div>;
}
