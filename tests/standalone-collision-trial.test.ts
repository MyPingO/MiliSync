import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { planStandaloneCollisionTrial, resolveStandaloneCollisionTrial } from '../src/core/standalone-collision-trial.ts';
import { planStandaloneAdditionTrial } from '../src/core/standalone-addition-trial.ts';
import { locateStandaloneAdditionSource, requireMinimalStaticAddition } from '../src/core/standalone-addition-source.ts';
import { parseGil } from '../src/core/gil.ts';
import { encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { standaloneFixtureIdentities, syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';
import type { StandaloneCollisionTrialPlan } from '../src/core/standalone-collision-trial.ts';

const identities = standaloneFixtureIdentities;
const localObject = { identity: identities.local, name: 'Local scenery', position: { x: 3 } };
const incomingObject = { identity: identities.local, name: 'Incoming scenery', position: { z: 7 } };
const expectedIncoming = { ...incomingObject, identity: identities.incoming };

function fixture() {
  return { base: syntheticStandaloneSave(), local: syntheticStandaloneSave({ entities: [{}, localObject] }),
    incoming: syntheticStandaloneSave({ entities: [{}, incomingObject] }),
    expected: syntheticStandaloneSave({ entities: [{}, localObject, expectedIncoming] }) };
}

test('distinct competing additions retain both objects and rewrite only the incoming identity fields', () => {
  const { base, local, incoming, expected } = fixture();
  const originals = [base.slice(), local.slice(), incoming.slice()];
  assert.equal(planStandaloneAdditionTrial(base, local, incoming).status, 'blocked');
  const plan = planStandaloneCollisionTrial(base, local, incoming);
  assert.equal(plan.status, 'ready');
  assert.equal(plan.originalIdentity, identities.local.toString());
  assert.equal(plan.localIdentity, identities.local.toString());
  assert.equal(plan.incomingIdentity, identities.incoming.toString());
  assert.deepEqual(resolveStandaloneCollisionTrial(plan, {}), expected);
  assert.deepEqual([base, local, incoming], originals);
});

test('matching objects, disjoint additions and mixed record changes do not authorize remapping', () => {
  const { base, local } = fixture();
  for (const incoming of [local, base,
    syntheticStandaloneSave({ entities: [{}, expectedIncoming] }),
    syntheticStandaloneSave({ entities: [{ position: { x: 2 } }, incomingObject] }),
    syntheticStandaloneSave({ entities: [{}, { ...incomingObject, extraFields: [encodeUnsignedField(91, 1n)] }] }),
    syntheticStandaloneSave({ entities: [{}, incomingObject, expectedIncoming] })]) {
    assert.throws(() => planStandaloneCollisionTrial(base, local, incoming));
  }
});

test('a possible old identity reference in unchanged opaque bytes blocks remapping', () => {
  for (const littleEndian of [false, true]) {
    const payload = new Uint8Array(4);
    new DataView(payload.buffer).setUint32(0, Number(identities.local), littleEndian);
    const otherRoots = [encodeBytesField(100, payload)];
    const base = syntheticStandaloneSave({ otherRoots });
    const local = syntheticStandaloneSave({ otherRoots, entities: [{}, localObject] });
    const incoming = syntheticStandaloneSave({ otherRoots, entities: [{}, incomingObject] });
    assert.throws(() => planStandaloneCollisionTrial(base, local, incoming), /outside its two verified fields/);
  }
});

test('allocation skips referenced identities without altering opaque content', () => {
  const otherRoots = [encodeBytesField(100, encodeUnsignedVarint(identities.incoming))];
  const base = syntheticStandaloneSave({ otherRoots });
  const local = syntheticStandaloneSave({ otherRoots, entities: [{}, localObject] });
  const incoming = syntheticStandaloneSave({ otherRoots, entities: [{}, incomingObject] });
  const plan = planStandaloneCollisionTrial(base, local, incoming);
  assert.equal(plan.incomingIdentity, (identities.incoming + 1n).toString());
  assert.deepEqual(resolveStandaloneCollisionTrial(plan, {}), syntheticStandaloneSave({ otherRoots,
    entities: [{}, localObject, { ...incomingObject, identity: identities.incoming + 1n }] }));
});

test('all explicit envelope choices preserve both additions and unrecognized choices fail', () => {
  const { base } = fixture();
  const local = syntheticStandaloneSave({ entities: [{}, localObject], metadata: { first: 3n, second: 4n }, metadataFirst: true });
  const incoming = syntheticStandaloneSave({ entities: [{}, incomingObject], metadata: { first: 5n, second: 6n } });
  const plan = planStandaloneCollisionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.throws(() => resolveStandaloneCollisionTrial(plan, {}));
  for (const choice of ['base', 'local', 'incoming'] as const) {
    const expected = syntheticStandaloneSave({ entities: [{}, localObject, expectedIncoming],
      ...(choice === 'local' ? { metadata: { first: 3n, second: 4n }, metadataFirst: true }
        : choice === 'incoming' ? { metadata: { first: 5n, second: 6n } } : {}) });
    assert.deepEqual(resolveStandaloneCollisionTrial(plan, { 'save-envelope': choice }), expected);
  }
  assert.throws(() => resolveStandaloneCollisionTrial(plan, { 'save-envelope': 'base', unknown: 'base' }));
});

test('caller buffers and public plan mutations cannot change the private collision union', () => {
  const { base, local, incoming, expected } = fixture();
  const plan = planStandaloneCollisionTrial(base, local, incoming);
  base.fill(0); local.fill(0); incoming.fill(0);
  plan.incomingIdentity = '1';
  plan.originalIdentity = '2';
  plan.conflicts.length = 0;
  const output = resolveStandaloneCollisionTrial(plan, {});
  assert.deepEqual(output, expected);
  output.fill(0);
  assert.deepEqual(resolveStandaloneCollisionTrial(plan, {}), expected);
  assert.throws(() => resolveStandaloneCollisionTrial({ ...plan }, {}));
  assert.throws(() => resolveStandaloneCollisionTrial({} as StandaloneCollisionTrialPlan, {}));
});

const nativeDirectory = process.env.MILISYNC_STANDALONE_ADDITION_DIRECTORY;
test('constructed same-ID native branch reproduces the previously accepted complete union', { skip: !nativeDirectory }, () => {
  const load = (name: string, hash: string) => {
    const bytes = new Uint8Array(readFileSync(nativeDirectory + '/' + name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
    return bytes;
  };
  const base = load('reference-inputs/base.gil', '533205de425a1f794aa3d7f515d0426074fd9139fd73e0627fd0d574b346afee');
  const local = load('reference-inputs/local.gil', '2163c0c866611d1117678cd960f1d1e5a444c22bbd403851aac3401be23a3cd9');
  const incoming = load('reference-inputs/incoming.gil', '8b2b82e04e517e97e470344b3c59aa81ccf51322f61e02bd6347a5808646d5a0');
  const expected = load('MiliSync_Standalone_Addition_Trial.gil', 'be18e4e03ce2b0dfcae855a644234580ebc566cca381d5eb0d3b3db8b0a4e51a');
  const localSource = locateStandaloneAdditionSource(parseGil(local));
  const incomingSource = locateStandaloneAdditionSource(parseGil(incoming));
  const baseSource = locateStandaloneAdditionSource(parseGil(base));
  const localIdentity = [...localSource.entitiesByIdentity.keys()].find(identity => !baseSource.entitiesByIdentity.has(identity))!;
  const incomingIdentity = [...incomingSource.entitiesByIdentity.keys()].find(identity => !baseSource.entitiesByIdentity.has(identity))!;
  const addition = requireMinimalStaticAddition(incomingSource, incomingIdentity);
  const collision = incoming.slice();
  for (const field of [addition.identityField, addition.membership.identityField]) {
    const offset = field.value.byteOffset - incomingSource.parsed.bytes.byteOffset;
    collision.set(encodeUnsignedVarint(BigInt(localIdentity)), offset);
  }
  assert.equal(createHash('sha256').update(collision).digest('hex'), '21adbded1834fa964376c96c4b7603bb06609badfbb25f2c8ee2c21525af965a');
  const plan = planStandaloneCollisionTrial(base, local, collision);
  assert.equal(plan.incomingIdentity, incomingIdentity);
  assert.deepEqual(resolveStandaloneCollisionTrial(plan, {}), expected);
});
