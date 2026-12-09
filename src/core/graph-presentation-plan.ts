import { applyGraphPresentationEdits, graphPresentationLimits, sameGraphPresentationValue, validateGraphPresentationEdit } from './graph-presentation-edits.ts';
import type { GraphPresentationEdit, GraphPresentationProperty, GraphPresentationValue } from './graph-presentation-edits.ts';
import { bytesEqual } from './vendor/binary/wire.ts';

export type GraphPresentationSource = 'base' | 'local' | 'incoming';
export interface GraphPresentationReview {
  id: string;
  identity: string;
  graphIdentity: string;
  graphName: string;
  nodeIdentity: string;
  property: GraphPresentationProperty;
  base: GraphPresentationValue;
  local: GraphPresentationValue;
  incoming: GraphPresentationValue;
  source: 'local' | 'incoming' | 'both' | 'conflict';
  encodingConflict: boolean;
}
export interface GraphPresentationPlan { reviews: GraphPresentationReview[] }
interface PresentationDecision { review: GraphPresentationReview; local?: GraphPresentationEdit; incoming?: GraphPresentationEdit }
const decisionsByPlan = new WeakMap<GraphPresentationPlan, PresentationDecision[]>();
const choicePrefix = 'graph-presentation:';

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function indexEdits(edits: readonly GraphPresentationEdit[]): Map<string, GraphPresentationEdit> {
  requireCondition(edits.length <= graphPresentationLimits.edits, 'Too many graph presentation edits.');
  const indexed = new Map<string, GraphPresentationEdit>();
  for (const provided of edits) {
    const edit = validateGraphPresentationEdit(provided);
    requireCondition(!indexed.has(edit.identity), 'Duplicate graph presentation edit.');
    indexed.set(edit.identity, edit);
  }
  return indexed;
}
function verifySharedContexts(edits: readonly GraphPresentationEdit[]): void {
  const nodes = new Map<string, GraphPresentationEdit>(), graphs = new Map<string, GraphPresentationEdit>();
  for (const edit of edits) {
    const nodeIdentity = JSON.stringify([edit.graphIdentity, edit.nodeIdentity]), previousNode = nodes.get(nodeIdentity), previousGraph = graphs.get(edit.graphIdentity);
    requireCondition(!previousNode || bytesEqual(previousNode.original, edit.original), 'Graph presentation edits disagree about their shared node.');
    requireCondition(!previousGraph || previousGraph.graphContextFingerprint === edit.graphContextFingerprint
      && bytesEqual(previousGraph.graphDescriptor, edit.graphDescriptor), 'Graph presentation edits disagree about their shared graph context.');
    nodes.set(nodeIdentity, edit); graphs.set(edit.graphIdentity, edit);
  }
}

/** Select complete node positions and attached annotations independently, with private source decisions. */
export function planGraphPresentationEdits(localEdits: readonly GraphPresentationEdit[], incomingEdits: readonly GraphPresentationEdit[]): GraphPresentationPlan {
  const local = indexEdits(localEdits), incoming = indexEdits(incomingEdits);
  verifySharedContexts([...local.values(), ...incoming.values()]);
  const identities = [...new Set([...local.keys(), ...incoming.keys()])].sort();
  requireCondition(identities.length <= graphPresentationLimits.edits, 'Too many combined graph presentation edits.');
  const decisions: PresentationDecision[] = identities.map(identity => {
    const first = local.get(identity), second = incoming.get(identity), available = (first ?? second)!;
    const identical = first && second && bytesEqual(first.edited, second.edited);
    const review: GraphPresentationReview = {
      id: choicePrefix + identity, identity, graphIdentity: available.graphIdentity, graphName: available.graphName,
      nodeIdentity: available.nodeIdentity, property: available.property, base: available.base,
      local: first ? first.next : available.base, incoming: second ? second.next : available.base,
      source: first && second ? identical ? 'both' : 'conflict' : first ? 'local' : 'incoming',
      encodingConflict: Boolean(first && second && !identical && sameGraphPresentationValue(first.next, second.next)),
    };
    return { review, local: first, incoming: second };
  });
  const plan = { reviews: structuredClone(decisions.map(decision => decision.review)) };
  decisionsByPlan.set(plan, decisions);
  return plan;
}

export function splitGraphPresentationResolutions(plan: GraphPresentationPlan, resolutions: Record<string, GraphPresentationSource>): {
  ordinary: Record<string, GraphPresentationSource>; selected: GraphPresentationEdit[];
} {
  const decisions = decisionsByPlan.get(plan);
  requireCondition(decisions, 'This graph presentation plan is no longer available. Compare the source files again.');
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Choose an explicit source for each conflict.');
  const ordinary: Record<string, GraphPresentationSource> = Object.create(null), choices = new Map<string, GraphPresentationSource>();
  const conflicts = new Set(decisions.filter(decision => decision.review.source === 'conflict').map(decision => decision.review.id));
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string', 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key);
    requireCondition(descriptor && Object.hasOwn(descriptor, 'value') && ['base', 'local', 'incoming'].includes(descriptor.value), 'Choose an explicit source for each conflict.');
    const choice = descriptor.value as GraphPresentationSource;
    if (conflicts.has(key)) choices.set(key, choice);
    else {
      requireCondition(!key.startsWith(choicePrefix), 'Unknown graph presentation merge choice.');
      ordinary[key] = choice;
    }
  }
  const selected: GraphPresentationEdit[] = [];
  for (const decision of decisions) {
    const source = decision.review.source === 'conflict' ? choices.get(decision.review.id) : decision.review.source;
    requireCondition(source, 'Resolve every graph presentation conflict before exporting.');
    if (source !== 'base') selected.push((source === 'incoming' ? decision.incoming : decision.local)!);
  }
  return { ordinary, selected: structuredClone(selected) };
}

export function resolveGraphPresentationEdits(bytes: Uint8Array, plan: GraphPresentationPlan, resolutions: Record<string, GraphPresentationSource>): Uint8Array {
  const { ordinary, selected } = splitGraphPresentationResolutions(plan, resolutions);
  requireCondition(Object.keys(ordinary).length === 0, 'Unknown merge choice.');
  return applyGraphPresentationEdits(bytes, selected);
}
