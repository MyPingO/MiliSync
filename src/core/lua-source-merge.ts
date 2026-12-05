import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { SceneFormatError } from './vendor/scene/types.ts';

export interface LuaSourceEdit {
  identity: string;
  name: string;
  filename: string;
  source: 'local' | 'incoming' | 'both';
}

export interface LuaSourceMerge {
  baseRoot: Uint8Array;
  localRoot: Uint8Array;
  incomingRoot: Uint8Array;
  mergedRoot: Uint8Array;
  edits: LuaSourceEdit[];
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
  incomingFields: readonly WireField[]): LuaSourceMerge | undefined {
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
    requireCondition(!changedLocal || !changedIncoming || bytesEqual(local.encoded, incoming.encoded),
      'Both copies changed Lua script "' + script.name + '" differently. Resolve its source manually before merging.');
    mergedRecords.push((changedLocal ? local : changedIncoming ? incoming : original).encoded);
    if (changedLocal || changedIncoming) edits.push({
      identity: script.identity, name: script.name, filename: script.filename,
      source: changedLocal && changedIncoming ? 'both' : changedLocal ? 'local' : 'incoming',
    });
  }
  for (const [root, records] of [[localRoot, localRecords], [incomingRoot, incomingRecords]] as const) {
    requireCondition(bytesEqual(replaceLengthDelimitedPayload(baseRoot, concatenateBytes(records.map(record => record.encoded))), root.encoded),
      'Lua collection framing changed beyond verified source edits.');
  }
  requireCondition(edits.length > 0, 'No independently mergeable Lua source changes were found.');
  return {
    baseRoot: baseRoot.encoded.slice(), localRoot: localRoot.encoded.slice(), incomingRoot: incomingRoot.encoded.slice(),
    mergedRoot: replaceLengthDelimitedPayload(baseRoot, concatenateBytes(mergedRecords)), edits,
  };
}
