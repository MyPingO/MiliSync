import { useEffect, useRef, useState } from 'react';
import type { DesktopBridge, ProjectSummary, RevisionSummary } from '../contracts';
import { planMerge, resolveMerge } from '../core/index';
import type { GilChange, MergeConflict, MergePlan, MergeResolutions, MergeSource, Vector3 } from '../core/types';
import { Icon } from './Icons';
import { errorMessage, formatTimestamp } from './format';

interface MergeViewProps {
  bridge: DesktopBridge;
  project: ProjectSummary;
  preferredIncomingId: string | null;
  disabled: boolean;
  onImport: () => void;
  onWorkspaceChanged: () => Promise<void>;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: { kind: 'success' | 'error' | 'info'; message: string }) => void;
}

export function MergeView({ bridge, project, preferredIncomingId, disabled, onImport, onWorkspaceChanged, onBusyChange, onNotice }: MergeViewProps) {
  const sortedRevisions = [...project.revisions].sort((first, second) => first.createdAt.localeCompare(second.createdAt));
  const preferredIncomingRevision = sortedRevisions.find(revision => revision.revisionId === preferredIncomingId)
    ?? [...sortedRevisions].reverse().find(revision => revision.kind === 'incoming');
  const preferredBaseRevisionId = sortedRevisions.find(revision => revision.revisionId === preferredIncomingRevision?.baseRevisionId && revision.contentHash === preferredIncomingRevision.baseContentHash)?.revisionId;
  const [baseRevisionId, setBaseRevisionId] = useState(preferredBaseRevisionId ?? sortedRevisions.find(revision => revision.kind === 'baseline')?.revisionId ?? sortedRevisions[0]?.revisionId ?? '');
  const [localRevisionId, setLocalRevisionId] = useState([...sortedRevisions].reverse().find(revision => revision.kind === 'automatic' || revision.kind === 'checkpoint' || revision.kind === 'baseline')?.revisionId ?? '');
  const [incomingRevisionId, setIncomingRevisionId] = useState(preferredIncomingRevision?.revisionId ?? '');
  const [originConfirmed, setOriginConfirmed] = useState(false);
  const [plan, setPlan] = useState<MergePlan | null>(null);
  const [resolutions, setResolutions] = useState<MergeResolutions>({});
  const [operation, setOperation] = useState<'analyze' | 'export' | null>(null);
  const [mergeLabel, setMergeLabel] = useState('Merged changes');
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const analysisSequence = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; analysisSequence.current += 1; };
  }, []);

  useEffect(() => {
    if (preferredIncomingId) {
      setIncomingRevisionId(preferredIncomingId);
      if (preferredBaseRevisionId) setBaseRevisionId(preferredBaseRevisionId);
      setPlan(null);
      setResolutions({});
      setOriginConfirmed(false);
      setAnalysisError(null);
      analysisSequence.current += 1;
    }
  }, [preferredIncomingId, preferredBaseRevisionId]);

  const controlsDisabled = disabled || operation !== null;
  const incomingRevision = sortedRevisions.find(revision => revision.revisionId === incomingRevisionId);
  const matchedStartingVersion = Boolean(incomingRevision?.baseRevisionId === baseRevisionId
    && sortedRevisions.some(revision => revision.revisionId === baseRevisionId && revision.contentHash === incomingRevision?.baseContentHash));
  const startingVersionReady = matchedStartingVersion || originConfirmed;
  const remainingConflicts = plan?.conflicts.filter(conflict => !resolutions[conflict.id]).length ?? 0;
  const readyToExport = Boolean(plan && plan.blockers.length === 0 && remainingConflicts === 0);

  function changeRevision(role: MergeSource, revisionId: string) {
    analysisSequence.current += 1;
    if (role === 'base') setBaseRevisionId(revisionId);
    if (role === 'local') setLocalRevisionId(revisionId);
    if (role === 'incoming') {
      setIncomingRevisionId(revisionId);
      const incoming = sortedRevisions.find(revision => revision.revisionId === revisionId);
      const startingVersion = sortedRevisions.find(revision => revision.revisionId === incoming?.baseRevisionId && revision.contentHash === incoming.baseContentHash);
      if (startingVersion) setBaseRevisionId(startingVersion.revisionId);
    }
    setPlan(null);
    setResolutions({});
    setOriginConfirmed(false);
    setAnalysisError(null);
  }

  async function analyzeCopies() {
    if (!baseRevisionId || !localRevisionId || !incomingRevisionId || !startingVersionReady || controlsDisabled) return;
    const sequence = ++analysisSequence.current;
    setOperation('analyze');
    onBusyChange(true);
    setAnalysisError(null);
    setPlan(null);
    setResolutions({});
    try {
      const [baseBytes, localBytes, incomingBytes] = await Promise.all([
        bridge.readRevision(project.projectId, baseRevisionId),
        bridge.readRevision(project.projectId, localRevisionId),
        bridge.readRevision(project.projectId, incomingRevisionId),
      ]);
      const nextPlan = planMerge(baseBytes, localBytes, incomingBytes);
      if (mounted.current && sequence === analysisSequence.current) setPlan(nextPlan);
    } catch (error) {
      if (mounted.current && sequence === analysisSequence.current) setAnalysisError(errorMessage(error));
    } finally {
      if (mounted.current) setOperation(null);
      onBusyChange(false);
    }
  }

  async function exportMergedCopy() {
    if (!plan || !readyToExport || controlsDisabled) return;
    setOperation('export');
    onBusyChange(true);
    setAnalysisError(null);
    try {
      const mergedBytes = resolveMerge(plan, resolutions);
      const exportPath = await bridge.exportMerge(project.projectId, mergedBytes, mergeLabel.trim() || 'Merged changes');
      if (exportPath) {
        await onWorkspaceChanged();
        onNotice({ kind: 'success', message: `Merged copy exported: ${exportPath}. Import it into Miliastra to verify the result.` });
      }
    } catch (error) {
      if (mounted.current) setAnalysisError(errorMessage(error));
    } finally {
      if (mounted.current) setOperation(null);
      onBusyChange(false);
    }
  }

  return <section className="tab-content merge-workspace" aria-label="Merge workspace">
    <div className="section-heading merge-heading"><div><h2>Two copies. One next version.</h2><p>Compare both copies against the version you started from together.</p></div><span className="subtle-tag">Review before export</span></div>
    <div className="merge-source-grid">
      <RevisionSelector role="base" label="Shared starting version" description="The unchanged copy you both started from." revisions={sortedRevisions} selectedRevisionId={baseRevisionId} disabled={controlsDisabled} onChange={changeRevision} />
      <RevisionSelector role="local" label="My copy" description="The version containing your own changes." revisions={sortedRevisions} selectedRevisionId={localRevisionId} disabled={controlsDisabled} onChange={changeRevision} />
      <RevisionSelector role="incoming" label="Teammate copy" description="Their sharing file or GIL, added to this project." revisions={sortedRevisions} selectedRevisionId={incomingRevisionId} disabled={controlsDisabled} onChange={changeRevision} />
    </div>
    {!incomingRevisionId && <div className="missing-copy"><Icon name="upload" size={20} /><div><strong>Bring in your teammate’s work</strong><p>Import the .milisync sharing file or GIL copy they exported after making their changes.</p></div><button className="button button-secondary" onClick={onImport} disabled={controlsDisabled}>Import copy</button></div>}
    <div className="merge-prepare-row">{matchedStartingVersion
      ? <div className="matched-starting-version" role="status"><Icon name="check" size={17} /><span>Starting version matched from the sharing file.</span></div>
      : <label className="checkbox-label"><input type="checkbox" checked={originConfirmed} onChange={event => setOriginConfirmed(event.target.checked)} disabled={controlsDisabled || Boolean(plan)} /><span>Both copies started from the selected shared version.</span></label>}<button className="button button-primary" onClick={() => void analyzeCopies()} disabled={controlsDisabled || !startingVersionReady || !baseRevisionId || !localRevisionId || !incomingRevisionId}><Icon name="merge" size={17} />{operation === 'analyze' ? 'Comparing…' : plan ? 'Compare again' : 'Compare changes'}</button></div>

    {analysisError && <div className="notice notice-error" role="alert"><Icon name="warning" /><span>{analysisError}</span></div>}

    {!plan && !analysisError && <div className="merge-explainer"><div className="merge-explainer-symbol"><Icon name="merge" size={28} /></div><div><h3>Start with a shared version</h3><p>Independent position, rotation, and scale edits can be combined. If you change the same value, you choose which version to keep. Unsupported changes stop the export.</p><span>Your working file stays separate from the merged copy.</span></div></div>}

    {plan && <div className="merge-results">
      <div className={`merge-status ${plan.blockers.length ? 'status-blocked' : remainingConflicts ? 'status-review' : 'status-ready'}`} role="status"><span className="merge-status-symbol"><Icon name={plan.blockers.length ? 'warning' : readyToExport ? 'check' : 'merge'} size={22} /></span><div><strong>{plan.blockers.length ? 'This merge needs unsupported changes' : readyToExport ? 'Ready to export a merged copy' : 'A few decisions before we combine'}</strong><p>{plan.blockers.length ? 'Review the blocked changes below. All three source versions are still available in History.' : remainingConflicts ? `${remainingConflicts} ${remainingConflicts === 1 ? 'decision' : 'decisions'} to review · ${plan.changes.filter(change => change.source !== 'conflict').length} supported edits can be combined automatically.` : `${plan.changes.length} supported ${plan.changes.length === 1 ? 'edit' : 'edits'} reviewed. The result will be a new GIL file.`}</p></div><span className="merge-entity-count">{plan.base.entityCount} {plan.base.entityCount === 1 ? 'object' : 'objects'}</span></div>

      {plan.blockers.length > 0 && <section className="panel blockers-panel"><div className="panel-heading"><div className="title-with-icon"><Icon name="warning" /><h3>Changes this build cannot combine</h3></div><span className="count-badge">{plan.blockers.length}</span></div><ul>{plan.blockers.map(issue => <li key={issue.id}><strong>{issue.message}</strong>{issue.entityId && <span>Object {issue.entityId}</span>}</li>)}</ul><p className="help-text">Continue from an original copy or make these changes in Miliastra after exporting a supported merge. This result cannot be exported.</p></section>}

      <div className="branch-changes-grid"><ChangeList title="Changes in my copy" changes={plan.localChanges} tone="local" /><ChangeList title="Changes in teammate copy" changes={plan.incomingChanges} tone="incoming" /></div>

      {plan.conflicts.length > 0 && <section className="conflict-section"><div className="section-heading"><div><h2>Choose what to keep</h2><p>Each choice keeps one complete value or set of information.</p></div><span className="subtle-tag">{plan.conflicts.length - remainingConflicts} / {plan.conflicts.length} decided</span></div>{plan.conflicts.map(conflict => <ConflictCard key={conflict.id} conflict={conflict} selectedSource={resolutions[conflict.id]} disabled={controlsDisabled || plan.blockers.length > 0} onSelect={source => setResolutions(current => ({ ...current, [conflict.id]: source }))} />)}</section>}

      {plan.warnings.length > 0 && <details className="merge-limitations"><summary><Icon name="info" size={16} /><span>Merge limitations</span><Icon name="chevron" size={13} /></summary><div>{[...new Set(plan.warnings)].map(warning => <p key={warning}>{warning}</p>)}{plan.conflicts.filter(conflict => conflict.kind === 'metadata').map(conflict => <div className="metadata-details" key={conflict.id}><p>Changed save sections: {conflict.rootFields.join(', ')}. Sections 40 and 46 are selected together.</p><dl><dt>Shared version</dt><dd>{conflict.base}</dd><dt>My copy</dt><dd>{conflict.local}</dd><dt>Teammate copy</dt><dd>{conflict.incoming}</dd></dl></div>)}</div></details>}

      <div className="merge-export-panel"><div><h3>Export the next version</h3><p>Import the new GIL in Miliastra and check the result before continuing.</p></div><div className="merge-export-controls"><label className="visually-hidden" htmlFor="merge-label">Merged version name</label><input id="merge-label" value={mergeLabel} onChange={event => setMergeLabel(event.target.value)} maxLength={160} disabled={controlsDisabled || !readyToExport} /><button className="button button-primary" disabled={!readyToExport || controlsDisabled} onClick={() => void exportMergedCopy()}><Icon name="download" size={17} />{operation === 'export' ? 'Exporting…' : 'Export merged GIL'}</button></div></div>
    </div>}
  </section>;
}

function RevisionSelector({ role, label, description, revisions, selectedRevisionId, disabled, onChange }: { role: MergeSource; label: string; description: string; revisions: RevisionSummary[]; selectedRevisionId: string; disabled: boolean; onChange: (role: MergeSource, revisionId: string) => void }) {
  const selectedRevision = revisions.find(revision => revision.revisionId === selectedRevisionId);
  return <div className={`revision-selector source-${role}`}><label htmlFor={`revision-${role}`}><span className="source-indicator" />{label}</label><p>{description}</p><select id={`revision-${role}`} value={selectedRevisionId} onChange={event => onChange(role, event.target.value)} disabled={disabled}><option value="">Select a version…</option>{[...revisions].reverse().map(revision => <option key={revision.revisionId} value={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 6)}</option>)}</select><div className="revision-selector-details">{selectedRevision ? <><Icon name="clock" size={13} /><span>{formatTimestamp(selectedRevision.createdAt)}</span><code>{selectedRevision.contentHash.slice(0, 8)}</code></> : <span>No copy selected</span>}</div></div>;
}

function ChangeList({ title, changes, tone }: { title: string; changes: GilChange[]; tone: 'local' | 'incoming' }) {
  return <section className={`panel branch-changes branch-${tone}`}><div className="panel-heading"><h3>{title}</h3><span className="count-badge">{changes.length}</span></div>{changes.length ? <ul>{changes.map(change => <li key={change.id}><span className={`change-dot change-${change.kind}`} /><div><strong>{change.kind === 'metadata' ? 'Other save information' : change.label}</strong><p>{change.kind === 'metadata' ? 'Choose the values to keep below.' : change.description}</p>{change.before && change.after && <div className="change-values"><VectorValue value={change.before} /><Icon name="arrow" size={12} /><VectorValue value={change.after} /></div>}</div></li>)}</ul> : <div className="no-changes"><Icon name="check" size={18} /><span>Matches the shared starting version.</span></div>}</section>;
}

const sourceLabels: Record<MergeSource, string> = { base: 'Shared version', local: 'My copy', incoming: 'Teammate copy' };

function ConflictCard({ conflict, selectedSource, disabled, onSelect }: { conflict: MergeConflict; selectedSource?: MergeSource; disabled: boolean; onSelect: (source: MergeSource) => void }) {
  const choices: MergeSource[] = ['base', 'local', 'incoming'];
  return <fieldset className={`conflict-card ${conflict.kind === 'metadata' ? 'metadata-conflict' : ''} ${selectedSource ? 'conflict-decided' : ''}`} disabled={disabled}><legend><Icon name={conflict.kind === 'metadata' ? 'file' : 'merge'} size={17} />{conflict.kind === 'metadata' ? 'Other save information' : conflict.label}{selectedSource && <span className="decision-check"><Icon name="check" size={14} />Decided</span>}</legend><p className="conflict-description">{conflict.kind === 'metadata' ? 'Miliastra changed information MiliSync cannot combine yet. Choose one copy’s complete values; the other copies’ changes to this information will be excluded.' : conflict.description}</p><div className="conflict-choices">{choices.map(source => <label key={source} className={`conflict-choice ${selectedSource === source ? 'chosen' : ''}`}><div><input type="radio" name={`conflict-${conflict.id}`} value={source} checked={selectedSource === source} onChange={() => onSelect(source)} /><strong>{sourceLabels[source]}</strong></div>{conflict.kind === 'transform' && <VectorValue value={conflict[source]} />}</label>)}</div></fieldset>;
}

function VectorValue({ value }: { value: Vector3 }) {
  const formatNumber = (number: number) => Number.isInteger(number) ? String(number) : String(Number(number.toPrecision(9)));
  return <span className="vector-value"><span title={`X: ${value.x}`}><b>X</b> {formatNumber(value.x)}</span><span title={`Y: ${value.y}`}><b>Y</b> {formatNumber(value.y)}</span><span title={`Z: ${value.z}`}><b>Z</b> {formatNumber(value.z)}</span></span>;
}
