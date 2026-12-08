import { maximumGilBytes } from './gil.ts';
import { readContainer } from './vendor/binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';
import { BinaryFormatError, bytesEqual, parseWireMessage, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';

export type ProjectChangeDomain = 'prefabs' | 'scene-objects' | 'additional-scene' | 'ui' | 'node-graphs';
export type ProjectChangeKind = 'added' | 'removed' | 'changed';

export interface ProjectSectionChange {
  fieldNumber: number;
  label: string;
  change: ProjectChangeKind;
  beforeOccurrences: number;
  afterOccurrences: number;
  beforeBytes: number;
  afterBytes: number;
}

export interface ProjectComponentChange {
  collectionNumber: number;
  componentType: string | null;
  change: ProjectChangeKind;
  beforeCount: number;
  afterCount: number;
  opaque: true;
}

export interface ProjectResourceChange {
  domain: ProjectChangeDomain;
  identity: string;
  name: string | null;
  change: ProjectChangeKind;
  beforeBytes: number;
  afterBytes: number;
  changedFieldNumbers: number[];
  changedFieldCount: number;
  omittedChangedFieldCount: number;
  components: ProjectComponentChange[];
  componentChangeCount: number;
  omittedComponentChangeCount: number;
}

export interface ProjectChangeDiagnostic {
  code: string;
  domain: ProjectChangeDomain;
  side: 'before' | 'after' | 'both';
  message: string;
}

export interface ProjectChangeReport {
  schemaVersion: 1;
  beforeFingerprint: string;
  afterFingerprint: string;
  beforeBytes: number;
  afterBytes: number;
  identical: boolean;
  containerChanged: boolean;
  sectionOrderChanged: boolean;
  sections: ProjectSectionChange[];
  sectionChangeCount: number;
  omittedSectionChangeCount: number;
  resources: ProjectResourceChange[];
  resourceChangeCount: number;
  omittedResourceChangeCount: number;
  diagnostics: ProjectChangeDiagnostic[];
  diagnosticCount: number;
  omittedDiagnosticCount: number;
  completeIdentityCoverage: false;
  completeDependencyClosure: false;
  mergePermission: 'none';
}

export const projectChangeLimits = Object.freeze({
  bytes: maximumGilBytes,
  parsedFields: 2_000_000,
  records: 100_000,
  resourceDetails: 100,
  sectionDetails: 100,
  diagnosticDetails: 50,
  fieldDetails: 64,
  componentDetails: 20,
  nameBytes: 1_024,
});

interface CollectionProfile {
  domain: ProjectChangeDomain;
  rootNumber: number;
  recordNumber: number;
  identityNumber: number;
  label: string;
  components: readonly number[];
  nameComponent: number | null;
}

const profiles: readonly CollectionProfile[] = [
  { domain: 'prefabs', rootNumber: 4, recordNumber: 1, identityNumber: 1, label: 'Prefab definitions', components: [6, 7, 8], nameComponent: null },
  { domain: 'scene-objects', rootNumber: 5, recordNumber: 1, identityNumber: 1, label: 'Placed objects', components: [5, 6, 7], nameComponent: 5 },
  { domain: 'additional-scene', rootNumber: 8, recordNumber: 1, identityNumber: 1, label: 'Additional scene records', components: [5, 6, 7], nameComponent: 5 },
  { domain: 'ui', rootNumber: 9, recordNumber: 502, identityNumber: 501, label: 'Interface controls', components: [505], nameComponent: null },
  { domain: 'node-graphs', rootNumber: 10, recordNumber: 1, identityNumber: 1, label: 'Node graphs', components: [], nameComponent: null },
];

const sectionLabels = new Map<number, string>([
  ...profiles.map(profile => [profile.rootNumber, profile.label] as const),
  [11, 'Level settings'], [15, 'Environment and resources'], [27, 'Decorations'],
  [40, 'Save metadata'], [46, 'Save registry'], [50, 'Lua scripts'],
]);

interface ReportContext {
  report: ProjectChangeReport;
  parsedFields: number;
  records: number;
  parsed: WeakMap<WireField, readonly WireField[]>;
}

interface ResourceRecord {
  identity: string;
  encoded: Uint8Array;
  fields: readonly WireField[];
  name: string | null;
}

interface CollectionInventory {
  complete: boolean;
  records: Map<string, ResourceRecord[]>;
}

class ReportLimitError extends RangeError {}

function parse(context: ReportContext, bytes: Uint8Array): readonly WireField[] {
  let fields: readonly WireField[];
  try {
    fields = parseWireMessage(bytes);
  } catch (error) {
    if (error instanceof BinaryFormatError && /supported limit|nesting limit/.test(error.message)) {
      throw new ReportLimitError('Changed-resource inspection exceeded the wire parsing limit.');
    }
    throw error;
  }
  context.parsedFields += fields.length;
  if (context.parsedFields > projectChangeLimits.parsedFields) throw new ReportLimitError('Changed-resource parsed-field limit exceeded.');
  return fields;
}

function children(context: ReportContext, field: WireField): readonly WireField[] {
  if (field.wireType !== 2) throw new Error('Expected a message field.');
  let fields = context.parsed.get(field);
  if (!fields) {
    fields = parse(context, field.value);
    context.parsed.set(field, fields);
  }
  return fields;
}

function unique(fields: readonly WireField[], number: number, wireType: number, required = false): WireField | undefined {
  let result: WireField | undefined;
  for (const field of fields) {
    if (field.fieldNumber !== number) continue;
    if (result || field.wireType !== wireType) throw new Error('Ambiguous or unreadable known field.');
    result = field;
  }
  if (!result && required) throw new Error('A required known field is missing.');
  return result;
}

function scalar(fields: readonly WireField[], number: number, required = false): string | null {
  const field = unique(fields, number, 0, required);
  return field ? readUnsignedValue(field).toString() : null;
}

function groups(fields: readonly WireField[]): Map<number, WireField[]> {
  const result = new Map<number, WireField[]>();
  for (const field of fields) {
    const group = result.get(field.fieldNumber) ?? [];
    group.push(field);
    result.set(field.fieldNumber, group);
  }
  return result;
}

function equalFields(before: readonly WireField[], after: readonly WireField[]): boolean {
  return before.length === after.length && before.every((field, index) => bytesEqual(field.encoded, after[index]!.encoded));
}

function changedNumbers(before: readonly WireField[], after: readonly WireField[]): number[] {
  const beforeGroups = groups(before), afterGroups = groups(after);
  return [...new Set([...beforeGroups.keys(), ...afterGroups.keys()])]
    .filter(number => !equalFields(beforeGroups.get(number) ?? [], afterGroups.get(number) ?? []));
}

function changeKind(beforeCount: number, afterCount: number): ProjectChangeKind {
  return beforeCount === 0 ? 'added' : afterCount === 0 ? 'removed' : 'changed';
}

function diagnostic(context: ReportContext, profile: CollectionProfile, side: ProjectChangeDiagnostic['side'], code: string, message: string): void {
  context.report.diagnosticCount += 1;
  if (context.report.diagnostics.length < projectChangeLimits.diagnosticDetails) {
    context.report.diagnostics.push({ code, domain: profile.domain, side, message });
  } else context.report.omittedDiagnosticCount += 1;
}

function graphIdentity(context: ReportContext, fields: readonly WireField[]): string {
  const descriptor = children(context, unique(fields, 1, 2, true)!);
  if (descriptor.some(field => ![1, 2, 3, 4, 5].includes(field.fieldNumber))) throw new Error('Unknown graph identity field.');
  const required = [1, 2, 3].map(number => `${number}:${scalar(descriptor, number, true)}`);
  const asset = scalar(descriptor, 4);
  return [...required, ...(asset === null ? [] : [`4:${asset}`]), `5:${scalar(descriptor, 5, true)}`].join('/');
}

function validateAdditionalSceneProfile(context: ReportContext, fields: readonly WireField[]): void {
  const allowed = new Map([[1, 0], [2, 2], [5, 2], [6, 2], [7, 2], [8, 0]]);
  const reference = children(context, unique(fields, 2, 2, true)!);
  if (fields.some(field => allowed.get(field.fieldNumber) !== field.wireType)
    || !fields.some(field => field.fieldNumber === 5) || !fields.some(field => field.fieldNumber === 6)
    || scalar(fields, 8) === null || reference.length < 1 || reference.length > 2
    || reference.some(field => ![1, 2].includes(field.fieldNumber) || field.wireType !== 0)) {
    throw new Error('Unrecognized additional scene profile.');
  }
  scalar(reference, 1, true);
  scalar(reference, 2);
}

function label(context: ReportContext, profile: CollectionProfile, side: 'before' | 'after', fields: readonly WireField[]): string | null {
  try {
    let nameField: WireField | undefined;
    if (profile.domain === 'node-graphs') nameField = unique(fields, 2, 2);
    else if (profile.nameComponent !== null) {
      const candidates = fields.filter(field => field.fieldNumber === profile.nameComponent)
        .map(field => children(context, field)).filter(component => scalar(component, 1) === '1');
      if (candidates.length > 1) throw new Error('Repeated name component.');
      const payload = candidates.length ? unique(candidates[0]!, 11, 2) : undefined;
      if (payload) nameField = unique(children(context, payload), 1, 2);
    }
    if (!nameField) return null;
    if (nameField.value.length > projectChangeLimits.nameBytes) throw new Error('Name too long.');
    const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(nameField.value);
    if (/[\u0000-\u001f\u007f]/u.test(value)) throw new Error('Name contains control characters.');
    return value || null;
  } catch (error) {
    if (error instanceof ReportLimitError) throw error;
    diagnostic(context, profile, side, 'unreadable-name', 'A resource name could not be displayed within the inspection limits; its identity is still available.');
    return null;
  }
}

function inventory(context: ReportContext, profile: CollectionProfile, roots: readonly WireField[], side: 'before' | 'after'): CollectionInventory {
  const result: CollectionInventory = { complete: true, records: new Map() };
  if (!roots.length) return result;
  if (roots.length !== 1) {
    diagnostic(context, profile, side, 'repeated-section', 'Repeated save sections prevent uniquely matching records in this domain.');
    return { ...result, complete: false };
  }
  let records: readonly WireField[];
  try {
    records = children(context, roots[0]!).filter(field => field.fieldNumber === profile.recordNumber);
  } catch (error) {
    if (error instanceof ReportLimitError) throw error;
    diagnostic(context, profile, side, 'unreadable-collection', 'This collection cannot be inspected. The number of records inside it is unknown.');
    return { ...result, complete: false };
  }
  context.records += records.length;
  if (context.records > projectChangeLimits.records) throw new ReportLimitError('Changed-resource record limit exceeded.');
  for (const record of records) {
    try {
      const outerFields = children(context, record);
      const fields = profile.domain === 'node-graphs' ? children(context, unique(outerFields, 1, 2, true)!) : outerFields;
      if (profile.domain === 'additional-scene') validateAdditionalSceneProfile(context, fields);
      const identity = profile.domain === 'node-graphs' ? graphIdentity(context, fields) : scalar(fields, profile.identityNumber, true)!;
      const matches = result.records.get(identity) ?? [];
      matches.push({ identity, encoded: record.encoded, fields: outerFields, name: label(context, profile, side, fields) });
      result.records.set(identity, matches);
    } catch (error) {
      if (error instanceof ReportLimitError) throw error;
      result.complete = false;
      diagnostic(context, profile, side, 'unreadable-identity', 'An observed record has an unreadable or unsupported identity. Record matching is withheld for this domain.');
    }
  }
  return result;
}

function componentGroups(context: ReportContext, profile: CollectionProfile, fields: readonly WireField[]): Map<string, { collectionNumber: number; componentType: string | null; fields: WireField[] }> {
  const result = new Map<string, { collectionNumber: number; componentType: string | null; fields: WireField[] }>();
  for (const field of fields) {
    if (!profile.components.includes(field.fieldNumber)) continue;
    let componentType: string | null = null;
    try { componentType = scalar(children(context, field), profile.domain === 'ui' ? 501 : 1); }
    catch (error) { if (error instanceof ReportLimitError) throw error; }
    const identity = `${field.fieldNumber}:${componentType ?? 'opaque'}`;
    const group = result.get(identity) ?? { collectionNumber: field.fieldNumber, componentType, fields: [] };
    group.fields.push(field);
    result.set(identity, group);
  }
  return result;
}

function componentChanges(context: ReportContext, profile: CollectionProfile, before: readonly WireField[], after: readonly WireField[]): ProjectComponentChange[] {
  const beforeGroups = componentGroups(context, profile, before), afterGroups = componentGroups(context, profile, after);
  const changes: ProjectComponentChange[] = [];
  for (const identity of new Set([...beforeGroups.keys(), ...afterGroups.keys()])) {
    const previous = beforeGroups.get(identity), next = afterGroups.get(identity);
    if (equalFields(previous?.fields ?? [], next?.fields ?? [])) continue;
    const group = next ?? previous!;
    changes.push({ collectionNumber: group.collectionNumber, componentType: group.componentType,
      beforeCount: previous?.fields.length ?? 0, afterCount: next?.fields.length ?? 0,
      change: changeKind(previous?.fields.length ?? 0, next?.fields.length ?? 0), opaque: true });
  }
  return changes;
}

function compareRecords(context: ReportContext, profile: CollectionProfile, beforeRoots: readonly WireField[], afterRoots: readonly WireField[]): void {
  const before = inventory(context, profile, beforeRoots, 'before'), after = inventory(context, profile, afterRoots, 'after');
  if (!before.complete || !after.complete) return;
  for (const identity of new Set([...before.records.keys(), ...after.records.keys()])) {
    const previous = before.records.get(identity) ?? [], next = after.records.get(identity) ?? [];
    if (previous.length > 1 || next.length > 1) {
      diagnostic(context, profile, 'both', 'duplicate-identity', 'A repeated identity cannot be matched to one resource; its individual changes are not attributed.');
      continue;
    }
    const original = previous[0], edited = next[0];
    if (original && edited && bytesEqual(original.encoded, edited.encoded)) continue;
    context.report.resourceChangeCount += 1;
    if (context.report.resources.length >= projectChangeLimits.resourceDetails) {
      context.report.omittedResourceChangeCount += 1;
      continue;
    }
    const fieldNumbers = changedNumbers(original?.fields ?? [], edited?.fields ?? []);
    const components = componentChanges(context, profile, original?.fields ?? [], edited?.fields ?? []);
    context.report.resources.push({ domain: profile.domain, identity, name: edited?.name ?? original?.name ?? null,
      change: changeKind(previous.length, next.length), beforeBytes: original?.encoded.length ?? 0, afterBytes: edited?.encoded.length ?? 0,
      changedFieldNumbers: fieldNumbers.slice(0, projectChangeLimits.fieldDetails), changedFieldCount: fieldNumbers.length,
      omittedChangedFieldCount: Math.max(0, fieldNumbers.length - projectChangeLimits.fieldDetails),
      components: components.slice(0, projectChangeLimits.componentDetails), componentChangeCount: components.length,
      omittedComponentChangeCount: Math.max(0, components.length - projectChangeLimits.componentDetails) });
  }
}

/** Reports observed byte changes without admitting edits or resolving dependencies. */
export function inspectProjectChanges(before: Uint8Array, after: Uint8Array): ProjectChangeReport {
  if (!(before instanceof Uint8Array) || !(after instanceof Uint8Array)) throw new TypeError('Changed-resource inspection requires two byte arrays.');
  if (before.byteLength > projectChangeLimits.bytes || after.byteLength > projectChangeLimits.bytes) throw new ReportLimitError('Changed-resource byte limit exceeded.');
  const original = readContainer(before), edited = readContainer(after);
  if (original.kind !== 'gil' || edited.kind !== 'gil') throw new Error('Changed-resource inspection requires two GIL saves.');
  const report: ProjectChangeReport = {
    schemaVersion: 1, beforeFingerprint: sha256Fingerprint(before), afterFingerprint: sha256Fingerprint(after),
    beforeBytes: before.length, afterBytes: after.length, identical: bytesEqual(before, after),
    containerChanged: !bytesEqual(original.header, edited.header) || !bytesEqual(original.footer, edited.footer), sectionOrderChanged: false,
    sections: [], sectionChangeCount: 0, omittedSectionChangeCount: 0, resources: [], resourceChangeCount: 0, omittedResourceChangeCount: 0,
    diagnostics: [], diagnosticCount: 0, omittedDiagnosticCount: 0,
    completeIdentityCoverage: false, completeDependencyClosure: false, mergePermission: 'none',
  };
  const context: ReportContext = { report, parsedFields: 0, records: 0, parsed: new WeakMap() };
  const beforeFields = parse(context, original.payload), afterFields = parse(context, edited.payload);
  if (report.identical) return report;
  report.sectionOrderChanged = beforeFields.length === afterFields.length
    && beforeFields.some((field, index) => field.fieldNumber !== afterFields[index]!.fieldNumber);
  const beforeGroups = groups(beforeFields), afterGroups = groups(afterFields);
  const changes = changedNumbers(beforeFields, afterFields);
  for (const fieldNumber of changes) {
    const previous = beforeGroups.get(fieldNumber) ?? [], next = afterGroups.get(fieldNumber) ?? [];
    report.sectionChangeCount += 1;
    if (report.sections.length < projectChangeLimits.sectionDetails) {
      report.sections.push({ fieldNumber, label: sectionLabels.get(fieldNumber) ?? `Save section ${fieldNumber}`,
        change: changeKind(previous.length, next.length), beforeOccurrences: previous.length, afterOccurrences: next.length,
        beforeBytes: previous.reduce((total, field) => total + field.encoded.length, 0), afterBytes: next.reduce((total, field) => total + field.encoded.length, 0) });
    } else report.omittedSectionChangeCount += 1;
    const profile = profiles.find(candidate => candidate.rootNumber === fieldNumber);
    if (profile) compareRecords(context, profile, previous, next);
  }
  return report;
}
