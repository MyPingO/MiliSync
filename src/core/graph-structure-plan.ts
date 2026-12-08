import { applyControlledGraphEdits, validateControlledGraphEdit } from './graph-structure-edits.ts';
import type { ControlledGraphEdit, GraphChangeSummary, GraphVersionSummary } from './graph-structure-edits.ts';
import { bytesEqual } from './vendor/binary/wire.ts';

export type GraphStructureSource = 'base' | 'local' | 'incoming';
export interface GraphStructureReview {
  id: string;
  identity: string;
  name: string;
  source: 'local' | 'incoming' | 'both' | 'conflict';
  base: GraphVersionSummary;
  local: GraphVersionSummary;
  incoming: GraphVersionSummary;
  localChanges: GraphChangeSummary;
  incomingChanges: GraphChangeSummary;
}
export interface GraphStructurePlan { reviews: GraphStructureReview[] }
interface GraphDecision { review: GraphStructureReview; local?: ControlledGraphEdit; incoming?: ControlledGraphEdit }
const decisionsByPlan = new WeakMap<GraphStructurePlan, GraphDecision[]>();
const maximumCombinedEdits = 256;
const choicePrefix = 'graph-structure:';

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function noChanges(): GraphChangeSummary {
  return { addedNodes: 0, removedNodes: 0, changedNodes: 0, changedConnections: 0, changedVariables: 0, changedAnnotations: 0 };
}
function indexEdits(edits: readonly ControlledGraphEdit[]): Map<string, ControlledGraphEdit> {
  requireCondition(edits.length <= maximumCombinedEdits, 'Too many graph edits.');
  const indexed = new Map<string, ControlledGraphEdit>();
  for (const provided of edits) {
    const edit = validateControlledGraphEdit(provided);
    requireCondition(!indexed.has(edit.identity), 'Duplicate graph edit.');
    indexed.set(edit.identity, edit);
  }
  return indexed;
}
export function planGraphStructureEdits(localEdits: readonly ControlledGraphEdit[], incomingEdits: readonly ControlledGraphEdit[]): GraphStructurePlan {
  const local = indexEdits(localEdits), incoming = indexEdits(incomingEdits);
  const identities = [...new Set([...local.keys(), ...incoming.keys()])].sort();
  requireCondition(identities.length <= maximumCombinedEdits, 'Too many combined graph edits.');
  const decisions: GraphDecision[] = identities.map(identity => {
    const first = local.get(identity), second = incoming.get(identity), available = (first ?? second)!;
    requireCondition(!first || !second || bytesEqual(first.original, second.original), 'The contributors disagree about the shared graph.');
    const source = first && second ? bytesEqual(first.edited, second.edited) ? 'both' : 'conflict' : first ? 'local' : 'incoming';
    const review: GraphStructureReview = {
      id: choicePrefix + identity, identity, name: available.name, source, base: available.base,
      local: first?.next ?? available.base, incoming: second?.next ?? available.base,
      localChanges: first?.changes ?? noChanges(), incomingChanges: second?.changes ?? noChanges(),
    };
    return { review, local: first, incoming: second };
  });
  const plan = { reviews: structuredClone(decisions.map(decision => decision.review)) };
  decisionsByPlan.set(plan, decisions);
  return plan;
}
export function splitGraphStructureResolutions(plan: GraphStructurePlan, resolutions: Record<string, GraphStructureSource>): {
  ordinary: Record<string, GraphStructureSource>; selected: ControlledGraphEdit[];
} {
  const decisions = decisionsByPlan.get(plan);
  requireCondition(decisions, 'This graph plan is no longer available. Compare the source files again.');
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Choose an explicit source for each conflict.');
  const conflicts = new Set(decisions.filter(decision => decision.review.source === 'conflict').map(decision => decision.review.id));
  const ordinary: Record<string, GraphStructureSource> = Object.create(null);
  const choices = new Map<string, GraphStructureSource>();
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string', 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key);
    requireCondition(descriptor && Object.hasOwn(descriptor, 'value') && ['base', 'local', 'incoming'].includes(descriptor.value), 'Choose an explicit source for each conflict.');
    const choice = descriptor.value as GraphStructureSource;
    if (conflicts.has(key)) choices.set(key, choice);
    else {
      requireCondition(!key.startsWith(choicePrefix), 'Unknown graph merge choice.');
      ordinary[key] = choice;
    }
  }
  const selected: ControlledGraphEdit[] = [];
  for (const decision of decisions) {
    const source = decision.review.source === 'conflict' ? choices.get(decision.review.id) : decision.review.source;
    requireCondition(source, 'Resolve every graph conflict before exporting.');
    if (source === 'base') continue;
    selected.push((source === 'incoming' ? decision.incoming : decision.local)!);
  }
  return { ordinary, selected: structuredClone(selected) };
}
export function resolveGraphStructureEdits(bytes: Uint8Array, plan: GraphStructurePlan, resolutions: Record<string, GraphStructureSource>): Uint8Array {
  const { ordinary, selected } = splitGraphStructureResolutions(plan, resolutions);
  requireCondition(Object.keys(ordinary).length === 0, 'Unknown merge choice.');
  return applyControlledGraphEdits(bytes, selected);
}
