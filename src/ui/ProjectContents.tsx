import { useEffect, useRef, useState } from 'react';
import type { DesktopBridge, ProjectSummary } from '../contracts.ts';
import type { ProjectContentDomainKey, ProjectContentSummary } from '../core/project-content.ts';
import { Icon } from './Icons.tsx';
import { errorMessage, formatBytes, formatTimestamp } from './format.ts';
import { projectDomainCounts } from './project-content-format.ts';

type InspectionReply = { kind: 'complete'; summary: ProjectContentSummary } | { kind: 'error'; message: string };

const mergeSupport: Record<ProjectContentDomainKey, string> = {
  scene: 'Supported transforms and restricted static object changes',
  prefabs: 'Linked primitive custom values in Independent imports; other definition changes remain blocked',
  ui: 'Existing control layout vectors in Independent imports; hierarchy, style and binding edits remain blocked',
  'node-graphs': 'Supported values, existing-node positions and notes, and bounded whole-graph changes in Independent imports',
  scripts: 'Independent simple Lua source changes with unchanged script structure',
  environment: 'Retained with the chosen game copy; independent resource edits remain blocked',
  'game-settings': 'Retained with the chosen game copy; independent setting edits remain blocked',
  other: 'Preserved in full; unsupported changes block independent merging',
};

export function ProjectContents({ bridge, project, disabled }: {
  bridge: DesktopBridge; project: ProjectSummary; disabled: boolean;
}) {
  const revisions = [...project.revisions].sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  const latestWorkingRevision = revisions.find(revision => revision.kind !== 'incoming') ?? revisions[0];
  const [revisionId, setRevisionId] = useState(latestWorkingRevision?.revisionId ?? '');
  const [summary, setSummary] = useState<ProjectContentSummary | null>(null);
  const [inspectionError, setInspectionError] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const worker = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sequence.current += 1;
      worker.current?.terminate();
    };
  }, []);

  function selectRevision(nextRevisionId: string): void {
    sequence.current += 1;
    worker.current?.terminate();
    worker.current = null;
    setRevisionId(nextRevisionId);
    setSummary(null);
    setInspectionError(null);
    setInspecting(false);
  }

  async function inspectRevision(): Promise<void> {
    if (!revisionId || inspecting || disabled) return;
    const currentSequence = ++sequence.current;
    setInspecting(true);
    setInspectionError(null);
    try {
      const bytes = await bridge.readRevision(project.projectId, revisionId);
      if (!mounted.current || currentSequence !== sequence.current) return;
      const inspectionWorker = new Worker(new URL('../project-inspection-worker.ts', import.meta.url), { type: 'module' });
      worker.current = inspectionWorker;
      const finish = () => {
        inspectionWorker.terminate();
        if (worker.current === inspectionWorker) worker.current = null;
        if (mounted.current && currentSequence === sequence.current) setInspecting(false);
      };
      inspectionWorker.onmessage = (event: MessageEvent<InspectionReply>) => {
        if (mounted.current && currentSequence === sequence.current) {
          if (event.data.kind === 'complete') setSummary(event.data.summary);
          else setInspectionError(event.data.message);
        }
        finish();
      };
      inspectionWorker.onerror = () => {
        if (mounted.current && currentSequence === sequence.current) setInspectionError('The project could not be inspected. Try again.');
        finish();
      };
      const ownedBytes = Uint8Array.from(bytes);
      inspectionWorker.postMessage(ownedBytes, [ownedBytes.buffer]);
    } catch (error) {
      if (mounted.current && currentSequence === sequence.current) {
        setInspectionError(errorMessage(error));
        setInspecting(false);
      }
      worker.current?.terminate();
      worker.current = null;
    }
  }

  return <section className="panel project-contents" aria-label="Project contents">
    <div className="panel-heading"><div className="title-with-icon"><Icon name="file" /><h2>Project contents</h2></div><span className="subtle-tag">Read only</span></div>
    <p className="help-text">See the scenery, gameplay, interface and scripts in a saved version. Every snapshot keeps the complete GIL file.</p>
    <div className="project-inspection-controls">
      <label htmlFor="inspection-revision">Version to inspect<select id="inspection-revision" value={revisionId} disabled={disabled || inspecting} onChange={event => selectRevision(event.target.value)}>
        {revisions.map(revision => <option value={revision.revisionId} key={revision.revisionId}>{revision.label} · {formatTimestamp(revision.createdAt)}</option>)}
      </select></label>
      <button className="button button-secondary" disabled={disabled || inspecting || !revisionId} onClick={() => void inspectRevision()}><Icon name="file" size={16} />{inspecting ? 'Inspecting…' : summary ? 'Refresh inspection' : 'Inspect project'}</button>
    </div>
    {inspecting && <p className="inspection-progress" role="status">Reading this version’s contents…</p>}
    {inspectionError && <p className="inspection-error" role="alert">{inspectionError}</p>}
    {summary && <>
      <div className="project-inventory-heading"><strong>{formatBytes(summary.byteLength)} saved in full</strong><span>Snapshot <code>{summary.fingerprint.slice(0, 12)}</code></span></div>
      <table className="project-content-table" aria-label="Project content coverage">
        <thead><tr><th scope="col">Contents</th><th scope="col">Detected in this version</th><th scope="col">Merge support</th></tr></thead>
        <tbody>{summary.domains.filter(domain => domain.sectionNumbers.length > 0).map(domain => <tr key={domain.key}>
          <th scope="row">{domain.label}</th><td>{projectDomainCounts(domain)}</td><td>{mergeSupport[domain.key]}</td>
        </tr>)}</tbody>
      </table>
      <p className="help-text inspection-scope">Inventory coverage is partial. Independent imports uses each creator’s untouched control to verify supported scene, Lua, gameplay and existing-graph changes. Graph support is experimental. The game-copy mode keeps broader changes together and combines eligible object transforms. Unsupported edits and unverified dependencies can still block export.</p>
      {summary.diagnosticCount > 0 && <details className="inspection-observations"><summary>{summary.diagnosticCount.toLocaleString()} inspection {summary.diagnosticCount === 1 ? 'observation' : 'observations'}</summary>
        <p>Some known structures or relationships could not be confirmed. The original data remains in the snapshot.</p>
        <ul>{summary.diagnostics.map((diagnostic, index) => <li key={`${diagnostic.code}:${index}`}>{diagnostic.message}</li>)}</ul>
        {summary.omittedDiagnosticCount > 0 && <p>{summary.omittedDiagnosticCount.toLocaleString()} further observations are not displayed.</p>}
      </details>}
    </>}
  </section>;
}
