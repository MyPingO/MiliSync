export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export type TransformProperty = 'position' | 'rotation' | 'scale';
export type MergeSource = 'base' | 'local' | 'incoming';

export interface EntityTransformTarget {
  kind: 'entity';
  entityId: string;
  name: string | null;
}

export interface DecorationTransformTarget {
  kind: 'decoration';
  decorationId: string;
  name: string | null;
  parentEntityId: string;
  parentName: string | null;
  coordinateSpace: 'parent-local';
}

export type TransformTarget = EntityTransformTarget | DecorationTransformTarget;

export interface GilEntitySummary {
  entityId: string;
  assetId: string | null;
  name: string | null;
  transform: Record<TransformProperty, Vector3> | null;
}

export interface GilSummary {
  format: 'gil';
  version: 1;
  byteLength: number;
  fingerprint: string;
  entityCount: number;
  transformEntityCount: number;
  rootFields: number[];
  entities: GilEntitySummary[];
  warnings: string[];
}

export interface GilChange {
  id: string;
  kind: 'transform' | 'addition' | 'metadata' | 'unsupported';
  label: string;
  description: string;
  entityId?: string;
  decorationId?: string;
  target?: TransformTarget;
  property?: TransformProperty;
  before?: Vector3;
  after?: Vector3;
  rootFields?: number[];
}

export interface MergeIssue {
  id: string;
  code: string;
  message: string;
  entityId?: string;
  decorationId?: string;
  target?: TransformTarget;
  rootFields?: number[];
}

export interface GilComparison {
  base: GilSummary;
  changed: GilSummary;
  changes: GilChange[];
  blockers: MergeIssue[];
  hasChanges: boolean;
}

interface TransformMergeValues {
  id: string;
  label: string;
  property: TransformProperty;
  base: Vector3;
  local: Vector3;
  incoming: Vector3;
  result: Vector3 | null;
  source: MergeSource | 'both' | 'conflict';
}

export interface EntityMergeChange extends TransformMergeValues {
  entityId: string;
  decorationId?: never;
  target?: EntityTransformTarget;
}

export interface DecorationMergeChange extends TransformMergeValues {
  entityId?: never;
  decorationId: string;
  target: DecorationTransformTarget;
}

export type MergeChange = EntityMergeChange | DecorationMergeChange;

export interface TransformConflict {
  id: string;
  kind: 'transform';
  label: string;
  description: string;
  entityId: string;
  target?: EntityTransformTarget;
  property: TransformProperty;
  base: Vector3;
  local: Vector3;
  incoming: Vector3;
}

export interface DecorationTransformConflict {
  id: string;
  kind: 'decoration-transform';
  label: string;
  description: string;
  decorationId: string;
  target: DecorationTransformTarget;
  property: TransformProperty;
  base: Vector3;
  local: Vector3;
  incoming: Vector3;
}

export interface MetadataConflict {
  id: 'save-envelope';
  kind: 'metadata';
  label: string;
  description: string;
  rootFields: number[];
  base: string;
  local: string;
  incoming: string;
}

export type MergeConflict = TransformConflict | DecorationTransformConflict | MetadataConflict;
export type MergeResolutions = Record<string, MergeSource>;

export interface StandaloneMergeAddition {
  id: string;
  kind: 'addition';
  source: 'local' | 'incoming';
  entityId: string;
  assetId: string;
  name: string | null;
  registryGroupId: string;
  profile: 'minimal-static';
}

export interface MergePlan {
  base: GilSummary;
  local: GilSummary;
  incoming: GilSummary;
  localChanges: GilChange[];
  incomingChanges: GilChange[];
  changes: MergeChange[];
  additions?: StandaloneMergeAddition[];
  conflicts: MergeConflict[];
  blockers: MergeIssue[];
  warnings: string[];
  status: 'ready' | 'conflicts' | 'blocked';
}
