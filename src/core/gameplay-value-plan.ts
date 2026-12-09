import { applyGameplayValueEdits, sameGameplayContext, sameGameplayEncoding, sameGameplayValue } from './gameplay-values.ts';
import type { GameplayValue, GameplayValueEdit, GameplayValueKind } from './gameplay-values.ts';

export type GameplayValueSource = 'base' | 'local' | 'incoming';
export interface GameplayValueReview {
  id: string;
  kind: GameplayValueKind;
  owner: string;
  name: string;
  base: GameplayValue;
  local: GameplayValue;
  incoming: GameplayValue;
  source: 'local' | 'incoming' | 'both' | 'conflict';
  memberCount: number;
  encodingConflict: boolean;
}
interface Decision {
  review: GameplayValueReview;
  local?: GameplayValueEdit;
  incoming?: GameplayValueEdit;
}
export interface GameplayValuePlan { reviews: GameplayValueReview[] }
const states = new WeakMap<GameplayValuePlan, Decision[]>();
const maximumEdits = 2_048;
function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function indexEdits(edits: readonly GameplayValueEdit[]): Map<string, GameplayValueEdit> {
  const indexed = new Map<string, GameplayValueEdit>();
  for (const edit of edits) {
    requireCondition(sameGameplayContext(edit.original, edit.edited) && !sameGameplayValue(edit.original.value, edit.edited.value), 'Invalid gameplay value edit.');
    requireCondition(!indexed.has(edit.original.identity), 'Duplicate gameplay value edit.');
    indexed.set(edit.original.identity, structuredClone(edit));
  }
  return indexed;
}
export function planGameplayValueEdits(localEdits: readonly GameplayValueEdit[], incomingEdits: readonly GameplayValueEdit[]): GameplayValuePlan {
  const local = indexEdits(localEdits), incoming = indexEdits(incomingEdits);
  const identities = [...new Set([...local.keys(), ...incoming.keys()])].sort();
  requireCondition(identities.length <= maximumEdits, 'Too many combined gameplay value edits.');
  const decisions: Decision[] = identities.map(identity => {
    const first = local.get(identity), second = incoming.get(identity);
    const original = (first ?? second)!.original;
    requireCondition(!first || !second || sameGameplayEncoding(first.original, second.original), 'The contributors disagree about the shared gameplay value.');
    const identical = first && second && sameGameplayEncoding(first.edited, second.edited);
    const review: GameplayValueReview = {
      id: 'gameplay-value:' + identity, kind: original.kind, owner: original.owner, name: original.name,
      base: original.value, local: first?.edited.value ?? original.value, incoming: second?.edited.value ?? original.value,
      source: first && second ? identical ? 'both' : 'conflict' : first ? 'local' : 'incoming',
      memberCount: original.members.length, encodingConflict: Boolean(first && second && !identical && sameGameplayValue(first.edited.value, second.edited.value)),
    };
    return { review, local: first, incoming: second };
  });
  const plan = { reviews: structuredClone(decisions.map(decision => decision.review)) };
  states.set(plan, decisions);
  return plan;
}
export function splitGameplayValueResolutions(plan: GameplayValuePlan, resolutions: Record<string, GameplayValueSource>): {
  ordinary: Record<string, GameplayValueSource>; selected: GameplayValueEdit[];
} {
  const decisions = states.get(plan);
  requireCondition(decisions, 'This gameplay value plan is no longer available. Compare the source files again.');
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Choose an explicit source for each conflict.');
  const ordinary: Record<string, GameplayValueSource> = Object.create(null);
  const choices = new Map<string, GameplayValueSource>();
  const conflicts = new Set(decisions.filter(decision => decision.review.source === 'conflict').map(decision => decision.review.id));
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string', 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key);
    requireCondition(descriptor && Object.hasOwn(descriptor, 'value') && ['base', 'local', 'incoming'].includes(descriptor.value), 'Choose an explicit source for each conflict.');
    const value = descriptor.value as GameplayValueSource;
    if (conflicts.has(key)) choices.set(key, value);
    else {
      requireCondition(!key.startsWith('gameplay-value:'), 'Unknown gameplay merge choice.');
      ordinary[key] = value;
    }
  }
  const selected: GameplayValueEdit[] = [];
  for (const decision of decisions) {
    const source = decision.review.source === 'conflict' ? choices.get(decision.review.id) : decision.review.source;
    requireCondition(source, 'Resolve every gameplay value conflict before exporting.');
    if (source === 'base') continue;
    selected.push((source === 'incoming' ? decision.incoming : decision.local)!);
  }
  return { ordinary, selected: structuredClone(selected) };
}
export function resolveGameplayValueEdits(bytes: Uint8Array, plan: GameplayValuePlan, resolutions: Record<string, GameplayValueSource>): Uint8Array {
  const { ordinary, selected } = splitGameplayValueResolutions(plan, resolutions);
  requireCondition(Object.keys(ordinary).length === 0, 'Unknown merge choice.');
  return applyGameplayValueEdits(bytes, selected);
}
