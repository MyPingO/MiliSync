import { useEffect, useRef, useState } from 'react';
import type { ProjectSummary } from '../contracts';
import { Icon } from './Icons';
import { formatBytes, formatTimestamp } from './format';

interface ShareDialogProps {
  project: ProjectSummary;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onExport: (baseRevisionId: string, revisionId: string, label: string) => Promise<boolean>;
}

export function ShareDialog({ project, busy, error, onClose, onExport }: ShareDialogProps) {
  const revisions = [...project.revisions].reverse();
  const [baseRevisionId, setBaseRevisionId] = useState(project.revisions.find(revision => revision.kind === 'baseline')?.revisionId ?? '');
  const [revisionId, setRevisionId] = useState(revisions.find(revision => revision.kind !== 'incoming')?.revisionId ?? '');
  const [label, setLabel] = useState('My changes');
  const dialog = useRef<HTMLDialogElement>(null);
  const startingVersion = project.revisions.find(revision => revision.revisionId === baseRevisionId);
  const selectedVersion = project.revisions.find(revision => revision.revisionId === revisionId);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit() {
    if (busy || !startingVersion || !selectedVersion) return;
    const exported = await onExport(baseRevisionId, revisionId, label.trim() || 'Shared changes');
    if (exported) onClose();
  }

  return <dialog ref={dialog} className="share-dialog" aria-labelledby="share-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="share-dialog-heading"><div className="title-with-icon"><Icon name="share" /><h2 id="share-dialog-title">Share your changes</h2></div><button className="icon-button" aria-label="Close share dialog" disabled={busy} onClick={onClose}><Icon name="close" /></button></div>
    <p className="share-intro">Send one file containing your changes and the version you started from. MiliSync can match that starting version when your teammate imports it.</p>
    {error && <div className="notice notice-error" role="alert"><Icon name="warning" /><span>{error}</span></div>}
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="share-field"><label htmlFor="share-starting-version">Starting version</label><select id="share-starting-version" aria-describedby="share-starting-version-help" value={baseRevisionId} onChange={event => setBaseRevisionId(event.target.value)} disabled={busy} required>{revisions.map(revision => <option value={revision.revisionId} key={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 8)}</option>)}</select><small id="share-starting-version-help">Choose the version your teammate also has in their project history.</small></div>
      <label className="share-field"><span>Version to share</span><select value={revisionId} onChange={event => setRevisionId(event.target.value)} disabled={busy} required>{revisions.map(revision => <option value={revision.revisionId} key={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 8)}</option>)}</select></label>
      <label className="share-field"><span>Name these changes</span><input value={label} onChange={event => setLabel(event.target.value)} maxLength={160} placeholder="What did you work on?" disabled={busy} /></label>
      <div className="share-summary"><Icon name="file" size={18} /><div><strong>One .milisync file</strong><span>{formatBytes((startingVersion?.byteLength ?? 0) + (selectedVersion?.byteLength ?? 0))} of save data · both complete versions included</span></div></div>
      {startingVersion?.contentHash === selectedVersion?.contentHash && <p className="help-text">These versions match. The file will contain the starting save without additional changes.</p>}
      <p className="help-text share-help">Send the exported file through your usual chat or file-sharing app. It contains complete GIL saves, including their project content.</p>
      <div className="share-dialog-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={busy || !startingVersion || !selectedVersion}><Icon name="download" size={16} />{busy ? 'Exporting…' : 'Export sharing file'}</button></div>
    </form>
  </dialog>;
}
