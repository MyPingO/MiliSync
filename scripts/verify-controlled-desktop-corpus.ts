import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { planControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { resolveProjectMerge } from '../src/core/project-merge.ts';
import { findSavedControlSnapshots } from '../src/core/control-discovery.ts';
import { createNativeControlInspector } from '../src/core/native-control-discovery.ts';
import { readSharedChangePackage, writeIndependentChangePackage } from '../src/core/change-package.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-controlled-desktop-corpus.ts <directory-containing-the-six-Conquest-files>');

const receipt = JSON.parse(readFileSync(new URL('../validation/project-preservation/native-independent-controls-2026-12-05.json', import.meta.url), 'utf8')) as {
  baseline: { bytes: number; sha256: string };
  local: { control: { bytes: number; sha256: string }; edited: { bytes: number; sha256: string } };
  incoming: { control: { bytes: number; sha256: string }; edited: { bytes: number; sha256: string } };
  candidate: { bytes: number; sha256: string };
};
const fingerprints = {
  Conquest_Baseline: receipt.baseline,
  Control_A: receipt.local.control,
  Edited_A: receipt.local.edited,
  Control_B: receipt.incoming.control,
  Edited_B: receipt.incoming.edited,
  Conquest_Control_Assisted_Merged: receipt.candidate,
};
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const load = (name: keyof typeof fingerprints) => {
  const filePath = join(directory, name + '.gil');
  const reference = fingerprints[name];
  assert.equal(statSync(filePath).size, reference.bytes, name + ': incorrect file length');
  const bytes = new Uint8Array(readFileSync(filePath));
  assert.equal(fingerprint(bytes), reference.sha256, name + ': incorrect corpus fingerprint');
  return bytes;
};
const inputs = {
  baseline: load('Conquest_Baseline'), localControl: load('Control_A'), localEdited: load('Edited_A'),
  incomingControl: load('Control_B'), incomingEdited: load('Edited_B'), confirmedUntouchedControls: true,
};
const expected = load('Conquest_Control_Assisted_Merged');
const history = new Map([
  ['baseline', inputs.baseline], ['local-edited', inputs.localEdited], ['incoming-edited', inputs.incomingEdited],
  ['local-control', inputs.localControl], ['incoming-control', inputs.incomingControl], ['prior-merge', expected],
]);
const inspectCandidate = createNativeControlInspector(inputs.baseline, inputs.localEdited, inputs.incomingEdited);
const discovered = await findSavedControlSnapshots([...history].map(([revisionId, bytes]) => ({
  revisionId, byteLength: bytes.byteLength, contentHash: fingerprint(bytes),
})), { baseline: 'baseline', local: 'local-edited', incoming: 'incoming-edited' },
async identity => history.get(identity)!.slice(), async candidate => inspectCandidate(candidate));
assert.deepEqual(discovered, { status: 'complete', local: ['local-control'], incoming: ['incoming-control'], checked: 3 });
const requireExact = (actual: Uint8Array, label: string) => {
  assert.equal(fingerprint(actual), receipt.candidate.sha256, label + ': output fingerprint differs');
  assert.equal(Buffer.compare(actual, expected), 0, label + ': output bytes differ');
};
function replayContributorPackage(label: string, controlBytes: Uint8Array, revisionBytes: Uint8Array) {
  const packageBytes = writeIndependentChangePackage({
    projectName: 'Validation project', label, createdAt: '2026-12-12T00:00:00.000Z',
    baseBytes: inputs.baseline, controlBytes, revisionBytes,
  });
  const parsed = readSharedChangePackage(packageBytes);
  assert.ok('controlBytes' in parsed, label + ': version-two control is missing');
  assert.equal(parsed.manifest.version, 2);
  for (const [description, actual, expected] of [
    ['base', parsed.baseBytes, inputs.baseline], ['control', parsed.controlBytes, controlBytes], ['edited', parsed.revisionBytes, revisionBytes],
  ] as const) {
    assert.equal(Buffer.compare(actual, expected), 0, label + ': ' + description + ' package bytes differ');
    assert.equal(fingerprint(actual), fingerprint(expected), label + ': ' + description + ' package hash differs');
  }
  return { control: parsed.controlBytes, edited: parsed.revisionBytes, packageSize: packageBytes.length };
}
const localPackage = replayContributorPackage('Local contributor', inputs.localControl, inputs.localEdited);
const incomingPackage = replayContributorPackage('Incoming contributor', inputs.incomingControl, inputs.incomingEdited);
const packagedInputs = {
  baseline: inputs.baseline,
  localControl: localPackage.control, localEdited: localPackage.edited,
  incomingControl: incomingPackage.control, incomingEdited: incomingPackage.edited,
  confirmedUntouchedControls: inputs.confirmedUntouchedControls,
};
const plan = planControlledProjectMerge(packagedInputs);
assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
assert.equal(plan.controlledProject?.local.descriptorChanges, 409);
assert.equal(plan.controlledProject?.incoming.descriptorChanges, 409);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
const merged = resolveProjectMerge(plan, {});
requireExact(merged, 'Original contributor order');
const reversed = planControlledProjectMerge({
  ...packagedInputs, localControl: packagedInputs.incomingControl, localEdited: packagedInputs.incomingEdited,
  incomingControl: packagedInputs.localControl, incomingEdited: packagedInputs.localEdited,
});
assert.equal(reversed.status, 'ready', JSON.stringify(reversed.blockers));
requireExact(resolveProjectMerge(reversed, {}), 'Reversed contributor order');
assert.throws(() => planControlledProjectMerge({ ...inputs, localControl: inputs.incomingControl }), /My copy:/);
assert.throws(() => planControlledProjectMerge({ ...inputs, incomingControl: inputs.incomingEdited }), /Teammate copy:/);
for (const name of Object.keys(fingerprints) as (keyof typeof fingerprints)[]) load(name);
console.log(JSON.stringify({ result: 'passed', inputFingerprintsVerified: 6, inputsUnchanged: true, exactNativeCandidate: true, reverseOrderExact: true, fingerprint: fingerprint(merged),
  controls: plan.controlledProject, transformChanges: plan.changes.length, scriptChanges: plan.luaSourceEdits.length,
  incorrectPairingRejected: true, savedControlsDiscovered: true, contributorPackages: { version: 2, bothPayloadsExact: true, localPackageBytes: localPackage.packageSize, incomingPackageBytes: incomingPackage.packageSize, mergedPackagedInputsExact: true } }, null, 2));
