export { inspectGil, maximumGilBytes } from './gil.ts';
export { compareGil, planMerge, resolveMerge } from './merge.ts';
export { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
export type {
  Vector3, TransformProperty, MergeSource, GilEntitySummary, GilSummary, GilChange, MergeIssue,
  GilComparison, MergeChange, TransformConflict, MetadataConflict, MergeConflict, MergeResolutions, MergePlan,
} from './types.ts';
