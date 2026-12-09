import { useState } from 'react';
import type { LuaSourceConflict } from '../core/lua-source-merge';
import type { MergeResolutions, MergeSource } from '../core/types';
import { Icon } from './Icons';

const sources = ['base', 'local', 'incoming'] as const;
const sourceLabels: Record<MergeSource, string> = {
  base: 'Shared starting version', local: 'My copy', incoming: 'Teammate copy',
};

export function LuaSourceText({ text, summary = 'View complete source' }: { text: string; summary?: string }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="lua-source-preview" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{summary}</summary>
    {expanded && <pre>{text || '(Empty source)'}</pre>}
  </details>;
}

export function LuaConflictReview({ conflicts, resolutions, disabled, onResolve }: {
  conflicts: readonly LuaSourceConflict[];
  resolutions: MergeResolutions;
  disabled: boolean;
  onResolve: (identity: string, source: MergeSource) => void;
}) {
  return <section className="conflict-section lua-conflict-review" aria-label="Lua source conflicts">
    <div className="section-heading"><div><h2>Choose complete Lua sources</h2>
      <p>These edits overlap or cannot be matched unambiguously. Choose one complete source for each script.</p></div>
      <span className="subtle-tag">{conflicts.filter(conflict => resolutions[conflict.id]).length} / {conflicts.length} decided</span>
    </div>
    {conflicts.map(conflict => <fieldset key={conflict.id} className={'conflict-card' + (resolutions[conflict.id] ? ' conflict-decided' : '')}
      aria-label={(conflict.name || conflict.filename) + ' · Script ' + conflict.identity} disabled={disabled}>
      <legend><Icon name="merge" size={17} /><span className="conflict-title">{conflict.name || conflict.filename}</span>
        {resolutions[conflict.id] && <span className="decision-check"><Icon name="check" size={14} />Decided</span>}
      </legend>
      <p className="decoration-target-context">{conflict.filename} · Script {conflict.identity}</p>
      <div className="conflict-choices">{sources.map(source => <div className="lua-source-choice" key={source}>
        <label className={'conflict-choice' + (resolutions[conflict.id] === source ? ' chosen' : '')}>
          <div><input type="radio" name={'conflict-' + conflict.id} value={source}
            checked={resolutions[conflict.id] === source} onChange={() => onResolve(conflict.id, source)} />
            <strong>{sourceLabels[source]}</strong></div>
          <span>{conflict.sources[source].bytes.toLocaleString()} bytes</span>
        </label>
        <LuaSourceText text={conflict.sources[source].text} />
      </div>)}</div>
    </fieldset>)}
  </section>;
}
