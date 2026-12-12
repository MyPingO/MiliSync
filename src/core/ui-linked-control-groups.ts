import { readContainer } from './vendor/binary/container.ts';
import { bytesEqual, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export interface LinkedUiControlGroup {
  templateRootIdentity: string;
  templateIdentity: string;
  memberIdentities: string[];
}
export interface LinkedUiControlInventory {
  groups: LinkedUiControlGroup[];
  matchedTemplates: number;
  matchedInstances: number;
  missingTemplateReferences: number;
  unmatchedInstances: number;
}
interface UiRecord {
  identity: string;
  parent: string | undefined;
  children: string[];
  index: string | undefined;
  self: string | undefined;
  template: string | undefined;
  related: string[] | undefined;
  valid: boolean;
}
interface Budget { fields: number; references: number; visits: number }
const limits = Object.freeze({ bytes: 64 * 1024 * 1024, nodes: 20_000, fields: 2_000_000,
  references: 500_000, instances: 64, visits: 100_000 });

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function parse(bytes: Uint8Array, budget: Budget): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  budget.fields += fields.length;
  requireCondition(budget.fields <= limits.fields, 'Linked UI inspection exceeded its field budget.');
  return fields;
}
function shape(fields: readonly WireField[]): string {
  return fields.map(field => field.fieldNumber + ':' + field.wireType).join(',');
}
function single(fields: readonly WireField[], number: number): WireField | undefined {
  const matches = fields.filter(field => field.fieldNumber === number);
  requireCondition(matches.length <= 1, 'Duplicate linked UI metadata field.');
  return matches[0];
}
function integer(field: WireField | undefined): string | undefined {
  if (!field || field.wireType !== 0) return undefined;
  const value = readUnsignedValue(field);
  return value > 0n && value <= 0xffffffffn && bytesEqual(field.encoded, encodeUnsignedField(field.fieldNumber, value))
    ? String(value) : undefined;
}
function recordReference(budget: Budget, value: bigint): string {
  budget.references++;
  requireCondition(budget.references <= limits.references && value > 0n && value <= 0xffffffffn,
    'Invalid or excessive linked UI references.');
  return String(value);
}
function referenceList(fields: readonly WireField[], budget: Budget): string[] {
  const identities: string[] = [];
  for (const field of fields) {
    if (field.wireType === 0) {
      const identity = integer(field);
      requireCondition(identity, 'Invalid linked UI reference encoding.');
      identities.push(recordReference(budget, BigInt(identity)));
      continue;
    }
    requireCondition(field.wireType === 2, 'Unsupported linked UI reference list.');
    let value = 0n, shift = 0n, start = 0;
    for (const [offset, byte] of field.value.entries()) {
      value |= BigInt(byte & 127) << shift;
      if ((byte & 128) === 0) {
        requireCondition(bytesEqual(field.value.subarray(start, offset + 1), encodeUnsignedVarint(value)),
          'Noncanonical linked UI reference.');
        identities.push(recordReference(budget, value));
        value = 0n; shift = 0n; start = offset + 1;
      } else {
        shift += 7n;
        requireCondition(shift < 35n, 'Linked UI reference exceeds 32 bits.');
      }
    }
    requireCondition(shift === 0n, 'Truncated linked UI reference.');
  }
  requireCondition(new Set(identities).size === identities.length, 'Duplicate linked UI reference.');
  return identities;
}
function inspectRecord(field: WireField, budget: Budget): UiRecord {
  requireCondition(field.wireType === 2, 'Unsupported UI control record.');
  const fields = parse(field.value, budget), identity = integer(single(fields, 501));
  requireCondition(identity, 'Invalid linked UI control identity.');
  const parentField = single(fields, 504), parent = integer(parentField);
  const record: UiRecord = { identity, parent, children: referenceList(fields.filter(part => part.fieldNumber === 503), budget),
    index: undefined, self: undefined, template: undefined, related: undefined, valid: !parentField || Boolean(parent) };
  const observed = new Set<string>();
  for (const info of fields.filter(part => part.fieldNumber === 502)) {
    if (info.wireType !== 2) { record.valid = false; continue; }
    const parts = parse(info.value, budget);
    const selector = integer(single(parts, 501)) + ':' + integer(single(parts, 502));
    const expected = { '1:5': 11, '2:6': 12, '3:3': 13, '4:4': 14 }[selector];
    if (expected === undefined) continue;
    if (observed.has(selector) || shape(parts) !== expected + ':2,501:0,502:0') { record.valid = false; continue; }
    observed.add(selector);
    const payload = parse(parts[0]!.value, budget);
    if (selector === '4:4') {
      if (shape(payload) !== '501:2') { record.valid = false; continue; }
      record.related = referenceList(payload, budget);
      if (!record.related.length || record.related.length > limits.instances) record.valid = false;
      continue;
    }
    const value = shape(payload) === '501:0' ? integer(payload[0]) : undefined;
    if (!value) { record.valid = false; continue; }
    if (selector === '1:5') record.self = value;
    else if (selector === '2:6') record.index = value;
    else record.template = value;
  }
  return record;
}

/** Read-only observed reciprocal template/instance profile. No writes, merge authorization, or reference-closure claim. */
export function inspectLinkedUiControlGroups(bytes: Uint8Array): LinkedUiControlInventory {
  requireCondition(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= limits.bytes,
    'Linked UI inspection requires a nonempty GIL of at most 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'Linked UI inspection requires a GIL.');
  const budget: Budget = { fields: 0, references: 0, visits: 0 };
  const root = single(parse(container.payload, budget), 9);
  const inventory: LinkedUiControlInventory = { groups: [], matchedTemplates: 0, matchedInstances: 0,
    missingTemplateReferences: 0, unmatchedInstances: 0 };
  if (!root) return inventory;
  requireCondition(root.wireType === 2, 'Unsupported linked UI collection.');
  const controls = parse(root.value, budget).filter(field => field.fieldNumber === 502);
  requireCondition(controls.length <= limits.nodes, 'Linked UI inspection exceeded its control budget.');
  const records = new Map<string, UiRecord>();
  const reverse = new Map<string, string[]>();
  for (const field of controls) {
    const record = inspectRecord(field, budget);
    requireCondition(!records.has(record.identity), 'Duplicate linked UI control identity.');
    records.set(record.identity, record);
    if (record.template) {
      const instances = reverse.get(record.template) ?? [];
      instances.push(record.identity);
      reverse.set(record.template, instances);
    }
  }
  for (const [template, instances] of reverse) {
    if (!records.has(template)) inventory.missingTemplateReferences += instances.length;
  }
  const candidates: { groups: LinkedUiControlGroup[]; instances: number }[] = [];
  for (const source of records.values()) {
    const instanceIdentities = source.related;
    if (!source.valid || source.parent || source.template || !instanceIdentities?.length) continue;
    const backlinks = reverse.get(source.identity) ?? [];
    if (backlinks.length !== instanceIdentities.length || backlinks.some(identity => !instanceIdentities.includes(identity))) continue;
    const instances = instanceIdentities.map(identity => records.get(identity));
    if (instances.some(instance => !instance?.valid || !instance.parent || instance.template !== source.identity || instance.related
      || !records.get(instance.parent)?.children.includes(instance.identity))) continue;
    const pending = [[source, ...instances as UiRecord[]]], visited = new Set<string>();
    const groups: LinkedUiControlGroup[] = [];
    let valid = true;
    while (pending.length && valid) {
      const members = pending.pop()!, template = members[0]!;
      budget.visits += members.length;
      requireCondition(budget.visits <= limits.visits, 'Linked UI inspection exceeded its traversal budget.');
      if (!template.index || members.some(member => !member.valid || member.self !== member.identity || member.index !== template.index
        || visited.has(member.identity) || member.children.length !== template.children.length
        || (groups.length > 0 && (member.related || member.template)))) { valid = false; break; }
      for (const member of members) visited.add(member.identity);
      groups.push({ templateRootIdentity: source.identity, templateIdentity: template.identity, memberIdentities: members.map(member => member.identity) });
      const childRows = members.map(member => member.children.map(identity => records.get(identity)));
      if (childRows.some((children, ordinal) => children.some(child => !child || child.parent !== members[ordinal]!.identity)
        || new Set(children.map(child => child?.index)).size !== children.length)) { valid = false; break; }
      for (let ordinal = template.children.length - 1; ordinal >= 0; ordinal--) pending.push(childRows.map(children => children[ordinal]!));
    }
    if (valid) candidates.push({ groups, instances: instanceIdentities.length });
  }
  const occurrences = new Map<string, number>();
  for (const candidate of candidates) for (const group of candidate.groups) for (const identity of group.memberIdentities)
    occurrences.set(identity, (occurrences.get(identity) ?? 0) + 1);
  for (const candidate of candidates) {
    if (candidate.groups.some(group => group.memberIdentities.some(identity => occurrences.get(identity) !== 1))) continue;
    inventory.groups.push(...candidate.groups);
    inventory.matchedTemplates++;
    inventory.matchedInstances += candidate.instances;
  }
  inventory.unmatchedInstances = [...reverse.values()].reduce((count, instances) => count + instances.length, 0) - inventory.matchedInstances;
  return inventory;
}
