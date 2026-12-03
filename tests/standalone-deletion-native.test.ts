import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource } from '../src/core/standalone-addition-source.ts';
import { planStandaloneDeletionTrial, resolveStandaloneDeletionTrial } from '../src/core/standalone-deletion-trial.ts';

const directory = process.env.MILISYNC_STANDALONE_DELETION_DIRECTORY;

test('retained native-derived deletion trial reproduces all nine complete record choices', { skip: !directory }, () => {
  function load(path: string, fingerprint: string): Uint8Array {
    const bytes = new Uint8Array(readFileSync(join(directory!, path)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), fingerprint);
    return bytes;
  }
  const base = load('reference-inputs/base.gil', '04c52adad3b7e37c64a6a22ef3fbf92be365e033fe95c4884e4a62bcbb26aa0d');
  const local = load('reference-inputs/local.gil', '5cebdca907cc3bf3b05982a9eaa98b50fb2a7d9567c930e120481738bed672bc');
  const incoming = load('reference-inputs/incoming.gil', '238bfd70d3959273921053b01a89fdbd8f924fcd9a286866db14c66132ab671c');
  const expected = load('MiliSync_Standalone_Deletion_Trial.gil', 'dff3619f43bf2b80df3e26837e61c4cb2b683c2ed3960a7ff89a23b776f351ac');
  const snapshots = [base.slice(), local.slice(), incoming.slice()];
  const plan = planStandaloneDeletionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.deletions.length, 5);
  assert.equal(plan.changes.length, 2);
  assert.equal(plan.conflicts.length, 2);
  const firstConflict = plan.conflicts[0]!;
  const secondConflict = plan.conflicts[1]!;
  assert.equal(firstConflict.kind, 'delete-modify');
  assert.equal(secondConflict.kind, 'delete-modify');
  const fingerprints: Record<string, string> = {
    "base/base": "8d00bf3660d6b54cf5a7e845e2fcdaee1111de8953dba31f815932ff921fb4d9",
    "base/local": "ac37c2c9a472c0b1eb62ac2f76813bc5a37510ee635417cbd80cabdb01d6b160",
    "base/incoming": "a7d17abbcc3412afb0c9c4707e1fe8078296839b3c817deba0872fb3886e7a1a",
    "local/base": "a39c275cf14cc5b5c4132d5f54cffb25411abdbef5aae95acac51f4043548767",
    "local/local": "55187657f05f5295ec6ad6ea32f6ed079abc13c8e86aa15522c15d7c3809846b",
    "local/incoming": "44af76fa1702deecb017c137007ab2f2166483cb6d6dcc6af443f2519e4024ce",
    "incoming/base": "27f73652cc99bbb91649679d6cbdce3dc465de00e74bb9cc92452f680b0468dc",
    "incoming/local": "960fa584cca3d489b8dffc36af7f663a174e9ee9b6b07d4bf44f9cc66ddbb54e",
    "incoming/incoming": "dff3619f43bf2b80df3e26837e61c4cb2b683c2ed3960a7ff89a23b776f351ac"
  };
  for (const first of ['base', 'local', 'incoming'] as const) {
    for (const second of ['base', 'local', 'incoming'] as const) {
      const bytes = resolveStandaloneDeletionTrial(plan, { [firstConflict.id]: first, [secondConflict.id]: second });
      assert.equal(createHash('sha256').update(bytes).digest('hex'), fingerprints[first + '/' + second]);
    }
  }
  const output = resolveStandaloneDeletionTrial(plan, { [firstConflict.id]: 'incoming', [secondConflict.id]: 'incoming' });
  assert.deepEqual(output, expected);
  const original = locateStandaloneAdditionSource(parseGil(base));
  const merged = locateStandaloneAdditionSource(parseGil(output));
  assert.equal(original.entitiesByIdentity.size, 71);
  assert.equal(merged.entitiesByIdentity.size, 67);
  assert.equal(original.membership.size, 61);
  assert.equal(merged.membership.size, 57);
  for (const [identity, membership] of merged.membership) {
    assert.deepEqual(membership.field.encoded, original.membership.get(identity)?.field.encoded);
    assert.equal(membership.group.identity, original.membership.get(identity)?.group.identity);
  }
  assert.deepEqual([base, local, incoming], snapshots);
});
