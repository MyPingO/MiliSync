import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { planProjectMerge, resolveProjectMerge } from '../src/core/project-merge.ts';
import { maximumGilBytes, parseGil } from '../src/core/gil.ts';
import type { ParsedGil } from '../src/core/gil.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import { isNativeObjectIdentity } from '../src/core/vendor/scene/identifiers.ts';
import { replaceFieldBytes, rewritePaths, uniqueField } from '../src/core/vendor/scene/fields.ts';
import { patchLocatedTransform } from '../src/core/vendor/scene/transforms.ts';
import type { ObjectTransformPatch } from '../src/core/vendor/scene/types.ts';

function readBoundedFile(inputPath: string): Uint8Array {
  const descriptor = openSync(inputPath, 'r');
  try {
    const before = fstatSync(descriptor);
    assert.ok(before.isFile() && before.size <= maximumGilBytes, 'The input must be a regular GIL file within the supported limit.');
    const buffer = new Uint8Array(before.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(descriptor, buffer, offset, buffer.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    const after = fstatSync(descriptor);
    assert.ok(offset === before.size && before.size === after.size && before.mtimeMs === after.mtimeMs
      && before.ctimeMs === after.ctimeMs, 'The input changed during its bounded read.');
    return buffer.subarray(0, offset);
  } finally {
    closeSync(descriptor);
  }
}

function fingerprint(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function appendScriptComment(parsed: ParsedGil, comment: string): Uint8Array {
  const collection = uniqueField(parsed.rootFields, 50, 2, 'Script collection');
  assert.ok(collection, 'The retained corpus must contain its observed Lua collection.');
  const records = parseWireMessage(collection.value);
  const script = records.filter(field => field.fieldNumber === 1 && field.wireType === 2).map(field => {
    const fields = parseWireMessage(field.value);
    const source = uniqueField(fields, 5, 2, 'Script source');
    return { field, fields, source };
  }).filter(candidate => candidate.source && candidate.fields.every(field => [1, 2, 3, 5].includes(field.fieldNumber)))
    .sort((first, second) => first.source!.value.length - second.source!.value.length)[0]?.field;
  assert.ok(script, 'A retained Lua record is required.');
  const fields = parseWireMessage(script.value);
  const source = uniqueField(fields, 5, 2, 'Script source');
  assert.ok(source, 'A retained UTF-8 Lua source field is required.');
  new TextDecoder('utf-8', { fatal: true }).decode(source.value);
  const appended = concatenateBytes([source.value, new TextEncoder().encode('\n-- ' + comment + '\n')]);
  const recordPayload = replaceFieldBytes(fields, source, replaceLengthDelimitedPayload(source, appended));
  const collectionPayload = replaceFieldBytes(records, script, replaceLengthDelimitedPayload(script, recordPayload));
  return writeContainer(parsed.container, replaceFieldBytes(parsed.rootFields, collection,
    replaceLengthDelimitedPayload(collection, collectionPayload)));
}

function run(inputPath: string, scenario: string) {
  const started = performance.now();
  const bytes = readBoundedFile(inputPath);
  const inputFingerprint = fingerprint(bytes);
  const baseline = parseGil(bytes);
  const object = baseline.entities.find(entity => entity.transformLocation && entity.object.transform
    && isNativeObjectIdentity(BigInt(entity.object.entityId))
    && Number.isFinite(Math.fround(entity.object.transform.position.x + 1))
    && Math.fround(entity.object.transform.position.x + 1) !== entity.object.transform.position.x);
  assert.ok(object?.transformLocation && object.object.transform, 'A placed object with a complete editable transform is required.');
  const identity = object.object.entityId;
  const movedPosition = Math.fround(object.object.transform.position.x + 1);
  function sceneBranch(parsed: ParsedGil, patch: ObjectTransformPatch): Uint8Array {
    const entity = parsed.entities.find(candidate => candidate.object.entityId === identity);
    assert.ok(entity?.transformLocation);
    const payload = patchLocatedTransform(entity.fields, entity.transformLocation, patch);
    return writeContainer(parsed.container, rewritePaths(parsed.rootFields, [{ path: entity.path, payload }]));
  }
  const projectBytes = appendScriptComment(baseline, 'Controlled project preservation fixture.');
  const sceneBytes = sceneBranch(baseline, { position: { x: movedPosition } });
  const projectSource = parseGil(projectBytes);
  let checks: Record<string, boolean>;
  let outputSummary: Record<string, unknown> = {};
  const comparisonStarted = performance.now();
  if (scenario === 'conflict') {
    const projectWithMove = sceneBranch(projectSource, { position: { x: Math.fround(movedPosition + 1) } });
    const plan = planProjectMerge(bytes, projectWithMove, sceneBytes);
    assert.equal(plan.status, 'conflicts');
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0]!.kind, 'transform');
    assert.throws(() => resolveProjectMerge(plan, {}));
    const result = resolveProjectMerge(plan, { [plan.conflicts[0]!.id]: 'incoming' });
    assert.ok(bytesEqual(result, sceneBranch(projectSource, { position: { x: movedPosition } })));
    checks = { competingVectorDetected: true, unresolvedExportRefused: true, completeSelectedVectorRetained: true, projectSourceRetained: true };
    outputSummary = { outputByteLength: result.byteLength, outputFingerprint: fingerprint(result) };
  } else if (scenario === 'both-projects') {
    const otherProject = appendScriptComment(baseline, 'Independent controlled project fixture.');
    const plan = planProjectMerge(bytes, projectBytes, otherProject);
    assert.equal(plan.status, 'blocked');
    assert.throws(() => resolveProjectMerge(plan, {}));
    checks = { distinctBroaderProjectEditsBlocked: true, unresolvedExportRefused: true };
  } else {
    assert.equal(scenario, 'preservation', 'Choose preservation, conflict or both-projects.');
    const plan = planProjectMerge(bytes, projectBytes, sceneBytes);
    assert.equal(plan.status, 'ready');
    assert.equal(plan.projectPreservation?.source, 'local');
    const plannedMilliseconds = Math.round(performance.now() - comparisonStarted);
    const result = resolveProjectMerge(plan, {});
    const verified = parseGil(result);
    const expected = sceneBranch(projectSource, { position: { x: movedPosition } });
    assert.ok(bytesEqual(result, expected), 'The merge differs from the independently constructed expected bytes.');
    assert.equal(verified.rootFields.length, projectSource.rootFields.length);
    for (const [ordinal, field] of projectSource.rootFields.entries()) {
      if (field.fieldNumber !== 5) assert.ok(bytesEqual(field.encoded, verified.rootFields[ordinal]!.encoded));
    }
    assert.equal(verified.entities.length, projectSource.entities.length);
    for (const [ordinal, entity] of projectSource.entities.entries()) {
      assert.equal(entity.object.entityId, verified.entities[ordinal]!.object.entityId);
      if (entity.object.entityId !== identity) assert.ok(bytesEqual(entity.path.at(-1)!.field.encoded,
        verified.entities[ordinal]!.path.at(-1)!.field.encoded));
    }
    checks = { independentlyReconstructedOutputExact: true, allUnrelatedRootsExact: true, allUnrelatedEntitiesExact: true,
      identityOrderRetained: true, scriptChangeRetained: true, reviewedTransformRetained: true };
    outputSummary = { outputByteLength: result.byteLength, outputFingerprint: fingerprint(result), plannedMilliseconds,
      preservation: plan.projectPreservation };
  }
  assert.equal(fingerprint(bytes), inputFingerprint);
  assert.equal(fingerprint(readBoundedFile(inputPath)), inputFingerprint);
  return {
    schemaVersion: 1, scenario, byteLength: bytes.byteLength, inputFingerprint, entityRecords: baseline.entities.length,
    rootSections: baseline.rootFields.length, controlledMutation: 'Append one Lua comment in memory; change one existing-object position vector.',
    checks: { ...checks, sourceFileUnchanged: true }, ...outputSummary,
    comparisonAndVerificationMilliseconds: Math.round(performance.now() - comparisonStarted),
    elapsedMilliseconds: Math.round(performance.now() - started), maximumResidentMemoryKiB: process.resourceUsage().maxRSS,
    runtime: process.version, platform: process.platform,
    privateFilesWritten: false, nativeEditorImport: 'not performed', gameplayValidation: 'not performed',
  };
}

const [inputPath, scenario = 'preservation', ...extraArguments] = process.argv.slice(2);
if (!inputPath || extraArguments.length) {
  console.error('Usage: node scripts/verify-project-corpus.ts SAVE.gil [preservation|conflict|both-projects]');
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(run(inputPath, scenario), null, 2));
  } catch {
    console.error(JSON.stringify({ error: 'Project preservation corpus verification failed. Original inputs were not written.' }));
    process.exitCode = 1;
  }
}
