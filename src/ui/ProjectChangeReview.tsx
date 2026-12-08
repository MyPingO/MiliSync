import type { ProjectChangeReport, ProjectChangeDomain, ProjectResourceChange } from '../core/project-change-report.ts';
import { Icon } from './Icons.tsx';

export interface ProjectChangeReviewEntry {
  label: string;
  report: ProjectChangeReport;
}

const domainLabels: Record<ProjectChangeDomain, string> = {
  prefabs: 'Prefab', 'scene-objects': 'Placed object', 'additional-scene': 'Additional scene record',
  ui: 'Interface control', 'node-graphs': 'Node graph',
};

function resourceDetails(resource: ProjectResourceChange): string {
  const parts = [domainLabels[resource.domain], resource.change];
  if (resource.componentChangeCount) parts.push(`${resource.componentChangeCount.toLocaleString()} component ${resource.componentChangeCount === 1 ? 'group' : 'groups'} changed`);
  return parts.join(' · ');
}

export function ProjectChangeReview({ reports }: { reports: readonly ProjectChangeReviewEntry[] }) {
  if (!reports.length) return null;
  return <section className="project-change-review" aria-label="Changed resources">
    <div className="panel-heading"><div className="title-with-icon"><Icon name="file" /><h3>Changed resources</h3></div><span className="subtle-tag">Read only</span></div>
    <p className="help-text">These details help locate changes that could not be merged. Identifying a resource does not make its changes safe to export.</p>
    {reports.map(({ label, report }, index) => <article className="project-change-copy" key={`${label}:${index}`}>
      <h4>{label}</h4>
      {report.identical ? <p className="help-text">No byte changes were found against this copy’s comparison version.</p> : <>
        <p className="help-text">{report.sectionChangeCount.toLocaleString()} changed save {report.sectionChangeCount === 1 ? 'section' : 'sections'} · {report.resourceChangeCount.toLocaleString()} identified resource {report.resourceChangeCount === 1 ? 'change' : 'changes'}</p>
        {report.resources.length > 0 && <ul className="project-change-resources">{report.resources.map(resource => <li key={`${resource.domain}:${resource.identity}`}>
          <strong>{resource.name ?? domainLabels[resource.domain]}</strong>
          <span>{resourceDetails(resource)}</span>
          <code style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{resource.identity}</code>
          {resource.omittedChangedFieldCount > 0 && <span className="help-text">{resource.omittedChangedFieldCount.toLocaleString()} additional changed fields omitted.</span>}
          {resource.omittedComponentChangeCount > 0 && <span className="help-text">{resource.omittedComponentChangeCount.toLocaleString()} additional component groups omitted.</span>}
        </li>)}</ul>}
        {report.omittedResourceChangeCount > 0 && <p className="help-text">{report.omittedResourceChangeCount.toLocaleString()} further identified resource changes are not displayed.</p>}
        {report.sections.length > 0 && <details className="project-change-sections"><summary>Changed save sections</summary><ul>{report.sections.map(section => <li key={section.fieldNumber}>
          {section.label} · {section.change} <span className="help-text">(section {section.fieldNumber})</span>
        </li>)}</ul>{report.omittedSectionChangeCount > 0 && <p>{report.omittedSectionChangeCount.toLocaleString()} further changed sections are not displayed.</p>}</details>}
        {report.sectionOrderChanged && <p className="help-text">The order of save sections also changed.</p>}
        {report.containerChanged && !report.sectionChangeCount && <p className="help-text">The save’s container bytes changed.</p>}
      </>}
      {report.diagnosticCount > 0 && <details className="project-change-diagnostics"><summary>{report.diagnosticCount.toLocaleString()} inspection {report.diagnosticCount === 1 ? 'limitation' : 'limitations'}</summary>
        <ul>{report.diagnostics.map((diagnostic, diagnosticIndex) => <li key={`${diagnostic.code}:${diagnosticIndex}`}>{domainLabels[diagnostic.domain]}: {diagnostic.message}</li>)}</ul>
        {report.omittedDiagnosticCount > 0 && <p>{report.omittedDiagnosticCount.toLocaleString()} further limitations are not displayed.</p>}
      </details>}
    </article>)}
    <p className="help-text">Coverage is partial. Some data cannot be assigned to individual resources, and dependencies have not been fully verified.</p>
  </section>;
}
