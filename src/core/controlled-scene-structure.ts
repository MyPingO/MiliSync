import { maximumGilBytes, parseGil } from './gil.ts';
import { projectNativeControlEdits } from './native-control-projection.ts';
import type { NativeControlProjection } from './native-control-projection.ts';
import { locateStandaloneAdditionSource, requireStandaloneStaticRecord } from './standalone-addition-source.ts';
import type { StandaloneAdditionSource, VerifiedStandaloneAddition } from './standalone-addition-source.ts';
import { batchCollisionScreenLimits, screenIdentityBatch } from './standalone-batch-collision-identity.ts';
import type { IdentityScreenBudget } from './standalone-collision-identity.ts';
import { planDesktopMerge, resolveDesktopMerge } from './unified-standalone.ts';
import { readContainer, writeContainer } from './vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import type { LocatedObject } from './vendor/scene/fields.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

export interface ControlledSceneProjection extends NativeControlProjection {
  structuralChanges: number;
}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SceneFormatError(message);
}

function readSource(bytes: Uint8Array): StandaloneAdditionSource {
  return locateStandaloneAdditionSource(parseGil(bytes));
}

function record(entity: LocatedObject): Uint8Array {
  return entity.path.at(-1)!.field.encoded;
}

function sameIdentities(first: readonly LocatedObject[], second: readonly LocatedObject[]): boolean {
  if (first.length !== second.length) return false;
  const identities = new Set(first.map(entity => entity.object.entityId));
  return second.every(entity => identities.has(entity.object.entityId));
}

function structuralDifference(controlBytes: Uint8Array, editedBytes: Uint8Array): boolean {
  const collections = [controlBytes, editedBytes].map(bytes =>
    parseWireMessage(readContainer(bytes).payload).filter(field => field.fieldNumber === 5));
  const control = collections[0]!, edited = collections[1]!;
  if (control.length === edited.length && control.every((field, ordinal) => bytesEqual(field.encoded, edited[ordinal]!.encoded))) return false;
  if (collections.some(fields => fields.length !== 1 || fields[0]!.wireType !== 2)) return false;
  const identities = collections.map(fields => {
    const records = parseWireMessage(fields[0]!.value);
    if (records.some(field => field.fieldNumber !== 1 || field.wireType !== 2)) return undefined;
    const counts = new Map<string, number>();
    for (const record of records) {
      const fields = parseWireMessage(record.value).filter(field => field.fieldNumber === 1);
      if (fields.length !== 1 || fields[0]!.wireType !== 0) return undefined;
      const identity = readUnsignedValue(fields[0]!).toString();
      counts.set(identity, (counts.get(identity) ?? 0) + 1);
    }
    return counts;
  });
  const original = identities[0], next = identities[1];
  return Boolean(original && next && (original.size !== next.size || [...original].some(([identity, count]) => next.get(identity) !== count)));
}

function writeScene(source: StandaloneAdditionSource, records: readonly Uint8Array[], registry: Uint8Array): Uint8Array {
  const collection = replaceLengthDelimitedPayload(source.parsed.collection!, concatenateBytes(records));
  const payload = concatenateBytes(source.parsed.rootFields.map(field => field.fieldNumber === 5 ? collection
    : field.fieldNumber === 6 ? registry : field.encoded));
  requireCondition(payload.length + 24 <= maximumGilBytes, 'The projected scene exceeds the GIL size limit.');
  return writeContainer(source.parsed.container, payload);
}

function sceneOnly(source: StandaloneAdditionSource, edited: StandaloneAdditionSource): Uint8Array {
  const payload = concatenateBytes(source.parsed.rootFields.map(field => field.fieldNumber === 5 ? edited.parsed.collection!.encoded
    : field.fieldNumber === 6 ? edited.registry.encoded : field.encoded));
  requireCondition(payload.length + 24 <= maximumGilBytes, 'The scene verification projection exceeds the GIL size limit.');
  return writeContainer(source.parsed.container, payload);
}

function verifySceneDelta(original: Uint8Array, edited: Uint8Array, expectedChanges: number): void {
  const plan = planDesktopMerge(original, edited, original);
  const structuralBlocker = plan.blockers.find(blocker => blocker.code === 'unified-structural-admission') ?? plan.blockers[0];
  requireCondition(plan.status === 'ready' && plan.blockers.length === 0 && plan.conflicts.length === 0,
    'Independent scene structure could not be verified: ' + (structuralBlocker?.message ?? 'The scene requires an unsupported choice.'));
  requireCondition(plan.structuralOperations?.length === expectedChanges
    && bytesEqual(resolveDesktopMerge(plan, {}), edited),
    'The complete scene edit could not be reconstructed from its verified records and registry memberships.');
}

function registryWithChanges(source: StandaloneAdditionSource, removed: ReadonlySet<string>, additions: readonly VerifiedStandaloneAddition[]): Uint8Array {
  const removedFields = new Set([...removed].map(identity => requireStandaloneStaticRecord(source, identity).membership.field));
  const memberships = new Map<string, Uint8Array[]>();
  for (const addition of [...additions].sort((first, second) => first.membership.field.encoded.byteOffset - second.membership.field.encoded.byteOffset)) {
    const groupIdentity = addition.membership.group.identity;
    requireCondition(source.groups.some(group => group.identity === groupIdentity), 'An added object requires the same existing registry group in the shared baseline.');
    const entries = memberships.get(groupIdentity) ?? [];
    entries.push(addition.membership.field.encoded);
    memberships.set(groupIdentity, entries);
  }
  const replacements = new Map<WireField, Uint8Array>();
  for (const group of source.groups) {
    let insertion = group.fields.length;
    for (let ordinal = group.fields.length - 1; ordinal >= 0; ordinal--) {
      if (group.fields[ordinal]!.fieldNumber === 5) { insertion = ordinal + 1; break; }
    }
    const before = group.fields.slice(0, insertion).filter(field => !removedFields.has(field));
    const after = group.fields.slice(insertion).filter(field => !removedFields.has(field));
    replacements.set(group.field, replaceLengthDelimitedPayload(group.field, concatenateBytes([
      ...before.map(field => field.encoded), ...(memberships.get(group.identity) ?? []), ...after.map(field => field.encoded),
    ])));
  }
  const tab = replaceLengthDelimitedPayload(source.tab,
    concatenateBytes(source.tabFields.map(field => replacements.get(field) ?? field.encoded)));
  return replaceLengthDelimitedPayload(source.registry,
    concatenateBytes(source.registryFields.map(field => field === source.tab ? tab : field.encoded)));
}

/** Screens complete, unstripped saves. Only verified object and membership identity values are approved. */
export function screenControlledSceneIdentities(files: readonly Uint8Array[], identities: readonly string[]): void {
  const uniqueIdentities = [...new Set(identities)];
  if (uniqueIdentities.length === 0) return;
  requireCondition(uniqueIdentities.length <= batchCollisionScreenLimits.identities,
    'Too many scene identities for complete independent-import reference screening.');
  const budget: IdentityScreenBudget = { screenedBytes: 0 };
  for (const file of files) {
    requireCondition(file instanceof Uint8Array && file.byteLength > 0 && file.byteLength <= maximumGilBytes,
      'Complete scene reference screening requires bounded GIL files.');
    const source = readSource(file);
    const bytes = source.parsed.bytes;
    const requests = uniqueIdentities.map(identity => {
      if (!source.entitiesByIdentity.has(identity)) return { identity, spans: [] };
      const verified = requireStandaloneStaticRecord(source, identity);
      const spans = [verified.identityField, verified.membership.identityField].map(field => {
        const start = field.value.byteOffset - bytes.byteOffset;
        const end = start + field.value.length;
        requireCondition(field.value.buffer === bytes.buffer && start >= 20 && end <= bytes.length - 4,
          'A scene identity field is outside its owned input.');
        return { start, end };
      });
      return { identity, spans };
    });
    requireCondition(screenIdentityBatch(bytes, requests, budget).size === 0,
      'A new, removed or remapped scene identity may have an unsupported reference elsewhere in a complete input or output.');
  }
}

/** Normalizes verified scene structure through the creator's untouched import control. */
export function projectControlledSceneEdits(baselineBytes: Uint8Array, controlBytes: Uint8Array, editedBytes: Uint8Array,
  confirmedUntouchedControl: boolean): ControlledSceneProjection {
  requireCondition(confirmedUntouchedControl === true, 'Confirm the control was exported before any edits in the same imported project.');
  requireCondition([baselineBytes, controlBytes, editedBytes].every(bytes => bytes instanceof Uint8Array && bytes.byteLength <= maximumGilBytes)
    && baselineBytes.byteLength + controlBytes.byteLength + editedBytes.byteLength <= maximumGilBytes,
  'Native projection exceeds the 64 MiB combined limit.');
  if (!structuralDifference(controlBytes, editedBytes)) {
    return { ...projectNativeControlEdits(baselineBytes, controlBytes, editedBytes, true), structuralChanges: 0 };
  }
  const baseline = readSource(baselineBytes);
  const control = readSource(controlBytes);
  const edited = readSource(editedBytes);
  requireCondition(sameIdentities(baseline.parsed.entities, control.parsed.entities),
    'The untouched control changed the shared scene object identities.');
  const removed = new Set([...control.entitiesByIdentity.keys()].filter(identity => !edited.entitiesByIdentity.has(identity)));
  const additions = [...edited.entitiesByIdentity.keys()].filter(identity => !control.entitiesByIdentity.has(identity))
    .map(identity => requireStandaloneStaticRecord(edited, identity));
  const structuralChanges = removed.size + additions.length;
  const identities = [...removed, ...additions.map(addition => addition.entityId)];
  verifySceneDelta(controlBytes, sceneOnly(control, edited), structuralChanges);
  screenControlledSceneIdentities([baselineBytes, controlBytes, editedBytes], identities);

  const restoredRecords = [...control.entitiesByIdentity].map(([identity, entity]) => record(edited.entitiesByIdentity.get(identity) ?? entity));
  const stripped = writeScene(edited, restoredRecords, control.registry.encoded);
  const projection = projectNativeControlEdits(baselineBytes, controlBytes, stripped, true);
  const normalized = readSource(projection.bytes);
  const projectedRecords = [...normalized.entitiesByIdentity].filter(([identity]) => !removed.has(identity)).map(([, entity]) => record(entity))
    .concat(additions.map(addition => record(addition.entity)));
  const bytes = writeScene(normalized, projectedRecords, registryWithChanges(normalized, removed, additions));
  const output = readSource(bytes);
  verifySceneDelta(baselineBytes, sceneOnly(baseline, output), structuralChanges);
  screenControlledSceneIdentities([bytes], identities);
  return { ...projection, bytes, structuralChanges };
}
