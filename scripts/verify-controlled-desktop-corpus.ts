import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { planControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { resolveProjectMerge } from '../src/core/project-merge.ts';

const [directory, ...extra] = process.argv.slice(2);
assert.ok(directory && extra.length === 0, 'Usage: node scripts/verify-controlled-desktop-corpus.ts <directory-containing-the-six-Conquest-files>');

const load = (name: string) => new Uint8Array(readFileSync(join(directory, name + '.gil')));
const inputs = {
  baseline: load('Conquest_Baseline'), localControl: load('Control_A'), localEdited: load('Edited_A'),
  incomingControl: load('Control_B'), incomingEdited: load('Edited_B'), confirmedUntouchedControls: true,
};
const expected = load('Conquest_Control_Assisted_Merged');
const fingerprint = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
assert.equal(fingerprint(expected), '8ec2037810135edc64a509a839f889b92384489fe8bd542456953074dea20a7d',
  'The reference must be the exact previously native-tested candidate.');
const plan = planControlledProjectMerge(inputs);
assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
assert.equal(plan.controlledProject?.local.descriptorChanges, 409);
assert.equal(plan.controlledProject?.incoming.descriptorChanges, 409);
assert.equal(plan.changes.length, 1);
assert.equal(plan.luaSourceEdits?.length, 1);
const merged = resolveProjectMerge(plan, {});
assert.equal(fingerprint(merged), fingerprint(expected));
assert.deepEqual(merged, expected);
const reversed = planControlledProjectMerge({
  ...inputs, localControl: inputs.incomingControl, localEdited: inputs.incomingEdited,
  incomingControl: inputs.localControl, incomingEdited: inputs.localEdited,
});
assert.equal(reversed.status, 'ready', JSON.stringify(reversed.blockers));
assert.deepEqual(resolveProjectMerge(reversed, {}), expected);
assert.throws(() => planControlledProjectMerge({ ...inputs, localControl: inputs.incomingControl }), /My copy:/);
assert.throws(() => planControlledProjectMerge({ ...inputs, incomingControl: inputs.incomingEdited }), /Teammate copy:/);
console.log(JSON.stringify({ result: 'passed', exactNativeCandidate: true, reverseOrderExact: true, fingerprint: fingerprint(merged),
  controls: plan.controlledProject, transformChanges: plan.changes.length, scriptChanges: plan.luaSourceEdits.length,
  incorrectPairingRejected: true }, null, 2));
