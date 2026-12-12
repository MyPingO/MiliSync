import { applyUiContentEdits, sameUiContentEncoding, uiContentLimits, validateUiContentEdit } from './ui-content-edits.ts';
import type { UiContentEdit, UiContentKind, UiContentValue } from './ui-content-edits.ts';
import { groupUiContentEdits } from './ui-content-grouping.ts';
import type { LinkedUiControlGroup } from './ui-linked-control-groups.ts';

export type UiContentSource = 'base' | 'local' | 'incoming';
export interface UiContentReview {
  id: string;
  nodeIdentity: string;
  nodeName: string;
  kind: UiContentKind;
  base: UiContentValue;
  local: UiContentValue;
  incoming: UiContentValue;
  source: 'local' | 'incoming' | 'both' | 'conflict';
  encodingConflict: boolean;
  linkedControlCount?: number;
}
export interface UiContentPlan { reviews: UiContentReview[] }
interface Decision { review: UiContentReview; local: UiContentEdit[]; incoming: UiContentEdit[] }
const states = new WeakMap<UiContentPlan, Decision[]>();
const choicePrefix = 'ui-content:';
function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function indexEdits(provided: readonly UiContentEdit[]): Map<string, UiContentEdit> {
  requireCondition(provided.length <= uiContentLimits.edits, 'Too many UI content edits.');
  const indexed = new Map<string, UiContentEdit>();
  for (const candidate of provided) {
    const edit = validateUiContentEdit(candidate);
    requireCondition(!indexed.has(edit.original.identity), 'Duplicate UI content edit.');
    indexed.set(edit.original.identity, edit);
  }
  return indexed;
}
export function planUiContentEdits(localEdits: readonly UiContentEdit[], incomingEdits: readonly UiContentEdit[],
  linkedGroups: readonly LinkedUiControlGroup[] = []): UiContentPlan {
  const local = indexEdits(localEdits), incoming = indexEdits(incomingEdits);
  const identities = [...new Set([...local.keys(), ...incoming.keys()])].sort();
  requireCondition(identities.length <= uiContentLimits.edits, 'Too many combined UI content edits.');
  requireCondition(new Set([...local.values(), ...incoming.values()].map(edit => edit.original.contextFingerprint)).size <= 1,
    'The contributors disagree about the shared UI content context.');
  const units = groupUiContentEdits(local, incoming, linkedGroups);
  const decisions: Decision[] = units.map(unit => {
    const first = unit.local[0], second = unit.incoming[0], original = (first ?? second)!.original;
    requireCondition(!first || !second || (unit.local.length === unit.incoming.length
      && unit.local.every((edit, ordinal) => sameUiContentEncoding(edit.original, unit.incoming[ordinal]!.original))),
    'The contributors disagree about the shared UI content.');
    const identical = first && second && unit.local.every((edit, ordinal) => sameUiContentEncoding(edit.edited, unit.incoming[ordinal]!.edited));
    const review: UiContentReview = {
      id: choicePrefix + unit.identity, nodeIdentity: original.nodeIdentity, nodeName: original.nodeName, kind: original.kind,
      ...(unit.linkedControlCount === undefined ? {} : { linkedControlCount: unit.linkedControlCount }),
      base: original.value, local: first?.edited.value ?? original.value, incoming: second?.edited.value ?? original.value,
      source: first && second ? identical ? 'both' : 'conflict' : first ? 'local' : 'incoming',
      encodingConflict: Boolean(first && second && !identical && Object.is(first.edited.value, second.edited.value)),
    };
    return { review, local: unit.local, incoming: unit.incoming };
  });
  const plan = { reviews: structuredClone(decisions.map(decision => decision.review)) };
  states.set(plan, decisions);
  return plan;
}
export function splitUiContentResolutions(plan: UiContentPlan, resolutions: Record<string, UiContentSource>): {
  ordinary: Record<string, UiContentSource>; selected: UiContentEdit[];
} {
  const decisions = states.get(plan);
  requireCondition(decisions, 'This UI content plan is no longer available. Compare the source files again.');
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Choose an explicit source for each conflict.');
  const conflicts = new Set(decisions.filter(decision => decision.review.source === 'conflict').map(decision => decision.review.id));
  const choices = new Map<string, UiContentSource>();
  const ordinary: Record<string, UiContentSource> = Object.create(null);
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string', 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key);
    requireCondition(descriptor && Object.hasOwn(descriptor, 'value') && ['base', 'local', 'incoming'].includes(descriptor.value), 'Choose an explicit source for each conflict.');
    const source = descriptor.value as UiContentSource;
    if (conflicts.has(key)) choices.set(key, source);
    else {
      requireCondition(!key.startsWith(choicePrefix), 'Unknown UI content merge choice.');
      ordinary[key] = source;
    }
  }
  const selected: UiContentEdit[] = [];
  for (const decision of decisions) {
    const source = decision.review.source === 'conflict' ? choices.get(decision.review.id) : decision.review.source;
    requireCondition(source, 'Resolve every UI content conflict before exporting.');
    if (source === 'base') continue;
    selected.push(...(source === 'incoming' ? decision.incoming : decision.local));
  }
  return { ordinary, selected: structuredClone(selected) };
}
export function resolveUiContentEdits(bytes: Uint8Array, plan: UiContentPlan, resolutions: Record<string, UiContentSource>): Uint8Array {
  const { ordinary, selected } = splitUiContentResolutions(plan, resolutions);
  requireCondition(Object.keys(ordinary).length === 0, 'Unknown merge choice.');
  return applyUiContentEdits(bytes, selected);
}
