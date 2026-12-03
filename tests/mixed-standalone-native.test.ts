import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planMixedStandaloneTrial, resolveMixedStandaloneTrial } from '../src/core/mixed-standalone-trial.ts';
import { parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource } from '../src/core/standalone-addition-source.ts';

const directory = process.env.MILISYNC_MIXED_STANDALONE_DIRECTORY;

test('retained native-derived mixed fixture reproduces all three explicit transform selections', { skip: !directory }, () => {
  function load(path: string, fingerprint: string): Uint8Array {
    const bytes = new Uint8Array(readFileSync(join(directory!, path)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fingerprint);
    return bytes;
  }
  const base = load('reference-inputs/base.gil', '533205de425a1f794aa3d7f515d0426074fd9139fd73e0627fd0d574b346afee');
  const local = load('reference-inputs/local.gil', 'dcf253964466f961fcf1228362ca3e56c570be2bf77631ecea5b4c717ed7750d');
  const incoming = load('reference-inputs/incoming.gil', 'eaa6b071ede39079e602bb87e5d051918def28938209891922282fec1de85142');
  const expected = load('MiliSync_Mixed_Standalone_Trial.gil', '9a39870f391c686130738a46f6d023ba2d733a60c75b0fbc83fe630cfd550dae');
  const snapshots = [base.slice(), local.slice(), incoming.slice()];
  const plan = planMixedStandaloneTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.localAdditions, 16);
  assert.equal(plan.incomingAdditions, 16);
  assert.equal(plan.mappings.length, 12);
  assert.equal(plan.changes.length, 5);
  assert.equal(plan.conflicts.length, 1);
  const conflict = plan.conflicts[0]!;
  assert.equal(conflict.kind, 'transform');
  const expectedFingerprints = {
    base: 'e6f74acaedc1587e560408f695ee3b51425b923cf6d0f477be805436f12d27df',
    local: 'd07906f872bcc9ebf64691da44f2ba70d8517c4c5bdc6e5d7a14eafe522cfcd9',
    incoming: '9a39870f391c686130738a46f6d023ba2d733a60c75b0fbc83fe630cfd550dae',
  };
  for (const choice of ['base', 'local', 'incoming'] as const) {
    const bytes = resolveMixedStandaloneTrial(plan, { [conflict.id]: choice });
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedFingerprints[choice]);
  }
  const output = resolveMixedStandaloneTrial(plan, { [conflict.id]: 'incoming' });
  assert.deepEqual(output, expected);
  const ancestor = locateStandaloneAdditionSource(parseGil(base));
  const merged = locateStandaloneAdditionSource(parseGil(output));
  assert.equal(ancestor.entitiesByIdentity.size, 39);
  assert.equal(merged.entitiesByIdentity.size, 71);
  assert.equal(merged.membership.size, 61);
  for (const [identity, membership] of ancestor.membership) {
    assert.deepEqual(merged.membership.get(identity)?.field.encoded, membership.field.encoded);
  }
  assert.deepEqual([base, local, incoming], snapshots);
});
