import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, encodeFloat32Field, encodeUnsignedField, parseWireMessage, readFloat32Value, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { projectNativeControlEdits } from './native-control-projection.ts';
import { mergeLuaSources } from './lua-source-merge.ts';

export type GameplayScalarKind = 'node-input' | 'graph-variable' | 'custom-variable';
export interface GameplayScalarSite {
  kind: GameplayScalarKind;
  owner: string;
  name: string;
  identity: string;
  path: number[];
  value: number;
  wireType: 0 | 5;
  context: Uint8Array[];
}
export interface GameplayScalarEdit {
  kind: GameplayScalarKind;
  owner: string;
  name: string;
  identity: string;
  before: number;
  after: number;
}
interface LocatedField { field: WireField; path: number[] }
const maximumBytes = 64 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function fields(location: LocatedField): LocatedField[] {
  requireCondition(location.field.wireType === 2, 'Expected a message at a verified gameplay path.');
  return parseWireMessage(location.field.value).map((field, ordinal) => ({ field, path: [...location.path, ordinal] }));
}
function select(locations: readonly LocatedField[], number: number): LocatedField | undefined {
  const matches = locations.filter(location => location.field.fieldNumber === number);
  return matches.length === 1 ? matches[0] : undefined;
}
function integer(location: LocatedField | undefined): bigint | undefined {
  return location?.field.wireType === 0 ? readUnsignedValue(location.field) : undefined;
}
function string(location: LocatedField | undefined): string | undefined {
  if (location?.field.wireType !== 2) return undefined;
  try { return decoder.decode(location.field.value); } catch { return undefined; }
}
function shape(locations: readonly LocatedField[], expected: string): boolean {
  return locations.map(({ field }) => field.fieldNumber + ':' + field.wireType).join(',') === expected;
}
function scalarSite(record: LocatedField, value: LocatedField, type: bigint, family: 'graph' | 'custom', identity: string,
  kind: GameplayScalarKind, owner: string, name: string, context: Uint8Array[]): GameplayScalarSite | undefined {
  if (value.field.wireType !== 2 || (type !== 3n && type !== 5n) || (kind === 'node-input' && type !== 5n)) return undefined;
  const parts = fields(value);
  const payloadNumber = family === 'custom' ? (type === 3n ? 13 : 15) : (type === 3n ? 102 : 104);
  const payload = select(parts, payloadNumber);
  if (!payload || payload.field.wireType !== 2) return undefined;
  if (family === 'graph') {
    if (!shape(parts, '1:0,2:0,4:2,' + payloadNumber + ':2') || integer(parts[0]) !== (type === 3n ? 2n : 4n) || integer(parts[1]) !== 1n) return undefined;
    const descriptor = fields(parts[2]!);
    if (!shape(descriptor, '1:0,100:2') || integer(descriptor[0]) !== 1n) return undefined;
    const descriptorType = fields(descriptor[1]!);
    if (!shape(descriptorType, '1:0') || integer(descriptorType[0]) !== type) return undefined;
  } else {
    if (!shape(parts, '1:0,2:2,' + payloadNumber + ':2') || integer(parts[0]) !== type) return undefined;
    const descriptor = fields(parts[1]!);
    if (!shape(descriptor, '1:0,2:2') || integer(descriptor[0]) !== type || descriptor[1]!.field.value.length !== 0) return undefined;
  }
  const leaf = fields(payload);
  const wireType = type === 3n ? 0 : 5;
  if (!shape(leaf, '1:' + wireType)) return undefined;
  const field = leaf[0]!.field;
  const numeric = wireType === 0 ? Number(readUnsignedValue(field)) : readFloat32Value(field);
  if (!Number.isFinite(numeric) || numeric <= 0 || (wireType === 0 && (!Number.isSafeInteger(numeric) || numeric > 1_000_000))) return undefined;
  const encoded = wireType === 0 ? encodeUnsignedField(1, BigInt(numeric)) : encodeFloat32Field(1, numeric);
  if (!bytesEqual(field.encoded, encoded)) return undefined;
  const marker = wireType === 0 ? encodeUnsignedField(1, 1n) : encodeFloat32Field(1, 1);
  const normalized = rewriteField(record.field, leaf[0]!.path.slice(record.path.length), marker);
  return { kind, owner, name, identity, path: leaf[0]!.path, value: numeric, wireType, context: [...context, normalized] };
}
function rewriteField(field: WireField, path: readonly number[], replacement: Uint8Array): Uint8Array {
  if (!path.length) return replacement;
  requireCondition(field.wireType === 2, 'Cannot rewrite an opaque gameplay record.');
  const children = parseWireMessage(field.value);
  requireCondition(path[0]! < children.length, 'Gameplay path is missing.');
  return replaceLengthDelimitedPayload(field, concatenateBytes(children.map((child, index) =>
    index === path[0] ? rewriteField(child, path.slice(1), replacement) : child.encoded)));
}
function roots(bytes: Uint8Array): LocatedField[] {
  requireCondition(bytes.length <= maximumBytes, 'Gameplay trial input exceeds 64 MiB.');
  const container = readContainer(bytes);
  requireCondition(container.kind === 'gil', 'Gameplay trial requires a GIL.');
  return parseWireMessage(container.payload).map((field, ordinal) => ({ field, path: [ordinal] }));
}
function ownerName(entity: readonly LocatedField[]): string {
  const component = entity.filter(location => location.field.fieldNumber === 5 && location.field.wireType === 2)
    .map(fields).find(parts => integer(select(parts, 1)) === 1n);
  const value = component && select(component, 11);
  return value?.field.wireType === 2 ? string(select(fields(value), 1)) ?? '' : '';
}
/** Inventory only the observed existing nonzero numeric profiles. Nothing is executed. */
export function inspectGameplayScalars(bytes: Uint8Array): GameplayScalarSite[] {
  const sites: GameplayScalarSite[] = [];
  const rootFields = roots(bytes);
  const add = (site: GameplayScalarSite | undefined) => { if (site) sites.push(site); };
  const graphRoot = select(rootFields, 10);
  if (graphRoot?.field.wireType === 2) for (const wrapper of fields(graphRoot).filter(location => location.field.fieldNumber === 1)) {
    const wrapperFields = fields(wrapper);
    if (!shape(wrapperFields, '1:2')) continue;
    const graph = fields(wrapperFields[0]!);
    const identity = select(graph, 1), nameField = select(graph, 2), name = string(nameField);
    if (!identity || identity.field.wireType !== 2 || !name || !nameField) continue;
    const identityFields = fields(identity);
    if (!shape(identityFields, '1:0,2:0,3:0,5:0')) continue;
    const graphKey = identityFields.map(field => String(integer(field))).join('/');
    const context = [identity.field.encoded, nameField.field.encoded];
    for (const variable of graph.filter(location => location.field.fieldNumber === 6)) {
      const parts = fields(variable), variableName = string(select(parts, 2)), type = integer(select(parts, 3)), value = select(parts, 4);
      if (!variableName || !value || type === undefined || (!shape(parts, '2:2,3:0,4:2,7:0,8:0') && !shape(parts, '2:2,3:0,4:2,5:0,7:0,8:0'))) continue;
      add(scalarSite(variable, value, type, 'graph', JSON.stringify(['graph-variable', graphKey, variableName]), 'graph-variable', name, variableName, context));
    }
    for (const node of graph.filter(location => location.field.fieldNumber === 3)) {
      const parts = fields(node), nodeId = select(parts, 1), type = select(parts, 2), resolved = select(parts, 3);
      if (integer(nodeId) === undefined || !nodeId || type?.field.wireType !== 2 || resolved?.field.wireType !== 2) continue;
      for (const pin of parts.filter(location => location.field.fieldNumber === 4)) {
        const pinFields = fields(pin);
        if (!shape(pinFields, '1:2,2:2,3:2,4:0') && !shape(pinFields, '1:2,2:2,3:2,4:0,7:0')) continue;
        if (!bytesEqual(pinFields[0]!.field.value, pinFields[1]!.field.value)) continue;
        const port = fields(pinFields[0]!);
        if ((!shape(port, '1:0') && !shape(port, '1:0,2:0')) || integer(port[0]) !== 3n || integer(pinFields[3]) !== 5n) continue;
        const pinIndex = integer(port[1]) ?? 0n;
        const label = 'Node ' + integer(nodeId) + ', input ' + pinIndex;
        add(scalarSite(pin, pinFields[2]!, 5n, 'graph', JSON.stringify(['node-input', graphKey, String(integer(nodeId)), String(pinIndex)]), 'node-input', name, label,
          [...context, nodeId.field.encoded, type.field.encoded, resolved.field.encoded]));
      }
    }
  }
  const entities = select(rootFields, 5);
  if (entities?.field.wireType === 2) for (const entity of fields(entities).filter(location => location.field.fieldNumber === 1)) {
    const parts = fields(entity), identity = select(parts, 1), asset = select(parts, 2);
    if (!identity || integer(identity) === undefined || asset?.field.wireType !== 2) continue;
    const components = parts.filter(location => location.field.fieldNumber === 7).map(fields).filter(component => integer(select(component, 1)) === 1n);
    if (components.length !== 1 || !shape(components[0]!, '1:0,2:0,11:2')) continue;
    const component = components[0]!;
    const name = ownerName(parts) || 'Object ' + integer(identity);
    for (const variable of fields(component[2]!).filter(location => location.field.fieldNumber === 1)) {
      const variableFields = fields(variable), variableName = string(select(variableFields, 2)), type = integer(select(variableFields, 3)), value = select(variableFields, 4);
      if (!variableName || type === undefined || !value || !shape(variableFields, '2:2,3:0,4:2,5:0,6:2')) continue;
      const descriptor = fields(variableFields[4]!);
      if (!shape(descriptor, '1:0,2:2') || integer(descriptor[0]) !== type || descriptor[1]!.field.value.length !== 0) continue;
      add(scalarSite(variable, value, type, 'custom', JSON.stringify(['custom-variable', String(integer(identity)), variableName]), 'custom-variable', name, variableName,
        [identity.field.encoded, asset.field.encoded, component[0]!.field.encoded, component[1]!.field.encoded]));
    }
  }
  const counts = new Map<string, number>();
  for (const site of sites) counts.set(site.identity, (counts.get(site.identity) ?? 0) + 1);
  return sites.filter(site => counts.get(site.identity) === 1);
}
function compatible(first: GameplayScalarSite, second: GameplayScalarSite): boolean {
  return first.identity === second.identity && first.wireType === second.wireType && first.path.join('/') === second.path.join('/')
    && first.context.length === second.context.length && first.context.every((value, index) => bytesEqual(value, second.context[index]!));
}
function replaceValues(bytes: Uint8Array, replacements: readonly { site: GameplayScalarSite; value: number }[]): Uint8Array {
  if (!replacements.length) return bytes.slice();
  const container = readContainer(bytes);
  const rootFields = parseWireMessage(container.payload);
  const rewrite = (field: WireField, depth: number, edits: typeof replacements): Uint8Array => {
    if (!edits.length) return field.encoded;
    const leaf = edits.find(edit => edit.site.path.length === depth);
    if (leaf) {
      requireCondition(edits.length === 1 && field.fieldNumber === 1 && field.wireType === leaf.site.wireType, 'Ambiguous gameplay scalar replacement.');
      return field.wireType === 0 ? encodeUnsignedField(1, BigInt(leaf.value)) : encodeFloat32Field(1, leaf.value);
    }
    requireCondition(field.wireType === 2, 'Unsupported gameplay rewrite path.');
    const children = parseWireMessage(field.value);
    requireCondition(edits.every(edit => edit.site.path[depth]! < children.length), 'Gameplay scalar path no longer exists.');
    return replaceLengthDelimitedPayload(field, concatenateBytes(children.map((child, index) => rewrite(child, depth + 1, edits.filter(edit => edit.site.path[depth] === index)))));
  };
  return writeContainer(container, concatenateBytes(rootFields.map((field, index) => rewrite(field, 1, replacements.filter(edit => edit.site.path[0] === index)))));
}
function projectContributor(baseline: Uint8Array, control: Uint8Array, edited: Uint8Array) {
  const baselineSites = new Map(inspectGameplayScalars(baseline).map(site => [site.identity, site]));
  const editedSites = new Map(inspectGameplayScalars(edited).map(site => [site.identity, site]));
  const changes = inspectGameplayScalars(control).flatMap(site => {
    const current = editedSites.get(site.identity);
    if (!current || !compatible(site, current) || site.value === current.value) return [];
    const ancestor = baselineSites.get(site.identity);
    requireCondition(ancestor && compatible(ancestor, site) && ancestor.value === site.value, 'Gameplay scalar does not match its common ancestor.');
    return [{ ancestor, original: site, edited: current }];
  });
  const stripped = replaceValues(edited, changes.map(change => ({ site: change.edited, value: change.original.value })));
  requireCondition(bytesEqual(replaceValues(stripped, changes.map(change => ({ site: change.original, value: change.edited.value }))), edited), 'Gameplay scalar framing did not reconstruct exactly.');
  const ordinary = projectNativeControlEdits(baseline, control, stripped, true);
  return { ordinary, changes };
}
/** Controlled research trial, not production merge admission. Disjoint ordinary roots only. */
export function mergeGameplayScalarTrial(baseline: Uint8Array, localControl: Uint8Array, localEdited: Uint8Array,
  incomingControl: Uint8Array, incomingEdited: Uint8Array, confirmedUntouchedControls: boolean): { bytes: Uint8Array; edits: GameplayScalarEdit[] } {
  requireCondition(confirmedUntouchedControls === true, 'Confirm both untouched control snapshots.');
  requireCondition([baseline, localControl, localEdited, incomingControl, incomingEdited].reduce((total, file) => total + file.length, 0) <= 128 * 1024 * 1024, 'Gameplay trial exceeds its combined input limit.');
  const local = projectContributor(baseline, localControl, localEdited);
  const incoming = projectContributor(baseline, incomingControl, incomingEdited);
  const original = roots(baseline), first = roots(local.ordinary.bytes), second = roots(incoming.ordinary.bytes);
  requireCondition(first.length === original.length && second.length === original.length, 'Projected root layout changed.');
  const scripts = mergeLuaSources(original.map(location => location.field), first.map(location => location.field), second.map(location => location.field));
  const ordinary = writeContainer(readContainer(baseline), concatenateBytes(original.map(({ field }, index) => {
    const localField = first[index]!.field, incomingField = second[index]!.field;
    if (field.fieldNumber === 50 && scripts) return scripts.mergedRoot;
    const localChanged = !bytesEqual(field.encoded, localField.encoded), incomingChanged = !bytesEqual(field.encoded, incomingField.encoded);
    requireCondition(!localChanged || !incomingChanged || bytesEqual(localField.encoded, incomingField.encoded), 'Trial cannot resolve overlapping ordinary save sections.');
    return localChanged ? localField.encoded : incomingField.encoded;
  })));
  const changes = new Map<string, (typeof local.changes)[number]>();
  for (const change of [...local.changes, ...incoming.changes]) {
    const existing = changes.get(change.ancestor.identity);
    requireCondition(!existing || existing.edited.value === change.edited.value, 'Competing gameplay scalar edits require manual resolution.');
    changes.set(change.ancestor.identity, change);
  }
  const ordinarySites = new Map(inspectGameplayScalars(ordinary).map(site => [site.identity, site]));
  const replacements = [...changes.values()].map(change => {
    const site = ordinarySites.get(change.ancestor.identity);
    requireCondition(site && compatible(site, change.ancestor) && site.value === change.ancestor.value, 'Ordinary merge changed the gameplay scalar context.');
    return { site, value: change.edited.value };
  });
  const bytes = replaceValues(ordinary, replacements);
  const verified = new Map(inspectGameplayScalars(bytes).map(site => [site.identity, site]));
  requireCondition(replacements.every(({ site, value }) => { const current = verified.get(site.identity); return current && compatible(site, current) && current.value === value; }), 'Gameplay output verification failed.');
  requireCondition(bytesEqual(replaceValues(bytes, replacements.map(({ site }) => ({ site, value: site.value }))), ordinary), 'Gameplay output changed unrelated data.');
  return { bytes, edits: replacements.map(({ site, value }) => ({ kind: site.kind, owner: site.owner, name: site.name, identity: site.identity, before: site.value, after: value })) };
}
