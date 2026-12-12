import { bytesEqual } from './vendor/binary/wire.ts';
import type { LinkedUiControlGroup } from './ui-linked-control-groups.ts';

interface ContentSite {
  identity: string;
  nodeIdentity: string;
  kind: 'text' | 'font-size';
  encoded: Uint8Array;
}
interface ContentEdit {
  original: ContentSite;
  edited: ContentSite;
}
export interface UiContentDecisionUnit<Edit extends ContentEdit> {
  identity: string;
  local: Edit[];
  incoming: Edit[];
  linkedControlCount?: number;
}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Group already validated edits using only the reciprocal families found in the shared baseline. */
export function groupUiContentEdits<Edit extends ContentEdit>(
  local: ReadonlyMap<string, Edit>, incoming: ReadonlyMap<string, Edit>, groups: readonly LinkedUiControlGroup[],
): UiContentDecisionUnit<Edit>[] {
  const identities = [...new Set([...local.keys(), ...incoming.keys()])].sort();
  const consumed = new Set<string>();
  const units: UiContentDecisionUnit<Edit>[] = [];
  for (const group of groups) {
    requireCondition(group.memberIdentities.length >= 2 && group.memberIdentities[0] === group.templateIdentity
      && new Set(group.memberIdentities).size === group.memberIdentities.length, 'Invalid linked UI group membership.');
    for (const kind of ['text', 'font-size'] as const) {
      const members = group.memberIdentities.map(identity => JSON.stringify(['ui-content', identity, kind]));
      const localEdits = members.flatMap(identity => local.has(identity) ? [local.get(identity)!] : []);
      const incomingEdits = members.flatMap(identity => incoming.has(identity) ? [incoming.get(identity)!] : []);
      if (!localEdits.length && !incomingEdits.length) continue;
      requireCondition(members.every(identity => !consumed.has(identity)), 'Overlapping linked UI content groups.');
      const original = (localEdits[0] ?? incomingEdits[0])!.original;
      for (const edits of [localEdits, incomingEdits]) {
        if (!edits.length) continue;
        requireCondition(edits.length === members.length, 'Incomplete linked UI content edit. Every verified template and instance must change together.');
        requireCondition(edits.every((edit, ordinal) => edit.original.identity === members[ordinal]
          && edit.edited.identity === members[ordinal] && edit.original.nodeIdentity === group.memberIdentities[ordinal]
          && edit.edited.nodeIdentity === group.memberIdentities[ordinal] && edit.original.kind === kind && edit.edited.kind === kind
          && bytesEqual(edit.original.encoded, original.encoded)
          && bytesEqual(edit.edited.encoded, edits[0]!.edited.encoded)),
        'Divergent linked UI content values or overrides are unsupported.');
      }
      for (const member of members) consumed.add(member);
      units.push({ identity: members[0]!, local: localEdits, incoming: incomingEdits, linkedControlCount: members.length });
    }
  }
  for (const identity of identities) {
    if (consumed.has(identity)) continue;
    units.push({ identity, local: local.has(identity) ? [local.get(identity)!] : [], incoming: incoming.has(identity) ? [incoming.get(identity)!] : [] });
  }
  return units.sort((first, second) => first.identity < second.identity ? -1 : first.identity > second.identity ? 1 : 0);
}
