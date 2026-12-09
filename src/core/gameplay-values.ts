import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { createGameplayValueReadBudget, decodeGameplayGraphValue, sameGameplayValue } from './gameplay-value-data.ts';
import type { GameplayScalarValue, GameplayValue, GameplayValueReadBudget } from './gameplay-value-data.ts';

export { sameGameplayValue } from './gameplay-value-data.ts';
export type { GameplayListElementType, GameplayListValue, GameplayScalarValue, GameplayValue, GameplayVectorValue } from './gameplay-value-data.ts';

export type GameplayValueKind = 'node-input' | 'graph-variable' | 'custom-variable';
export interface GameplayValueMember {
  path: number[];
  context: Uint8Array[];
  encoded: Uint8Array;
}
export interface GameplayValueSite {
  identity: string;
  kind: GameplayValueKind;
  owner: string;
  name: string;
  value: GameplayValue;
  members: GameplayValueMember[];
}
export interface GameplayValueEdit {
  original: GameplayValueSite;
  edited: GameplayValueSite;
}
interface LocatedField { field: WireField; path: number[] }
interface RecordLocation { location: LocatedField; parts: LocatedField[]; identity: bigint; reference: bigint; exactReference: boolean }
const maximumBytes = 64 * 1024 * 1024;
const maximumSites = 20_000;
const maximumEdits = 2_048;
const maximumLinkedInstances = 256;
const maximumCustomMembers = 20_000;
const maximumCustomMemberBytes = 16 * 1024 * 1024;
const maximumEditedMembers = 8_192;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function children(location: LocatedField): LocatedField[] {
  requireCondition(location.field.wireType === 2, 'Expected a gameplay message.');
  return parseWireMessage(location.field.value).map((field, ordinal) => ({ field, path: [...location.path, ordinal] }));
}
function select(locations: readonly LocatedField[], number: number): LocatedField | undefined {
  const matches = locations.filter(location => location.field.fieldNumber === number);
  return matches.length === 1 ? matches[0] : undefined;
}
function integer(location: LocatedField | undefined): bigint | undefined {
  return location?.field.wireType === 0 ? readUnsignedValue(location.field) : undefined;
}
function stringValue(location: LocatedField | undefined): string | undefined {
  if (location?.field.wireType !== 2) return undefined;
  try { return decoder.decode(location.field.value); } catch { return undefined; }
}
function shape(locations: readonly LocatedField[], expected: string): boolean {
  return locations.map(({ field }) => field.fieldNumber + ':' + field.wireType).join(',') === expected;
}
function roots(bytes: Uint8Array): LocatedField[] {
  requireCondition(bytes.length <= maximumBytes, 'Gameplay input exceeds 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'Gameplay inspection requires a GIL.');
  return parseWireMessage(container.payload).map((field, ordinal) => ({ field, path: [ordinal] }));
}
function rewriteField(field: WireField, path: readonly number[], replacement: Uint8Array): Uint8Array {
  if (!path.length) return replacement;
  requireCondition(field.wireType === 2, 'Cannot rewrite an opaque gameplay field.');
  const parts = parseWireMessage(field.value);
  requireCondition(path[0]! < parts.length, 'Gameplay field path is missing.');
  return replaceLengthDelimitedPayload(field, concatenateBytes(parts.map((part, ordinal) =>
    ordinal === path[0] ? rewriteField(part, path.slice(1), replacement) : part.encoded)));
}

const customPrimitiveProfiles = new Map<bigint, { payload: number; wire: number }>([
  [3n, { payload: 13, wire: 0 }],
  [4n, { payload: 14, wire: 0 }],
  [5n, { payload: 15, wire: 5 }],
  [6n, { payload: 16, wire: 2 }],
]);
function decodeCustomPrimitive(location: LocatedField, type: bigint): GameplayScalarValue | undefined {
  const profile = customPrimitiveProfiles.get(type);
  if (!profile || location.field.wireType !== 2) return undefined;
  const parts = children(location);
  const payloadNumber = profile.payload;
  const payload = select(parts, payloadNumber);
  if (payload?.field.wireType !== 2) return undefined;
  if (!shape(parts, '1:0,2:2,' + payloadNumber + ':2') || integer(parts[0]) !== type) return undefined;
  const descriptor = children(parts[1]!);
  if (!shape(descriptor, '1:0,2:2') || integer(descriptor[0]) !== type || descriptor[1]!.field.value.length !== 0) return undefined;
  const canonicalDescriptor = encodeBytesField(2, concatenateBytes([encodeUnsignedField(1, type), encodeBytesField(2, new Uint8Array())]));
  const canonicalValue = encodeBytesField(location.field.fieldNumber, concatenateBytes([
    encodeUnsignedField(1, type),
    canonicalDescriptor, encodeBytesField(payloadNumber, payload.field.value),
  ]));
  if (!bytesEqual(location.field.encoded, canonicalValue)) return undefined;
  const leaves = children(payload);
  if (!leaves.length) return type === 4n ? false : type === 6n ? '' : 0;
  if (!shape(leaves, '1:' + profile.wire)) return undefined;
  const leaf = leaves[0]!;
  if (type === 6n) {
    if (leaf.field.value.length > 16_384 || !bytesEqual(leaf.field.encoded, encodeBytesField(1, leaf.field.value))) return undefined;
    return stringValue(leaf);
  }
  if (type === 5n) {
    const value = readFloat32Value(leaf.field);
    return Number.isFinite(value) && !Object.is(value, -0) && bytesEqual(leaf.field.encoded, encodeFloat32Field(1, value)) ? value : undefined;
  }
  const raw = readUnsignedValue(leaf.field);
  if (!bytesEqual(leaf.field.encoded, encodeUnsignedField(1, raw))) return undefined;
  if (type === 4n) return raw === 0n ? false : raw === 1n ? true : undefined;
  const value = BigInt.asIntN(64, raw);
  return value >= -1_000_000n && value <= 1_000_000n ? Number(value) : undefined;
}
function member(record: LocatedField, value: LocatedField, context: readonly Uint8Array[]): GameplayValueMember {
  return { path: [...value.path], encoded: value.field.encoded.slice(), context: [
    ...context.map(part => part.slice()), rewriteField(record.field, value.path.slice(record.path.length), encodeBytesField(value.field.fieldNumber, new Uint8Array())),
  ] };
}
function occurrenceCounts<Value>(values: readonly (Value | undefined)[]): Map<Value, number> {
  const counts = new Map<Value, number>();
  for (const value of values) if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function groupRecordsByReference(records: readonly RecordLocation[]): Map<bigint, RecordLocation[]> {
  const groups = new Map<bigint, RecordLocation[]>();
  for (const record of records) {
    const group = groups.get(record.reference);
    if (group) group.push(record);
    else groups.set(record.reference, [record]);
  }
  return groups;
}

function graphSites(root: LocatedField, budget: GameplayValueReadBudget): GameplayValueSite[] {
  const sites: GameplayValueSite[] = [];
  const graphRecords = children(root).filter(location => location.field.fieldNumber === 1).map(wrapper => {
    const parts = children(wrapper);
    const graph = select(parts, 1);
    if (graph?.field.wireType !== 2) return undefined;
    const graphFields = children(graph);
    const identity = select(graphFields, 1);
    if (identity?.field.wireType !== 2) return undefined;
    const identityFields = children(identity);
    if (!shape(identityFields, '1:0,2:0,3:0,5:0') && !shape(identityFields, '1:0,2:0,3:0,4:0,5:0')) return undefined;
    return { graphFields, identity, key: identityFields.map(location => location.field.fieldNumber + ':' + integer(location)).join('/'), exact: shape(parts, '1:2') };
  });
  const counts = new Map<string, number>();
  for (const graph of graphRecords) if (graph) counts.set(graph.key, (counts.get(graph.key) ?? 0) + 1);
  for (const graph of graphRecords) {
    if (!graph || !graph.exact || counts.get(graph.key) !== 1) continue;
    const nameField = select(graph.graphFields, 2), owner = stringValue(nameField);
    if (!owner || !nameField) continue;
    const context = [graph.identity.field.encoded, nameField.field.encoded];
    const variables = graph.graphFields.filter(location => location.field.fieldNumber === 6).map(record => ({ record, parts: children(record) }));
    const variableNameCounts = occurrenceCounts(variables.map(variable => stringValue(select(variable.parts, 2))));
    for (const { record, parts } of variables) {
      const name = stringValue(select(parts, 2)), type = integer(select(parts, 3)), value = select(parts, 4);
      if (!name || type === undefined || !value || variableNameCounts.get(name) !== 1
        || (!shape(parts, '2:2,3:0,4:2,7:0,8:0') && !shape(parts, '2:2,3:0,4:2,5:0,7:0,8:0'))) continue;
      const decoded = decodeGameplayGraphValue(value.field, type, budget);
      if (decoded === undefined) continue;
      sites.push({ identity: JSON.stringify(['graph-variable', graph.key, name]), kind: 'graph-variable', owner, name, value: decoded, members: [member(record, value, context)] });
    }
    const nodes = graph.graphFields.filter(location => location.field.fieldNumber === 3).map(record => ({ record, parts: children(record) }));
    const nodeCounts = new Map<bigint, number>();
    for (const node of nodes) { const id = integer(select(node.parts, 1)); if (id !== undefined) nodeCounts.set(id, (nodeCounts.get(id) ?? 0) + 1); }
    for (const { parts } of nodes) {
      const nodeId = select(parts, 1), nodeType = select(parts, 2), resolved = select(parts, 3), identity = integer(nodeId);
      if (!nodeId || identity === undefined || nodeCounts.get(identity) !== 1 || nodeType?.field.wireType !== 2 || resolved?.field.wireType !== 2) continue;
      const pins = parts.filter(location => location.field.fieldNumber === 4).map(record => {
        const pinFields = children(record), port = select(pinFields, 1);
        if (port?.field.wireType !== 2) return { record, pinFields, index: undefined };
        const portFields = children(port);
        const index = integer(select(portFields, 1)) === 3n ? integer(select(portFields, 2)) ?? 0n : undefined;
        return { record, pinFields, index };
      });
      const pinIndexCounts = occurrenceCounts(pins.map(pin => pin.index));
      for (const { record, pinFields, index } of pins) {
        if (index === undefined || pinIndexCounts.get(index) !== 1
          || (!shape(pinFields, '1:2,2:2,3:2,4:0') && !shape(pinFields, '1:2,2:2,3:2,4:0,7:0'))
          || !bytesEqual(pinFields[0]!.field.value, pinFields[1]!.field.value)) continue;
        const portFields = children(pinFields[0]!);
        if (!shape(portFields, '1:0') && !shape(portFields, '1:0,2:0')) continue;
        const type = integer(pinFields[3]);
        if (type === undefined || type === 6n || type === 11n) continue;
        const value = pinFields[2]!;
        const decoded = decodeGameplayGraphValue(value.field, type, budget);
        if (decoded === undefined) continue;
        sites.push({ identity: JSON.stringify(['node-input', graph.key, String(identity), String(index)]), kind: 'node-input', owner,
          name: 'Node ' + identity + ', input ' + index, value: decoded,
          members: [member(record, value, [...context, nodeId.field.encoded, nodeType.field.encoded, resolved.field.encoded])] });
      }
    }
  }
  return sites;
}
function recordInventory(root: LocatedField, prefab: boolean): RecordLocation[] | undefined {
  const records: RecordLocation[] = [];
  const identities = new Set<bigint>();
  for (const location of children(root).filter(field => field.field.fieldNumber === 1)) {
    const parts = children(location), identity = integer(select(parts, 1)), referenceField = select(parts, 2);
    if (identity === undefined || identities.has(identity) || !referenceField) return undefined;
    identities.add(identity);
    if (prefab) {
      if (referenceField.field.wireType !== 0) return undefined;
      records.push({ location, parts, identity, reference: identity, exactReference: true });
    } else {
      if (referenceField.field.wireType !== 2) return undefined;
      const referenceFields = children(referenceField), reference = integer(select(referenceFields, 1));
      if (reference === undefined) return undefined;
      records.push({ location, parts, identity, reference, exactReference: shape(referenceFields, '1:0') });
    }
  }
  return records;
}
function customComponent(record: RecordLocation, number: number): LocatedField | undefined {
  const matching = record.parts.filter(location => location.field.fieldNumber === number && location.field.wireType === 2)
    .filter(location => integer(select(children(location), 1)) === 1n);
  return matching.length === 1 && shape(children(matching[0]!), '1:0,2:0,11:2') ? matching[0] : undefined;
}
function ownerName(record: RecordLocation): string {
  const components = record.parts.filter(location => location.field.fieldNumber === 5 && location.field.wireType === 2).map(children);
  const named = components.filter(parts => integer(select(parts, 1)) === 1n);
  const payload = named.length === 1 ? select(named[0]!, 11) : undefined;
  return payload?.field.wireType === 2 ? stringValue(select(children(payload), 1)) || 'Object ' + record.identity : 'Object ' + record.identity;
}
function customSites(rootFields: readonly LocatedField[]): GameplayValueSite[] {
  const definitions = select(rootFields, 4), placed = select(rootFields, 5), additional = select(rootFields, 8);
  if (definitions?.field.wireType !== 2 || placed?.field.wireType !== 2 || additional?.field.wireType !== 2) return [];
  const prefabs = recordInventory(definitions, true), entities = recordInventory(placed, false), others = recordInventory(additional, false);
  if (!prefabs || !entities || !others) return [];
  const sites: GameplayValueSite[] = [];
  let remainingMembers = maximumCustomMembers;
  let remainingMemberBytes = maximumCustomMemberBytes;
  const entityGroups = groupRecordsByReference(entities);
  const additionalGroups = groupRecordsByReference(others);
  const identityCounts = occurrenceCounts([...prefabs, ...entities, ...others].map(record => record.identity));
  for (const prefab of prefabs) {
    const entityGroup = entityGroups.get(prefab.identity) ?? [];
    const otherGroup = additionalGroups.get(prefab.identity) ?? [];
    if (!entityGroup.length || entityGroup.length > maximumLinkedInstances || otherGroup.length !== 1
      || entityGroup.some(record => !record.exactReference) || !otherGroup[0]!.exactReference) continue;
    const linkedRecords = [...entityGroup, otherGroup[0]!];
    const multipleInstances = entityGroup.length > 1;
    const model = integer(select(prefab.parts, 2));
    if (multipleInstances && linkedRecords.some(record => integer(select(record.parts, 8)) !== model)) continue;
    const records = [prefab, ...linkedRecords];
    if (multipleInstances && records.some(record => identityCounts.get(record.identity) !== 1)) continue;
    const components = records.map((record, index) => customComponent(record, index === 0 ? 8 : 7));
    if (components.some(component => !component)) continue;
    const verifiedComponents = components as LocatedField[];
    if (!verifiedComponents.every(component => bytesEqual(component.field.value, verifiedComponents[0]!.field.value))) continue;
    const componentFields = children(verifiedComponents[0]!);
    const collection = children(componentFields[2]!);
    if (collection.some(record => record.field.fieldNumber !== 1 || record.field.wireType !== 2)) continue;
    const variableRecords = collection.map(record => ({ record, parts: children(record) }));
    const variableNameCounts = occurrenceCounts(variableRecords.map(variable => stringValue(select(variable.parts, 2))));
    const groupIdentity = concatenateBytes(records.flatMap((record, index) => [
      select(record.parts, 1)!.field.encoded, select(record.parts, 2)!.field.encoded,
      ...(multipleInstances && index > 0 ? [select(record.parts, 8)!.field.encoded] : []),
    ]));
    const context = [groupIdentity, componentFields[0]!.field.encoded, componentFields[1]!.field.encoded];
    const contextBytes = context.reduce((total, part) => total + part.length, 0);
    for (const variable of variableRecords) {
      const parts = variable.parts, name = stringValue(select(parts, 2)), type = integer(select(parts, 3)), value = select(parts, 4);
      if (!name || type === undefined || !value || !shape(parts, '2:2,3:0,4:2,5:0,6:2')
        || variableNameCounts.get(name) !== 1) continue;
      const descriptor = children(parts[4]!);
      if (!shape(descriptor, '1:0,2:2') || integer(descriptor[0]) !== type || descriptor[1]!.field.value.length !== 0) continue;
      const decoded = decodeCustomPrimitive(value, type);
      if (decoded === undefined) continue;
      remainingMembers -= records.length;
      remainingMemberBytes -= records.length * (contextBytes + variable.record.field.encoded.length + value.field.encoded.length);
      requireCondition(remainingMembers >= 0, 'Linked custom-variable inventory exceeds its physical record limit.');
      requireCondition(remainingMemberBytes >= 0, 'Linked custom-variable inventory exceeds its copied-byte limit.');
      const recordSuffix = variable.record.path.slice(verifiedComponents[0]!.path.length);
      const valueSuffix = value.path.slice(variable.record.path.length);
      const members = verifiedComponents.map(component => {
        const record = { field: variable.record.field, path: [...component.path, ...recordSuffix] };
        const locatedValue = { field: value.field, path: [...record.path, ...valueSuffix] };
        return member(record, locatedValue, context);
      });
      const owner = ownerName(records[1]!) + (multipleInstances ? ' · Prefab ' + prefab.identity + ' · ' + entityGroup.length + ' instances' : '');
      sites.push({ identity: JSON.stringify(['custom-variable', String(prefab.identity), name]), kind: 'custom-variable', owner, name, value: decoded, members });
    }
  }
  return sites;
}
/** Recognizes typed values and complete, byte-equal custom-variable groups with bounded linked instances. */
export function inspectGameplayValues(bytes: Uint8Array, domains: { graph: boolean; custom: boolean } = { graph: true, custom: true }): GameplayValueSite[] {
  const rootFields = roots(bytes), graph = select(rootFields, 10);
  const sites = [...(domains.graph && graph?.field.wireType === 2 ? graphSites(graph, createGameplayValueReadBudget()) : []), ...(domains.custom ? customSites(rootFields) : [])];
  requireCondition(sites.length <= maximumSites, 'Gameplay value inventory exceeds its supported limit.');
  const counts = new Map<string, number>();
  for (const site of sites) counts.set(site.identity, (counts.get(site.identity) ?? 0) + 1);
  return sites.filter(site => counts.get(site.identity) === 1);
}
export function sameGameplayContext(first: GameplayValueSite, second: GameplayValueSite): boolean {
  return first.identity === second.identity && first.kind === second.kind && first.members.length === second.members.length
    && first.members.every((member, index) => {
      const other = second.members[index]!;
      return member.path.join('/') === other.path.join('/') && member.context.length === other.context.length
        && member.context.every((part, ordinal) => bytesEqual(part, other.context[ordinal]!));
    });
}
export function sameGameplayEncoding(first: GameplayValueSite, second: GameplayValueSite): boolean {
  return sameGameplayContext(first, second) && first.members.every((member, index) => bytesEqual(member.encoded, second.members[index]!.encoded));
}
function replaceValues(bytes: Uint8Array, replacements: readonly { path: number[]; encoded: Uint8Array }[]): Uint8Array {
  if (!replacements.length) return bytes.slice();
  requireCondition(replacements.length <= maximumEditedMembers, 'Too many physical gameplay value edits.');
  const container = readContainer(bytes), rootFields = parseWireMessage(container.payload);
  requireCondition(new Set(replacements.map(replacement => replacement.path.join('/'))).size === replacements.length, 'Overlapping gameplay value paths.');
  const rewrite = (field: WireField, depth: number, edits: typeof replacements): Uint8Array => {
    if (!edits.length) return field.encoded;
    const leaf = edits.find(edit => edit.path.length === depth);
    if (leaf) {
      requireCondition(edits.length === 1 && field.wireType === 2, 'Ambiguous gameplay value replacement.');
      return leaf.encoded;
    }
    requireCondition(field.wireType === 2, 'Unsupported gameplay rewrite path.');
    const parts = parseWireMessage(field.value);
    requireCondition(edits.every(edit => edit.path[depth]! < parts.length), 'Gameplay value path no longer exists.');
    return replaceLengthDelimitedPayload(field, concatenateBytes(parts.map((part, index) => rewrite(part, depth + 1, edits.filter(edit => edit.path[depth] === index)))));
  };
  requireCondition(replacements.every(edit => edit.path[0]! < rootFields.length), 'Gameplay root is missing.');
  const output = writeContainer(container, concatenateBytes(rootFields.map((field, index) => rewrite(field, 1, replacements.filter(edit => edit.path[0] === index)))));
  requireCondition(output.length <= maximumBytes, 'Merged gameplay output exceeds 64 MiB.');
  return output;
}
function replacementsFor(edits: readonly GameplayValueEdit[], reverse = false) {
  const memberCount = edits.reduce((total, edit) => total + (reverse ? edit.original : edit.edited).members.length, 0);
  requireCondition(memberCount <= maximumEditedMembers, 'Too many physical gameplay value edits.');
  return edits.flatMap(edit => (reverse ? edit.original : edit.edited).members.map(member => ({ path: member.path, encoded: member.encoded })));
}
/** Remove exact typed edits before the existing native-control projection; all other differences remain visible. */
export function stripGameplayValueEdits(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array): { stripped: Uint8Array; edits: GameplayValueEdit[] } {
  const controlRoots = roots(control), editedRoots = roots(edited);
  const changed = (number: number) => {
    const first = controlRoots.filter(location => location.field.fieldNumber === number), second = editedRoots.filter(location => location.field.fieldNumber === number);
    return first.length !== second.length || first.some((location, index) => !bytesEqual(location.field.encoded, second[index]!.field.encoded));
  };
  const domains = { graph: changed(10), custom: [4, 5, 8].every(changed) };
  if (!domains.graph && !domains.custom) return { stripped: edited, edits: [] };
  const current = new Map(inspectGameplayValues(edited, domains).map(site => [site.identity, site]));
  const changes = inspectGameplayValues(control, domains).flatMap(original => {
    const next = current.get(original.identity);
    return next && sameGameplayContext(original, next) && !sameGameplayValue(original.value, next.value) ? [{ original, edited: next }] : [];
  });
  if (!changes.length) return { stripped: edited, edits: [] };
  requireCondition(changes.length <= maximumEdits, 'Too many gameplay value edits.');
  const ancestors = new Map(inspectGameplayValues(baseline, domains).map(site => [site.identity, site]));
  const edits = changes.map(change => {
    const original = ancestors.get(change.original.identity);
    requireCondition(original && sameGameplayEncoding(original, change.original), 'A gameplay value or linked custom-variable group differs from its shared ancestor.');
    return { original, edited: change.edited };
  });
  const stripped = replaceValues(edited, replacementsFor(changes, true));
  requireCondition(bytesEqual(replaceValues(stripped, replacementsFor(changes)), edited), 'Gameplay field framing did not reconstruct exactly.');
  return { stripped, edits };
}
/** Apply selected atomic values onto the ordinary resolved merge and prove all other bytes are retained. */
export function applyGameplayValueEdits(bytes: Uint8Array, edits: readonly GameplayValueEdit[]): Uint8Array {
  if (!edits.length) return bytes;
  requireCondition(edits.length <= maximumEdits, 'Too many combined gameplay value edits.');
  const domains = { graph: edits.some(edit => edit.original.kind !== 'custom-variable'), custom: edits.some(edit => edit.original.kind === 'custom-variable') };
  const before = new Map(inspectGameplayValues(bytes, domains).map(site => [site.identity, site]));
  for (const edit of edits) {
    const actual = before.get(edit.original.identity);
    requireCondition(actual && sameGameplayEncoding(actual, edit.original), 'The resolved merge changed a gameplay value context or linked group.');
  }
  const output = replaceValues(bytes, replacementsFor(edits));
  const after = new Map(inspectGameplayValues(output, domains).map(site => [site.identity, site]));
  for (const edit of edits) {
    const actual = after.get(edit.original.identity);
    requireCondition(actual && sameGameplayEncoding(actual, edit.edited), 'Gameplay output failed exact atomic value verification.');
  }
  requireCondition(bytesEqual(replaceValues(output, replacementsFor(edits, true)), bytes), 'Gameplay output changed unrelated data.');
  return output;
}
