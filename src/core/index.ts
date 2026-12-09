export { inspectGil, maximumGilBytes } from './gil.ts';
export { compareGil, planMerge, resolveMerge } from './merge.ts';
export { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
export { buildResourceIndex, summarizeResourceIndex, resourceIndexLimits } from './resource-index.ts';
export { planObjectStructureMerge, summarizeObjectStructurePlan, objectStructureLimits } from './object-structure.ts';
export type {
  ObjectStructurePlan, ObjectStructureOperation, ObjectStructureOperationKind, ObjectStructureConflict,
  ObjectStructureSourceSummary, ObjectStructureDependencyImpact, ObjectStructureIssue,
  ObjectRecordObservation, ObjectRecordPresence, ObjectRecordChange, ObjectDependencySummary,
} from './object-structure.ts';
export type {
  ResourceIndex, ResourceIdentity, ResourceCategory, IndexedResource, IndexedComponent,
  IndexedSection, ResourceDependency, ResourceDependencyKind, ResourceIndexDiagnostic,
} from './resource-index.ts';
export type {
  Vector3, TransformProperty, MergeSource, GilEntitySummary, GilSummary, GilChange, MergeIssue,
  EntityTransformTarget, DecorationTransformTarget, TransformTarget, EntityMergeChange, DecorationMergeChange,
  GilComparison, MergeChange, TransformConflict, DecorationTransformConflict, MetadataConflict, MergeConflict, MergeResolutions, MergePlan,
} from './types.ts';

export { planDesktopMerge, resolveDesktopMerge } from './unified-standalone.ts';
export type { DesktopMergePlan, DesktopMergeConflict, WholeObjectConflict, StructuralMergeOperation } from './unified-standalone.ts';

export { inspectProjectContent, projectContentLimits } from './project-content.ts';
export type { ProjectContentSummary, ProjectContentDomain, ProjectContentDomainKey, ProjectContentSection, ProjectContentDiagnostic } from './project-content.ts';
export { planProjectMerge, resolveProjectMerge, projectMergeLimits } from './project-merge.ts';
export type { ProjectMergePlan, ProjectPreservation } from './project-merge.ts';

export type { LuaSourceEdit, LuaSourceConflict, LuaConflictSource } from './lua-source-merge.ts';

export { auditNativeDescriptorChanges } from './native-descriptor-audit.ts';
export type { NativeDescriptorAudit, NativeDescriptorRootAudit } from './native-descriptor-audit.ts';

export { planControlledProjectMerge, resolveControlledProjectMerge } from './controlled-project-merge.ts';
export type { GameplayValue, GameplayValueKind } from './gameplay-values.ts';
export type { GameplayValueReview } from './gameplay-value-plan.ts';
export type { ControlledProjectInputs, ControlledProjectSummary } from './controlled-project-inputs.ts';

export { inspectProjectChanges } from './project-change-report.ts';
export type { ProjectChangeReport } from './project-change-report.ts';
export { controlledGraphChangeIdentities, hasControlledGraphChanges, stripControlledGraphEdits, applyControlledGraphEdits } from './graph-structure-edits.ts';
export type { ControlledGraphEdit } from './graph-structure-edits.ts';
export { planGraphStructureEdits, splitGraphStructureResolutions, resolveGraphStructureEdits } from './graph-structure-plan.ts';
export type { GraphStructureReview, GraphStructurePlan } from './graph-structure-plan.ts';
export type { GameplayVectorValue, GameplayListValue, GameplayListElementType } from './gameplay-value-data.ts';
export { sameGameplayValue } from './gameplay-value-data.ts';
export type { GraphPresentationReview, GraphPresentationPlan } from './graph-presentation-plan.ts';
export type { GraphPresentationProperty, GraphNodePosition, GraphNodeAnnotation, GraphPresentationValue } from './graph-presentation-edits.ts';
export type { UiPropertyReview, UiPropertyPlan } from './ui-property-plan.ts';
export type { UiPropertyKind, UiPropertyTuple, UiPropertyPlatform } from './ui-property-edits.ts';
