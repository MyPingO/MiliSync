import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { SceneFormatError } from './vendor/scene/types.ts';
import { mergeLuaText } from './lua-text-merge.ts';

export interface LuaSourceEdit {
  identity: string;
  name: string;
  filename: string;
  source: 'local' | 'incoming' | 'both';
  combinedSource?: { text: string; bytes: number; localChangeCount: number; incomingChangeCount: number };
}

export type LuaConflictSource = 'base' | 'local' | 'incoming';

export interface LuaSourceConflict {
  id: string;
  identity: string;
  name: string;
  filename: string;
  sources: Record<LuaConflictSource, { text: string; bytes: number }>;
}

interface LuaRecordDecision {
  id: string;
  ordinal: number;
  records: Record<LuaConflictSource, Uint8Array>;
}

interface LuaMergeState {
  baseRoot: Uint8Array;
  mergedRecords: Uint8Array[];
  decisions: LuaRecordDecision[];
}

const luaMergeStates = new WeakMap<LuaSourceMerge, LuaMergeState>();
export const luaConflictLimits = Object.freeze({ sourceBytes: 512 * 1024, reviewBytes: 4 * 1024 * 1024 });

export interface LuaSourceMerge {
  baseRoot: Uint8Array;
  localRoot: Uint8Array;
  incomingRoot: Uint8Array;
  mergedRoot: Uint8Array;
  edits: LuaSourceEdit[];
  conflicts: LuaSourceConflict[];
}

interface ScriptRecord {
  identity: string;
  name: string;
  filename: string;
  fields: readonly WireField[];
  source: WireField;
}

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SceneFormatError(message);
}

function uniqueField(fields: readonly WireField[], fieldNumber: number, wireType: number): WireField {
  const matching = fields.filter(field => field.fieldNumber === fieldNumber);
  requireCondition(matching.length === 1 && matching[0]!.wireType === wireType,
    'A Lua script has missing, duplicated or unsupported fields.');
  return matching[0]!;
}

function readScript(record: WireField): ScriptRecord {
  requireCondition(record.wireType === 2, 'A Lua script record has an unsupported encoding.');
  const fields = parseWireMessage(record.value);
  const identity = readUnsignedValue(uniqueField(fields, 1, 0));
  requireCondition(identity > 0n, 'A Lua script is missing a positive identity.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const name = decoder.decode(uniqueField(fields, 2, 2).value);
  const filename = decoder.decode(uniqueField(fields, 3, 2).value);
  const source = uniqueField(fields, 5, 2);
  decoder.decode(source.value);
  return { identity: identity.toString(), name, filename, fields, source };
}

function sourceOnlyChange(original: WireField, changed: WireField, script: ScriptRecord): boolean {
  if (bytesEqual(original.encoded, changed.encoded)) return false;
  requireCondition(script.fields.length === 4 && script.fields.every(field => [1, 2, 3, 5].includes(field.fieldNumber)),
    'A changed Lua script contains additional metadata whose relationship to its source is not verified.');
  const changedScript = readScript(changed);
  requireCondition(changedScript.identity === script.identity,
    'Lua script identities or ordering changed.');
  const reconstructed = replaceLengthDelimitedPayload(original, concatenateBytes(script.fields.map(field =>
    field === script.source ? replaceLengthDelimitedPayload(field, changedScript.source.value) : field.encoded)));
  requireCondition(!bytesEqual(script.source.value, changedScript.source.value) && bytesEqual(reconstructed, changed.encoded),
    'Lua changes must be limited to an existing script source; names, filenames, metadata and encodings must remain unchanged.');
  return true;
}

/** Three-way merge of existing, source-only script records. Unknown bytes are never normalized. */
export function mergeLuaSources(baseFields: readonly WireField[], localFields: readonly WireField[],
  incomingFields: readonly WireField[], allowConflicts = false): LuaSourceMerge | undefined {
  const roots = [baseFields, localFields, incomingFields].map(fields => fields.filter(field => field.fieldNumber === 50));
  const originals = roots[0]!;
  if (roots.slice(1).every(group => group.length === originals.length && group.every((field, ordinal) =>
    bytesEqual(field.encoded, originals[ordinal]!.encoded)))) return undefined;
  requireCondition(roots.every(group => group.length === 1 && group[0]!.wireType === 2),
    'Independent Lua merging requires one existing, unambiguous script collection in each copy.');
  const baseRoot = roots[0]![0]!;
  const localRoot = roots[1]![0]!;
  const incomingRoot = roots[2]![0]!;
  const baseRecords = parseWireMessage(baseRoot.value);
  const localRecords = parseWireMessage(localRoot.value);
  const incomingRecords = parseWireMessage(incomingRoot.value);
  requireCondition(baseRecords.length === localRecords.length && baseRecords.length === incomingRecords.length,
    'Lua script additions or deletions require separate structural validation.');
  const identities = new Set<string>();
  const edits: LuaSourceEdit[] = [];
  const mergedRecords: Uint8Array[] = [];
  const conflicts: LuaSourceConflict[] = [];
  const decisions: LuaRecordDecision[] = [];
  let reviewBytes = 0;
  for (const [ordinal, original] of baseRecords.entries()) {
    const local = localRecords[ordinal]!;
    const incoming = incomingRecords[ordinal]!;
    requireCondition(local.fieldNumber === original.fieldNumber && incoming.fieldNumber === original.fieldNumber
      && local.wireType === original.wireType && incoming.wireType === original.wireType,
      'Lua collection records were reordered or changed type.');
    if (original.fieldNumber !== 1) {
      requireCondition(bytesEqual(original.encoded, local.encoded) && bytesEqual(original.encoded, incoming.encoded),
        'Unknown Lua collection metadata changed.');
      mergedRecords.push(original.encoded);
      continue;
    }
    const script = readScript(original);
    requireCondition(!identities.has(script.identity), 'Duplicate Lua script identities are ambiguous.');
    identities.add(script.identity);
    const changedLocal = sourceOnlyChange(original, local, script);
    const changedIncoming = sourceOnlyChange(original, incoming, script);
    const competing = changedLocal && changedIncoming && !bytesEqual(local.encoded, incoming.encoded);
    let combinedSource: LuaSourceEdit['combinedSource'];
    let combinedRecord: Uint8Array | undefined;
    if (competing) {
      requireCondition(allowConflicts === true,
        'Both copies changed Lua script "' + script.name + '" differently. Resolve its source manually before merging.');
      const combined = mergeLuaText(script.source.value, readScript(local).source.value, readScript(incoming).source.value);
      if (combined) {
        reviewBytes += combined.bytes.byteLength;
        requireCondition(reviewBytes <= luaConflictLimits.reviewBytes,
          'Combined Lua sources exceed the complete-source review limit. Resolve the script in Miliastra before comparing again.');
        combinedSource = { text: combined.text, bytes: combined.bytes.byteLength,
          localChangeCount: combined.localChangeCount, incomingChangeCount: combined.incomingChangeCount };
        combinedRecord = replaceLengthDelimitedPayload(original, concatenateBytes(script.fields.map(field =>
          field === script.source ? replaceLengthDelimitedPayload(field, combined.bytes) : field.encoded)));
        requireCondition(sourceOnlyChange(original, parseWireMessage(combinedRecord)[0]!, script),
          'Combined Lua text failed exact source-only verification.');
      }
    }
    if (competing && !combinedRecord) {
      const id = 'lua-conflict:' + script.identity;
      const sources = {} as LuaSourceConflict['sources'];
      const records = {} as LuaRecordDecision['records'];
      for (const [source, record] of [['base', original], ['local', local], ['incoming', incoming]] as const) {
        const value = readScript(record).source.value;
        reviewBytes += value.byteLength;
        requireCondition(value.byteLength <= luaConflictLimits.sourceBytes && reviewBytes <= luaConflictLimits.reviewBytes,
          'Competing Lua sources exceed the complete-source review limit. Resolve the script in Miliastra before comparing again.');
        sources[source] = { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(value), bytes: value.byteLength };
        records[source] = Uint8Array.from(record.encoded);
      }
      conflicts.push({ id, identity: script.identity, name: script.name, filename: script.filename, sources });
      decisions.push({ id, ordinal, records });
    }
    mergedRecords.push(combinedRecord ?? (competing ? original : changedLocal ? local : changedIncoming ? incoming : original).encoded);
    if (changedLocal || changedIncoming) edits.push({
      identity: script.identity, name: script.name, filename: script.filename,
      source: changedLocal && changedIncoming ? 'both' : changedLocal ? 'local' : 'incoming',
      ...(combinedSource ? { combinedSource } : {}),
    });
  }
  for (const [root, records] of [[localRoot, localRecords], [incomingRoot, incomingRecords]] as const) {
    requireCondition(bytesEqual(replaceLengthDelimitedPayload(baseRoot, concatenateBytes(records.map(record => record.encoded))), root.encoded),
      'Lua collection framing changed beyond verified source edits.');
  }
  requireCondition(edits.length > 0, 'No independently mergeable Lua source changes were found.');
  const plan: LuaSourceMerge = {
    baseRoot: Uint8Array.from(baseRoot.encoded), localRoot: Uint8Array.from(localRoot.encoded), incomingRoot: Uint8Array.from(incomingRoot.encoded),
    mergedRoot: replaceLengthDelimitedPayload(baseRoot, concatenateBytes(mergedRecords)), edits, conflicts,
  };
  luaMergeStates.set(plan, {
    baseRoot: Uint8Array.from(baseRoot.encoded), mergedRecords: mergedRecords.map(record => Uint8Array.from(record)), decisions,
  });
  return plan;
}

/** Resolve verified script records without running Lua or trusting mutable review data. */
export function resolveLuaSourceChoices(plan: LuaSourceMerge, resolutions: Record<string, LuaConflictSource>): {
  ordinary: Record<string, LuaConflictSource>; mergedRoot: Uint8Array;
} {
  const state = luaMergeStates.get(plan);
  requireCondition(state, 'This Lua source plan is no longer available. Compare the copies again.');
  requireCondition(resolutions && typeof resolutions === 'object' && !Array.isArray(resolutions)
    && [Object.prototype, null].includes(Object.getPrototypeOf(resolutions)), 'Choose an explicit source for each conflict.');
  const ordinary: Record<string, LuaConflictSource> = Object.create(null);
  const decisions = new Map(state.decisions.map(decision => [decision.id, decision]));
  const chosen = new Map<string, LuaConflictSource>();
  for (const key of Reflect.ownKeys(resolutions)) {
    requireCondition(typeof key === 'string', 'Unknown merge choice.');
    const descriptor = Object.getOwnPropertyDescriptor(resolutions, key);
    requireCondition(descriptor && Object.hasOwn(descriptor, 'value') && ['base', 'local', 'incoming'].includes(descriptor.value),
      'Choose an explicit source for each conflict.');
    if (decisions.has(key)) chosen.set(key, descriptor.value as LuaConflictSource);
    else {
      requireCondition(!key.startsWith('lua-conflict:'), 'Unknown Lua source choice.');
      ordinary[key] = descriptor.value as LuaConflictSource;
    }
  }
  const selectedRecords = [...state.mergedRecords];
  for (const decision of state.decisions) {
    const source = chosen.get(decision.id);
    requireCondition(source, 'Resolve every Lua source conflict before exporting.');
    selectedRecords[decision.ordinal] = decision.records[source];
  }
  const baseRoot = parseWireMessage(state.baseRoot)[0]!;
  const mergedRoot = replaceLengthDelimitedPayload(baseRoot, concatenateBytes(selectedRecords));
  const verifiedRecords = parseWireMessage(parseWireMessage(mergedRoot)[0]!.value);
  requireCondition(verifiedRecords.length === selectedRecords.length && verifiedRecords.every((record, ordinal) =>
    bytesEqual(record.encoded, selectedRecords[ordinal]!)), 'Lua source selection failed exact record verification.');
  return { ordinary, mergedRoot };
}
