import { maximumGilBytes } from './gil.ts';
import { readContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { parseWireMessage, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export type ProjectContentDomainKey = 'scene' | 'prefabs' | 'ui' | 'node-graphs' | 'scripts'
  | 'environment' | 'game-settings' | 'other';

export interface ProjectContentSection {
  fieldNumber: number;
  occurrence: number;
  fingerprint: string;
  encodedByteLength: number;
  domain: ProjectContentDomainKey;
  coverage: 'known-fields' | 'opaque';
}

export interface ProjectContentDomain {
  key: ProjectContentDomainKey;
  label: string;
  sectionNumbers: number[];
  counts: Record<string, number>;
  coverage: 'partial' | 'opaque';
}

export interface ProjectContentDiagnostic {
  code: string;
  domain: ProjectContentDomainKey;
  message: string;
}

export interface ProjectContentSummary {
  schemaVersion: 1;
  fingerprint: string;
  byteLength: number;
  sections: ProjectContentSection[];
  domains: ProjectContentDomain[];
  diagnostics: ProjectContentDiagnostic[];
  diagnosticCount: number;
  omittedDiagnosticCount: number;
  referenceCoverage: 'partial';
  completeDependencyClosure: false;
}

export const projectContentLimits = Object.freeze({
  bytes: maximumGilBytes,
  records: 100_000,
  parsedFields: 2_000_000,
  references: 500_000,
  diagnostics: 200,
});

interface InspectionContext {
  summary: ProjectContentSummary;
  domains: Map<ProjectContentDomainKey, ProjectContentDomain>;
  parsedFields: number;
  records: number;
  references: number;
}

interface UiRecord {
  identity: string;
  parent: string | null;
  children: string[];
  scriptBindings: string[];
}

class ContentLimitError extends RangeError {}

const domainDefinitions: readonly [ProjectContentDomainKey, string][] = [
  ['scene', 'Scene objects and decorations'],
  ['prefabs', 'Prefab definitions'],
  ['ui', 'User interface'],
  ['node-graphs', 'Node graphs and variables'],
  ['scripts', 'Lua scripts'],
  ['environment', 'Environment and resource settings'],
  ['game-settings', 'Level settings'],
  ['other', 'Other save data'],
];

function domainForSection(fieldNumber: number): ProjectContentDomainKey {
  if ([5, 8, 27].includes(fieldNumber)) return 'scene';
  if (fieldNumber === 4) return 'prefabs';
  if (fieldNumber === 9) return 'ui';
  if (fieldNumber === 10) return 'node-graphs';
  if (fieldNumber === 50) return 'scripts';
  if (fieldNumber === 15) return 'environment';
  if (fieldNumber === 11) return 'game-settings';
  return 'other';
}

function count(context: InspectionContext, domain: ProjectContentDomainKey, key: string, amount = 1): void {
  const counts = context.domains.get(domain)!.counts;
  counts[key] = (counts[key] ?? 0) + amount;
}

function report(context: InspectionContext, domain: ProjectContentDomainKey, code: string, message: string): void {
  context.summary.diagnosticCount += 1;
  if (context.summary.diagnostics.length < projectContentLimits.diagnostics) {
    context.summary.diagnostics.push({ code, domain, message });
  } else context.summary.omittedDiagnosticCount += 1;
}

function inspect(context: InspectionContext, domain: ProjectContentDomainKey, action: () => void): boolean {
  try {
    action();
    return true;
  } catch (error) {
    if (error instanceof ContentLimitError) throw error;
    count(context, domain, 'malformedRecords');
    report(context, domain, 'unreadable-known-structure', 'A known structure could not be inspected; its original bytes remain retained.');
    return false;
  }
}

function parse(context: InspectionContext, bytes: Uint8Array): readonly WireField[] {
  const fields = parseWireMessage(bytes);
  context.parsedFields += fields.length;
  if (context.parsedFields > projectContentLimits.parsedFields) throw new ContentLimitError('Project content parsed-field limit exceeded.');
  return fields;
}

function fieldsWithNumber(fields: readonly WireField[], fieldNumber: number): readonly WireField[] {
  return fields.filter(field => field.fieldNumber === fieldNumber);
}

function unique(fields: readonly WireField[], fieldNumber: number, wireType: number, required = false): WireField | undefined {
  const matches = fieldsWithNumber(fields, fieldNumber);
  if (matches.length > 1 || (required && matches.length === 0)) throw new Error('Missing or ambiguous known field.');
  const field = matches[0];
  if (field && field.wireType !== wireType) throw new Error('Unexpected wire type.');
  return field;
}

function integer(fields: readonly WireField[], fieldNumber: number, required = false): string | null {
  const field = unique(fields, fieldNumber, 0, required);
  return field ? readUnsignedValue(field).toString() : null;
}

function message(context: InspectionContext, fields: readonly WireField[], fieldNumber: number, required = false): readonly WireField[] {
  const field = unique(fields, fieldNumber, 2, required);
  return field ? parse(context, field.value) : [];
}

function recordFields(context: InspectionContext, fields: readonly WireField[], fieldNumber: number): readonly WireField[] {
  const records = fieldsWithNumber(fields, fieldNumber);
  if (records.some(field => field.wireType !== 2)) throw new Error('Invalid collection record.');
  context.records += records.length;
  if (context.records > projectContentLimits.records) throw new ContentLimitError('Project content record limit exceeded.');
  return records;
}

function addReference(context: InspectionContext): void {
  context.references += 1;
  if (context.references > projectContentLimits.references) throw new ContentLimitError('Project content reference limit exceeded.');
}

function identities(context: InspectionContext, field: WireField): string[] {
  if (field.wireType === 0) {
    addReference(context);
    return [readUnsignedValue(field).toString()];
  }
  if (field.wireType !== 2) throw new Error('Invalid identity collection.');
  const values: string[] = [];
  let offset = 0;
  while (offset < field.value.length) {
    let value = 0n;
    let complete = false;
    for (let byteIndex = 0; byteIndex < 10; byteIndex += 1) {
      const byte = field.value[offset++];
      if (byte === undefined || (byteIndex === 9 && byte > 1)) throw new Error('Invalid packed identity.');
      value |= BigInt(byte & 0x7f) << BigInt(byteIndex * 7);
      if ((byte & 0x80) === 0) { complete = true; break; }
    }
    if (!complete) throw new Error('Invalid packed identity.');
    addReference(context);
    values.push(value.toString());
  }
  return values;
}

function inspectScripts(context: InspectionContext, fields: readonly WireField[], scriptIdentities: Map<string, number>): void {
  const records = recordFields(context, fields, 1);
  count(context, 'scripts', 'records', records.length);
  count(context, 'scripts', 'sourceBytes', 0);
  count(context, 'scripts', 'opaqueMetadataRecords', 0);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const record of records) inspect(context, 'scripts', () => {
    const scriptFields = parse(context, record.value);
    const identity = integer(scriptFields, 1, true)!;
    const name = unique(scriptFields, 2, 2, true)!;
    const filename = unique(scriptFields, 3, 2, true)!;
    const source = unique(scriptFields, 5, 2, true)!;
    decoder.decode(name.value);
    decoder.decode(filename.value);
    decoder.decode(source.value);
    scriptIdentities.set(identity, (scriptIdentities.get(identity) ?? 0) + 1);
    count(context, 'scripts', 'sourceBytes', source.value.length);
    if (scriptFields.some(field => ![1, 2, 3, 5].includes(field.fieldNumber))) count(context, 'scripts', 'opaqueMetadataRecords');
  });
}

function inspectGraphs(context: InspectionContext, fields: readonly WireField[], graphIdentities: Map<string, number>): void {
  const records = recordFields(context, fields, 1);
  count(context, 'node-graphs', 'records', records.length);
  count(context, 'node-graphs', 'nodes', 0);
  count(context, 'node-graphs', 'graphVariables', 0);
  for (const record of records) inspect(context, 'node-graphs', () => {
    const wrapper = parse(context, record.value);
    const graph = message(context, wrapper, 1, true);
    const identity = message(context, graph, 1, true);
    const requiredIdentity = [1, 2, 3, 5].map(number => `${number}:${integer(identity, number, true)}`);
    const assetIdentity = integer(identity, 4);
    if (identity.some(field => ![1, 2, 3, 4, 5].includes(field.fieldNumber))) throw new Error('Unsupported graph identity.');
    const identityKey = [...requiredIdentity, assetIdentity === null ? '4:absent' : `4:${assetIdentity}`].join('/');
    graphIdentities.set(identityKey, (graphIdentities.get(identityKey) ?? 0) + 1);
    count(context, 'node-graphs', 'nodes', recordFields(context, graph, 3).length);
    count(context, 'node-graphs', 'graphVariables', recordFields(context, graph, 6).length);
  });
  count(context, 'node-graphs', 'opaqueInterfaceRecords', fieldsWithNumber(fields, 2).length);
  count(context, 'node-graphs', 'opaqueCompositeRecords', fieldsWithNumber(fields, 4).length);
  count(context, 'node-graphs', 'opaqueStructureRecords', fieldsWithNumber(fields, 6).length);
}

function inspectUi(context: InspectionContext, fields: readonly WireField[], uiRecords: UiRecord[], uiRoots: string[]): void {
  const records = recordFields(context, fields, 502);
  count(context, 'ui', 'records', records.length);
  for (const root of fieldsWithNumber(fields, 501)) {
    for (const identity of identities(context, root)) uiRoots.push(identity);
  }
  for (const record of records) inspect(context, 'ui', () => {
    const node = parse(context, record.value);
    const identity = integer(node, 501, true)!;
    const parent = integer(node, 504);
    const children = fieldsWithNumber(node, 503).flatMap(field => identities(context, field));
    const slots = recordFields(context, node, 505);
    const scriptBindings: string[] = [];
    for (const slot of slots) {
      const slotFields = parse(context, slot.value);
      if (integer(slotFields, 501) !== '63' || integer(slotFields, 502) !== '83') continue;
      let bindingFields = slotFields;
      for (const fieldNumber of [503, 74, 502]) bindingFields = message(context, bindingFields, fieldNumber);
      for (const binding of recordFields(context, bindingFields, 1)) {
        const scriptIdentity = integer(parse(context, binding.value), 1, true)!;
        addReference(context);
        scriptBindings.push(scriptIdentity);
      }
    }
    if (parent !== null && parent !== '0') addReference(context);
    uiRecords.push({ identity, parent, children, scriptBindings });
    count(context, 'ui', 'slots', slots.length);
  });
}

function inspectEnvironment(context: InspectionContext, fields: readonly WireField[]): void {
  const records = recordFields(context, fields, 1);
  count(context, 'environment', 'records', records.length);
  count(context, 'environment', 'configurations', 0);
  count(context, 'environment', 'lights', 0);
  count(context, 'environment', 'opaqueResourceRecords', 0);
  for (const record of records) inspect(context, 'environment', () => {
    const resourceFields = parse(context, record.value);
    integer(resourceFields, 1, true);
    const resourceClass = integer(resourceFields, 2, true);
    count(context, 'environment', resourceClass === '26' ? 'configurations' : resourceClass === '27' ? 'lights' : 'opaqueResourceRecords');
  });
}

function identitySummary(context: InspectionContext, domain: ProjectContentDomainKey, counts: Map<string, number>): void {
  count(context, domain, 'distinctIdentities', counts.size);
  const duplicates = [...counts.values()].reduce((total, amount) => total + Math.max(0, amount - 1), 0);
  count(context, domain, 'duplicateIdentities', duplicates);
  if (duplicates) report(context, domain, 'duplicate-identity', 'Repeated identities make matching records ambiguous.');
}

function inspectUiRelationships(context: InspectionContext, records: UiRecord[], roots: string[], scripts: Map<string, number>): void {
  const nodes = new Map<string, UiRecord[]>();
  for (const record of records) {
    const group = nodes.get(record.identity) ?? [];
    group.push(record);
    nodes.set(record.identity, group);
  }
  identitySummary(context, 'ui', new Map([...nodes].map(([identity, group]) => [identity, group.length])));
  const childMemberships = new Map<string, Map<string, number>>();
  for (const record of records) {
    const memberships = new Map<string, number>();
    for (const child of record.children) memberships.set(child, (memberships.get(child) ?? 0) + 1);
    if (nodes.get(record.identity)?.length === 1) childMemberships.set(record.identity, memberships);
  }
  const uiInventoryIncomplete = (context.domains.get('ui')!.counts.malformedRecords ?? 0) !== 0;
  const scriptInventoryIncomplete = (context.domains.get('scripts')!.counts.malformedRecords ?? 0) !== 0;
  const failures = { unresolvedRoots: 0, unresolvedChildren: 0, nonreciprocalChildren: 0,
    unresolvedParents: 0, nonreciprocalParents: 0, unresolvedScriptBindings: 0,
    unlistedRoots: 0, rootsWithParents: 0, cyclicNodes: 0 };
  const rootIdentities = new Set(roots);
  for (const root of roots) {
    const targets = nodes.get(root);
    if (uiInventoryIncomplete || targets?.length !== 1) failures.unresolvedRoots += 1;
    else if (targets[0]!.parent !== null && targets[0]!.parent !== '0') failures.rootsWithParents += 1;
  }
  count(context, 'ui', 'declaredRoots', roots.length);
  count(context, 'ui', 'duplicateRootReferences', roots.length - new Set(roots).size);
  const boundScripts = new Set<string>();
  for (const record of records) {
    count(context, 'ui', 'childReferences', record.children.length);
    for (const child of record.children) {
      const targets = nodes.get(child);
      if (uiInventoryIncomplete || targets?.length !== 1 || nodes.get(record.identity)?.length !== 1) failures.unresolvedChildren += 1;
      else if (targets[0]!.parent !== record.identity || childMemberships.get(record.identity)?.get(child) !== 1) failures.nonreciprocalChildren += 1;
    }
    if (record.parent !== null && record.parent !== '0') {
      count(context, 'ui', 'parentReferences');
      if (uiInventoryIncomplete || nodes.get(record.parent)?.length !== 1 || nodes.get(record.identity)?.length !== 1) failures.unresolvedParents += 1;
      else if (childMemberships.get(record.parent)?.get(record.identity) !== 1) failures.nonreciprocalParents += 1;
    } else if (!rootIdentities.has(record.identity)) failures.unlistedRoots += 1;
    count(context, 'ui', 'scriptBindings', record.scriptBindings.length);
    for (const scriptIdentity of record.scriptBindings) {
      boundScripts.add(scriptIdentity);
      if (scriptInventoryIncomplete || scripts.get(scriptIdentity) !== 1) failures.unresolvedScriptBindings += 1;
      else count(context, 'ui', 'resolvedScriptBindings');
    }
  }
  const visited = new Set<string>();
  for (const record of records) {
    const chain: string[] = [];
    const positions = new Map<string, number>();
    let identity: string | null = record.identity;
    while (identity !== null && identity !== '0' && !visited.has(identity) && nodes.get(identity)?.length === 1) {
      const cycleStart = positions.get(identity);
      if (cycleStart !== undefined) { failures.cyclicNodes += chain.length - cycleStart; break; }
      positions.set(identity, chain.length);
      chain.push(identity);
      identity = nodes.get(identity)![0]!.parent;
    }
    for (const member of chain) visited.add(member);
  }
  count(context, 'ui', 'boundScriptIdentities', boundScripts.size);
  for (const [key, amount] of Object.entries(failures)) {
    count(context, 'ui', key, amount);
    if (amount) report(context, 'ui', key, 'Some known UI relationships are unresolved or lack unique reciprocal evidence.');
  }
}

/** Inventories verified field paths without exposing game content or granting merge permission. */
export function inspectProjectContent(bytes: Uint8Array): ProjectContentSummary {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Project content input must be a Uint8Array.');
  if (bytes.byteLength > projectContentLimits.bytes) throw new ContentLimitError('Project content byte limit exceeded.');
  const container = readContainer(bytes);
  if (container.kind !== 'gil') throw new Error('Project content inspection requires a GIL save.');
  const domains = domainDefinitions.map(([key, label]): ProjectContentDomain => ({
    key, label, sectionNumbers: [], counts: {}, coverage: key === 'other' || key === 'game-settings' ? 'opaque' : 'partial',
  }));
  const summary: ProjectContentSummary = {
    schemaVersion: 1, fingerprint: sha256Fingerprint(new Uint8Array(container.header.buffer,
      container.header.byteOffset, bytes.byteLength)), byteLength: bytes.byteLength, sections: [], domains,
    diagnostics: [], diagnosticCount: 0, omittedDiagnosticCount: 0, referenceCoverage: 'partial', completeDependencyClosure: false,
  };
  const context: InspectionContext = { summary, domains: new Map(domains.map(domain => [domain.key, domain])), parsedFields: 0, records: 0, references: 0 };
  const rootFields = parse(context, container.payload);
  const occurrences = new Map<number, number>();
  const scriptIdentities = new Map<string, number>();
  const graphIdentities = new Map<string, number>();
  const uiRecords: UiRecord[] = [];
  const uiRoots: string[] = [];
  for (const root of rootFields) {
    const occurrence = occurrences.get(root.fieldNumber) ?? 0;
    occurrences.set(root.fieldNumber, occurrence + 1);
    const domain = domainForSection(root.fieldNumber);
    const known = [4, 5, 9, 10, 15, 27, 50].includes(root.fieldNumber);
    summary.sections.push({ fieldNumber: root.fieldNumber, occurrence, fingerprint: sha256Fingerprint(root.encoded),
      encodedByteLength: root.encoded.length, domain, coverage: known ? 'known-fields' : 'opaque' });
    const targetDomain = context.domains.get(domain)!;
    if (!targetDomain.sectionNumbers.includes(root.fieldNumber)) targetDomain.sectionNumbers.push(root.fieldNumber);
    count(context, domain, 'sections');
    count(context, domain, 'encodedBytes', root.encoded.length);
    if (occurrence && domain !== 'other') report(context, domain, 'repeated-section', 'A known root section occurs more than once; its separate spans remain visible.');
    if (domain === 'other' || domain === 'game-settings') continue;
    inspect(context, domain, () => {
      if (root.wireType !== 2) throw new Error('Invalid known section type.');
      const fields = parse(context, root.value);
      if (root.fieldNumber === 4) count(context, domain, 'definitions', recordFields(context, fields, 1).length);
      if (root.fieldNumber === 5) count(context, domain, 'entities', recordFields(context, fields, 1).length);
      if (root.fieldNumber === 8) count(context, domain, 'additionalSceneRecords', recordFields(context, fields, 1).length);
      if (root.fieldNumber === 27) {
        count(context, domain, 'definitionDecorations', recordFields(context, fields, 1).length);
        count(context, domain, 'instanceDecorations', recordFields(context, fields, 2).length);
      }
      if (root.fieldNumber === 9) inspectUi(context, fields, uiRecords, uiRoots);
      if (root.fieldNumber === 10) inspectGraphs(context, fields, graphIdentities);
      if (root.fieldNumber === 15) inspectEnvironment(context, fields);
      if (root.fieldNumber === 50) inspectScripts(context, fields, scriptIdentities);
    });
  }
  identitySummary(context, 'scripts', scriptIdentities);
  identitySummary(context, 'node-graphs', graphIdentities);
  inspectUiRelationships(context, uiRecords, uiRoots, scriptIdentities);
  return summary;
}
