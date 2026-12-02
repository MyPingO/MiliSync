import assert from 'node:assert/strict';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import type { LocatedTrialDecoration, ParsedDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import { planDecorationTransformTrial, resolveDecorationTransformTrial } from '../src/core/decoration-transform-trial.ts';
import { maximumGilBytes, metadataRootFields, transformProperties } from '../src/core/gil.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import type { MergeSource, TransformProperty } from '../src/core/types.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual, concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import { findComponent, replaceFieldBytes, rewritePaths, uniqueField } from '../src/core/vendor/scene/fields.ts';
import { patchLocatedTransform } from '../src/core/vendor/scene/transforms.ts';
import type { ObjectTransform, ObjectTransformPatch } from '../src/core/vendor/scene/types.ts';

interface TrialTarget {
  decorationId: string;
  parentEntityId: string | null;
  modelId: string | null;
  name: string | null;
  collectionRecordIndex: number;
  baseTransform: ObjectTransform;
  localTransform: ObjectTransform;
  incomingTransform: ObjectTransform;
  mergedTransform: ObjectTransform;
}

interface TrialEdits {
  local: ObjectTransformPatch;
  incoming: ObjectTransformPatch;
  combined: ObjectTransformPatch;
  conflict: ObjectTransformPatch;
}

function editsFor(decoration: LocatedTrialDecoration): TrialEdits | null {
  const transform = decoration.transform;
  if (!decoration.eligible || !decoration.transformLocation || !transform) return null;
  const position = Math.fround(transform.position.x + 1);
  const rotation = Math.fround(transform.rotation.y + 15);
  const conflictingPosition = Math.fround(transform.position.x + 3);
  const scale = {
    x: Math.fround(transform.scale.x * 1.25),
    y: Math.fround(transform.scale.y * 1.25),
    z: Math.fround(transform.scale.z * 1.25),
  };
  if (![position, rotation, conflictingPosition].every(Number.isFinite)
    || position === transform.position.x || rotation === transform.rotation.y
    || conflictingPosition === transform.position.x || conflictingPosition === position
    || !Object.values(transform.scale).every(value => Number.isFinite(value) && value > 0)
    || !Object.values(scale).every(value => Number.isFinite(value) && value > 0)
    || (scale.x === transform.scale.x && scale.y === transform.scale.y && scale.z === transform.scale.z)) return null;
  const local = { position: { x: position } };
  const incoming = { rotation: { y: rotation }, scale };
  return { local, incoming, combined: { ...local, ...incoming }, conflict: { position: { x: conflictingPosition } } };
}

function makeBranch(source: ParsedDecorationTrialSource, target: LocatedTrialDecoration, patch: ObjectTransformPatch): Uint8Array {
  assert.ok(target.transformLocation, 'The selected decoration requires a complete local transform.');
  const payload = patchLocatedTransform(target.fields, target.transformLocation, patch);
  return writeContainer(source.container, rewritePaths(source.rootFields, [{ path: target.path, payload }]));
}

function readSelectedRecord(bytes: Uint8Array, collectionRecordIndex: number) {
  const container = readContainer(bytes);
  const rootFields = parseWireMessage(container.payload);
  const collection = uniqueField(rootFields, 27, 2, 'Trial decoration collection');
  assert.ok(collection, 'The trial decoration collection is absent.');
  const collectionFields = parseWireMessage(collection.value);
  const record = collectionFields[collectionRecordIndex];
  assert.ok(record?.fieldNumber === 2 && record.wireType === 2, 'The selected decoration record moved or changed kind.');
  const fields = parseWireMessage(record.value);
  return { container, rootFields, collection, collectionFields, record, fields };
}

function selectedVectorBytes(bytes: Uint8Array, collectionRecordIndex: number): Record<TransformProperty, Uint8Array> {
  const record = readSelectedRecord(bytes, collectionRecordIndex);
  const component = findComponent(record.fields, 5, 1n, 'Trial decoration transform');
  assert.ok(component, 'The selected transform component is absent.');
  const payload = uniqueField(component.fields, 11, 2, 'Trial decoration transform');
  assert.ok(payload, 'The selected transform payload is absent.');
  const fields = parseWireMessage(payload.value);
  const position = uniqueField(fields, 1, 2, 'Trial decoration position');
  const rotation = uniqueField(fields, 2, 2, 'Trial decoration rotation');
  const scale = uniqueField(fields, 3, 2, 'Trial decoration scale');
  assert.ok(position && rotation && scale, 'The selected transform no longer has three complete vectors.');
  return { position: position.encoded.slice(), rotation: rotation.encoded.slice(), scale: scale.encoded.slice() };
}

function verifyPreservedBytes(source: ParsedDecorationTrialSource, target: LocatedTrialDecoration,
  collectionRecordIndex: number, output: Uint8Array, expectedPatch: ObjectTransformPatch): void {
  const result = readSelectedRecord(output, collectionRecordIndex);
  assert.equal(result.rootFields.length, source.rootFields.length, 'The save section count changed.');
  assert.ok(bytesEqual(result.container.header.subarray(4, 16), source.container.header.subarray(4, 16)),
    'Unmodified container header metadata changed.');
  assert.ok(bytesEqual(result.container.footer, source.container.footer), 'The container footer changed.');
  for (const [index, field] of source.rootFields.entries()) {
    const matching = result.rootFields[index]!;
    assert.equal(matching.fieldNumber, field.fieldNumber, 'The save section order changed.');
    assert.equal(matching.wireType, field.wireType, 'A save section changed wire type.');
    if (field.fieldNumber !== 27) assert.ok(bytesEqual(field.encoded, matching.encoded), 'An unrelated save section changed.');
  }
  assert.equal(result.collectionFields.length, source.collectionFields.length, 'The decoration collection count changed.');
  for (const [index, field] of source.collectionFields.entries()) {
    const matching = result.collectionFields[index]!;
    assert.equal(matching.fieldNumber, field.fieldNumber, 'The decoration record order changed.');
    assert.equal(matching.wireType, field.wireType, 'A decoration collection entry changed wire type.');
    if (index !== collectionRecordIndex) assert.ok(bytesEqual(field.encoded, matching.encoded), 'An untouched decoration or definition changed.');
  }
  const expectedPayload = patchLocatedTransform(target.fields, target.transformLocation!, expectedPatch);
  const expectedRecord = replaceLengthDelimitedPayload(target.path.at(-1)!.field, expectedPayload);
  assert.ok(bytesEqual(result.record.encoded, expectedRecord), 'The selected record differs outside the expected local transform edits.');
  assert.ok(bytesEqual(result.collection.encoded.subarray(0, result.collection.tagEnd - result.collection.start),
    source.collection!.encoded.subarray(0, source.collection!.tagEnd - source.collection!.start)),
  'The decoration collection tag changed.');
}

function mergeIndependentBranches(base: Uint8Array, local: Uint8Array, incoming: Uint8Array) {
  const plan = planDecorationTransformTrial(base, local, incoming);
  assert.equal(plan.status, 'ready', 'The trial merger rejected independent eligible local transforms.');
  assert.equal(plan.changes.length, 3, 'The trial must merge exactly three complete vectors.');
  assert.equal(plan.conflicts.length, 0, 'Independent vector edits unexpectedly conflicted.');
  assert.equal(plan.blockers.length, 0, 'The eligible trial unexpectedly has blockers.');
  return { merged: resolveDecorationTransformTrial(plan, {}), mergedWholeVectors: plan.changes.length };
}

function verifyConflicts(base: Uint8Array, local: Uint8Array, conflicting: Uint8Array): number {
  const plan = planDecorationTransformTrial(base, local, conflicting);
  assert.equal(plan.status, 'conflicts', 'Two different edits to the same position vector must conflict.');
  assert.equal(plan.conflicts.length, 1, 'The position trial requires exactly one conflict.');
  assert.equal(plan.blockers.length, 0, 'The conflict-only trial unexpectedly has blockers.');
  assert.throws(() => resolveDecorationTransformTrial(plan, {}), 'An unresolved vector conflict was exported.');
  const conflict = plan.conflicts[0]!;
  const choices: Record<MergeSource, Uint8Array> = { base, local, incoming: conflicting };
  for (const choice of ['base', 'local', 'incoming'] as const) {
    const output = resolveDecorationTransformTrial(plan, { [conflict.id]: choice });
    assert.ok(bytesEqual(output, choices[choice]), 'An explicit conflict choice did not retain the chosen raw source vector.');
  }
  return 3;
}

function verifyOrdinaryConflicts(base: Uint8Array, local: Uint8Array, conflicting: Uint8Array): number {
  const plan = planMerge(base, local, conflicting);
  assert.equal(plan.status, 'conflicts', 'The ordinary merger must expose conflicting decoration vectors.');
  assert.equal(plan.conflicts.length, 1, 'The ordinary position merge requires exactly one conflict.');
  assert.equal(plan.blockers.length, 0, 'The eligible ordinary conflict unexpectedly has blockers.');
  assert.throws(() => resolveMerge(plan, {}), 'An unresolved ordinary vector conflict was exported.');
  const conflict = plan.conflicts[0]!;
  const choices: Record<MergeSource, Uint8Array> = { base, local, incoming: conflicting };
  for (const choice of ['base', 'local', 'incoming'] as const) {
    const output = resolveMerge(plan, { [conflict.id]: choice });
    assert.ok(bytesEqual(output, choices[choice]), 'The ordinary conflict choice did not retain the chosen raw source vector.');
  }
  return 3;
}

function assertTrialBlocked(base: Uint8Array, local: Uint8Array, incoming: Uint8Array, context: string): number {
  const plan = planDecorationTransformTrial(base, local, incoming);
  assert.equal(plan.status, 'blocked', context);
  assert.ok(plan.blockers.length > 0, 'A blocked trial requires a visible blocker.');
  assert.throws(() => resolveDecorationTransformTrial(plan, {}), 'A blocked trial was exported.');
  return plan.blockers.length;
}

function assertOrdinaryBlocked(base: Uint8Array, local: Uint8Array, incoming: Uint8Array, context: string): number {
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked', context);
  assert.ok(plan.blockers.length > 0, 'A blocked ordinary merge requires a visible blocker.');
  assert.throws(() => resolveMerge(plan, {}), 'A blocked ordinary merge was exported.');
  return plan.blockers.length;
}

function makeOpaqueBranch(source: ParsedDecorationTrialSource): Uint8Array {
  const opaqueRoot = source.rootFields.find(field => field.wireType === 2 && field.value.length > 0
    && ![4, 5, 6, 15, 27, ...metadataRootFields].includes(field.fieldNumber));
  if (!opaqueRoot) return writeContainer(source.container,
    concatenateBytes([...source.rootFields.map(field => field.encoded), encodeBytesField(100, Uint8Array.from([1]))]));
  const payload = opaqueRoot.value.slice();
  payload[payload.length - 1] = payload[payload.length - 1]! ^ 1;
  return writeContainer(source.container, replaceFieldBytes(source.rootFields, opaqueRoot,
    replaceLengthDelimitedPayload(opaqueRoot, payload)));
}

function makeIneligibleBranch(incoming: Uint8Array, collectionRecordIndex: number): Uint8Array {
  const source = readSelectedRecord(incoming, collectionRecordIndex);
  const metadata = uniqueField(source.fields, 12, 2, 'Trial instance metadata');
  assert.ok(metadata && metadata.value.length === 0, 'The trial requires verified empty instance metadata.');
  const recordPayload = replaceFieldBytes(source.fields, metadata,
    replaceLengthDelimitedPayload(metadata, encodeUnsignedField(1, 1n)));
  return writeContainer(source.container, rewritePaths(source.rootFields, [{ path: [
    { fields: source.rootFields, field: source.collection },
    { fields: source.collectionFields, field: source.record },
  ], payload: recordPayload }]));
}

function verifyOrdinaryMerge(base: Uint8Array, local: Uint8Array, incoming: Uint8Array, trialOutput: Uint8Array): number {
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready', 'The ordinary merger rejected independent eligible decoration transforms.');
  assert.equal(plan.changes.length, 3, 'The ordinary merger must select exactly three complete vectors.');
  assert.equal(plan.conflicts.length, 0, 'The ordinary independent vector edits unexpectedly conflicted.');
  assert.equal(plan.blockers.length, 0, 'The eligible ordinary merge unexpectedly has blockers.');
  assert.ok(bytesEqual(resolveMerge(plan, {}), trialOutput), 'The ordinary output differs from the strictly verified trial output.');
  return plan.changes.length;
}

function transformed(source: ObjectTransform, patch: ObjectTransformPatch): ObjectTransform {
  return { position: { ...source.position, ...patch.position }, rotation: { ...source.rotation, ...patch.rotation },
    scale: { ...source.scale, ...patch.scale } };
}

/** Builds explicit trial artifacts in memory. The caller chooses whether and where to save them privately. */
export function createDecorationTrialCases(inputBytes: Uint8Array, decorationIdentity?: string) {
  const source = parseDecorationTrialSource(inputBytes);
  const inputFingerprint = sha256Fingerprint(inputBytes);
  if (decorationIdentity !== undefined) assert.equal(typeof decorationIdentity, 'string', 'The target identity must be a string.');
  const selected = decorationIdentity === undefined
    ? source.decorations.find(decoration => editsFor(decoration) !== null)
    : source.decorations.find(decoration => decoration.decorationId === decorationIdentity);
  assert.ok(selected, 'No eligible decoration with a complete finite trial transform was found.');
  const edits = editsFor(selected);
  assert.ok(edits, 'The requested decoration is ineligible or cannot represent the required finite float32 trial edits.');
  const collectionRecordIndex = source.collectionFields.indexOf(selected.path.at(-1)!.field);
  assert.ok(collectionRecordIndex >= 0, 'The selected decoration is absent from its collection.');
  const base = source.bytes;
  const local = makeBranch(source, selected, edits.local);
  const incoming = makeBranch(source, selected, edits.incoming);
  const result = mergeIndependentBranches(base, local, incoming);
  const merged = result.merged;
  verifyPreservedBytes(source, selected, collectionRecordIndex, local, edits.local);
  verifyPreservedBytes(source, selected, collectionRecordIndex, incoming, edits.incoming);
  verifyPreservedBytes(source, selected, collectionRecordIndex, merged, edits.combined);
  const localVectors = selectedVectorBytes(local, collectionRecordIndex);
  const incomingVectors = selectedVectorBytes(incoming, collectionRecordIndex);
  const mergedVectors = selectedVectorBytes(merged, collectionRecordIndex);
  for (const property of transformProperties) {
    assert.ok(bytesEqual(mergedVectors[property], (property === 'position' ? localVectors : incomingVectors)[property]),
      'The merged vector does not exactly match its selected branch encoding.');
  }
  const ordinaryMergedWholeVectors = verifyOrdinaryMerge(base, local, incoming, merged);
  const conflicting = makeBranch(source, selected, edits.conflict);
  const conflictChoices = verifyConflicts(base, local, conflicting);
  const ordinaryConflictChoices = verifyOrdinaryConflicts(base, local, conflicting);
  const opaque = makeOpaqueBranch(source);
  const opaqueBlockers = assertTrialBlocked(base, local, opaque, 'An opaque-root change must block the trial.');
  const ordinaryOpaqueBlockers = assertOrdinaryBlocked(base, local, opaque, 'An opaque-root change must block the ordinary merger.');
  const ineligible = makeIneligibleBranch(incoming, collectionRecordIndex);
  const ineligibleBlockers = assertTrialBlocked(base, local, ineligible,
    'A transformed record that loses eligibility must block the trial.');
  const ordinaryIneligibleBlockers = assertOrdinaryBlocked(base, local, ineligible,
    'A transformed record that loses eligibility must block the ordinary merger.');
  assert.equal(sha256Fingerprint(base), inputFingerprint, 'The owned baseline changed during trial construction.');
  assert.equal(sha256Fingerprint(inputBytes), inputFingerprint, 'The caller input changed during trial construction.');
  const target: TrialTarget = { decorationId: selected.decorationId, parentEntityId: selected.parentEntityId,
    modelId: selected.modelId, name: selected.name, collectionRecordIndex,
    baseTransform: transformed(selected.transform!, {}), localTransform: transformed(selected.transform!, edits.local),
    incomingTransform: transformed(selected.transform!, edits.incoming), mergedTransform: transformed(selected.transform!, edits.combined) };
  const fingerprint = (bytes: Uint8Array) => ({ byteLength: bytes.byteLength, sha256: sha256Fingerprint(bytes) });
  const report = {
    schemaVersion: 2,
    readOnly: true,
    nativeImport: 'not performed',
    mergeChecks: 'passed',
    instanceDecorations: source.summary.instanceDecorationCount,
    eligibleDecorations: source.summary.eligibleDecorationCount,
    definitionDecorationsPreserved: source.summary.definitionDecorationCount,
    unmodifiedRootSections: source.rootFields.filter(field => field.fieldNumber !== 27).length,
    unmodifiedCollectionRecords: source.collectionFields.length - 1,
    selectedDecorations: 1,
    mergedWholeVectors: result.mergedWholeVectors,
    unresolvedConflictRefusals: 1,
    explicitConflictChoicesVerified: conflictChoices,
    opaqueRootBlockers: opaqueBlockers,
    ineligibleRecordBlockers: ineligibleBlockers,
    ordinaryMerge: {
      mergeChecks: 'passed',
      mergedWholeVectors: ordinaryMergedWholeVectors,
      byteIdenticalToTrial: true,
      unresolvedConflictRefusals: 1,
      explicitConflictChoicesVerified: ordinaryConflictChoices,
      opaqueRootBlockers: ordinaryOpaqueBlockers,
      ineligibleRecordBlockers: ordinaryIneligibleBlockers,
    },
    sources: { base: fingerprint(base), local: fingerprint(local), incoming: fingerprint(incoming), merged: fingerprint(merged) },
  };
  return { base, local, incoming, merged, target, report };
}

function readBoundedStableFile(inputPath: string): Uint8Array {
  const fileDescriptor = openSync(inputPath, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fileDescriptor, { bigint: true });
    if (!before.isFile() || before.size < 24n || before.size > BigInt(maximumGilBytes)) {
      throw new Error('The input is not a supported regular file.');
    }
    const bytes = new Uint8Array(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const bytesRead = readSync(fileDescriptor, bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const after = fstatSync(fileDescriptor, { bigint: true });
    if (offset !== Number(before.size) || before.size !== after.size || before.mtimeNs !== after.mtimeNs
      || before.ctimeNs !== after.ctimeNs) throw new Error('The source changed during its bounded read.');
    return bytes.subarray(0, offset);
  } finally {
    closeSync(fileDescriptor);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const inputs = process.argv.slice(2);
  if (inputs.length !== 1) {
    process.exitCode = 1;
    console.log(JSON.stringify({ readOnly: true, nativeImport: 'not performed', mergeChecks: 'failed',
      error: 'Usage: node scripts/verify-decoration-trial.ts SAVE.gil' }, null, 2));
  } else {
    try {
      const result = createDecorationTrialCases(readBoundedStableFile(inputs[0]!));
      console.log(JSON.stringify(result.report, null, 2));
    } catch {
      process.exitCode = 1;
      console.log(JSON.stringify({ readOnly: true, nativeImport: 'not performed', mergeChecks: 'failed',
        error: 'Input could not complete the bounded decoration trial checks.' }, null, 2));
    }
  }
}
