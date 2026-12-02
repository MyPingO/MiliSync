import assert from 'node:assert/strict';
import test from 'node:test';
import { compareGil, planMerge, resolveMerge } from '../src/core/index.ts';
import { parseGil } from '../src/core/gil.ts';
import { locateDecorationTrialSource, parseDecorationTrialSource } from '../src/core/decoration-trial-source.ts';
import { planDecorationTransformTrial, resolveDecorationTransformTrial } from '../src/core/decoration-transform-trial.ts';
import type { MergeResolutions, MergeSource } from '../src/core/types.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { additionalParentIdentity, decorationDefinitionFixture, decorationIdentity, decorationMergeFixture,
  decorationMessage, decorationOwnership, independentEntityIdentity, parentEntityIdentity, secondDecorationIdentity } from './fixtures/decoration-merge-fixtures.ts';
import type { DecorationMergeFixtureOptions, MergeDecorationFixture } from './fixtures/decoration-merge-fixtures.ts';

function rootBytes(bytes: Uint8Array, fieldNumber: number): Uint8Array {
  return concatenateBytes(parseGil(bytes).rootFields.filter(field => field.fieldNumber === fieldNumber).map(field => field.encoded));
}

function assertBlocked(base: Uint8Array, local: Uint8Array, incoming = base, code?: string): void {
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked', JSON.stringify(plan));
  if (code) assert.ok(plan.blockers.some(issue => issue.code === code), JSON.stringify(plan.blockers));
  assert.throws(() => resolveMerge(plan, Object.fromEntries(plan.conflicts.map(conflict => [conflict.id, 'base']))), /unsupported changes/);
}

test('normal comparison and planning expose typed decoration and unchanged parent context', () => {
  const base = decorationMergeFixture();
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }] });
  const target = { kind: 'decoration', decorationId: decorationIdentity.toString(), name: 'Artificial decoration',
    parentEntityId: parentEntityIdentity.toString(), parentName: 'Artificial parent', coordinateSpace: 'parent-local' };
  const comparison = compareGil(base, local);
  assert.deepEqual(comparison.blockers, []);
  assert.equal(comparison.hasChanges, true);
  assert.equal(comparison.changes.length, 1);
  assert.equal(comparison.changes[0]!.kind, 'transform');
  assert.deepEqual(comparison.changes[0]!.target, target);
  assert.equal(Object.hasOwn(comparison.changes[0]!, 'entityId'), false);
  const plan = planMerge(base, local, base);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.changes[0]!.target, target);
  assert.equal(plan.changes[0]!.decorationId, decorationIdentity.toString());
  assert.equal(Object.hasOwn(plan.changes[0]!, 'entityId'), false);
  assert.deepEqual(resolveMerge(plan, {}), local);
  assert.deepEqual(resolveDecorationTransformTrial(planDecorationTransformTrial(base, local, base), {}), local);
});

test('unrelated entity and decoration vectors merge together with exact untouched records', () => {
  const extras = { position: [encodeUnsignedField(91, 7n)] };
  const untouched = { identity: secondDecorationIdentity, metadata: encodeUnsignedField(1, 9n), position: { x: 13 } };
  const common = { definitions: [decorationDefinitionFixture()], children: [{ vectorExtras: extras }, untouched] };
  const base = decorationMergeFixture(common);
  const local = decorationMergeFixture({ ...common, children: [{ vectorExtras: extras, position: { x: 7 } }, untouched], independent: { rotation: { y: 20 } } });
  const incoming = decorationMergeFixture({ ...common, children: [{ vectorExtras: extras, rotation: { z: 15 }, scale: { x: 1.25, y: 1.25, z: 1.25 } }, untouched], independent: { position: { x: 10 } } });
  const expected = decorationMergeFixture({ ...common, children: [{ vectorExtras: extras, position: { x: 7 }, rotation: { z: 15 }, scale: { x: 1.25, y: 1.25, z: 1.25 } }, untouched], independent: { position: { x: 10 }, rotation: { y: 20 } } });
  const originals = [base.slice(), local.slice(), incoming.slice()];
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.changes.length, 5);
  assert.equal(plan.changes.filter(change => change.target?.kind === 'decoration').length, 3);
  for (const change of plan.changes.filter(change => change.target?.kind === 'entity')) {
    assert.equal(change.entityId, independentEntityIdentity.toString());
    assert.equal(Object.hasOwn(change, 'decorationId'), false);
  }
  assert.deepEqual(resolveMerge(plan, {}), expected);
  assert.deepEqual([base, local, incoming], originals);
  assert.equal(planDecorationTransformTrial(base, local, incoming).status, 'blocked');
});

test('both collection outputs retain the explicitly selected metadata values and layout', () => {
  const envelopes: Record<MergeSource, Pick<DecorationMergeFixtureOptions, 'metadata' | 'metadataPlacement'>> = {
    base: { metadata: [encodeUnsignedField(40, 1n), decorationMessage(46, encodeUnsignedField(1, 11n))] },
    local: { metadata: [decorationMessage(46, encodeUnsignedField(1, 22n)), encodeUnsignedField(40, 2n)], metadataPlacement: 'first' },
    incoming: { metadata: [encodeUnsignedField(40, 3n)], metadataPlacement: 'middle' },
  };
  const base = decorationMergeFixture(envelopes.base);
  const local = decorationMergeFixture({ ...envelopes.local, children: [{ position: { y: 7 } }], independent: { rotation: { y: 20 } } });
  const incoming = decorationMergeFixture({ ...envelopes.incoming, children: [{ rotation: { z: 15 } }], independent: { position: { x: 10 } } });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.deepEqual(plan.conflicts.map(conflict => conflict.id), ['save-envelope']);
  assert.throws(() => resolveMerge(plan, {}), /Resolve/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    const output = resolveMerge(plan, { 'save-envelope': source });
    const expected = decorationMergeFixture({ ...envelopes[source], children: [{ position: { y: 7 }, rotation: { z: 15 } }], independent: { position: { x: 10 }, rotation: { y: 20 } } });
    assert.deepEqual(output, expected);
    assert.deepEqual(parseGil(output).rootFields.map(field => field.fieldNumber), parseGil({ base, local, incoming }[source]).rootFields.map(field => field.fieldNumber));
  }
  const withoutMetadata = decorationMergeFixture({ metadata: [] });
  const insertedMetadata = planMerge(withoutMetadata, local, withoutMetadata);
  assert.equal(insertedMetadata.status, 'conflicts');
  assert.deepEqual(resolveMerge(insertedMetadata, { 'save-envelope': 'base' }), decorationMergeFixture({ metadata: [], children: [{ position: { y: 7 } }], independent: { rotation: { y: 20 } } }));
});

test('entity and decoration conflicts have separate identities and choose entire vectors', () => {
  const base = decorationMergeFixture();
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }], independent: { position: { x: 10 } } });
  const incoming = decorationMergeFixture({ children: [{ position: { y: 9 }, scale: { z: 2 } }], independent: { position: { y: 20 } } });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.conflicts.length, 2);
  const entityConflict = plan.conflicts.find(conflict => conflict.kind === 'transform')!;
  const decorationConflict = plan.conflicts.find(conflict => conflict.kind === 'decoration-transform')!;
  assert.ok(entityConflict.id.startsWith('transform:'));
  assert.ok(decorationConflict.id.startsWith('decoration-transform:'));
  assert.notEqual(entityConflict.id, decorationConflict.id);
  assert.equal(decorationConflict.kind, 'decoration-transform');
  if (decorationConflict.kind !== 'decoration-transform') throw new Error('Expected decoration conflict');
  assert.equal(decorationConflict.target.parentEntityId, parentEntityIdentity.toString());
  assert.equal(decorationConflict.target.coordinateSpace, 'parent-local');
  assert.equal(Object.hasOwn(decorationConflict, 'entityId'), false);
  assert.throws(() => resolveMerge(plan, { [entityConflict.id]: 'local' }), /Resolve/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    const position = source === 'local' ? { x: 7 } : source === 'incoming' ? { y: 9 } : {};
    const output = resolveMerge(plan, { [entityConflict.id]: 'local', [decorationConflict.id]: source });
    assert.deepEqual(output, decorationMergeFixture({ children: [{ position, scale: { z: 2 } }], independent: { position: { x: 10 } } }));
  }
});

test('same-named children under different parents retain distinct typed identities and conflicts', () => {
  const extraParents = [{ identity: additionalParentIdentity, name: 'Artificial second parent', extraFields: [decorationOwnership(5, [secondDecorationIdentity])] }];
  const first = { name: 'Shared child name' };
  const second = { identity: secondDecorationIdentity, parent: additionalParentIdentity, name: 'Shared child name' };
  const base = decorationMergeFixture({ extraParents, children: [first, second] });
  const local = decorationMergeFixture({ extraParents, children: [{ ...first, position: { x: 7 } }, { ...second, position: { x: 8 } }] });
  const incoming = decorationMergeFixture({ extraParents, children: [{ ...first, position: { y: 9 } }, { ...second, position: { y: 10 } }] });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.conflicts.length, 2);
  assert.equal(new Set(plan.conflicts.map(conflict => conflict.id)).size, 2);
  const targets = plan.changes.map(change => change.target);
  assert.deepEqual(targets.map(target => target?.kind === 'decoration' ? target.parentName : null), ['Artificial parent', 'Artificial second parent']);
  assert.deepEqual(targets.map(target => target?.kind === 'decoration' ? target.parentEntityId : null), [parentEntityIdentity.toString(), additionalParentIdentity.toString()]);
  assert.deepEqual(resolveMerge(plan, Object.fromEntries(plan.conflicts.map(conflict => [conflict.id, 'base']))), base);
});

test('a same-branch or opposite-branch parent edit blocks an edited child', () => {
  const base = decorationMergeFixture();
  const childOnly = decorationMergeFixture({ children: [{ position: { x: 7 } }] });
  const parentOnly = decorationMergeFixture({ parent: { rotation: { y: 30 } } });
  const both = decorationMergeFixture({ parent: { rotation: { y: 30 } }, children: [{ position: { x: 7 } }] });
  assert.equal(compareGil(base, childOnly).blockers.length, 0);
  assert.equal(compareGil(base, parentOnly).blockers.length, 0);
  assert.ok(compareGil(base, both).blockers.some(issue => issue.code === 'decoration-parent-context'));
  for (const [local, incoming] of [[both, base], [base, both], [childOnly, parentOnly], [parentOnly, childOnly]]) {
    const plan = planMerge(base, local!, incoming!);
    assert.equal(plan.status, 'blocked');
    const blocker = plan.blockers.find(issue => issue.code === 'decoration-parent-context')!;
    assert.equal(blocker.decorationId, decorationIdentity.toString());
    assert.equal(blocker.target?.kind, 'decoration');
    assert.throws(() => resolveMerge(plan, {}), /unsupported changes/);
  }
});

test('resolving a child conflict to base cannot bypass a changed parent', () => {
  const base = decorationMergeFixture();
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }] });
  const incoming = decorationMergeFixture({ parent: { position: { x: 4 } }, children: [{ position: { y: 9 } }] });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.conflicts.some(conflict => conflict.kind === 'decoration-transform'));
  assert.ok(plan.blockers.some(issue => issue.code === 'decoration-parent-context'));
  assert.throws(() => resolveMerge(plan, Object.fromEntries(plan.conflicts.map(conflict => [conflict.id, 'base']))), /unsupported changes/);
});

test('parent names, unknown bytes and framing all remain immutable during child edits', () => {
  const base = decorationMergeFixture();
  const childOnly = decorationMergeFixture({ children: [{ position: { x: 7 } }] });
  for (const options of [
    { parent: { name: 'Changed artificial parent' } },
    { parent: { extraFields: [encodeUnsignedField(91, 1n)] } },
    { parentRecordOverlong: true },
  ]) {
    assertBlocked(base, childOnly, decorationMergeFixture(options), 'decoration-parent-context');
    assertBlocked(base, decorationMergeFixture({ ...options, children: [{ position: { x: 7 } }] }), base, 'decoration-parent-context');
  }
});

test('unchanged opaque or malformed root 27 retains the entity-only fast path', () => {
  const roots = [
    [encodeBytesField(27, Uint8Array.of(255))],
    [encodeBytesField(27, new Uint8Array()), encodeBytesField(27, new Uint8Array())],
    [encodeUnsignedField(27, 1n)],
    [decorationMessage(27, encodeUnsignedField(99, 1n))],
  ];
  for (const decorationRoots of roots) {
    const base = decorationMergeFixture({ decorationRoots });
    const local = decorationMergeFixture({ decorationRoots, parent: { position: { x: 7 } } });
    const incoming = decorationMergeFixture({ decorationRoots, independent: { rotation: { y: 20 } } });
    assert.equal(compareGil(base, local).blockers.length, 0);
    const plan = planMerge(base, local, incoming);
    assert.equal(plan.status, 'ready');
    const output = resolveMerge(plan, {});
    assert.deepEqual(output, decorationMergeFixture({ decorationRoots, parent: { position: { x: 7 } }, independent: { rotation: { y: 20 } } }));
    assert.deepEqual(rootBytes(output, 27), rootBytes(base, 27));
  }
});

test('changed malformed decoration data produces visible blockers instead of losing edits', () => {
  const base = decorationMergeFixture();
  for (const decorationRoots of [
    [encodeBytesField(27, Uint8Array.of(255))],
    [encodeBytesField(27, new Uint8Array()), encodeBytesField(27, new Uint8Array())],
    [encodeUnsignedField(27, 1n)],
    [decorationMessage(27, decorationMessage(2, encodeUnsignedField(2, 20001219n)))],
  ]) {
    const local = decorationMergeFixture({ decorationRoots, independent: { position: { x: 7 } } });
    const comparison = compareGil(base, local);
    assert.ok(comparison.blockers.some(issue => issue.code === 'unsupported-decoration-data'));
    assert.ok(comparison.changes.some(change => change.kind === 'unsupported' && change.rootFields?.includes(27)));
    assertBlocked(base, local, base, 'unsupported-decoration-data');
  }
});

test('definitions, inherited metadata, creation, deletion and ownership remain blocked', () => {
  const base = decorationMergeFixture({ definitions: [decorationDefinitionFixture()] });
  const unsupported: DecorationMergeFixtureOptions[] = [
    { definitions: [decorationDefinitionFixture(undefined, 2n)] },
    { definitions: [] },
    { children: [{ metadata: encodeUnsignedField(1, 7n), position: { x: 7 } }] },
    { children: [{ metadata: null, position: { x: 7 } }] },
    { children: [{ extraFields: [encodeUnsignedField(3, 1n)], position: { x: 7 } }] },
    { children: [{ parent: additionalParentIdentity, position: { x: 7 } }], parentMembers: [decorationIdentity] },
    { children: [{}, { identity: secondDecorationIdentity }] }, { children: [] },
  ];
  for (const options of unsupported) {
    const local = decorationMergeFixture({ definitions: [decorationDefinitionFixture()], ...options });
    assertBlocked(base, local, local);
    assert.equal(planDecorationTransformTrial(base, local, local).status, 'blocked');
  }
});

test('duplicate identities, ambiguous memberships and incomplete inventories cannot admit the known subset', () => {
  for (const common of [
    { children: [{}, { identity: decorationIdentity }], parentMembers: [decorationIdentity] },
    { definitions: [decorationDefinitionFixture(decorationIdentity)] },
    { parentMembers: [decorationIdentity, decorationIdentity] },
    { collectionExtras: [encodeUnsignedField(99, 1n)] },
  ]) {
    const base = decorationMergeFixture(common);
    const children = (common.children ?? [{}]).map(child => ({ ...child, position: { x: 7 } }));
    assertBlocked(base, decorationMergeFixture({ ...common, children }), base, 'ineligible-decoration');
  }
});

test('both decoration branches and output keep raw encoding and unknown-field gates', () => {
  const base = decorationMergeFixture();
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }] });
  const alternate = decorationMergeFixture({ children: [{ rawVectors: { position: [encodeFloat32Field(1, 7), encodeFloat32Field(2, -0)] } }] });
  assert.equal(compareGil(base, alternate).blockers.length, 0);
  assertBlocked(base, local, alternate, 'concurrent-transform-encoding');
  const noOp = decorationMergeFixture({ children: [{ rawVectors: { position: [encodeFloat32Field(1, 2), encodeFloat32Field(2, -0)] } }] });
  assertBlocked(base, noOp, noOp, 'transform-encoding');
  const unknown = decorationMergeFixture({ children: [{ vectorExtras: { position: [encodeUnsignedField(91, 1n)] } }] });
  const changedUnknown = decorationMergeFixture({ children: [{ position: { x: 7 }, vectorExtras: { position: [encodeUnsignedField(91, 2n)] } }] });
  assertBlocked(unknown, changedUnknown, unknown, 'decoration-structure');
});

test('decoration order and extraneous framing cannot be hidden by entity or envelope choices', () => {
  const base = decorationMergeFixture({ children: [{}, { identity: secondDecorationIdentity }] });
  const reordered = decorationMergeFixture({ children: [{ identity: secondDecorationIdentity }, {}], parentMembers: [decorationIdentity, secondDecorationIdentity] });
  assertBlocked(base, reordered, reordered, 'decoration-collection');
  const single = decorationMergeFixture();
  for (const level of ['record', 'component', 'transform'] as const) {
    const changed = decorationMergeFixture({ children: [{ position: { x: 7 }, overlongLevels: [level] }], independent: { rotation: { y: 20 } }, metadata: [] });
    assertBlocked(single, changed, single, 'transform-framing');
  }
  assertBlocked(single, decorationMergeFixture({ children: [{ position: { x: 7 } }], overlongCollection: true }), single, 'transform-framing');
});

test('unknown roots remain blockers even when the chosen envelope would discard their changes', () => {
  const base = decorationMergeFixture();
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }], otherRoots: [encodeBytesField(100, Uint8Array.of(2))], metadata: [] });
  const plan = planMerge(base, local, base);
  assert.equal(plan.status, 'blocked');
  assert.ok(plan.blockers.some(issue => issue.code === 'opaque-root' && issue.rootFields?.includes(100)));
  assert.throws(() => resolveMerge(plan, { 'save-envelope': 'base' }), /unsupported changes/);
});

test('mixed plan ownership and choice validation are independent of public target mutations', () => {
  const base = decorationMergeFixture();
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }], independent: { rotation: { y: 20 } } });
  const incoming = decorationMergeFixture({ children: [{ position: { y: 9 } }] });
  const plan = planMerge(base, local, incoming);
  const conflict = plan.conflicts.find(item => item.kind === 'decoration-transform')!;
  const conflictId = conflict.id;
  base.fill(0); local.fill(0); incoming.fill(0);
  const target = plan.changes.find(change => change.target?.kind === 'decoration')!.target!;
  if (target.kind !== 'decoration') throw new Error('Expected decoration target');
  target.decorationId = '999'; target.parentEntityId = '998'; target.name = 'Changed summary';
  plan.changes.splice(0); plan.conflicts.splice(0); plan.status = 'ready';
  assert.throws(() => resolveMerge(plan, {}), /Resolve/);
  let accessorCalls = 0;
  const getter = Object.defineProperty({}, conflictId, { get() { accessorCalls += 1; return 'local'; } });
  for (const invalid of [getter, Object.create({ [conflictId]: 'local' }), { [conflictId]: 'local', unknown: 'base' },
    { [conflictId]: 'local', [Symbol('choice')]: 'base' }]) {
    assert.throws(() => resolveMerge(plan, invalid as MergeResolutions), /Choose|explicit source|Unknown merge choice/);
  }
  assert.equal(accessorCalls, 0);
  const output = resolveMerge(plan, Object.assign(Object.create(null), { [conflictId]: 'local' }));
  assert.deepEqual(output, decorationMergeFixture({ children: [{ position: { x: 7 } }], independent: { rotation: { y: 20 } } }));
  output.fill(0);
  assert.deepEqual(resolveMerge(plan, { [conflictId]: 'base' }), decorationMergeFixture({ independent: { rotation: { y: 20 } } }));
  assert.throws(() => resolveMerge(structuredClone(plan), {}), /no longer available/);
});

test('owned GIL location reuses source buffers and final combined output retains eligibility', () => {
  const base = decorationMergeFixture();
  const parsed = parseGil(base);
  const located = locateDecorationTrialSource(parsed);
  assert.equal(located.bytes, parsed.bytes);
  assert.equal(located.rootFields, parsed.rootFields);
  assert.equal(located.container, parsed.container);
  const local = decorationMergeFixture({ children: [{ position: { x: 7 } }], independent: { rotation: { y: 20 } } });
  const output = resolveMerge(planMerge(base, local, base), {});
  const outputDecorations = parseDecorationTrialSource(output);
  assert.equal(outputDecorations.summary.eligibleDecorationCount, 1);
  assert.equal(outputDecorations.decorations[0]!.parentEntityId, parentEntityIdentity.toString());
  assert.deepEqual(parseGil(output).entities[0]!.path.at(-1)!.field.encoded, parsed.entities[0]!.path.at(-1)!.field.encoded);
});

test('ordinary merging preserves noncanonical no-ops and required length updates in both collections', () => {
  const noncanonical: MergeDecorationFixture = { overlongLevels: ['record', 'component', 'transform'] };
  const base = decorationMergeFixture({ children: [noncanonical], overlongCollection: true });
  assert.deepEqual(resolveMerge(planMerge(base, base, base), {}), base);
  const local = decorationMergeFixture({ children: [{ position: { y: 7 } }], independent: { rotation: { y: 20 } } });
  const output = resolveMerge(planMerge(base, local, base), {});
  assert.deepEqual(output, local);
  const sameLength = decorationMergeFixture({ children: [{ ...noncanonical, position: { x: 7 } }], overlongCollection: true });
  assert.deepEqual(resolveMerge(planMerge(base, sameLength, base), {}), sameLength);
});
