import type { GraphStructureReview } from '../core/graph-structure-plan';
import type { MergeResolutions, MergeSource } from '../core/types';
import { Icon } from './Icons';

const sourceLabels: Record<MergeSource, string> = {
  base: 'Shared starting version', local: 'My copy', incoming: 'Teammate copy',
};

function changeDescription(changes: GraphStructureReview['localChanges']): string {
  const descriptions: [number, string, string][] = [
    [changes.addedNodes, 'added node', 'added nodes'],
    [changes.removedNodes, 'removed node', 'removed nodes'],
    [changes.changedNodes, 'changed node', 'changed nodes'],
    [changes.changedConnections, 'connection change', 'connection changes'],
    [changes.changedVariables, 'variable change', 'variable changes'],
    [changes.changedAnnotations, 'annotation change', 'annotation changes'],
  ];
  return descriptions.filter(([count]) => count > 0)
    .map(([count, singular, plural]) => `${count} ${count === 1 ? singular : plural}`).join(' · ')
    || 'Graph record order changed';
}

function graphSize(summary: GraphStructureReview['base']): string {
  return `${summary.nodes} ${summary.nodes === 1 ? 'node' : 'nodes'} · ${summary.connections} ${summary.connections === 1 ? 'connection' : 'connections'}`;
}

export function GraphReview({ reviews, resolutions, disabled, onResolve }: {
  reviews: readonly GraphStructureReview[];
  resolutions: MergeResolutions;
  disabled: boolean;
  onResolve: (identity: string, source: MergeSource) => void;
}) {
  const automatic = reviews.filter(review => review.source !== 'conflict');
  const conflicts = reviews.filter(review => review.source === 'conflict');
  return <>
    {automatic.length > 0 && <section className="panel structural-review graph-review" aria-label="Graph changes">
      <div className="panel-heading"><h3>Graph changes</h3><span className="count-badge">{automatic.length}</span></div>
      <ul>{automatic.map(review => <li key={review.id}><div>
        <strong>{review.name}</strong><code className="graph-identity">{review.identity}</code>
        <p>{review.source === 'both' ? 'Both copies' : sourceLabels[review.source as 'local' | 'incoming']} · {graphSize(review.source === 'incoming' ? review.incoming : review.local)}</p>
        <p>{changeDescription(review.source === 'incoming' ? review.incomingChanges : review.localChanges)}</p>
      </div></li>)}</ul>
      <p className="help-text">Each selected graph stays together, including its nodes, connections and values. Test the combined graphs in Miliastra.</p>
    </section>}
    {conflicts.length > 0 && <section className="conflict-section graph-review" aria-label="Graph conflicts">
      <div className="section-heading"><div><h2>Choose complete graphs</h2>
        <p>Choosing a graph keeps that version’s full graph. Other supported changes are reviewed separately.</p></div>
        <span className="subtle-tag">{conflicts.filter(review => resolutions[review.id]).length} / {conflicts.length} decided</span></div>
      {conflicts.map(review => <fieldset key={review.id}
        className={`conflict-card ${resolutions[review.id] ? 'conflict-decided' : ''}`}
        aria-label={`${review.name} · ${review.identity}`} disabled={disabled}>
        <legend><Icon name="merge" size={17} /><span className="conflict-title">{review.name}</span>
          {resolutions[review.id] && <span className="decision-check"><Icon name="check" size={14} />Decided</span>}</legend>
        <code className="graph-identity">{review.identity}</code>
        <p className="conflict-description">Both creators changed this graph. Choose one complete version so its nodes, connections and values stay together.</p>
        <div className="conflict-choices">{(['base', 'local', 'incoming'] as const).map(source => <label key={source}
          className={`conflict-choice ${resolutions[review.id] === source ? 'chosen' : ''}`}>
          <div><input type="radio" name={`conflict-${review.id}`} value={source}
            checked={resolutions[review.id] === source} onChange={() => onResolve(review.id, source)} />
            <strong>{sourceLabels[source]}</strong></div>
          <p>{graphSize(review[source])}</p>
          {source !== 'base' && <p>{changeDescription(source === 'local' ? review.localChanges : review.incomingChanges)}</p>}
        </label>)}</div>
      </fieldset>)}
    </section>}
  </>;
}
