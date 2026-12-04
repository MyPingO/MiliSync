import type { ProjectContentDomain } from '../core/project-content.ts';
import { formatBytes } from './format.ts';

export function projectDomainCounts(domain: ProjectContentDomain): string {
  const counts = domain.counts;
  const descriptions: string[] = [];
  function addCount(key: string, singular: string, plural = `${singular}s`): void {
    const amount = counts[key] ?? 0;
    if (amount > 0) descriptions.push(`${amount.toLocaleString()} ${amount === 1 ? singular : plural}`);
  }
  if (domain.key === 'scene') {
    addCount('entities', 'object');
    const decorations = (counts.definitionDecorations ?? 0) + (counts.instanceDecorations ?? 0);
    if (decorations > 0) descriptions.push(`${decorations.toLocaleString()} decorations`);
    addCount('additionalSceneRecords', 'additional scene record');
  } else if (domain.key === 'prefabs') {
    addCount('definitions', 'definition');
  } else if (domain.key === 'ui') {
    addCount('records', 'UI node');
    addCount('declaredRoots', 'root');
    addCount('scriptBindings', 'script link');
  } else if (domain.key === 'node-graphs') {
    addCount('records', 'graph');
    addCount('nodes', 'node');
    addCount('graphVariables', 'graph variable');
  } else if (domain.key === 'scripts') {
    addCount('records', 'script');
    if (counts.sourceBytes) descriptions.push(`${formatBytes(counts.sourceBytes)} of source`);
  } else if (domain.key === 'environment') {
    addCount('configurations', 'environment');
    addCount('lights', 'light');
    addCount('opaqueResourceRecords', 'other resource record');
  }
  if (!descriptions.length) addCount('sections', 'section');
  return descriptions.join(' · ') || 'No records detected';
}

export function projectSectionNames(sectionNumbers: readonly number[]): string[] {
  const names = new Set<string>();
  for (const sectionNumber of sectionNumbers) {
    if ([5, 8, 27].includes(sectionNumber)) names.add('Scene data');
    else if (sectionNumber === 4) names.add('Prefab definitions');
    else if (sectionNumber === 9) names.add('User interface');
    else if (sectionNumber === 10) names.add('Node graphs and variables');
    else if (sectionNumber === 50) names.add('Lua scripts');
    else if (sectionNumber === 15) names.add('Environment and resource settings');
    else if (sectionNumber === 11) names.add('Level settings');
    else names.add('Other save data');
  }
  return [...names];
}
