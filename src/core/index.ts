export { inspectGil, maximumGilBytes } from './gil.ts';
export { compareGil, planMerge, resolveMerge } from './merge.ts';
export { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
export { buildResourceIndex, summarizeResourceIndex, resourceIndexLimits } from './resource-index.ts';
export type {
  ResourceIndex, ResourceIdentity, ResourceCategory, IndexedResource, IndexedComponent,
  IndexedSection, ResourceDependency, ResourceDependencyKind, ResourceIndexDiagnostic,
} from './resource-index.ts';
export type {
  Vector3, TransformProperty, MergeSource, GilEntitySummary, GilSummary, GilChange, MergeIssue,
  GilComparison, MergeChange, TransformConflict, MetadataConflict, MergeConflict, MergeResolutions, MergePlan,
} from './types.ts';
