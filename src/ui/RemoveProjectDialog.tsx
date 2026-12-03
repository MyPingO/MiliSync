import { useEffect, useRef } from 'react';
import type { ProjectSummary } from '../contracts';
import { Icon } from './Icons';

interface RemoveProjectDialogProps {
  project: ProjectSummary;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onRemove: () => Promise<void>;
}

export function RemoveProjectDialog({ project, busy, error, onClose, onRemove }: RemoveProjectDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="share-dialog remove-project-dialog" aria-labelledby="remove-project-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="share-dialog-heading"><h2 id="remove-project-title">Remove project?</h2><button className="icon-button" aria-label="Close remove dialog" disabled={busy} onClick={onClose}><Icon name="close" /></button></div>
    <p className="share-intro"><strong>{project.name}</strong> will move to Archived projects. Automatic capture will stop. Your GIL file and all {project.revisions.length} saved {project.revisions.length === 1 ? 'version' : 'versions'} will be kept.</p>
    <div className="source-file-path" title={project.sourcePath}>{project.sourcePath}</div>
    <p className="help-text">Restore this project whenever you need its history. No source files or saved versions will be deleted.</p>
    {error && <div className="notice notice-error" role="alert"><Icon name="warning" /><span>{error}</span></div>}
    <div className="share-dialog-actions">
      <button className="button button-secondary" autoFocus disabled={busy} onClick={onClose}>Cancel</button>
      <button className="button button-primary" disabled={busy} onClick={() => void onRemove()}>{busy ? 'Removing…' : 'Remove project'}</button>
    </div>
  </dialog>;
}
