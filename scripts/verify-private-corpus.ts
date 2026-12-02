import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { compareGil, planMerge, resolveMerge } from '../src/core/index.ts';
import { parseGil } from '../src/core/gil.ts';
import type { ParsedGil } from '../src/core/gil.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { bytesEqual, concatenateBytes, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { rewritePaths, uniqueField } from '../src/core/vendor/scene/fields.ts';
import { patchLocatedTransform } from '../src/core/vendor/scene/transforms.ts';
import { isNativeObjectIdentity } from '../src/core/vendor/scene/identifiers.ts';
import type { ObjectTransformPatch } from '../src/core/vendor/scene/types.ts';

const [savePath, ...resourcePaths] = process.argv.slice(2);
assert.ok(savePath, 'Usage: node scripts/verify-private-corpus.ts SAVE.gil [RESOURCE.gia ...]');
const started = performance.now();
const base = new Uint8Array(readFileSync(savePath));
const baseline = parseGil(base);
const initialFingerprint = createHash('sha256').update(base).digest('hex');
assert.equal(baseline.summary.fingerprint, initialFingerprint);
assert.ok(bytesEqual(writeContainer(baseline.container), base));

const object = baseline.entities.find(entity => entity.transformLocation && entity.object.transform
  && isNativeObjectIdentity(BigInt(entity.object.entityId)));
assert.ok(object?.transformLocation && object.object.transform, 'A placed object with a complete transform is required.');
const objectId = object.object.entityId;
const position = Math.fround(object.object.transform.position.x + 1);
const rotation = Math.fround(object.object.transform.rotation.y + 15);
assert.notEqual(position, object.object.transform.position.x);
assert.notEqual(rotation, object.object.transform.rotation.y);

function makeBranch(parsed: ParsedGil, patch: ObjectTransformPatch): Uint8Array {
  const entity = parsed.entities.find(entry => entry.object.entityId === objectId);
  assert.ok(entity?.transformLocation);
  const payload = patchLocatedTransform(entity.fields, entity.transformLocation, patch);
  return writeContainer(parsed.container, rewritePaths(parsed.rootFields, [{ path: entity.path, payload }]));
}

function verifyUntouchedSections(result: ParsedGil) {
  assert.equal(result.rootFields.length, baseline.rootFields.length);
  for (const [index, field] of baseline.rootFields.entries()) {
    if (field.fieldNumber !== 5) {
      assert.ok(bytesEqual(field.encoded, result.rootFields[index]!.encoded), 'An unrelated root section changed.');
    }
  }
  const resultRecords = new Map(result.entities.map(entity => [entity.object.entityId, entity]));
  assert.equal(resultRecords.size, baseline.entities.length);
  for (const entity of baseline.entities) {
    const matching = resultRecords.get(entity.object.entityId);
    assert.ok(matching, 'An entity was lost.');
    if (entity.object.entityId !== objectId) {
      assert.ok(bytesEqual(entity.path.at(-1)!.field.encoded, matching.path.at(-1)!.field.encoded), 'An unrelated entity changed.');
    }
  }
}

const local = makeBranch(baseline, { position: { x: position } });
const incoming = makeBranch(baseline, { rotation: { y: rotation } });
const plan = planMerge(base, local, incoming);
assert.equal(plan.status, 'ready', 'The production merge engine rejected isolated transform edits.');
assert.equal(plan.changes.length, 2);
const merged = resolveMerge(plan, {});
const result = parseGil(merged);
verifyUntouchedSections(result);
const mergedObject = result.entities.find(entity => entity.object.entityId === objectId);
assert.deepEqual(mergedObject?.object.transform, {
  position: { ...object.object.transform.position, x: position },
  rotation: { ...object.object.transform.rotation, y: rotation },
  scale: object.object.transform.scale,
});

const conflicting = makeBranch(baseline, { position: { x: Math.fround(position + 2) } });
const conflict = planMerge(base, local, conflicting);
assert.equal(conflict.status, 'conflicts');
assert.equal(conflict.conflicts.length, 1);
assert.throws(() => resolveMerge(conflict, {}));

const opaqueRoot = baseline.rootFields.find(field => field.wireType === 2
  && ![5, 40, 46].includes(field.fieldNumber) && field.value.length > 0);
assert.ok(opaqueRoot, 'A nonempty opaque root is required.');
const changedOpaque = opaqueRoot.value.slice();
changedOpaque[0] = changedOpaque[0]! ^ 1;
const opaqueBranch = writeContainer(baseline.container, concatenateBytes(baseline.rootFields.map(field =>
  field === opaqueRoot ? replaceLengthDelimitedPayload(field, changedOpaque) : field.encoded)));
assert.ok(compareGil(base, opaqueBranch).blockers.some(blocker => blocker.code === 'opaque-root'));
assert.equal(planMerge(base, local, opaqueBranch).status, 'blocked');

assert.equal(createHash('sha256').update(base).digest('hex'), initialFingerprint);
assert.ok(bytesEqual(base, readFileSync(savePath)), 'The source file changed.');

function recordIdentity(fields: readonly WireField[]): string {
  const descriptor = uniqueField(fields, 1, 2, 'GIA resource descriptor');
  assert.ok(descriptor);
  const identity = uniqueField(parseWireMessage(descriptor.value), 4, 0, 'GIA resource identity');
  assert.ok(identity);
  return readUnsignedValue(identity).toString();
}

const resources = resourcePaths.map(resourcePath => {
  const bytes = new Uint8Array(readFileSync(resourcePath));
  const container = readContainer(bytes);
  assert.equal(container.kind, 'gia');
  assert.ok(bytesEqual(writeContainer(container), bytes));
  const roots = parseWireMessage(container.payload);
  const primaryRecords = roots.filter(field => field.fieldNumber === 1);
  const secondaryRecords = roots.filter(field => field.fieldNumber === 2);
  for (const record of [...primaryRecords, ...secondaryRecords]) {
    assert.equal(record.wireType, 2);
    recordIdentity(parseWireMessage(record.value));
  }
  return { byteLength: bytes.length, primaryRecords: primaryRecords.length, secondaryRecords: secondaryRecords.length };
});

console.log(JSON.stringify({
  byteLength: base.byteLength,
  entityRecords: baseline.entities.length,
  rootSections: baseline.rootFields.length,
  supportedTransformRecords: baseline.entities.filter(entity => entity.transformLocation
    && isNativeObjectIdentity(BigInt(entity.object.entityId))).length,
  mergeChecks: 'passed',
  resources,
  elapsedMilliseconds: Math.round(performance.now() - started),
  nativeEditorImport: 'not tested',
}, null, 2));
