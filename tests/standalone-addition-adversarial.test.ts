import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGil } from '../src/core/gil.ts';
import { planMerge, resolveMerge } from '../src/core/merge.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial } from '../src/core/standalone-addition-trial.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { BinaryFormatError, concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { SceneFormatError } from '../src/core/vendor/scene/types.ts';
import { standaloneFixtureIdentities, syntheticRegistryMembership, syntheticStandaloneRecord, syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';
import type { SyntheticStandaloneEntity, SyntheticStandaloneSaveOptions } from './fixtures/standalone-addition-fixtures.ts';

const templateIdentity = standaloneFixtureIdentities.template;
const localIdentity = standaloneFixtureIdentities.local;
const incomingIdentity = standaloneFixtureIdentities.incoming;
const artificialModel = 17n;

function entity(options: SyntheticStandaloneEntity = {}): SyntheticStandaloneEntity {
  return { assetId: artificialModel, ...options };
}

function source(entities: SyntheticStandaloneEntity[] = [entity()], options: SyntheticStandaloneSaveOptions = {}): Uint8Array {
  return syntheticStandaloneSave({ entities, ...options });
}

function localAddition(options: SyntheticStandaloneEntity = {}): Uint8Array {
  return source([entity(), entity({ identity: localIdentity, ...options })]);
}

function assertRefused(base: Uint8Array, local: Uint8Array, incoming: Uint8Array = base): void {
  let plan;
  try {
    plan = planStandaloneAdditionTrial(base, local, incoming);
  } catch (error) {
    assert.ok(error instanceof SceneFormatError || error instanceof BinaryFormatError || error instanceof RangeError,
      'Only a format or inspection-limit refusal is acceptable before a plan is returned.');
    return;
  }
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.length > 0);
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}));
}

function replaceRoot(bytes: Uint8Array, fieldNumber: number, replacement: Uint8Array): Uint8Array {
  const parsed = parseGil(bytes);
  assert.equal(parsed.rootFields.filter(field => field.fieldNumber === fieldNumber).length, 1);
  return writeContainer(parsed.container, concatenateBytes(parsed.rootFields.map(field =>
    field.fieldNumber === fieldNumber ? replacement : field.encoded)));
}

test('a minimal-looking addition cannot borrow its model from a dynamic or incomplete ancestor template', () => {
  const variants: SyntheticStandaloneEntity[] = [
    entity({ staticFlag: null }),
    entity({ staticFlag: 0n }),
    entity({ discriminator: 2n }),
    entity({ mirrorAssetId: artificialModel + 1n }),
    entity({ missingVector: 'scale' }),
    entity({ extraFields: [encodeUnsignedField(90, 1n)] }),
  ];
  for (const template of variants) {
    const base = source([template]);
    assertRefused(base, source([template, entity({ identity: localIdentity })]));
  }
});

test('ancestor template eligibility includes its exact unique registry membership', () => {
  const groupsWithoutTemplate = [{ identity: 2n, members: [] }];
  const base = source([entity()], { groups: groupsWithoutTemplate });
  const local = source([entity(), entity({ identity: localIdentity })], {
    groups: [{ identity: 2n, members: [localIdentity] }],
  });
  assertRefused(base, local);

  const extraMembershipData = encodeUnsignedField(9, 7n);
  const unsupportedMember = syntheticRegistryMembership(templateIdentity, [extraMembershipData]);
  const malformedBase = source([entity()], { groups: [{ identity: 2n, entries: [unsupportedMember] }] });
  const malformedLocal = source([entity(), entity({ identity: localIdentity })], {
    groups: [{ identity: 2n, entries: [unsupportedMember, syntheticRegistryMembership(localIdentity)] }],
  });
  assertRefused(malformedBase, malformedLocal);
});

test('a template introduced by the other branch cannot authorize a new model', () => {
  const base = source();
  const local = localAddition({ assetId: artificialModel + 1n });
  const incoming = source([entity(), entity({ identity: incomingIdentity, assetId: artificialModel + 1n })]);
  assertRefused(base, local, incoming);
});

test('same-identity additions remain blocked for identical records and different raw records', () => {
  const base = source();
  const local = localAddition();
  assertRefused(base, local, local.slice());
  assertRefused(base, local, localAddition({ name: 'Different artificial new object' }));
});

test('a dangling ancestor registry identity is occupied even without an entity record', () => {
  const base = source([entity()], { groups: [{ identity: 2n, members: [templateIdentity, localIdentity] }] });
  assertRefused(base, localAddition());
});

test('a new record cannot be inserted before its retained ancestor records', () => {
  const base = source();
  const local = source([entity({ identity: localIdentity }), entity()], {
    groups: [{ identity: 2n, members: [templateIdentity, localIdentity] }],
  });
  assertRefused(base, local);
});

test('membership insertion after opaque trailing fields is different from the verified append anchor', () => {
  const trailing = encodeBytesField(99, Uint8Array.of(9, 8, 7));
  const base = source([entity()], { groupTrailingFields: [trailing] });
  const local = source([entity(), entity({ identity: localIdentity })], {
    groups: [{ identity: 2n, entries: [syntheticRegistryMembership(templateIdentity), trailing,
      syntheticRegistryMembership(localIdentity)] }],
  });
  assertRefused(base, local);
});

test('moving a retained membership between existing groups cannot hide behind a supported addition', () => {
  const base = source([entity()], {
    groups: [{ identity: 2n, members: [templateIdentity] }, { identity: 3n, members: [] }],
  });
  const local = source([entity(), entity({ identity: localIdentity })], {
    groups: [{ identity: 2n, members: [] }, { identity: 3n, members: [templateIdentity, localIdentity] }],
  });
  assertRefused(base, local);
});

test('unknown root-five children do not become a complete identity inventory because their bytes are retained', () => {
  const extra = encodeBytesField(99, Uint8Array.of(0, 1, 2));
  const options = { collectionExtras: [extra] };
  const base = source([entity()], options);
  assertRefused(base, source([entity(), entity({ identity: localIdentity })], options));
});

test('a malformed opaque registry tab cannot be skipped while locating the placed-object tab', () => {
  const malformedTab = encodeBytesField(1, concatenateBytes([
    encodeUnsignedField(1, 109n), encodeUnsignedField(1, 3n),
  ]));
  const options = { registryExtraTabs: [malformedTab] };
  const base = source([entity()], options);
  assertRefused(base, source([entity(), entity({ identity: localIdentity })], options));
});

test('canonical and zero-padded identity patterns in retained opaque data both block the addition', () => {
  const canonical = encodeUnsignedVarint(localIdentity);
  const padded = concatenateBytes([canonical.subarray(0, -1), Uint8Array.of(canonical.at(-1)! | 0x80, 0x80, 0)]);
  for (const encodedIdentity of [canonical, padded]) {
    const options = { otherRoots: [encodeBytesField(100, concatenateBytes([Uint8Array.of(9), encodedIdentity, Uint8Array.of(7)]))] };
    const base = source([entity()], options);
    assertRefused(base, source([entity(), entity({ identity: localIdentity })], options));
  }
});

test('only the exact own identity spans are excluded from the conservative byte screen', () => {
  const textCompatibleIdentity = 0x40400870n;
  const encodedIdentity = encodeUnsignedVarint(textCompatibleIdentity);
  const name = new TextDecoder('utf-8', { fatal: true }).decode(encodedIdentity);
  assert.deepEqual(new TextEncoder().encode(name), encodedIdentity);
  const base = source();
  const local = source([entity(), entity({ identity: textCompatibleIdentity, name })]);
  assert.equal(parseGil(local).entities.at(-1)!.object.name, name);
  assertRefused(base, local);
});

test('a candidate identity hidden in another added record is checked across both branches', () => {
  const textCompatibleIdentity = 0x40400870n;
  const name = new TextDecoder('utf-8', { fatal: true }).decode(encodeUnsignedVarint(textCompatibleIdentity));
  const base = source();
  const local = localAddition({ name });
  const incoming = source([entity(), entity({ identity: textCompatibleIdentity })]);
  assertRefused(base, local, incoming);
});

test('a possible identity reference in a source envelope cannot be hidden by choosing another envelope', () => {
  const base = source();
  const local = source([entity(), entity({ identity: localIdentity })], {
    metadata: { first: localIdentity, second: 2n },
  });
  assertRefused(base, local);
});

test('unsupported root changes remain blockers alongside additions and explicit envelope choices', () => {
  const otherRoots = [encodeUnsignedField(1, 1n), encodeBytesField(22, Uint8Array.of(3)),
    encodeBytesField(27, new Uint8Array()), encodeBytesField(29, Uint8Array.of(8, 1))];
  const base = source([entity()], { otherRoots });
  const local = source([entity(), entity({ identity: localIdentity })], { otherRoots,
    metadata: { first: 5n, second: 6n } });
  for (const [fieldNumber, replacement] of [
    [1, encodeUnsignedField(1, 2n)],
    [2, encodeBytesField(2, new TextEncoder().encode('Other artificial scene'))],
    [22, encodeBytesField(22, Uint8Array.of(4))],
    [27, encodeBytesField(27, Uint8Array.of(8, 1))],
    [29, encodeBytesField(29, Uint8Array.of(8, 2))],
  ] as const) assertRefused(base, replaceRoot(local, fieldNumber, replacement));
});

test('whole-envelope choices retain both additions and every opaque registry tail', () => {
  const options = {
    groupTrailingFields: [encodeBytesField(99, Uint8Array.of(9, 8, 7))],
    tabTrailingFields: [encodeUnsignedField(19, 8n)],
    registryTrailingFields: [encodeUnsignedField(99, 7n)],
  };
  const base = source([entity()], options);
  const local = source([entity(), entity({ identity: localIdentity, position: { x: 2 } })], {
    ...options, metadata: { first: 11n, second: 12n }, metadataFirst: true,
  });
  const incoming = source([entity(), entity({ identity: incomingIdentity, rotation: { y: 3 } })], {
    ...options, metadata: { first: 21n, second: 22n },
  });
  const plan = planStandaloneAdditionTrial(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.additions.length, 2);
  for (const choice of ['base', 'local', 'incoming'] as const) {
    const metadata = choice === 'base' ? { first: 1n, second: 2n }
      : choice === 'local' ? { first: 11n, second: 12n } : { first: 21n, second: 22n };
    const expected = source([entity(), entity({ identity: localIdentity, position: { x: 2 } }),
      entity({ identity: incomingIdentity, rotation: { y: 3 } })], { ...options, metadata, metadataFirst: choice === 'local' });
    assert.deepEqual(resolveStandaloneAdditionTrial(plan, { 'save-envelope': choice }), expected);
  }
  assert.throws(() => resolveStandaloneAdditionTrial(plan, {}));
});

test('source buffers and public addition summaries cannot change the private export state', () => {
  const base = source();
  const local = localAddition({ position: { x: 2 } });
  const expected = local.slice();
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.status, 'ready');
  base.fill(0);
  local.fill(0);
  Object.assign(plan.additions[0]!, { entityId: incomingIdentity.toString(), assetId: '999', registryGroupId: '999' });
  const first = resolveStandaloneAdditionTrial(plan, {});
  assert.deepEqual(first, expected);
  first.fill(0);
  assert.deepEqual(resolveStandaloneAdditionTrial(plan, {}), expected);
  assert.throws(() => resolveStandaloneAdditionTrial({ ...plan }, {}));
});

test('public blocker removal cannot authorize collisions or cross the normal merge API boundary', () => {
  const base = source();
  const local = localAddition();
  const blocked = planStandaloneAdditionTrial(base, local, local);
  assert.equal(blocked.status, 'blocked');
  Object.assign(blocked, { status: 'ready', blockers: [], additions: [] });
  assert.throws(() => resolveStandaloneAdditionTrial(blocked, {}));
  const normal = planMerge(base, local, local);
  assert.equal(normal.status, 'blocked');
  assert.throws(() => resolveMerge(normal, {}));
  const trial = planStandaloneAdditionTrial(base, local, base);
  assert.throws(() => resolveMerge(trial as unknown as Parameters<typeof resolveMerge>[0], {}));
  assert.throws(() => resolveStandaloneAdditionTrial(normal as unknown as Parameters<typeof resolveStandaloneAdditionTrial>[0], {}));
  const admittedNormal = planMerge(base, local, base);
  assert.equal(admittedNormal.status, 'ready');
  assert.throws(() => resolveStandaloneAdditionTrial(admittedNormal as unknown as Parameters<typeof resolveStandaloneAdditionTrial>[0], {}));
});

test('the addition cap applies to the combined branches before accepting a partial export', () => {
  const base = source();
  const added = Array.from({ length: 129 }, (_, ordinal) => entity({ identity: 0x40402000n + BigInt(ordinal) }));
  const local = source([entity(), ...added.slice(0, 65)]);
  const incoming = source([entity(), ...added.slice(65)]);
  assertRefused(base, local, incoming);
});

test('strict records copied from sources remain byte-identical rather than being rebuilt from summaries', () => {
  const baseRecord = syntheticStandaloneRecord(entity());
  const newRecord = syntheticStandaloneRecord(entity({ identity: localIdentity, name: 'Artificial copied record',
    position: { x: -4, z: 2 }, rotation: { y: 7 }, scale: { x: 1.5 } }));
  const base = source([entity()], { records: [baseRecord] });
  const local = source([entity(), entity({ identity: localIdentity })], { records: [baseRecord, newRecord] });
  const plan = planStandaloneAdditionTrial(base, local, base);
  assert.equal(plan.status, 'ready');
  const output = parseGil(resolveStandaloneAdditionTrial(plan, {}));
  assert.deepEqual(output.entities[0]!.path.at(-1)!.field.encoded, baseRecord);
  assert.deepEqual(output.entities[1]!.path.at(-1)!.field.encoded, newRecord);
});
