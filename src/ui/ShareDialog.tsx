import { useEffect, useRef, useState } from 'react';
import type { DesktopBridge, ProjectSummary } from '../contracts';
import { discoverHistoryControls } from '../control-discovery-session';
import { linkedContributorControlId } from '../core/linked-contributor-control';
import { maximumChangePackageSaveBytes } from '../core/change-package';
import { Icon } from './Icons';
import { errorMessage, formatBytes, formatTimestamp } from './format';

interface ShareDialogProps {
  bridge: DesktopBridge;
  project: ProjectSummary;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onExport: (baseRevisionId: string, revisionId: string, label: string, controlRevisionId?: string) => Promise<boolean>;
}

export function ShareDialog({ bridge, project, busy, error, onClose, onExport }: ShareDialogProps) {
  const revisions = [...project.revisions].reverse();
  const [baseRevisionId, setBaseRevisionId] = useState(project.revisions.find(revision => revision.kind === 'baseline')?.revisionId ?? '');
  const [revisionId, setRevisionId] = useState(revisions.find(revision => revision.kind !== 'incoming')?.revisionId ?? '');
  const initialControl = linkedContributorControlId(project.revisions, baseRevisionId, revisionId);
  const [includeControl, setIncludeControl] = useState(Boolean(initialControl));
  const [controlRevisionId, setControlRevisionId] = useState(initialControl);
  const [confirmedControl, setConfirmedControl] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const searchAbort = useRef<AbortController | null>(null);
  const [label, setLabel] = useState('My changes');
  const dialog = useRef<HTMLDialogElement>(null);
  const startingVersion = project.revisions.find(revision => revision.revisionId === baseRevisionId);
  const selectedVersion = project.revisions.find(revision => revision.revisionId === revisionId);
  const controlVersion = includeControl ? project.revisions.find(revision => revision.revisionId === controlRevisionId) : undefined;
  const totalBytes = (startingVersion?.byteLength ?? 0) + (selectedVersion?.byteLength ?? 0) + (controlVersion?.byteLength ?? 0);
  const distinctControl = Boolean(controlVersion && controlRevisionId !== baseRevisionId && controlRevisionId !== revisionId && baseRevisionId !== revisionId);
  const ready = Boolean(startingVersion && selectedVersion && (!includeControl || (distinctControl && confirmedControl && totalBytes <= maximumChangePackageSaveBytes)));
  const disabled = busy || searching;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { searchAbort.current?.abort(); element?.close(); };
  }, []);

  function changeVersions(nextBaseRevisionId: string, nextRevisionId: string) {
    setBaseRevisionId(nextBaseRevisionId);
    setRevisionId(nextRevisionId);
    const linkedControl = linkedContributorControlId(project.revisions, nextBaseRevisionId, nextRevisionId);
    setControlRevisionId(linkedControl);
    if (linkedControl) setIncludeControl(true);
    setConfirmedControl(false);
    setSearchStatus(null);
  }

  async function findControl() {
    if (disabled || !includeControl || !startingVersion || !selectedVersion || baseRevisionId === revisionId) return;
    setConfirmedControl(false);
    setSearchStatus(null);
    const linked = linkedContributorControlId(project.revisions, baseRevisionId, revisionId);
    if (linked) {
      setControlRevisionId(linked);
      setSearchStatus('The declared control from the sharing file is selected. Confirm it was the untouched import.');
      return;
    }
    const controller = new AbortController();
    searchAbort.current?.abort();
    searchAbort.current = controller;
    setSearching(true);
    try {
      const result = await discoverHistoryControls(project.revisions, {
        baseline: baseRevisionId, local: revisionId, incoming: revisionId,
      }, identity => bridge.readRevision(project.projectId, identity), controller.signal);
      if (controller.signal.aborted) return;
      if (result.status === 'limited') {
        setSearchStatus('History exceeds the automatic search limit. Choose your untouched export manually.');
        return;
      }
      const match = result.local.length === 1 ? result.local[0]! : '';
      setControlRevisionId(match);
      setSearchStatus(match ? 'One compatible saved control selected. Confirm it was the untouched import.'
        : result.local.length ? 'Multiple compatible controls found. Choose the actual untouched export.'
        : 'No compatible saved control found. Choose the actual untouched export manually.');
    } catch (searchError) {
      if (!controller.signal.aborted) setSearchStatus(errorMessage(searchError));
    } finally {
      if (searchAbort.current === controller) searchAbort.current = null;
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  async function submit() {
    if (disabled || !ready) return;
    const exported = await onExport(baseRevisionId, revisionId, label.trim() || 'Shared changes', includeControl ? controlRevisionId : undefined);
    if (exported) onClose();
  }

  return <dialog ref={dialog} className="share-dialog" aria-labelledby="share-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="share-dialog-heading"><div className="title-with-icon"><Icon name="share" /><h2 id="share-dialog-title">Share your changes</h2></div><button className="icon-button" aria-label="Close share dialog" disabled={busy} onClick={onClose}><Icon name="close" /></button></div>
    <p className="share-intro">Send one file containing your changes and the version you started from. MiliSync can match that starting version when your teammate imports it.</p>
    {error && <div className="notice notice-error" role="alert"><Icon name="warning" /><span>{error}</span></div>}
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="share-field"><label htmlFor="share-starting-version">Starting version</label><select id="share-starting-version" aria-describedby="share-starting-version-help" value={baseRevisionId} onChange={event => changeVersions(event.target.value, revisionId)} disabled={disabled} required>{revisions.map(revision => <option value={revision.revisionId} key={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 8)}</option>)}</select><small id="share-starting-version-help">Choose the version your teammate also has in their project history.</small></div>
      <label className="share-field"><span>Version to share</span><select value={revisionId} onChange={event => changeVersions(baseRevisionId, event.target.value)} disabled={disabled} required>{revisions.map(revision => <option value={revision.revisionId} key={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 8)}</option>)}</select></label>
      <label className="checkbox-label share-control-toggle"><input type="checkbox" checked={includeControl} disabled={disabled} onChange={event => { setIncludeControl(event.target.checked); setConfirmedControl(false); setSearchStatus(null); }} /><span>Include untouched import (independently imported project)</span></label>
      {includeControl && <div className="share-field share-control-options">
        <small>Choose the first export from the same imported Miliastra project, before making edits. Its complete GIL will travel with the edited version.</small>
        <label htmlFor="share-control-version">Untouched import</label><select id="share-control-version" value={controlRevisionId} onChange={event => { setControlRevisionId(event.target.value); setConfirmedControl(false); setSearchStatus(null); }} disabled={disabled} required><option value="">Choose the untouched export</option>{revisions.filter(revision => revision.revisionId !== baseRevisionId && revision.revisionId !== revisionId).map(revision => <option key={revision.revisionId} value={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 8)}</option>)}</select>
        <button type="button" className="button button-secondary" disabled={disabled || !startingVersion || !selectedVersion || baseRevisionId === revisionId} onClick={() => void findControl()}>{searching ? 'Finding control…' : 'Find saved control'}</button>
        {searchStatus && <small role="status">{searchStatus}</small>}
        <label className="checkbox-label"><input type="checkbox" checked={confirmedControl} disabled={disabled || !distinctControl} onChange={event => setConfirmedControl(event.target.checked)} /><span>This is the actual untouched import, exported before edits from the same project.</span></label>
        {totalBytes > maximumChangePackageSaveBytes && <p className="help-text" role="alert">The three GIL saves must total at most 64 MiB for independent imports.</p>}
      </div>}
      <label className="share-field"><span>Name these changes</span><input value={label} onChange={event => setLabel(event.target.value)} maxLength={160} placeholder="What did you work on?" disabled={disabled} /></label>
      <div className="share-summary"><Icon name="file" size={18} /><div><strong>One .milisync file</strong><span>{formatBytes(totalBytes)} of save data · {includeControl ? 'three complete saves included' : 'both complete versions included'}</span></div></div>
      {startingVersion?.contentHash === selectedVersion?.contentHash && <p className="help-text">These versions match. The file will contain the starting save without additional changes.</p>}
      <p className="help-text share-help">Send the exported file through your usual chat or file-sharing app. It contains complete GIL saves, including their project content.</p>
      <div className="share-dialog-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={disabled || !ready}><Icon name="download" size={16} />{busy ? 'Exporting…' : 'Export sharing file'}</button></div>
    </form>
  </dialog>;
}
