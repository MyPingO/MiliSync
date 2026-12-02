import assert from 'node:assert/strict';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readChangePackage, writeChangePackage } from '../src/core/change-package.ts';
import { locateDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import { maximumGilBytes, parseGil } from '../src/core/gil.ts';
import { compareGil, planMerge, resolveMerge } from '../src/core/merge.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';
import { bytesEqual } from '../src/core/vendor/binary/wire.ts';
import { rewritePaths } from '../src/core/vendor/scene/fields.ts';
import { isNativeObjectIdentity } from '../src/core/vendor/scene/identifiers.ts';
import { patchLocatedTransform } from '../src/core/vendor/scene/transforms.ts';
import type { ObjectTransformPatch } from '../src/core/vendor/scene/types.ts';

function changedFloat(value: number, increase: number): number | null {
  const changed = Math.fround(value + increase);
  return Number.isFinite(changed) && changed !== value ? changed : null;
}

function describeBytes(bytes: Uint8Array) {
  return { byteLength: bytes.byteLength, sha256: sha256Fingerprint(bytes) };
}

function sharedIncomingCopy(base: Uint8Array, incoming: Uint8Array): Uint8Array {
  const packaged = writeChangePackage({ projectName: 'Integration regression', label: 'Decoration changes',
    createdAt: '2026-12-02T12:00:00.000Z', baseBytes: base, revisionBytes: incoming });
  const recovered = readChangePackage(packaged);
  assert.ok(bytesEqual(recovered.baseBytes, base), 'The sharing package changed its declared starting bytes.');
  assert.ok(bytesEqual(recovered.revisionBytes, incoming), 'The sharing package changed its incoming bytes.');
  return recovered.revisionBytes;
}

function ordinaryMerge(base: Uint8Array, local: Uint8Array, incoming: Uint8Array): Uint8Array {
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready', 'Independent object and decoration transforms did not produce a ready plan.');
  assert.equal(plan.changes.length, 4, 'The integration case requires four complete transform vectors.');
  assert.equal(plan.conflicts.length, 0, 'Independent transforms unexpectedly conflicted.');
  assert.equal(plan.blockers.length, 0, 'The integration case unexpectedly contained blockers.');
  return resolveMerge(plan, {});
}

function verifyEditedParentRefusal(base: Uint8Array, local: Uint8Array, parentChanged: Uint8Array): number {
  assert.equal(planMerge(base, base, parentChanged).status, 'ready',
    'The isolated placed-object transform should remain supported.');
  const plan = planMerge(base, local, parentChanged);
  assert.equal(plan.status, 'blocked', 'Concurrent changes to an edited decoration and its parent must be blocked.');
  const parentBlockers = plan.blockers.filter(issue => issue.code === 'decoration-parent-context');
  assert.ok(parentBlockers.length > 0, 'The parent/child interaction needs a visible parent blocker.');
  assert.throws(() => resolveMerge(plan, {}), 'The parent/child conflict was exported.');
  return parentBlockers.length;
}

/** Exercises the ordinary API and sharing format on owned bytes without writing game files. */
export function verifyDecorationIntegration(input: Uint8Array) {
  const baseline = parseGil(input);
  const decorations = locateDecorationTrialSource(baseline);
  const initialFingerprint = sha256Fingerprint(input);
  const entitiesByIdentity = new Map(baseline.entities.map(entity => [entity.object.entityId, entity]));
  const decoration = decorations.decorations.find(candidate => {
    if (!candidate.eligible || !candidate.transform || !candidate.transformLocation || !candidate.parentEntityId) return false;
    const parent = entitiesByIdentity.get(candidate.parentEntityId);
    return parent?.object.transform && parent.transformLocation
      && changedFloat(parent.object.transform.position.x, 3) !== null
      && changedFloat(candidate.transform.position.x, 1) !== null
      && changedFloat(candidate.transform.rotation.y, 15) !== null
      && Object.values(candidate.transform.scale).every(value => value > 0
        && Number.isFinite(Math.fround(value * 1.25)) && Math.fround(value * 1.25) !== value);
  });
  assert.ok(decoration?.transform && decoration.transformLocation && decoration.parentEntityId,
    'A supported decoration and parent with representable trial values are required.');
  const parent = entitiesByIdentity.get(decoration.parentEntityId)!;
  const entity = baseline.entities.find(candidate => candidate.object.entityId !== decoration.parentEntityId
    && isNativeObjectIdentity(BigInt(candidate.object.entityId)) && candidate.object.transform && candidate.transformLocation
    && changedFloat(candidate.object.transform.position.x, 2) !== null);
  assert.ok(entity?.object.transform && entity.transformLocation, 'An unrelated placed object with a complete transform is required.');

  const entityPatch: ObjectTransformPatch = { position: { x: changedFloat(entity.object.transform.position.x, 2)! } };
  const localDecorationPatch: ObjectTransformPatch = { position: { x: changedFloat(decoration.transform.position.x, 1)! } };
  const incomingDecorationPatch: ObjectTransformPatch = {
    rotation: { y: changedFloat(decoration.transform.rotation.y, 15)! },
    scale: { x: Math.fround(decoration.transform.scale.x * 1.25),
      y: Math.fround(decoration.transform.scale.y * 1.25), z: Math.fround(decoration.transform.scale.z * 1.25) },
  };
  const entityRewrite = { path: entity.path, payload: patchLocatedTransform(entity.fields, entity.transformLocation, entityPatch) };
  const localDecorationRewrite = { path: decoration.path,
    payload: patchLocatedTransform(decoration.fields, decoration.transformLocation, localDecorationPatch) };
  const incomingDecorationRewrite = { path: decoration.path,
    payload: patchLocatedTransform(decoration.fields, decoration.transformLocation, incomingDecorationPatch) };
  const base = baseline.bytes;
  const local = writeContainer(baseline.container, rewritePaths(baseline.rootFields, [entityRewrite, localDecorationRewrite]));
  const incoming = writeContainer(baseline.container, rewritePaths(baseline.rootFields, [incomingDecorationRewrite]));
  const comparison = compareGil(base, local);
  assert.equal(comparison.blockers.length, 0, 'The ordinary comparison rejected supported mixed edits.');
  assert.equal(comparison.changes.length, 2, 'The local copy should contain exactly two transform changes.');
  const recoveredIncoming = sharedIncomingCopy(base, incoming);
  const merged = ordinaryMerge(base, local, recoveredIncoming);
  const combinedDecorationRewrite = { path: decoration.path,
    payload: patchLocatedTransform(decoration.fields, decoration.transformLocation,
      { ...localDecorationPatch, ...incomingDecorationPatch }) };
  const expected = writeContainer(baseline.container,
    rewritePaths(baseline.rootFields, [entityRewrite, combinedDecorationRewrite]));
  assert.ok(bytesEqual(merged, expected), 'The ordinary merge differs from the independent expected writes.');
  const parentChanged = writeContainer(baseline.container, rewritePaths(baseline.rootFields, [{ path: parent.path,
    payload: patchLocatedTransform(parent.fields, parent.transformLocation!,
      { position: { x: changedFloat(parent.object.transform!.position.x, 3)! } }) }]));
  const parentBlockers = verifyEditedParentRefusal(base, local, parentChanged);
  assert.equal(sha256Fingerprint(input), initialFingerprint, 'The caller input changed.');
  assert.equal(sha256Fingerprint(base), initialFingerprint, 'The owned baseline changed.');
  return {
    schemaVersion: 1,
    readOnly: true,
    nativeEditorImport: 'not performed',
    integrationChecks: 'passed',
    ordinaryComparison: 'passed',
    ordinaryMerge: 'passed',
    sharingPackageRoundTrip: 'passed',
    independentExpectedBytesMatched: true,
    changedEntities: 1,
    changedDecorations: 1,
    mergedWholeVectors: 4,
    parentInteractionBlockers: parentBlockers,
    unmodifiedEntityRecords: baseline.entities.length - 1,
    unmodifiedDecorationRecords: decorations.collectionFields.length - 1,
    definitionRecordsPreserved: decorations.summary.definitionDecorationCount,
    otherRootSectionsPreserved: baseline.rootFields.filter(field => ![5, 27].includes(field.fieldNumber)).length,
    sources: { base: describeBytes(base), local: describeBytes(local), incoming: describeBytes(incoming), merged: describeBytes(merged) },
  };
}

function readStableFile(filename: string): Uint8Array {
  const descriptor = openSync(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (!before.isFile() || before.size < 24n || before.size > BigInt(maximumGilBytes)) throw new Error('Unsupported input file.');
    const bytes = new Uint8Array(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error('Input changed during read.');
      offset += count;
    }
    if (readSync(descriptor, new Uint8Array(1), 0, 1, null)) throw new Error('Input grew during read.');
    const after = fstatSync(descriptor, { bigint: true });
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error('Input changed during read.');
    }
    return bytes;
  } finally {
    closeSync(descriptor);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const filenames = process.argv.slice(2);
    if (filenames.length !== 1) throw new Error('One input is required.');
    console.log(JSON.stringify(verifyDecorationIntegration(readStableFile(filenames[0]!)), null, 2));
  } catch {
    console.error('Decoration integration verification could not be completed. No game files were written.');
    process.exitCode = 1;
  }
}
