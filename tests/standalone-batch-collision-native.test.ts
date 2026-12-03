import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource } from '../src/core/standalone-addition-source.ts';
import { planStandaloneBatchCollisionTrial, resolveStandaloneBatchCollisionTrial } from '../src/core/standalone-batch-collision-trial.ts';

const fixtureDirectory = process.env.MILISYNC_BATCH_COLLISION_DIRECTORY;

test('retained native-derived batch reproduces the exact 32-addition trial', { skip: !fixtureDirectory }, () => {
  function load(path: string, fingerprint: string): Uint8Array {
    const bytes = new Uint8Array(readFileSync(join(fixtureDirectory!, path)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fingerprint);
    return bytes;
  }

  const base = load('reference-inputs/base.gil', '533205de425a1f794aa3d7f515d0426074fd9139fd73e0627fd0d574b346afee');
  const local = load('reference-inputs/local.gil', 'eb1ea72429d9cd259e4532eab2def857401db73713b1aebcb3f643f2f3abb5fc');
  const incoming = load('reference-inputs/incoming.gil', '7db76344712ccc6ee8321d53f9f1e03b7c82537ceb3248e579766deff9978949');
  const expected = load('MiliSync_Batch_Collision_Trial.gil', 'f5cfbc1e75f9378d6044a54f6556281e71e1ffe7eac248e225e2db22fb51b17a');
  const snapshots = [base.slice(), local.slice(), incoming.slice()];
  const plan = planStandaloneBatchCollisionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.localAdditions, 16);
  assert.equal(plan.incomingAdditions, 16);
  assert.equal(plan.mappings.length, 12);
  const output = resolveStandaloneBatchCollisionTrial(plan, {});
  assert.deepEqual(output, expected);
  const original = locateStandaloneAdditionSource(parseGil(base));
  const merged = locateStandaloneAdditionSource(parseGil(output));
  assert.equal(original.entitiesByIdentity.size, 39);
  assert.equal(merged.entitiesByIdentity.size, 71);
  assert.equal(original.membership.size, 29);
  assert.equal(merged.membership.size, 61);
  for (const [identity, entity] of original.entitiesByIdentity) {
    assert.deepEqual(merged.entitiesByIdentity.get(identity)?.path.at(-1)?.field.encoded, entity.path.at(-1)?.field.encoded);
  }
  for (const [identity, membership] of original.membership) {
    assert.deepEqual(merged.membership.get(identity)?.field.encoded, membership.field.encoded);
  }
  assert.equal(merged.parsed.rootFields.length, original.parsed.rootFields.length);
  for (const [ordinal, field] of original.parsed.rootFields.entries()) {
    if (field.fieldNumber !== 5 && field.fieldNumber !== 6) {
      assert.deepEqual(merged.parsed.rootFields[ordinal]?.encoded, field.encoded);
    }
  }
  assert.deepEqual([base, local, incoming], snapshots);
});
