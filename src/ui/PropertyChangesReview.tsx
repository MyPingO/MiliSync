import type { ReactNode } from 'react';
import type { MergeResolutions, MergeSource } from '../core/types';
import { Icon } from './Icons';

export interface PropertyReviewItem<Value> {
  id: string;
  title: string;
  context: string;
  identity: string;
  base: Value;
  local: Value;
  incoming: Value;
  source: 'local' | 'incoming' | 'both' | 'conflict';
  encodingConflict: boolean;
}

interface PropertyChangesReviewProps<Value> {
  items: readonly PropertyReviewItem<Value>[];
  heading: string;
  conflictHeading: string;
  conflictRegion: string;
  description: string;
  conflictDescription: string;
  resolutions: MergeResolutions;
  disabled: boolean;
  renderValue: (value: Value) => ReactNode;
  onResolve: (identity: string, source: MergeSource) => void;
}

const sourceLabels: Record<MergeSource, string> = {
  base: 'Shared starting version', local: 'My copy', incoming: 'Teammate copy',
};

export function PropertyChangesReview<Value>({ items, heading, conflictHeading, conflictRegion, description,
  conflictDescription, resolutions, disabled, renderValue, onResolve }: PropertyChangesReviewProps<Value>) {
  const automatic = items.filter(item => item.source !== 'conflict');
  const conflicts = items.filter(item => item.source === 'conflict');
  return <>
    {automatic.length > 0 && <section className="panel structural-review property-review" aria-label={heading}>
      <div className="panel-heading"><h3>{heading}</h3><span className="count-badge">{automatic.length}</span></div>
      <ul>{automatic.map(item => <li key={item.id}><div>
        <strong>{item.title}</strong><p>{item.context}</p><code className="property-identity">{item.identity}</code>
        <p>{item.source === 'both' ? 'Both copies' : sourceLabels[item.source as 'local' | 'incoming']}</p>
        <div className="property-value-change"><div>{renderValue(item.base)}</div><Icon name="arrow" size={12} />
          <div>{renderValue(item.source === 'incoming' ? item.incoming : item.local)}</div></div>
      </div></li>)}</ul>
      <p className="help-text">{description}</p>
    </section>}
    {conflicts.length > 0 && <section className="conflict-section property-review" aria-label={conflictRegion}>
      <div className="section-heading"><div><h2>{conflictHeading}</h2><p>{conflictDescription}</p></div>
        <span className="subtle-tag">{conflicts.filter(item => resolutions[item.id]).length} / {conflicts.length} decided</span></div>
      {conflicts.map(item => <fieldset key={item.id}
        className={`conflict-card ${resolutions[item.id] ? 'conflict-decided' : ''}`}
        aria-label={`${item.title} · ${item.context} · ${item.identity}`} disabled={disabled}>
        <legend><Icon name="merge" size={17} /><span className="conflict-title">{item.title}</span>
          {resolutions[item.id] && <span className="decision-check"><Icon name="check" size={14} />Decided</span>}</legend>
        <p className="conflict-description">{item.context}</p><code className="property-identity">{item.identity}</code>
        {item.encodingConflict && <p className="conflict-description">The displayed values agree, but their saved encodings differ. Choose one complete version.</p>}
        <div className="conflict-choices">{(['base', 'local', 'incoming'] as const).map(source => <label key={source}
          className={`conflict-choice ${resolutions[item.id] === source ? 'chosen' : ''}`}>
          <div><input type="radio" name={`conflict-${item.id}`} value={source}
            checked={resolutions[item.id] === source} onChange={() => onResolve(item.id, source)} />
            <strong>{sourceLabels[source]}</strong></div>
          <div className="property-choice-value">{renderValue(item[source])}</div>
        </label>)}</div>
      </fieldset>)}
    </section>}
  </>;
}
