export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export type TransformProperty = 'position' | 'rotation' | 'scale';
export type MergeSource = 'base' | 'local' | 'incoming';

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
  kind: 'transform' | 'metadata' | 'unsupported';
  label: string;
  description: string;
  entityId?: string;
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
  rootFields?: number[];
}

export interface GilComparison {
  base: GilSummary;
  changed: GilSummary;
  changes: GilChange[];
  blockers: MergeIssue[];
  hasChanges: boolean;
}

export interface MergeChange {
  id: string;
  label: string;
  entityId: string;
  property: TransformProperty;
  base: Vector3;
  local: Vector3;
  incoming: Vector3;
  result: Vector3 | null;
  source: MergeSource | 'both' | 'conflict';
}

export interface TransformConflict {
  id: string;
  kind: 'transform';
  label: string;
  description: string;
  entityId: string;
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

export type MergeConflict = TransformConflict | MetadataConflict;
export type MergeResolutions = Record<string, MergeSource>;

export interface MergePlan {
  base: GilSummary;
  local: GilSummary;
  incoming: GilSummary;
  localChanges: GilChange[];
  incomingChanges: GilChange[];
  changes: MergeChange[];
  conflicts: MergeConflict[];
  blockers: MergeIssue[];
  warnings: string[];
  status: 'ready' | 'conflicts' | 'blocked';
}
