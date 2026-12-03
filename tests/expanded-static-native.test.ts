import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGil } from '../src/core/gil.ts';
import { locateStandaloneAdditionSource, requireMinimalStaticAddition, requireStandaloneStaticRecord } from '../src/core/standalone-addition-source.ts';
import { observedExpandedStaticProfile } from '../src/core/expanded-static-profile.ts';
import { planMixedStandaloneTrial, resolveMixedStandaloneTrial } from '../src/core/mixed-standalone-trial.ts';
import { planStandaloneDeletionTrial, resolveStandaloneDeletionTrial } from '../src/core/standalone-deletion-trial.ts';
import { parseWireMessage, readUnsignedValue } from '../src/core/vendor/binary/wire.ts';

const directory = process.env.MILISYNC_EXPANDED_STATIC_DIRECTORY;
const fingerprints: Record<string, string> = {
  "reference-inputs/base.gil": "c41ed244fa85d463b631d92a31452f901990571e369f47ac5a690ed66066e351",
  "reference-inputs/local.gil": "b502a40706f48db55d1d7fd4a69bad678a61d33dddf98a5c7c3debf434838076",
  "reference-inputs/incoming.gil": "8b8b5b24319c938a0ce80584d40cac0611d6f7f8a7159a465f6af00e5540f558",
  "round-one.gil": "2e0259ab49238bac01c5e1c3fb9137221de98532cc24c5f3f7fca7ccb765cb73",
  "reference-inputs/deletion-local.gil": "0efa4eb89953a1fba32f9f34527b4fd9cb35de39e3ce844e816426ec903dc2f8",
  "reference-inputs/deletion-incoming.gil": "4a8f973abbb172a01a8a2eb8bce58a1474852225b028c3f7ad657df063a774a1",
  "MiliSync_Expanded_Static_Trial.gil": "95f5a09347093e9d09d04e51df730947bf4ea3847f2ecda637b1a1863dfd34ad"
};

function load(path: string): Uint8Array {
  const bytes = new Uint8Array(readFileSync(join(directory!, path)));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fingerprints[path]);
  return bytes;
}

test('arbitrary and incomplete expanded profile fingerprints are not admission evidence', () => {
  assert.equal(observedExpandedStaticProfile('1', []), null);
  assert.equal(observedExpandedStaticProfile('0', []), null);
  assert.equal(observedExpandedStaticProfile('1073741824', []), null);
});

test('exact observed native profiles reject changed, reordered, incomplete and wrong-model component records', { skip: !directory }, () => {
  const source = locateStandaloneAdditionSource(parseGil(load('reference-inputs/base.gil')));
  const eligible = [];
  let refused = 0;
  for (const identity of source.entitiesByIdentity.keys()) {
    try { eligible.push(requireStandaloneStaticRecord(source, identity)); } catch { refused++; }
  }
  assert.equal(eligible.length, 51);
  assert.equal(refused, 16);
  assert.equal(new Set(eligible.map(record => record.templateKey)).size, 12);
  for (const record of eligible) {
    assert.equal(record.profile, 'expanded-static');
    assert.throws(() => requireMinimalStaticAddition(source, record.entityId));
    const records = record.entity.fields.map(field => ({
      key: field.fieldNumber === 5 || field.fieldNumber === 6
        ? field.fieldNumber + ':' + readUnsignedValue(parseWireMessage(field.value).find(part => part.fieldNumber === 1)!).toString()
        : field.fieldNumber.toString(),
      encoded: field.encoded,
    }));
    assert.notEqual(observedExpandedStaticProfile(record.assetId, records), null);
    const altered = records.map(item => ({ ...item, encoded: item.encoded.slice() }));
    const component = altered[3]!.encoded;
    component[component.length - 1] = component[component.length - 1]! ^ 1;
    assert.equal(observedExpandedStaticProfile(record.assetId, altered), null);
    const swapped = records.slice();
    [swapped[3], swapped[4]] = [swapped[4]!, swapped[3]!];
    assert.equal(observedExpandedStaticProfile(record.assetId, swapped), null);
    assert.equal(observedExpandedStaticProfile(record.assetId, records.slice(0, -1)), null);
    assert.equal(observedExpandedStaticProfile('1', records), null);
  }
});

test('two successive expanded-static merge rounds match the independently reconstructed outputs', { skip: !directory }, () => {
  const base = load('reference-inputs/base.gil');
  const local = load('reference-inputs/local.gil');
  const incoming = load('reference-inputs/incoming.gil');
  const expectedFirst = load('round-one.gil');
  const deletionLocal = load('reference-inputs/deletion-local.gil');
  const deletionIncoming = load('reference-inputs/deletion-incoming.gil');
  const expectedFinal = load('MiliSync_Expanded_Static_Trial.gil');
  const inputs = [base, local, incoming, deletionLocal, deletionIncoming];
  const snapshots = inputs.map(bytes => bytes.slice());
  const first = planMixedStandaloneTrial(base, local, incoming);
  assert.equal(first.status, 'ready');
  assert.equal(first.localAdditions, 2);
  assert.equal(first.incomingAdditions, 2);
  assert.equal(first.mappings.length, 1);
  assert.equal(first.changes.length, 2);
  const firstOutput = resolveMixedStandaloneTrial(first, {});
  assert.deepEqual(firstOutput, expectedFirst);
  const firstSource = locateStandaloneAdditionSource(parseGil(firstOutput));
  assert.equal(firstSource.entitiesByIdentity.size, 71);
  assert.equal(firstSource.membership.size, 61);
  const second = planStandaloneDeletionTrial(firstOutput, deletionLocal, deletionIncoming);
  assert.equal(second.status, 'conflicts');
  assert.equal(second.deletions.length, 3);
  assert.equal(second.conflicts.length, 2);
  assert.equal(second.changes.length, 1);
  assert.throws(() => resolveStandaloneDeletionTrial(second, {}));
  assert.ok(second.conflicts.every(conflict => conflict.kind === 'delete-modify'));
  const choices = Object.fromEntries(second.conflicts.map(conflict => [conflict.id, 'local' as const]));
  const final = resolveStandaloneDeletionTrial(second, choices);
  assert.deepEqual(final, expectedFinal);
  const original = locateStandaloneAdditionSource(parseGil(base));
  const result = locateStandaloneAdditionSource(parseGil(final));
  assert.equal(result.entitiesByIdentity.size, 69);
  assert.equal(result.membership.size, 59);
  let expanded = 0;
  for (const identity of result.entitiesByIdentity.keys()) {
    try { if (requireStandaloneStaticRecord(result, identity).profile === 'expanded-static') expanded++; } catch { /* Unsupported retained record. */ }
  }
  assert.equal(expanded, 53);
  assert.equal(result.parsed.rootFields.length, original.parsed.rootFields.length);
  for (const [ordinal, field] of original.parsed.rootFields.entries()) {
    if (field.fieldNumber !== 5 && field.fieldNumber !== 6) {
      assert.deepEqual(result.parsed.rootFields[ordinal]?.encoded, field.encoded);
    }
  }
  assert.deepEqual(inputs, snapshots);
});
