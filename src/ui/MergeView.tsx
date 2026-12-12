import { useEffect, useMemo, useRef, useState } from 'react';
import type { DesktopBridge, ProjectSummary, RevisionSummary } from '../contracts';
import type { ProjectMergePlan } from '../core/project-merge';
import type { GameplayValueReview } from '../core/gameplay-value-plan';
import type { GameplayValue } from '../core/gameplay-values';
import { MergeAnalysisError, MergeSession } from '../merge-session';
import { discoverHistoryControls } from '../control-discovery-session';
import { linkedContributorControlId } from '../core/linked-contributor-control';
import type { MergeMode, ProjectChangeReviewEntry } from '../merge-session';
import { GraphReview } from './GraphReview';
import { LuaConflictReview, LuaSourceText } from './LuaConflictReview';
import { GraphLayoutReview, InterfaceLayoutReview, InterfaceContentReview, TupleValueText } from './LayoutChangesReview';
import { ProjectChangeReview } from './ProjectChangeReview';
import type { DesktopMergeConflict, DesktopMergePlan, WholeObjectConflict } from '../core/unified-standalone';
import type { DecorationTransformTarget, GilChange, MergeResolutions, MergeSource, TransformTarget, Vector3 } from '../core/types';
import { Icon } from './Icons';
import { formatTransformNumber, errorMessage, formatTimestamp } from './format';
import { projectSectionNames } from './project-content-format';

type RevisionRole = MergeSource | 'local-control' | 'incoming-control';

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
    ?? [...project.revisions].reverse().find(revision => revision.kind === 'incoming');
  const preferredBaseRevisionId = sortedRevisions.find(revision => revision.revisionId === preferredIncomingRevision?.baseRevisionId && revision.contentHash === preferredIncomingRevision.baseContentHash)?.revisionId;
  const initialBaseRevisionId = preferredBaseRevisionId ?? sortedRevisions.find(revision => revision.kind === 'baseline')?.revisionId ?? sortedRevisions[0]?.revisionId ?? '';
  const preferredControlRevisionId = linkedContributorControlId(project.revisions, initialBaseRevisionId, preferredIncomingRevision?.revisionId ?? '');
  const [baseRevisionId, setBaseRevisionId] = useState(initialBaseRevisionId);
  const [localRevisionId, setLocalRevisionId] = useState([...sortedRevisions].reverse().find(revision => revision.kind === 'automatic' || revision.kind === 'checkpoint' || revision.kind === 'baseline')?.revisionId ?? '');
  const [incomingRevisionId, setIncomingRevisionId] = useState(preferredIncomingRevision?.revisionId ?? '');
  const [originConfirmed, setOriginConfirmed] = useState(false);
  const [mergeMode, setMergeMode] = useState<MergeMode>(preferredControlRevisionId ? 'controlled' : 'scene');
  const [localControlRevisionId, setLocalControlRevisionId] = useState(() => linkedContributorControlId(project.revisions, initialBaseRevisionId, localRevisionId));
  const [incomingControlRevisionId, setIncomingControlRevisionId] = useState(preferredControlRevisionId);
  const [controlsConfirmed, setControlsConfirmed] = useState(false);
  const [controlSearchStatus, setControlSearchStatus] = useState<string | null>(null);
  const [plan, setPlan] = useState<ProjectMergePlan | null>(null);
  const [resolutions, setResolutions] = useState<MergeResolutions>({});
  const [operation, setOperation] = useState<'analyze' | 'export' | 'import-snapshot' | 'find-controls' | null>(null);
  const [mergeLabel, setMergeLabel] = useState('Merged changes');
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisReports, setAnalysisReports] = useState<ProjectChangeReviewEntry[]>([]);
  const analysisSequence = useRef(0);
  const mergeSession = useRef<MergeSession | null>(null);
  const controlSearchAbort = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; analysisSequence.current += 1; mergeSession.current?.dispose(); controlSearchAbort.current?.abort(); };
  }, []);

  useEffect(() => {
    if (preferredIncomingId) {
      setIncomingRevisionId(preferredIncomingId);
      if (preferredBaseRevisionId) setBaseRevisionId(preferredBaseRevisionId);
      controlSearchAbort.current?.abort();
      setLocalControlRevisionId(linkedContributorControlId(project.revisions, preferredBaseRevisionId ?? baseRevisionId, localRevisionId));
      setIncomingControlRevisionId(preferredControlRevisionId);
      if (preferredControlRevisionId) setMergeMode('controlled');
      setControlSearchStatus(preferredControlRevisionId ? 'The sharing file includes its declared untouched import. Confirm its origin before comparing.' : null);
      setPlan(null);
      setResolutions({});
      setOriginConfirmed(false);
      setControlsConfirmed(false);
      setAnalysisError(null);
      setAnalysisReports([]);
      analysisSequence.current += 1;
      mergeSession.current?.dispose();
      mergeSession.current = null;
    }
  }, [preferredIncomingId, preferredBaseRevisionId, preferredControlRevisionId]);

  const controlsDisabled = disabled || operation !== null;
  const incomingRevision = sortedRevisions.find(revision => revision.revisionId === incomingRevisionId);
  const matchedStartingVersion = Boolean(incomingRevision?.baseRevisionId === baseRevisionId
    && sortedRevisions.some(revision => revision.revisionId === baseRevisionId && revision.contentHash === incomingRevision?.baseContentHash));
  const controlSelectionsReady = mergeMode !== 'controlled' || (
    sortedRevisions.some(revision => revision.revisionId === localControlRevisionId)
    && sortedRevisions.some(revision => revision.revisionId === incomingControlRevisionId));
  const startingVersionReady = mergeMode === 'controlled' ? controlsConfirmed && controlSelectionsReady
    : matchedStartingVersion || originConfirmed;
  const readyToExport = Boolean(plan && plan.blockers.length === 0 && plan.conflicts.every(conflict => resolutions[conflict.id])
    && (plan.luaSourceConflicts ?? []).every(conflict => resolutions[conflict.id])
    && (plan.gameplayValueEdits ?? []).every(edit => edit.source !== 'conflict' || resolutions[edit.id])
    && (plan.graphStructureEdits ?? []).every(edit => edit.source !== 'conflict' || resolutions[edit.id])
    && (plan.graphPresentationEdits ?? []).every(edit => edit.source !== 'conflict' || resolutions[edit.id])
    && (plan.uiPropertyEdits ?? []).every(edit => edit.source !== 'conflict' || resolutions[edit.id])
    && (plan.uiContentEdits ?? []).every(edit => edit.source !== 'conflict' || resolutions[edit.id]));

  function changeRevision(role: RevisionRole, revisionId: string, availableRevisions: readonly RevisionSummary[] = project.revisions) {
    analysisSequence.current += 1;
    mergeSession.current?.dispose();
    mergeSession.current = null;
    controlSearchAbort.current?.abort();
    setControlSearchStatus(null);
    if (role === 'base') {
      setBaseRevisionId(revisionId);
      setLocalControlRevisionId(linkedContributorControlId(availableRevisions, revisionId, localRevisionId));
      setIncomingControlRevisionId(linkedContributorControlId(availableRevisions, revisionId, incomingRevisionId));
    }
    if (role === 'local') {
      setLocalRevisionId(revisionId);
      const linkedControl = linkedContributorControlId(availableRevisions, baseRevisionId, revisionId);
      setLocalControlRevisionId(linkedControl);
      if (linkedControl) setMergeMode('controlled');
    }
    if (role === 'local-control') setLocalControlRevisionId(revisionId);
    if (role === 'incoming-control') setIncomingControlRevisionId(revisionId);
    if (role === 'incoming') {
      setIncomingRevisionId(revisionId);
      const incoming = availableRevisions.find(revision => revision.revisionId === revisionId);
      const startingVersion = availableRevisions.find(revision => revision.revisionId === incoming?.baseRevisionId && revision.contentHash === incoming.baseContentHash);
      const nextBaseRevisionId = startingVersion?.revisionId ?? baseRevisionId;
      if (nextBaseRevisionId !== baseRevisionId) {
        setBaseRevisionId(nextBaseRevisionId);
        setLocalControlRevisionId(linkedContributorControlId(availableRevisions, nextBaseRevisionId, localRevisionId));
      }
      const linkedControl = linkedContributorControlId(availableRevisions, nextBaseRevisionId, revisionId);
      setIncomingControlRevisionId(linkedControl);
      if (linkedControl) {
        setMergeMode('controlled');
        setControlSearchStatus('The sharing file includes its declared untouched import. Confirm its origin before comparing.');
      }
    }
    setPlan(null);
    setResolutions({});
    setOriginConfirmed(false);
    setControlsConfirmed(false);
    setAnalysisError(null);
    setAnalysisReports([]);
  }

  function changeMergeMode(mode: MergeMode) {
    analysisSequence.current += 1;
    mergeSession.current?.dispose();
    mergeSession.current = null;
    controlSearchAbort.current?.abort();
    setControlSearchStatus(null);
    setMergeMode(mode);
    setControlsConfirmed(false);
    setPlan(null);
    setResolutions({});
    setAnalysisError(null);
    setAnalysisReports([]);
  }

  async function importSnapshot(role: Exclude<RevisionRole, 'base'>) {
    if (controlsDisabled) return;
    setOperation('import-snapshot');
    onBusyChange(true);
    setAnalysisError(null);
    setAnalysisReports([]);
    try {
      const existingIds = new Set(project.revisions.map(revision => revision.revisionId));
      const updated = await bridge.importRevision(project.projectId);
      if (!updated) return;
      await onWorkspaceChanged();
      if (!mounted.current) return;
      const imported = updated.revisions.filter(revision => revision.kind === 'incoming' && !existingIds.has(revision.revisionId));
      const edited = imported.length === 2 ? imported[1] : undefined;
      const linkedControl = edited?.baseRevisionId ? linkedContributorControlId(updated.revisions, edited.baseRevisionId, edited.revisionId) : '';
      if (edited && linkedControl && linkedControl === imported[0]?.revisionId) {
        if (role.endsWith('-control')) {
          onNotice({ kind: 'info', message: 'Both package snapshots were saved. Choose its edited revision in the corresponding copy selector to use the linked control.' });
        } else {
          changeRevision(role, edited.revisionId, updated.revisions);
          onNotice({ kind: 'success', message: 'Edited copy and its declared untouched import added to History.' });
        }
      } else if (imported.length === 1) {
        changeRevision(role, imported[0]!.revisionId, updated.revisions);
        onNotice({ kind: 'success', message: role.endsWith('-control')
          ? 'Control snapshot added to History. Confirm it was exported before editing.'
          : 'Edited copy added to History.' });
      } else {
        onNotice({ kind: 'info', message: 'Choose the imported snapshot from History. No snapshot was selected automatically.' });
      }
    } catch (error) {
      if (mounted.current) setAnalysisError(errorMessage(error));
    } finally {
      if (mounted.current) setOperation(null);
      onBusyChange(false);
    }
  }

  async function findSavedControls() {
    if (controlsDisabled || mergeMode !== 'controlled' || !baseRevisionId || !localRevisionId || !incomingRevisionId) return;
    const sequence = ++analysisSequence.current;
    const controller = new AbortController();
    controlSearchAbort.current?.abort();
    controlSearchAbort.current = controller;
    mergeSession.current?.dispose();
    mergeSession.current = null;
    setOperation('find-controls');
    onBusyChange(true);
    setControlsConfirmed(false);
    setPlan(null);
    setResolutions({});
    setAnalysisError(null);
    setAnalysisReports([]);
    setControlSearchStatus(null);
    try {
      const linkedLocal = linkedContributorControlId(project.revisions, baseRevisionId, localRevisionId);
      const linkedIncoming = linkedContributorControlId(project.revisions, baseRevisionId, incomingRevisionId);
      if (linkedLocal && linkedIncoming && linkedLocal !== linkedIncoming) {
        setLocalControlRevisionId(linkedLocal);
        setIncomingControlRevisionId(linkedIncoming);
        setControlSearchStatus('Both package-declared controls selected. Confirm each came from its actual untouched import.');
        return;
      }
      const result = await discoverHistoryControls(sortedRevisions, {
        baseline: baseRevisionId, local: localRevisionId, incoming: incomingRevisionId,
      }, identity => bridge.readRevision(project.projectId, identity), controller.signal);
      if (!mounted.current || sequence !== analysisSequence.current || controller.signal.aborted) return;
      if (result.status === 'limited') {
        setControlSearchStatus('History exceeds the automatic search limit. Choose the untouched exports manually; existing selections were kept.');
        return;
      }
      const localMatch = linkedLocal || (result.local.length === 1 ? result.local[0]! : '');
      const incomingMatch = linkedIncoming || (result.incoming.length === 1 ? result.incoming[0]! : '');
      if (localMatch && localMatch === incomingMatch) {
        setLocalControlRevisionId('');
        setIncomingControlRevisionId('');
        setControlSearchStatus('The same saved snapshot matches both copies. Choose each creator’s actual untouched export manually.');
        return;
      }
      setLocalControlRevisionId(localMatch);
      setIncomingControlRevisionId(incomingMatch);
      const describe = (matches: readonly string[], linked: string) => linked ? 'package-declared control selected' : matches.length === 1 ? 'one compatible control selected'
        : matches.length === 0 ? 'no compatible saved control found' : matches.length + ' compatible controls; choose manually';
      setControlSearchStatus('Checked ' + result.checked + ' distinct saved versions. My copy: ' + describe(result.local, linkedLocal)
        + '. Teammate copy: ' + describe(result.incoming, linkedIncoming) + '. Confirm each selection came from the actual untouched import.');
    } catch (error) {
      if (mounted.current && sequence === analysisSequence.current && !controller.signal.aborted) setAnalysisError(errorMessage(error));
    } finally {
      if (controlSearchAbort.current === controller) controlSearchAbort.current = null;
      if (mounted.current) setOperation(null);
      onBusyChange(false);
    }
  }

  async function analyzeCopies() {
    if (!baseRevisionId || !localRevisionId || !incomingRevisionId || !startingVersionReady || controlsDisabled) return;
    const sequence = ++analysisSequence.current;
    setOperation('analyze');
    onBusyChange(true);
    setAnalysisError(null);
    setAnalysisReports([]);
    setPlan(null);
    setResolutions({});
    try {
      mergeSession.current?.dispose();
      mergeSession.current = null;
      const [baseBytes, localBytes, incomingBytes, localControlBytes, incomingControlBytes] = await Promise.all([
        bridge.readRevision(project.projectId, baseRevisionId),
        bridge.readRevision(project.projectId, localRevisionId),
        bridge.readRevision(project.projectId, incomingRevisionId),
        mergeMode === 'controlled' ? bridge.readRevision(project.projectId, localControlRevisionId) : Promise.resolve(null),
        mergeMode === 'controlled' ? bridge.readRevision(project.projectId, incomingControlRevisionId) : Promise.resolve(null),
      ]);
      if (!mounted.current || sequence !== analysisSequence.current) return;
      const session = new MergeSession();
      mergeSession.current = session;
      let nextPlan: ProjectMergePlan;
      if (mergeMode === 'controlled') {
        if (!localControlBytes || !incomingControlBytes) throw new Error('Choose both untouched controls.');
        nextPlan = await session.analyzeControlled({
          baseline: baseBytes, localControl: localControlBytes, localEdited: localBytes,
          incomingControl: incomingControlBytes, incomingEdited: incomingBytes,
          confirmedUntouchedControls: controlsConfirmed,
        });
      } else {
        nextPlan = await session.analyze(mergeMode, baseBytes, localBytes, incomingBytes);
      }
      if (mounted.current && sequence === analysisSequence.current) setPlan(nextPlan);
    } catch (error) {
      if (mounted.current && sequence === analysisSequence.current) {
        setAnalysisError(errorMessage(error));
        setAnalysisReports(error instanceof MergeAnalysisError ? error.reports : []);
      }
    } finally {
      if (mounted.current) setOperation(null);
      onBusyChange(false);
    }
  }

  async function exportMergedCopy() {
    if (!plan || !readyToExport || controlsDisabled || !mergeSession.current) return;
    setOperation('export');
    onBusyChange(true);
    setAnalysisError(null);
    setAnalysisReports([]);
    try {
      const mergedBytes = await mergeSession.current.export(resolutions);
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
    <fieldset className="merge-mode-selector" disabled={controlsDisabled}>
      <legend>How to combine these copies</legend>
      <label className={mergeMode === 'scene' ? 'selected' : ''}><input type="radio" name="merge-mode" checked={mergeMode === 'scene'} onChange={() => changeMergeMode('scene')} /><span><strong>Scene changes</strong><small>Supported transforms, static object additions, deletions and conflicts.</small></span></label>
      <label className={mergeMode === 'project' ? 'selected' : ''}><input type="radio" name="merge-mode" checked={mergeMode === 'project'} onChange={() => changeMergeMode('project')} /><span><strong>Game copy + object transforms <span className="preview-tag">Preview</span></strong><small>Combine supported Lua source edits and object transforms, or retain broader game data from one copy.</small></span></label>
      <label className={mergeMode === 'controlled' ? 'selected' : ''}><input type="radio" name="merge-mode" checked={mergeMode === 'controlled'} onChange={() => changeMergeMode('controlled')} /><span><strong>Independent imports <span className="preview-tag">Experimental</span></strong><small>Separate native-generated changes from supported scene, Lua, gameplay, graph and interface edits.</small></span></label>
    </fieldset>
    {mergeMode === 'project' && <p className="project-mode-explanation"><Icon name="info" size={16} /><span>Combine verified existing Lua source edits and object transforms, or retain broader game changes from one copy. Unsupported independent gameplay and interface changes remain blocked. This new mode still needs an import and gameplay check in Miliastra.</span></p>}
    {mergeMode === 'controlled' && <p className="project-mode-explanation"><Icon name="info" size={16} /><span>For each independently imported project, save an untouched GIL before editing, then export again from that same project. Keep the shared original unchanged. Combine supported scene operations, Lua and gameplay changes, node positions and notes, and UI layout, text and font sizes. Structural graph conflicts keep a complete graph together.</span></p>}
    <div className="merge-source-grid">
      <RevisionSelector role="base" label="Shared starting version" description="The unchanged copy you both started from." revisions={sortedRevisions} selectedRevisionId={baseRevisionId} disabled={controlsDisabled} onChange={changeRevision} />
      <RevisionSelector role="local" label="My copy" description="The version containing your own changes." revisions={sortedRevisions} selectedRevisionId={localRevisionId} disabled={controlsDisabled} onChange={changeRevision} onImport={mergeMode === 'controlled' ? () => void importSnapshot('local') : undefined} />
      <RevisionSelector role="incoming" label="Teammate copy" description="Their sharing file or GIL, added to this project." revisions={sortedRevisions} selectedRevisionId={incomingRevisionId} disabled={controlsDisabled} onChange={changeRevision} onImport={mergeMode === 'controlled' ? () => void importSnapshot('incoming') : undefined} />
    </div>
    {mergeMode !== 'controlled' && !incomingRevisionId && <div className="missing-copy"><Icon name="upload" size={20} /><div><strong>Bring in your teammate’s work</strong><p>Import the .milisync sharing file or GIL copy they exported after making their changes.</p></div><button className="button button-secondary" onClick={onImport} disabled={controlsDisabled}>Import copy</button></div>}
    {mergeMode === 'controlled' && <section className="native-control-panel" aria-label="Untouched control snapshots">
      <div className="section-heading"><div><h3>Untouched imports</h3><p>Sharing files can include a declared untouched import. Find other compatible saved controls in History, or choose them manually.</p></div><button type="button" className="button button-secondary" onClick={() => void findSavedControls()} disabled={controlsDisabled || !baseRevisionId || !localRevisionId || !incomingRevisionId}>{operation === 'find-controls' ? 'Finding controls…' : 'Find saved controls'}</button></div>
      {controlSearchStatus && <p className="help-text" role="status">{controlSearchStatus}</p>}
      <div className="merge-source-grid native-control-grid">
        <RevisionSelector role="local-control" label="My untouched import" description="First export from my independently imported project." revisions={sortedRevisions} selectedRevisionId={localControlRevisionId} disabled={controlsDisabled} onChange={changeRevision} onImport={() => void importSnapshot('local-control')} />
        <RevisionSelector role="incoming-control" label="Teammate untouched import" description="First export from the teammate’s independently imported project." revisions={sortedRevisions} selectedRevisionId={incomingControlRevisionId} disabled={controlsDisabled} onChange={changeRevision} onImport={() => void importSnapshot('incoming-control')} />
      </div>
    </section>}
    <div className="merge-prepare-row">{mergeMode === 'controlled'
      ? <label className="checkbox-label"><input type="checkbox" checked={controlsConfirmed} onChange={event => setControlsConfirmed(event.target.checked)} disabled={controlsDisabled || Boolean(plan) || !controlSelectionsReady} /><span>Both controls came from the shared starting version, before edits, and each edited copy came from its respective imported project without reimporting.</span></label>
      : matchedStartingVersion
      ? <div className="matched-starting-version" role="status"><Icon name="check" size={17} /><span>Starting version matched from the sharing file.</span></div>
      : <label className="checkbox-label"><input type="checkbox" checked={originConfirmed} onChange={event => setOriginConfirmed(event.target.checked)} disabled={controlsDisabled || Boolean(plan)} /><span>Both copies started from the selected shared version.</span></label>}<button className="button button-primary" onClick={() => void analyzeCopies()} disabled={controlsDisabled || !startingVersionReady || !baseRevisionId || !localRevisionId || !incomingRevisionId}><Icon name="merge" size={17} />{operation === 'analyze' ? 'Comparing…' : plan ? 'Compare again' : 'Compare changes'}</button></div>

    {analysisError && <div className="notice notice-error" role="alert"><Icon name="warning" /><span>{analysisError}</span></div>}
    {!plan && analysisReports.length > 0 && <ProjectChangeReview reports={analysisReports} />}

    {!plan && !analysisError && <div className="merge-explainer"><div className="merge-explainer-symbol"><Icon name="merge" size={28} /></div><div><h3>Start with a shared version</h3><p>{mergeMode === 'controlled' ? 'Compare the two untouched imports with their corresponding edited copies. Verified scene, Lua, gameplay, graph and UI layout changes transfer to the shared original. Review competing edits before exporting.' : 'Combine supported object transforms, eligible decoration transforms, and verified static object additions and deletions. Review conflicting edits before exporting. Unsupported changes stop the export.'}</p><span>Your working file stays separate from the merged copy.</span></div></div>}

    {plan && <MergeReview plan={plan} resolutions={resolutions} disabled={controlsDisabled} exporting={operation === 'export'}
      mergeLabel={mergeLabel} onLabelChange={setMergeLabel}
      onResolve={(conflictId, source) => setResolutions(current => ({ ...current, [conflictId]: source }))}
      onExport={() => void exportMergedCopy()} />}
  </section>;
}

interface MergeReviewProps {
  plan: ProjectMergePlan;
  resolutions: MergeResolutions;
  disabled: boolean;
  exporting: boolean;
  mergeLabel: string;
  onLabelChange: (label: string) => void;
  onResolve: (conflictId: string, source: MergeSource) => void;
  onExport: () => void;
}

interface MergeReviewLabels {
  decorations: Map<string, string>;
  parents: Map<string, string>;
}

function reviewLabels(plan: DesktopMergePlan): MergeReviewLabels {
  const targets = new Map<string, DecorationTransformTarget>();
  const parentNames = new Map<string, Set<string>>();
  function addName(names: Map<string, Set<string>>, name: string, identity: string): void {
    const identities = names.get(name) ?? new Set<string>();
    identities.add(identity);
    names.set(name, identities);
  }
  function addTarget(target: TransformTarget | undefined): void {
    if (target?.kind === 'decoration') targets.set(target.decorationId, target);
  }
  for (const entity of plan.base.entities) {
    if (entity.name?.trim()) addName(parentNames, entity.name.trim(), entity.entityId);
  }
  for (const change of [...plan.localChanges, ...plan.incomingChanges, ...plan.changes, ...plan.blockers]) addTarget(change.target);
  for (const conflict of plan.conflicts) if (conflict.kind === 'transform' || conflict.kind === 'decoration-transform') addTarget(conflict.target);
  for (const target of targets.values()) {
    if (target.parentName?.trim()) addName(parentNames, target.parentName.trim(), target.parentEntityId);
  }
  const decorations = new Map<string, string>();
  const parents = new Map<string, string>();
  for (const target of targets.values()) {
    const childName = target.name?.trim();
    const parentName = target.parentName?.trim();
    decorations.set(target.decorationId, childName || `Decoration ${target.decorationId}`);
    parents.set(target.parentEntityId, !parentName ? `Object ${target.parentEntityId}`
      : (parentNames.get(parentName)?.size ?? 0) > 1 ? `${parentName} (${target.parentEntityId})` : parentName);
  }
  return { decorations, parents };
}

function decorationName(target: DecorationTransformTarget, labels: MergeReviewLabels): string {
  return labels.decorations.get(target.decorationId) ?? (target.name?.trim() || `Decoration ${target.decorationId}`);
}

function decorationContext(target: DecorationTransformTarget, labels: MergeReviewLabels): string {
  const parent = labels.parents.get(target.parentEntityId) ?? (target.parentName?.trim() || `Object ${target.parentEntityId}`);
  return `Decoration ${target.decorationId} in ${parent} · Local to parent`;
}

export function MergeReview({ plan, resolutions, disabled, exporting, mergeLabel, onLabelChange, onResolve, onExport }: MergeReviewProps) {
  const labels = useMemo(() => reviewLabels(plan), [plan]);
  const gameplay = plan.gameplayValueEdits ?? [];
  const gameplayConflicts = gameplay.filter(edit => edit.source === 'conflict');
  const graphs = plan.graphStructureEdits ?? [];
  const graphConflicts = graphs.filter(edit => edit.source === 'conflict');
  const graphPresentation = plan.graphPresentationEdits ?? [];
  const uiProperties = plan.uiPropertyEdits ?? [];
  const uiContent = plan.uiContentEdits ?? [];
  const propertyReviews = [...graphPresentation, ...uiProperties, ...uiContent];
  const luaConflicts = plan.luaSourceConflicts ?? [];
  const luaConflictIdentities = new Set(luaConflicts.map(conflict => conflict.identity));
  const ordinaryRemaining = plan.conflicts.filter(conflict => !resolutions[conflict.id]).length;
  const remainingConflicts = ordinaryRemaining + luaConflicts.filter(conflict => !resolutions[conflict.id]).length + gameplayConflicts.filter(edit => !resolutions[edit.id]).length
    + graphConflicts.filter(edit => !resolutions[edit.id]).length
    + propertyReviews.filter(edit => edit.source === 'conflict' && !resolutions[edit.id]).length;
  const readyToExport = plan.blockers.length === 0 && remainingConflicts === 0;
  const structural = plan.structuralOperations ?? [];
  const scripts = plan.luaSourceEdits ?? [];
  const automaticEdits = plan.changes.filter(change => change.source !== 'conflict').length + structural.filter(change => change.source !== 'conflict').length + scripts.length - luaConflicts.length + gameplay.filter(edit => edit.source !== 'conflict').length + graphs.filter(edit => edit.source !== 'conflict').length + propertyReviews.filter(edit => edit.source !== 'conflict').length;
  const reviewedEdits = plan.changes.length + structural.length + scripts.length + gameplay.length + graphs.length + propertyReviews.length;
  const preservation = plan.projectPreservation;
  return <div className="merge-results">
    <div className={`merge-status ${plan.blockers.length ? 'status-blocked' : remainingConflicts ? 'status-review' : 'status-ready'}`} role="status"><span className="merge-status-symbol"><Icon name={plan.blockers.length ? 'warning' : readyToExport ? 'check' : 'merge'} size={22} /></span><div><strong>{plan.blockers.length ? 'This merge needs unsupported changes' : readyToExport ? 'Ready to export a merged copy' : 'A few decisions before we combine'}</strong><p>{plan.blockers.length ? 'Review the blocked changes below. All three source versions are still available in History.' : remainingConflicts ? `${remainingConflicts} ${remainingConflicts === 1 ? 'decision' : 'decisions'} to review · ${automaticEdits} supported edits can be combined automatically.` : `${reviewedEdits} supported ${reviewedEdits === 1 ? 'edit' : 'edits'} reviewed. The result will be a new GIL file.`}</p></div><span className="merge-entity-count"><span>{plan.base.entityCount} {plan.base.entityCount === 1 ? 'object' : 'objects'}</span>{labels.decorations.size > 0 && <span>{labels.decorations.size} {labels.decorations.size === 1 ? 'decoration' : 'decorations'} with changes</span>}</span></div>

    {plan.controlledProject && <section className="panel project-preservation" aria-label="Control snapshot verification">
      <div className="panel-heading"><div className="title-with-icon"><Icon name="shield" /><h3>Control snapshots verified</h3></div><span className="preview-tag">Experimental</span></div>
      <p>The comparison uses verified edits projected onto the shared starting version. The original revisions are unchanged.</p>
      <ul className="control-verification-list">{(['local', 'incoming'] as const).map(source => {
        const summary = plan.controlledProject![source];
        return <li key={source}><strong>{sourceLabels[source]}</strong><span>{summary.descriptorChanges} descriptor changes isolated · {summary.registryRecords} registry replacements · {summary.transformChanges} object vectors · {summary.structuralChanges ?? 0} object additions or deletions · {summary.scriptChanges} Lua sources · {summary.gameplayChanges ?? 0} gameplay values · {summary.graphChanges ?? 0} complete graphs · {summary.graphPresentationChanges ?? 0} graph layout properties · {summary.uiPropertyChanges ?? 0} UI layout properties · {summary.uiContentChanges ?? 0} UI text or font values</span></li>;
      })}</ul>
      <p className="help-text">Full reference closure has not been established. Import the result into Miliastra and test it before continuing.</p>
    </section>}
    {preservation && <section className="panel project-preservation" aria-label="Preserved game changes">
      <div className="panel-heading"><div className="title-with-icon"><Icon name="shield" /><h3>Game changes kept together</h3></div><span className="preview-tag">Preview</span></div>
      <p><strong>{sourceLabels[preservation.source]}</strong> supplies the complete game data.{preservation.identicalCopies ? ' Both copies contain exactly the same file.' : preservation.overlayTransformCount > 0 ? ` ${sourceLabels[preservation.overlaySource]} contributes ${preservation.overlayTransformCount} checked object transform ${preservation.overlayTransformCount === 1 ? 'edit' : 'edits'}.` : ' The other copy has no object transforms to add.'}</p>
      {preservation.changedRootFields.length > 0 && <p className="preserved-domains">Included changes: {projectSectionNames(preservation.changedRootFields).join(' · ')}.</p>}
      <p className="help-text">Scripts, graphs, interface data and save information stay with this copy. Any conflicting object transforms are decided below.</p>
    </section>}

    {plan.blockers.length > 0 && <section className="panel blockers-panel"><div className="panel-heading"><div className="title-with-icon"><Icon name="warning" /><h3>Changes this build cannot combine</h3></div><span className="count-badge">{plan.blockers.length}</span></div><ul>{plan.blockers.map(issue => <li key={issue.id}><strong>{issue.message}</strong>{issue.target?.kind === 'decoration'
      ? <span>{decorationName(issue.target, labels)} · {decorationContext(issue.target, labels)}</span>
      : issue.decorationId ? <span>Decoration {issue.decorationId}</span>
        : issue.entityId && <span>Object {issue.entityId}</span>}</li>)}</ul><p className="help-text">Continue from an original copy or make these changes in Miliastra after exporting a supported merge. This result cannot be exported.</p></section>}

    {plan.projectChangeReports && <ProjectChangeReview reports={plan.projectChangeReports} />}

    {plan.nativeDescriptorAudit && <section className="panel structural-review" aria-label="Native descriptor diagnostic"><div className="panel-heading"><h3>Possible native identifier rewrites</h3></div><ul>{(['local', 'incoming'] as const).map(source => <li key={source}><div><strong>{sourceLabels[source]} · {plan.nativeDescriptorAudit![source].matchedValueChanges} matching changes</strong><p>{plan.nativeDescriptorAudit![source].roots.filter(root => root.descriptorOnlyReconstruction).length} save sections can be reconstructed using only these descriptor changes.</p></div></li>)}</ul><p className="help-text">Diagnostic only. These changes have not been proven safe to discard or renumber. Export remains blocked.</p></section>}

    {scripts.length > 0 && <section className="panel structural-review" aria-label="Lua source changes"><div className="panel-heading"><h3>Lua source changes</h3><span className="count-badge">{scripts.length}</span></div><ul>{scripts.map(script => <li key={script.identity}><div><strong>{script.name || script.filename}</strong><p>{script.filename} · {luaConflictIdentities.has(script.identity) ? 'Both copies · choose complete source below' : script.combinedSource ? 'Combined non-overlapping lines' : script.source === 'both' ? 'Both copies' : sourceLabels[script.source]}</p>
      {script.combinedSource && <><p>{script.combinedSource.bytes.toLocaleString()} bytes · {script.combinedSource.localChangeCount} {script.combinedSource.localChangeCount === 1 ? 'change' : 'changes'} from my copy · {script.combinedSource.incomingChangeCount} from teammate copy</p>
        <LuaSourceText text={script.combinedSource.text} summary="View complete combined source" /></>}
    </div></li>)}</ul><p className="help-text">Existing script identities and metadata stay unchanged. Test the combined scripts in Miliastra.</p></section>}

    {gameplay.length > 0 && <section className="panel structural-review" aria-label="Gameplay value changes">
      <div className="panel-heading"><h3>Gameplay value changes</h3><span className="count-badge">{gameplay.length}</span></div>
      <ul>{gameplay.map(edit => <li key={edit.id}><div>
        <strong>{edit.owner} · {edit.name}</strong>
        <p>{gameplayKindLabel(edit)} · {edit.source === 'conflict' ? 'Needs a decision' : edit.source === 'both' ? 'Both copies' : sourceLabels[edit.source]}</p>
        {edit.source !== 'conflict' && <div className="gameplay-value-change"><GameplayValueText value={edit.base} /><Icon name="arrow" size={12} /><GameplayValueText value={edit.source === 'incoming' ? edit.incoming : edit.local} /></div>}
      </div></li>)}</ul>
      <p className="help-text">Linked custom variables update every verified record together. Test merged gameplay in Miliastra.</p>
    </section>}

    {structural.length > 0 && <section className="panel structural-review" aria-label="Object changes"><div className="panel-heading"><h3>Object changes</h3><span className="count-badge">{structural.length}</span></div><ul>{structural.map(operation => <li key={operation.id}><div><strong>{operation.name || 'Object ' + operation.entityId}</strong><p>{operation.kind === 'addition' ? 'Add object' : operation.source === 'conflict' ? 'Delete or keep — choose below' : 'Delete object'} · {operation.source === 'both' ? 'Both copies' : operation.source === 'conflict' ? 'Needs a decision' : sourceLabels[operation.source]}</p>{operation.originalIdentity && <p>Preserve both additions · ID {operation.originalIdentity} → {operation.entityId}</p>}</div></li>)}</ul></section>}

    {labels.decorations.size > 0 && <p className="decoration-merge-context">Decoration values are relative to their parent. The parent must stay unchanged in both copies.</p>}
    <div className="branch-changes-grid"><ChangeList title="Changes in my copy" changes={plan.localChanges} tone="local" labels={labels} preservingProject={Boolean(preservation)} /><ChangeList title="Changes in teammate copy" changes={plan.incomingChanges} tone="incoming" labels={labels} preservingProject={Boolean(preservation)} /></div>

    {plan.conflicts.length > 0 && <section className="conflict-section"><div className="section-heading"><div><h2>Choose what to keep</h2><p>Each choice keeps one complete vector, object record or set of save information.</p></div><span className="subtle-tag">{plan.conflicts.length - ordinaryRemaining} / {plan.conflicts.length} decided</span></div>{plan.conflicts.map(conflict => <ConflictCard key={conflict.id} conflict={conflict} labels={labels} selectedSource={resolutions[conflict.id]} disabled={disabled || plan.blockers.length > 0} onSelect={source => onResolve(conflict.id, source)} />)}</section>}

    {luaConflicts.length > 0 && <LuaConflictReview conflicts={luaConflicts} resolutions={resolutions}
      disabled={disabled || plan.blockers.length > 0} onResolve={onResolve} />}

    {gameplayConflicts.length > 0 && <section className="conflict-section" aria-label="Gameplay value conflicts">
      <div className="section-heading"><div><h2>Choose gameplay values</h2><p>Each choice keeps the complete value encoding and every linked record together.</p></div>
        <span className="subtle-tag">{gameplayConflicts.filter(edit => resolutions[edit.id]).length} / {gameplayConflicts.length} decided</span></div>
      {gameplayConflicts.map(edit => <GameplayConflictCard key={edit.id} edit={edit} selectedSource={resolutions[edit.id]}
        disabled={disabled || plan.blockers.length > 0} onSelect={source => onResolve(edit.id, source)} />)}
    </section>}

    {graphs.length > 0 && <GraphReview reviews={graphs} resolutions={resolutions}
      disabled={disabled || plan.blockers.length > 0} onResolve={onResolve} />}

    {graphPresentation.length > 0 && <GraphLayoutReview reviews={graphPresentation} resolutions={resolutions}
      disabled={disabled || plan.blockers.length > 0} onResolve={onResolve} />}
    {uiProperties.length > 0 && <InterfaceLayoutReview reviews={uiProperties} resolutions={resolutions}
      disabled={disabled || plan.blockers.length > 0} onResolve={onResolve} />}
    {uiContent.length > 0 && <InterfaceContentReview reviews={uiContent} resolutions={resolutions}
      disabled={disabled || plan.blockers.length > 0} onResolve={onResolve} />}

    {plan.warnings.length > 0 && <details className="merge-limitations"><summary><Icon name="info" size={16} /><span>Merge limitations</span><Icon name="chevron" size={13} /></summary><div>{[...new Set(plan.warnings)].map(warning => <p key={warning}>{warning}</p>)}{plan.conflicts.filter(conflict => conflict.kind === 'metadata').map(conflict => <div className="metadata-details" key={conflict.id}><p>Changed save sections: {conflict.rootFields.join(', ')}. All sections in this save-information choice are selected together.</p><dl><dt>Shared version</dt><dd>{conflict.base}</dd><dt>My copy</dt><dd>{conflict.local}</dd><dt>Teammate copy</dt><dd>{conflict.incoming}</dd></dl></div>)}</div></details>}

    <div className="merge-export-panel"><div><h3>Export the next version</h3><p>Import the new GIL in Miliastra and check the result before continuing.</p></div><div className="merge-export-controls"><label className="visually-hidden" htmlFor="merge-label">Merged version name</label><input id="merge-label" value={mergeLabel} onChange={event => onLabelChange(event.target.value)} maxLength={160} disabled={disabled || !readyToExport} /><button className="button button-primary" disabled={!readyToExport || disabled} onClick={onExport}><Icon name="download" size={17} />{exporting ? 'Exporting…' : 'Export merged GIL'}</button></div></div>
  </div>;
}

function RevisionSelector({ role, label, description, revisions, selectedRevisionId, disabled, onChange, onImport }: { role: RevisionRole; label: string; description: string; revisions: RevisionSummary[]; selectedRevisionId: string; disabled: boolean; onChange: (role: RevisionRole, revisionId: string) => void; onImport?: () => void }) {
  const selectedRevision = revisions.find(revision => revision.revisionId === selectedRevisionId);
  const source = role === 'local-control' ? 'local' : role === 'incoming-control' ? 'incoming' : role;
  return <div className={`revision-selector source-${source}`}><label htmlFor={`revision-${role}`}><span className="source-indicator" />{label}</label><p>{description}</p><select id={`revision-${role}`} value={selectedRevisionId} onChange={event => onChange(role, event.target.value)} disabled={disabled}><option value="">Select a version…</option>{[...revisions].reverse().map(revision => <option key={revision.revisionId} value={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)} · {revision.contentHash.slice(0, 6)}</option>)}</select><div className="revision-selector-details">{selectedRevision ? <><Icon name="clock" size={13} /><span>{formatTimestamp(selectedRevision.createdAt)}</span><code>{selectedRevision.contentHash.slice(0, 8)}</code></> : <span>No copy selected</span>}</div>{onImport && <button type="button" aria-label={`${label}: import ${role.endsWith('-control') ? 'control' : 'edited copy'}`} className="button button-secondary control-import-button" disabled={disabled} onClick={onImport}><Icon name="upload" size={14} />{role.endsWith('-control') ? 'Import control' : 'Import edited copy'}</button>}</div>;
}

function ChangeList({ title, changes, tone, labels, preservingProject }: { title: string; changes: GilChange[]; tone: 'local' | 'incoming'; labels: MergeReviewLabels; preservingProject: boolean }) {
  return <section className={`panel branch-changes branch-${tone}`} aria-label={title}><div className="panel-heading"><h3>{title}</h3><span className="count-badge">{changes.length}</span></div>{changes.length ? <ul>{changes.map(change => {
    const decoration = change.target?.kind === 'decoration' ? change.target : null;
    const label = decoration ? `${decorationName(decoration, labels)}${change.property ? ` · ${change.property}` : ''}`
      : preservingProject && change.kind === 'metadata' && change.rootFields?.length ? `Retained ${projectSectionNames(change.rootFields).join(' · ')}` : change.label;
    return <li key={change.id}><span className={`change-dot change-${change.kind}`} /><div><strong>{change.kind === 'metadata' && !preservingProject ? 'Other save information' : label}</strong>{decoration && <p className="decoration-target-context">{decorationContext(decoration, labels)}</p>}<p>{change.kind === 'metadata' && !preservingProject ? 'Choose the values to keep below.' : change.description}</p>{change.before && change.after && <div className="change-values"><VectorValue value={change.before} /><Icon name="arrow" size={12} /><VectorValue value={change.after} /></div>}</div></li>;
  })}</ul> : <div className="no-changes"><Icon name="check" size={18} /><span>Matches the shared starting version.</span></div>}</section>;
}

const sourceLabels: Record<MergeSource, string> = { base: 'Shared version', local: 'My copy', incoming: 'Teammate copy' };

function ConflictCard({ conflict, selectedSource, disabled, onSelect, labels }: { conflict: DesktopMergeConflict; selectedSource?: MergeSource; disabled: boolean; onSelect: (source: MergeSource) => void; labels: MergeReviewLabels }) {
  const choices: MergeSource[] = ['base', 'local', 'incoming'];
  const label = conflict.kind === 'decoration-transform' ? `${decorationName(conflict.target, labels)} · ${conflict.property}` : conflict.label;
  const context = conflict.kind === 'decoration-transform' ? decorationContext(conflict.target, labels) : null;
  return <fieldset className={`conflict-card ${conflict.kind === 'metadata' ? 'metadata-conflict' : ''} ${selectedSource ? 'conflict-decided' : ''}`} aria-label={context ? `${label} · ${context}` : conflict.kind === 'delete-modify' ? label : undefined} disabled={disabled}><legend><Icon name={conflict.kind === 'metadata' ? 'file' : 'merge'} size={17} /><span className="conflict-title">{conflict.kind === 'metadata' ? 'Other save information' : label}</span>{selectedSource && <span className="decision-check"><Icon name="check" size={14} />Decided</span>}</legend>{context && <p className="decoration-target-context">{context}</p>}<p className="conflict-description">{conflict.kind === 'metadata' ? 'Choose which version supplies the extra save information. Supported scene edits from both copies will still be merged. The other versions’ save information is excluded from this export, but their originals remain in History.' + (conflict.rootFields.includes(1) ? ' Our successful tests of this metadata pattern used My copy; the other choices have not been tested in Miliastra.' : '') : conflict.description}</p><div className="conflict-choices">{choices.map(source => <label key={source} className={`conflict-choice ${selectedSource === source ? 'chosen' : ''}`}><div><input type="radio" name={`conflict-${conflict.id}`} value={source} checked={selectedSource === source} onChange={() => onSelect(source)} /><strong>{sourceLabels[source]}</strong></div>{conflict.kind === 'delete-modify' ? <ObjectChoice value={conflict[source]} /> : conflict.kind !== 'metadata' && <VectorValue value={conflict[source]} />}</label>)}</div></fieldset>;
}

function gameplayKindLabel(edit: GameplayValueReview): string {
  return edit.kind === 'node-input' ? 'Node input' : edit.kind === 'graph-variable' ? 'Graph variable' : 'Custom variable · ' + edit.memberCount + ' linked records';
}

function GameplayValueText({ value }: { value: GameplayValue }) {
  if (typeof value === 'object') {
    if (value.kind === 'vector') return <span className="structured-gameplay-value"><span className="structured-value-summary">Vector</span>
      <TupleValueText values={value.components} /></span>;
    const elementLabels = { integer: 'Integer', float: 'Float', boolean: 'Boolean', string: 'String', vector: 'Vector' };
    return <span className="structured-gameplay-value"><span className="structured-value-summary">{elementLabels[value.elementType]} list · {value.values.length} {value.values.length === 1 ? 'item' : 'items'}</span>
      <span className="structured-value-items" role="list">{value.values.map((item, ordinal) => <span key={ordinal} role="listitem">
        <span className="structured-value-index">{ordinal + 1}.</span><GameplayValueText value={item} />
      </span>)}</span></span>;
  }
  return <span className="gameplay-value-text">{typeof value === 'string' ? JSON.stringify(value) : String(value)}</span>;
}

function GameplayConflictCard({ edit, selectedSource, disabled, onSelect }: {
  edit: GameplayValueReview; selectedSource?: MergeSource; disabled: boolean; onSelect: (source: MergeSource) => void;
}) {
  const choices: MergeSource[] = ['base', 'local', 'incoming'];
  return <fieldset className={`conflict-card ${selectedSource ? 'conflict-decided' : ''}`} aria-label={edit.owner + ' · ' + edit.name} disabled={disabled}>
    <legend><Icon name="merge" size={17} /><span className="conflict-title">{edit.owner} · {edit.name}</span>{selectedSource && <span className="decision-check"><Icon name="check" size={14} />Decided</span>}</legend>
    <p className="conflict-description">{gameplayKindLabel(edit)}. {edit.encodingConflict ? 'The displayed values agree, but their native encodings differ. Choose which complete encoding to keep.' : 'Both creators changed this value. Choose one complete value.'}</p>
    <div className="conflict-choices">{choices.map(source => <label key={source} className={`conflict-choice ${selectedSource === source ? 'chosen' : ''}`}>
      <div><input type="radio" name={`conflict-${edit.id}`} value={source} checked={selectedSource === source} onChange={() => onSelect(source)} /><strong>{sourceLabels[source]}</strong></div>
      <GameplayValueText value={edit[source]} />
    </label>)}</div>
  </fieldset>;
}

function ObjectChoice({ value }: { value: WholeObjectConflict['base'] | null }) {
  if (!value) return <span className="object-choice-deleted">Delete object</span>;
  return <div className="object-choice-details"><strong>Keep object</strong>{value.transform && Object.entries(value.transform).map(([property, vector]) => <span key={property}><span className="object-choice-property">{property}</span><VectorValue value={vector} /></span>)}</div>;
}

function VectorValue({ value }: { value: Vector3 }) {
   return <span className="vector-value"><span title={`X: ${value.x}`}><b>X</b> {formatTransformNumber(value.x)}</span><span title={`Y: ${value.y}`}><b>Y</b> {formatTransformNumber(value.y)}</span><span title={`Z: ${value.z}`}><b>Z</b> {formatTransformNumber(value.z)}</span></span>;
}
