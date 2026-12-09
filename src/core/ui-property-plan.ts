import { applyUiPropertyEdits, sameUiPropertyEncoding, uiPropertyLimits, validateUiPropertyEdit } from './ui-property-edits.ts';
import type { UiPropertyEdit, UiPropertyKind, UiPropertyPlatform, UiPropertyTuple } from './ui-property-edits.ts';

export type UiPropertySource = 'base' | 'local' | 'incoming';
export interface UiPropertyReview {
  id: string;
  nodeIdentity: string;
  nodeName: string;
  platform: UiPropertyPlatform;
  kind: UiPropertyKind;
  base: UiPropertyTuple;
  local: UiPropertyTuple;
  incoming: UiPropertyTuple;
  source: 'local' | 'incoming' | 'both' | 'conflict';
  encodingConflict: boolean;
}
export interface UiPropertyPlan { reviews: UiPropertyReview[] }
interface Decision { review: UiPropertyReview; local?: UiPropertyEdit; incoming?: UiPropertyEdit }
const states = new WeakMap<UiPropertyPlan, Decision[]>();
const choicePrefix = 'ui-property:';
function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function indexEdits(provided: readonly UiPropertyEdit[]): Map<string, UiPropertyEdit> {
  requireCondition(provided.length <= uiPropertyLimits.edits, 'Too many UI property edits.');
  const indexed = new Map<string, UiPropertyEdit>();
  for (const candidate of provided) {
    const edit = validateUiPropertyEdit(candidate);
    requireCondition(!indexed.has(edit.original.identity), 'Duplicate UI property edit.');
    indexed.set(edit.original.identity, edit);
  }
  return indexed;
}
export function planUiPropertyEdits(localEdits: readonly UiPropertyEdit[], incomingEdits: readonly UiPropertyEdit[]): UiPropertyPlan {
  const local = indexEdits(localEdits), incoming = indexEdits(incomingEdits);
  const identities = [...new Set([...local.keys(), ...incoming.keys()])].sort();
  requireCondition(identities.length <= uiPropertyLimits.edits, 'Too many combined UI property edits.');
  requireCondition(new Set([...local.values(), ...incoming.values()].map(edit => edit.original.contextFingerprint)).size <= 1,
    'The contributors disagree about the shared UI context.');
  const decisions: Decision[] = identities.map(identity => {
    const first = local.get(identity), second = incoming.get(identity), original = (first ?? second)!.original;
    requireCondition(!first || !second || sameUiPropertyEncoding(first.original, second.original), 'The contributors disagree about the shared UI property.');
    const identical = first && second && sameUiPropertyEncoding(first.edited, second.edited);
    const review: UiPropertyReview = {
      id: choicePrefix + identity, nodeIdentity: original.nodeIdentity, nodeName: original.nodeName,
      platform: original.platform, kind: original.kind, base: original.value,
      local: first?.edited.value ?? original.value, incoming: second?.edited.value ?? original.value,
      source: first && second ? identical ? 'both' : 'conflict' : first ? 'local' : 'incoming',
      encodingConflict: Boolean(first && second && !identical && first.edited.value.length === second.edited.value.length
        && first.edited.value.every((value, ordinal) => Object.is(value, second.edited.value[ordinal]))),
    };
    return { review, local: first, incoming: second };
  });
  const plan = { reviews: structuredClone(decisions.map(decision => decision.review)) };
  states.set(plan, decisions);
  return plan;
}
export function splitUiPropertyResolutions(plan: UiPropertyPlan, resolutions: Record<string, UiPropertySource>): {
  ordinary: Record<string, UiPropertySource>; selected: UiPropertyEdit[];
} {
  const decisions = states.get(plan);
  requireCondition(decisions, 'This UI property plan is no longer available. Compare the source files again.');
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Choose an explicit source for each conflict.');
  const conflicts = new Set(decisions.filter(decision => decision.review.source === 'conflict').map(decision => decision.review.id));
  const choices = new Map<string, UiPropertySource>();
  const ordinary: Record<string, UiPropertySource> = Object.create(null);
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string', 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key);
    requireCondition(descriptor && Object.hasOwn(descriptor, 'value') && ['base', 'local', 'incoming'].includes(descriptor.value), 'Choose an explicit source for each conflict.');
    const source = descriptor.value as UiPropertySource;
    if (conflicts.has(key)) choices.set(key, source);
    else {
      requireCondition(!key.startsWith(choicePrefix), 'Unknown UI property merge choice.');
      ordinary[key] = source;
    }
  }
  const selected: UiPropertyEdit[] = [];
  for (const decision of decisions) {
    const source = decision.review.source === 'conflict' ? choices.get(decision.review.id) : decision.review.source;
    requireCondition(source, 'Resolve every UI property conflict before exporting.');
    if (source === 'base') continue;
    selected.push((source === 'incoming' ? decision.incoming : decision.local)!);
  }
  return { ordinary, selected: structuredClone(selected) };
}
export function resolveUiPropertyEdits(bytes: Uint8Array, plan: UiPropertyPlan, resolutions: Record<string, UiPropertySource>): Uint8Array {
  const { ordinary, selected } = splitUiPropertyResolutions(plan, resolutions);
  requireCondition(Object.keys(ordinary).length === 0, 'Unknown merge choice.');
  return applyUiPropertyEdits(bytes, selected);
}
