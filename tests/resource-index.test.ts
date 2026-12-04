import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildResourceIndex, resourceIndexLimits, summarizeResourceIndex } from '../src/core/resource-index.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer, syntheticGil } from './fixtures/gil-fixtures.ts';

const parentIdentity = 1077936130n;
const childIdentity = 1073741825n;
const modelIdentity = 20001219n;

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function ownership(collectionNumber: number, childIdentities: bigint[], parent?: bigint): Uint8Array {
  return message(collectionNumber, encodeUnsignedField(1, 40n), message(50,
    ...(childIdentities.length ? [encodeBytesField(501, concatenateBytes(childIdentities.map(encodeUnsignedVarint)))] : []),
    ...(parent === undefined ? [] : [encodeUnsignedField(502, parent)])));
}

function entity(identity = parentIdentity, children: bigint[] = [], reference = modelIdentity, mirror?: bigint): Uint8Array {
  return concatenateBytes([encodeUnsignedField(1, identity), message(2, encodeUnsignedField(1, reference)),
    ownership(5, children), ...(mirror === undefined ? [] : [encodeUnsignedField(8, mirror)])]);
}

function prefab(identity = parentIdentity, children: bigint[] = []): Uint8Array {
  return concatenateBytes([encodeUnsignedField(1, identity), encodeUnsignedField(2, modelIdentity),
    encodeUnsignedField(10, 1n), ownership(6, children)]);
}

function decoration(identity = childIdentity, parent = parentIdentity): Uint8Array {
  return concatenateBytes([encodeUnsignedField(1, identity), encodeUnsignedField(2, modelIdentity), ownership(4, [], parent)]);
}

function decorationDefinition(identity = childIdentity, parent = parentIdentity): Uint8Array {
  return concatenateBytes([decoration(identity, parent), encodeUnsignedField(3, 1n), encodeBytesField(11, new Uint8Array())]);
}

function gil(...roots: Uint8Array[]): Uint8Array {
  return syntheticContainer(concatenateBytes(roots));
}

function descriptor(namespace: bigint | null, type: bigint | null, identity: bigint): Uint8Array {
  return concatenateBytes([...(namespace === null ? [] : [encodeUnsignedField(2, namespace)]),
    ...(type === null ? [] : [encodeUnsignedField(3, type)]), encodeUnsignedField(4, identity)]);
}

function resource(rootNumber: number, locator: Uint8Array, kind: bigint, body?: Uint8Array,
  dependencies: Uint8Array[] = [], payloadNumber = 12, mirror?: bigint): Uint8Array {
  return message(rootNumber, encodeBytesField(1, locator), ...dependencies.map(dependency => encodeBytesField(2, dependency)),
    encodeUnsignedField(5, kind), ...(body ? [message(payloadNumber, encodeBytesField(1, body),
      ...(mirror === undefined ? [] : [encodeUnsignedField(4, mirror)]))] : []));
}

function gia(...resources: Uint8Array[]): Uint8Array {
  const bytes = gil(...resources);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(12, 3, false);
  return bytes;
}

test('inventory preserves bytes and opaque roots without guessing nested identities', () => {
  const bytes = syntheticGil({ otherRoots: [message(100, encodeUnsignedField(1, parentIdentity))] });
  const original = bytes.slice();
  const index = buildResourceIndex(bytes);
  assert.deepEqual(bytes, original);
  assert.equal(index.fingerprint, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(index.resources.length, 1);
  assert.equal(index.components.length, 2);
  assert.equal(index.sections.find(section => section.fieldNumber === 100)?.coverage, 'opaque');
  assert.equal(index.completeDependencyClosure, false);
  assert.equal(index.referenceCoverage, 'partial');
  assert.ok(!JSON.stringify(summarizeResourceIndex(index)).includes('Synthetic torch'));
  assert.ok(!JSON.stringify(summarizeResourceIndex(index)).includes(parentIdentity.toString()));
  bytes.fill(0);
  assert.equal(index.resources[0]!.identity!.value, parentIdentity.toString());
});

test('entity and prefab identities can overlap and ownership requires reciprocal corroboration', () => {
  const index = buildResourceIndex(gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity]))),
    message(4, encodeBytesField(1, prefab())), message(27, encodeBytesField(2, decoration()))));
  assert.equal(index.resources.length, 3);
  assert.equal(index.diagnosticCodes['duplicate-resource-identity'], undefined);
  const parent = index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!;
  assert.equal(parent.resolution, 'resolved');
  assert.deepEqual(parent.resolvedPaths, ['5[0]/1[0]']);
  assert.equal(index.diagnosticCount, 0);
});

test('prefab ownership uses its distinct collection and namespace', () => {
  const index = buildResourceIndex(gil(message(4, encodeBytesField(1, prefab(parentIdentity, [childIdentity]))),
    message(27, encodeBytesField(2, decoration()))));
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'resolved');
  assert.equal(index.diagnosticCount, 0);
});

test('missing and merely numerically matching parents remain unresolved', () => {
  for (const extraRoots of [[], [message(4, encodeBytesField(1, prefab()))], [message(5, encodeBytesField(1, entity()))]]) {
    const index = buildResourceIndex(gil(...extraRoots, message(27, encodeBytesField(2, decoration()))));
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'unresolved');
    assert.equal(index.diagnosticCodes['missing-reference'], undefined);
    assert.equal(index.diagnosticCodes['unresolved-decoration-parent'], 1);
  }
});

test('duplicate child memberships and conflicting typed parents cannot resolve ownership', () => {
  const index = buildResourceIndex(gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity, childIdentity]))),
    message(4, encodeBytesField(1, prefab(parentIdentity, [childIdentity]))), message(27, encodeBytesField(2, decoration()))));
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'ambiguous');
  assert.equal(index.diagnosticCodes['duplicate-decoration-membership'], 1);
  assert.equal(index.diagnosticCodes['nonreciprocal-decoration-ownership'], 1);
});

test('unpacked and mixed packed membership repetitions preserve their multiplicity', () => {
  const parent = concatenateBytes([encodeUnsignedField(1, parentIdentity), message(5, encodeUnsignedField(1, 40n),
    message(50, encodeUnsignedField(501, childIdentity), encodeBytesField(501, encodeUnsignedVarint(childIdentity))))]);
  const index = buildResourceIndex(gil(message(5, encodeBytesField(1, parent)), message(27, encodeBytesField(2, decoration()))));
  assert.equal(index.dependencies.filter(dependency => dependency.kind === 'decoration-member').length, 2);
  assert.equal(index.diagnosticCodes['duplicate-decoration-membership'], 1);
});

test('GIA declarations resolve by descriptor namespace and retain omitted discriminators', () => {
  const wanted = descriptor(5n, null, parentIdentity);
  const index = buildResourceIndex(gia(resource(1, descriptor(1n, 30n, 8n), 99n, undefined, [wanted]),
    resource(2, wanted, 9n), resource(2, descriptor(1n, 30n, parentIdentity), 99n)));
  assert.equal(index.resources.length, 3);
  assert.equal(index.diagnosticCount, 0);
  const dependency = index.dependencies[0]!;
  assert.equal(dependency.resolution, 'resolved');
  assert.equal(dependency.targets[0]!.namespace, 'gia:5:omitted');
  assert.deepEqual(dependency.resolvedPaths, ['2[0]']);
  const absentVersusZero = buildResourceIndex(gia(resource(1, descriptor(1n, 30n, 8n), 99n, undefined,
    [descriptor(5n, 0n, parentIdentity)]), resource(2, wanted, 9n)));
  assert.equal(absentVersusZero.dependencies[0]!.resolution, 'missing');
});

test('duplicate GIA identities are ambiguous while invalid bodies cannot resolve declarations', () => {
  const locator = descriptor(1n, 14n, childIdentity);
  const primary = resource(1, descriptor(1n, 30n, 8n), 99n, undefined, [locator]);
  const duplicated = buildResourceIndex(gia(primary, resource(2, locator, 28n, decoration(), [], 21),
    resource(2, locator, 28n, decoration(), [], 21)));
  assert.equal(duplicated.dependencies.find(dependency => dependency.kind === 'declared-resource')!.resolution, 'ambiguous');
  assert.equal(duplicated.diagnosticCodes['duplicate-resource-identity'], 1);
  const mismatched = buildResourceIndex(gia(primary, resource(2, locator, 28n, decoration(childIdentity + 1n), [], 21)));
  assert.equal(mismatched.resources[1]!.bodyInspection, 'invalid');
  assert.equal(mismatched.dependencies[0]!.resolution, 'unresolved');
});

test('duplicate and unknown descriptor fields never produce a guessed identity', () => {
  for (const extra of [encodeUnsignedField(2, 1n), encodeUnsignedField(8, 1n)]) {
    const invalid = concatenateBytes([descriptor(1n, 14n, childIdentity), extra]);
    const index = buildResourceIndex(gia(resource(1, invalid, 28n, decoration(), [], 21)));
    assert.equal(index.resources[0]!.identity, null);
    assert.equal(index.resources[0]!.bodyInspection, 'invalid');
    assert.equal(index.diagnosticCount, 1);
  }
});

test('a prefab candidate needs a matching body model mirror', () => {
  for (const mirror of [undefined, modelIdentity + 1n, modelIdentity]) {
    const index = buildResourceIndex(gil(message(4, encodeBytesField(1, prefab(parentIdentity))),
      message(5, encodeBytesField(1, entity(parentIdentity + 1n, [], parentIdentity, mirror)))));
    const dependency = index.dependencies.find(dependency => dependency.kind === 'prefab-reference')!;
    assert.equal(dependency.resolution, mirror === modelIdentity ? 'resolved' : 'unresolved');
  }
});

test('GIA prefab candidates also require a matching wrapper mirror and exactly one typed declaration', () => {
  const prefabLocator = descriptor(1n, 1n, parentIdentity);
  for (const declaredCount of [0, 1, 2]) {
    const index = buildResourceIndex(gia(resource(1, descriptor(1n, 2n, parentIdentity + 1n), 3n,
      entity(parentIdentity + 1n, [], parentIdentity, modelIdentity), Array(declaredCount).fill(prefabLocator), 12, modelIdentity),
    resource(2, prefabLocator, 1n, prefab(), [], 11)));
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'prefab-reference')!.resolution,
      declaredCount === 1 ? 'resolved' : 'unresolved');
  }
  const mismatched = buildResourceIndex(gia(resource(1, descriptor(1n, 2n, parentIdentity + 1n), 3n,
    entity(parentIdentity + 1n, [], parentIdentity, modelIdentity), [prefabLocator], 12, modelIdentity + 1n),
  resource(2, prefabLocator, 1n, prefab(), [], 11)));
  assert.equal(mismatched.dependencies.find(dependency => dependency.kind === 'prefab-reference')!.resolution, 'unresolved');
});

test('registry memberships retain entity versus prefab type when numbers overlap', () => {
  const index = buildResourceIndex(gil(message(5, encodeBytesField(1, entity())), message(4, encodeBytesField(1, prefab())),
    message(6, message(1, encodeUnsignedField(1, 3n), message(3, encodeUnsignedField(3, 2n),
      message(5, encodeUnsignedField(1, 200n), encodeUnsignedField(2, parentIdentity)),
      message(5, encodeUnsignedField(1, 100n), encodeUnsignedField(2, parentIdentity)),
      message(5, encodeUnsignedField(1, 400n), encodeUnsignedField(2, 999n)))))));
  const memberships = index.dependencies.filter(dependency => dependency.kind.startsWith('registry-'));
  assert.equal(memberships.length, 2);
  assert.deepEqual(memberships.map(dependency => dependency.targets[0]!.namespace), ['gil:entity', 'gil:prefab']);
  assert.deepEqual(memberships.map(dependency => dependency.resolvedPaths[0]), ['5[0]/1[0]', '4[0]/1[0]']);
  assert.equal(index.diagnosticCount, 0);
});

test('malformed packed values and duplicate ownership components do not resolve a parent', () => {
  const invalidPacked = concatenateBytes([encodeUnsignedField(1, parentIdentity),
    message(5, encodeUnsignedField(1, 40n), message(50, encodeBytesField(501, Uint8Array.of(0x80))))]);
  const duplicatedComponent = concatenateBytes([entity(parentIdentity, [childIdentity]), ownership(5, [childIdentity])]);
  for (const parent of [invalidPacked, duplicatedComponent]) {
    const index = buildResourceIndex(gil(message(5, encodeBytesField(1, parent)), message(27, encodeBytesField(2, decoration()))));
    assert.equal(index.resources[0]!.bodyInspection, 'invalid');
    assert.notEqual(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'resolved');
  }
});

test('diagnostic examples are capped while aggregate counts cover every observation', () => {
  const sampleCount = resourceIndexLimits.diagnostics + 7;
  const index = buildResourceIndex(gia(...Array.from({ length: sampleCount }, (_, recordIndex) =>
    resource(1, concatenateBytes([descriptor(1n, 14n, BigInt(recordIndex)), encodeUnsignedField(8, 1n)]), 28n))));
  assert.equal(index.diagnostics.length, resourceIndexLimits.diagnostics);
  assert.equal(index.diagnosticCount, sampleCount);
  assert.equal(index.omittedDiagnosticCount, 7);
  assert.equal(summarizeResourceIndex(index).diagnosticCodes['unreadable-known-structure'], sampleCount);
});

test('invalid framing and oversized input fail rather than returning a partial authority', () => {
  assert.throws(() => buildResourceIndex(new Uint8Array()), /short/);
  assert.throws(() => buildResourceIndex(new Uint8Array(resourceIndexLimits.bytes + 1)), /64 MiB/);
});

test('opaque collection entries stay indexed and absent identities in that namespace remain unresolved', () => {
  const bytes = gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity]))),
    message(27, encodeBytesField(1, decoration())));
  const index = buildResourceIndex(bytes);
  assert.equal(index.resources.length, 2);
  assert.equal(index.resources[1]!.category, 'opaque-collection-entry');
  assert.equal(index.resources[1]!.identity, null);
  assert.deepEqual(index.incompleteIdentityNamespaces, ['gil:decoration']);
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-member')!.resolution, 'unresolved');
  assert.equal(index.diagnosticCodes['missing-reference'], undefined);
  assert.equal(summarizeResourceIndex(index).opaqueCollectionEntries, 1);
});

test('invalid sources and incomplete prefab inventories cannot corroborate prefab references', () => {
  const validSource = entity(parentIdentity + 1n, [], parentIdentity, modelIdentity);
  const invalidSource = concatenateBytes([validSource, message(5, encodeUnsignedField(1, 40n),
    message(50, encodeBytesField(501, Uint8Array.of(0x80))))]);
  const hiddenDuplicate = concatenateBytes([prefab(), encodeUnsignedField(1, parentIdentity)]);
  const variants = [
    gil(message(4, encodeBytesField(1, prefab())), message(5, encodeBytesField(1, invalidSource))),
    gil(message(4, encodeBytesField(1, prefab()), encodeBytesField(1, hiddenDuplicate)), message(5, encodeBytesField(1, validSource))),
    gil(message(4, encodeBytesField(1, prefab())), message(4), message(5, encodeBytesField(1, validSource))),
  ];
  for (const bytes of variants) {
    const index = buildResourceIndex(bytes);
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'prefab-reference')!.resolution, 'unresolved');
  }
});

test('a GIA primary prefab definition does not satisfy the verified dependency scope', () => {
  const prefabLocator = descriptor(1n, 1n, parentIdentity);
  const index = buildResourceIndex(gia(resource(1, descriptor(1n, 2n, parentIdentity + 1n), 3n,
    entity(parentIdentity + 1n, [], parentIdentity, modelIdentity), [prefabLocator], 12, modelIdentity),
  resource(1, prefabLocator, 1n, prefab(), [], 11)));
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'prefab-reference')!.resolution, 'unresolved');
});

test('candidate expansion is bounded before duplicate identities multiply reference output', () => {
  const repeatedLocator = descriptor(5n, null, 1n);
  const duplicateResources = Array.from({ length: 1001 }, () => resource(2, repeatedLocator, 9n));
  const referringResources = Array.from({ length: 1000 }, (_, recordIndex) => resource(1,
    descriptor(1n, 30n, BigInt(recordIndex)), 99n, undefined, [repeatedLocator]));
  assert.throws(() => buildResourceIndex(gia(...duplicateResources, ...referringResources)), /resolution-candidate limit/);
});

test('an additional different prefab declaration or unreadable declaration prevents corroboration', () => {
  const prefabLocator = descriptor(1n, 1n, parentIdentity);
  for (const additional of [descriptor(1n, 1n, parentIdentity + 2n),
    concatenateBytes([descriptor(1n, 30n, 1n), encodeUnsignedField(8, 1n)])]) {
    const index = buildResourceIndex(gia(resource(1, descriptor(1n, 2n, parentIdentity + 1n), 3n,
      entity(parentIdentity + 1n, [], parentIdentity, modelIdentity), [prefabLocator, additional], 12, modelIdentity),
    resource(2, prefabLocator, 1n, prefab(), [], 11)));
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'prefab-reference')!.resolution, 'unresolved');
  }
});

test('hidden malformed duplicates prevent uniqueness claims for declarations and ownership', () => {
  const invalidEntity = concatenateBytes([entity(), encodeUnsignedField(1, parentIdentity)]);
  const invalidDecoration = concatenateBytes([decoration(), encodeUnsignedField(1, childIdentity)]);
  for (const bytes of [
    gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity])), encodeBytesField(1, invalidEntity)),
      message(27, encodeBytesField(2, decoration()))),
    gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity]))),
      message(27, encodeBytesField(2, decoration()), encodeBytesField(2, invalidDecoration))),
  ]) {
    const index = buildResourceIndex(bytes);
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'unresolved');
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-member')!.resolution, 'unresolved');
  }
  const locator = descriptor(1n, 14n, childIdentity);
  const index = buildResourceIndex(gia(resource(1, descriptor(1n, 30n, 1n), 99n, undefined, [locator]),
    resource(2, locator, 28n, decoration(), [], 21),
    resource(2, descriptor(1n, 14n, childIdentity + 1n), 28n, decoration(), [], 21)));
  assert.ok(index.incompleteIdentityNamespaces.includes('gia:1:14'));
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'declared-resource')!.resolution, 'unresolved');
});

test('malformed known model fields invalidate a target even when its identity is readable', () => {
  for (const profile of [
    { locator: descriptor(1n, 2n, parentIdentity), kind: 3n, payload: 12,
      body: concatenateBytes([entity(parentIdentity, [], modelIdentity, modelIdentity), encodeUnsignedField(8, modelIdentity)]) },
    { locator: descriptor(1n, 1n, parentIdentity), kind: 1n, payload: 11,
      body: concatenateBytes([prefab(), encodeUnsignedField(10, 1n)]) },
    { locator: descriptor(1n, 14n, childIdentity), kind: 28n, payload: 21,
      body: concatenateBytes([decoration(), encodeUnsignedField(2, modelIdentity)]) },
  ]) {
    const index = buildResourceIndex(gia(resource(1, descriptor(1n, 30n, 1n), 99n, undefined, [profile.locator]),
      resource(2, profile.locator, profile.kind, profile.body, [], profile.payload)));
    assert.equal(index.resources[1]!.bodyInspection, 'invalid');
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'declared-resource')!.resolution, 'unresolved');
  }
});

test('definition and instance records share one identity namespace with explicit roles', () => {
  const instanceParent = parentIdentity + 1n;
  const instanceChild = childIdentity + 1n;
  const bytes = gil(message(4, encodeBytesField(1, prefab(parentIdentity, [childIdentity]))),
    message(5, encodeBytesField(1, entity(instanceParent, [instanceChild]))),
    message(27, encodeBytesField(1, decorationDefinition()), encodeBytesField(2, decoration(instanceChild, instanceParent))));
  const original = bytes.slice();
  const index = buildResourceIndex(bytes);
  const decorations = index.resources.filter(resource => resource.category === 'decoration');
  assert.deepEqual(bytes, original);
  assert.deepEqual(decorations.map(resource => resource.decorationRole), ['definition', 'instance']);
  assert.deepEqual(decorations.map(resource => resource.identity!.namespace), ['gil:decoration', 'gil:decoration']);
  assert.deepEqual(summarizeResourceIndex(index).decorationRoles, { definition: 1, instance: 1 });
  assert.deepEqual(index.incompleteIdentityNamespaces, []);
  assert.equal(index.diagnosticCount, 0);
  assert.equal(index.dependencies.filter(dependency => dependency.kind.startsWith('decoration-')
    && dependency.resolution === 'resolved').length, 4);
  assert.equal(index.completeDependencyClosure, false);
});

test('packaged definition-profile decorations retain the shared native descriptor and prefab ownership', () => {
  const childLocator = descriptor(1n, 14n, childIdentity);
  const bytes = gia(resource(1, descriptor(1n, 1n, parentIdentity), 1n,
    prefab(parentIdentity, [childIdentity]), [childLocator], 11),
  resource(2, childLocator, 28n, decorationDefinition(), [], 21));
  const original = bytes.slice();
  const index = buildResourceIndex(bytes);
  const decorationRecord = index.resources.find(resource => resource.category === 'decoration')!;
  assert.deepEqual(bytes, original);
  assert.equal(decorationRecord.identity!.namespace, 'gia:1:14');
  assert.equal(decorationRecord.decorationRole, 'package');
  assert.equal(index.diagnosticCount, 0);
  assert.equal(index.dependencies.filter(dependency => dependency.resolution === 'resolved').length, 3);
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolvedPaths[0], '1[0]');
});

test('duplicate identities across definition and instance fields remain ambiguous', () => {
  const index = buildResourceIndex(gil(message(4, encodeBytesField(1, prefab(parentIdentity, [childIdentity]))),
    message(5, encodeBytesField(1, entity(parentIdentity + 1n, [childIdentity]))),
    message(27, encodeBytesField(1, decorationDefinition()),
      encodeBytesField(2, decoration(childIdentity, parentIdentity + 1n)))));
  assert.equal(index.diagnosticCodes['duplicate-resource-identity'], 1);
  assert.equal(index.dependencies.filter(dependency => dependency.kind === 'decoration-member'
    && dependency.resolution === 'ambiguous').length, 2);
  assert.ok(index.dependencies.filter(dependency => dependency.kind === 'decoration-parent')
    .every(dependency => dependency.resolution !== 'resolved'));
});

test('unknown definition markers and tails stay opaque and keep both decoration fields uncertain', () => {
  const variations = [
    decoration(),
    concatenateBytes([decoration(), encodeUnsignedField(3, 0n), encodeBytesField(11, new Uint8Array())]),
    concatenateBytes([decoration(), encodeUnsignedField(3, 1n)]),
    concatenateBytes([decoration(), encodeUnsignedField(3, 1n), encodeBytesField(11, Uint8Array.of(0xff))]),
    concatenateBytes([decorationDefinition(), encodeBytesField(11, new Uint8Array())]),
    concatenateBytes([decorationDefinition(), encodeBytesField(12, new Uint8Array())]),
    concatenateBytes([decoration(), encodeUnsignedField(3, 1n), encodeUnsignedField(11, 0n)]),
  ];
  for (const unknownDefinition of variations) {
    const bytes = gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity + 1n]))),
      message(27, encodeBytesField(1, unknownDefinition), encodeBytesField(2, decoration(childIdentity + 1n))));
    const original = bytes.slice();
    const index = buildResourceIndex(bytes);
    const unknownRecord = index.resources.find(resource => resource.path === '27[0]/1[0]')!;
    assert.deepEqual(bytes, original);
    assert.equal(unknownRecord.category, 'opaque-collection-entry');
    assert.equal(unknownRecord.identity, null);
    assert.equal(unknownRecord.decorationRole, null);
    assert.equal(unknownRecord.bodyInspection, 'opaque');
    assert.ok(index.incompleteIdentityNamespaces.includes('gil:decoration'));
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-member')!.resolution, 'unresolved');
    assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'unresolved');
  }
});

test('malformed known definition identities and ownership cannot conceal a second matching record', () => {
  const variations = [
    concatenateBytes([decorationDefinition(), encodeUnsignedField(1, childIdentity)]),
    concatenateBytes([decorationDefinition(), encodeUnsignedField(2, modelIdentity)]),
    concatenateBytes([decorationDefinition(), ownership(4, [], parentIdentity)]),
    concatenateBytes([encodeUnsignedField(1, childIdentity), encodeUnsignedField(3, 1n),
      encodeBytesField(11, new Uint8Array()), ownership(4, [], parentIdentity)]),
  ];
  for (const invalidDefinition of variations) {
    const index = buildResourceIndex(gil(message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity]))),
      message(27, encodeBytesField(1, invalidDefinition), encodeBytesField(2, decoration()))));
    assert.equal(index.resources.find(resource => resource.path === '27[0]/1[0]')!.bodyInspection, 'invalid');
    assert.ok(index.incompleteIdentityNamespaces.includes('gil:decoration'));
    assert.ok(index.dependencies.filter(dependency => dependency.kind.startsWith('decoration-'))
      .every(dependency => dependency.resolution !== 'resolved'));
  }
});

test('an entity with a matching numeric parent identity cannot own a definition record', () => {
  const index = buildResourceIndex(gil(message(4, encodeBytesField(1, prefab())),
    message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity]))),
    message(27, encodeBytesField(1, decorationDefinition()))));
  const parent = index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!;
  assert.deepEqual(parent.targets.map(target => target.namespace), ['gil:prefab']);
  assert.equal(parent.resolution, 'unresolved');
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-member')!.resolution, 'unresolved');
  assert.equal(index.diagnosticCodes['decoration-role-mismatch'], 1);
});

test('extra unknown root27 fields and duplicate collections retain namespace uncertainty after definition decoding', () => {
  const validCollection = message(27, encodeBytesField(1, decorationDefinition()));
  for (const collections of [[validCollection, message(27)],
    [message(27, encodeBytesField(1, decorationDefinition()), encodeBytesField(9, new Uint8Array()))]]) {
    const index = buildResourceIndex(gil(message(4, encodeBytesField(1, prefab(parentIdentity, [childIdentity]))), ...collections));
    assert.ok(index.incompleteIdentityNamespaces.includes('gil:decoration'));
    assert.ok(index.dependencies.filter(dependency => dependency.kind.startsWith('decoration-'))
      .every(dependency => dependency.resolution !== 'resolved'));
  }
});

function additionalSceneOwner(identity = parentIdentity, children: bigint[] = []): Uint8Array {
  return concatenateBytes([entity(identity, children, modelIdentity, modelIdentity), message(6, encodeUnsignedField(1, 1n))]);
}

test('additional scene owners resolve reciprocal instance ownership without becoming placed entities', () => {
  const bytes = gil(message(8, encodeBytesField(1, additionalSceneOwner(parentIdentity, [childIdentity]))),
    message(27, encodeBytesField(2, decoration())));
  const original = bytes.slice();
  const index = buildResourceIndex(bytes);
  const owner = index.resources.find(resource => resource.path === '8[0]/1[0]')!;
  assert.equal(owner.category, 'scene-owner');
  assert.deepEqual(owner.identity, { namespace: 'gil:scene-owner', value: parentIdentity.toString() });
  assert.deepEqual(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolvedPaths, ['8[0]/1[0]']);
  assert.equal(index.dependencies.filter(dependency => dependency.kind.startsWith('decoration-')
    && dependency.resolution === 'resolved').length, 2);
  assert.equal(index.diagnosticCount, 0);
  assert.equal(index.completeDependencyClosure, false);
  assert.deepEqual(bytes, original);
});

test('additional owner identities never substitute for entity registry references', () => {
  const registry = message(6, message(1, encodeUnsignedField(1, 3n), message(3,
    encodeUnsignedField(3, 9n), message(5, encodeUnsignedField(1, 200n), encodeUnsignedField(2, parentIdentity)))));
  const index = buildResourceIndex(gil(message(8, encodeBytesField(1, additionalSceneOwner())), registry));
  assert.equal(index.resources.filter(resource => resource.identity?.namespace === 'gil:entity').length, 0);
  const memberships = index.dependencies.filter(dependency => dependency.kind === 'registry-entity');
  assert.equal(memberships.length, 1);
  assert.equal(memberships[0]!.resolution, 'missing');
});

test('an additional owner numeric match alone does not establish decoration ownership', () => {
  const index = buildResourceIndex(gil(message(8, encodeBytesField(1, additionalSceneOwner())),
    message(27, encodeBytesField(2, decoration()))));
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'unresolved');
  assert.equal(index.diagnosticCodes['nonreciprocal-decoration-ownership'], 1);
});

test('duplicate additional owners and competing memberships remain ambiguous', () => {
  const owner = encodeBytesField(1, additionalSceneOwner(parentIdentity, [childIdentity]));
  for (const roots of [[message(8, owner, owner)], [message(8, owner),
    message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity])))]] ) {
    const index = buildResourceIndex(gil(...roots, message(27, encodeBytesField(2, decoration()))));
    assert.notEqual(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'resolved');
    assert.ok(index.diagnosticCount > 0);
  }
});

test('unknown additional owner profiles keep their namespace incomplete', () => {
  const variations = [
    entity(parentIdentity, [childIdentity]),
    concatenateBytes([additionalSceneOwner(parentIdentity, [childIdentity]), encodeUnsignedField(20, 1n)]),
    concatenateBytes([additionalSceneOwner(parentIdentity, [childIdentity]), encodeUnsignedField(1, parentIdentity)]),
    concatenateBytes([additionalSceneOwner(parentIdentity, [childIdentity]), encodeUnsignedField(8, modelIdentity)]),
  ];
  for (const owner of variations) {
    const index = buildResourceIndex(gil(message(8, encodeBytesField(1, owner)),
      message(5, encodeBytesField(1, entity(parentIdentity, [childIdentity]))),
      message(27, encodeBytesField(2, decoration()))));
    assert.ok(index.incompleteIdentityNamespaces.includes('gil:scene-owner'));
    assert.notEqual(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'resolved');
  }
});

test('additional scene owners cannot establish ownership of definition decorations', () => {
  const index = buildResourceIndex(gil(message(8, encodeBytesField(1, additionalSceneOwner(parentIdentity, [childIdentity]))),
    message(27, encodeBytesField(1, decorationDefinition()))));
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'unresolved');
  assert.equal(index.dependencies.find(dependency => dependency.kind === 'decoration-member')!.resolution, 'unresolved');
  assert.equal(index.diagnosticCodes['decoration-role-mismatch'], 1);
});

test('unrecognized additional owner entries and duplicate root8 collections block corroboration', () => {
  const owner = encodeBytesField(1, additionalSceneOwner(parentIdentity, [childIdentity]));
  for (const roots of [[message(8, owner), message(8)], [message(8, owner, encodeBytesField(9, new Uint8Array()))]]) {
    const index = buildResourceIndex(gil(...roots, message(27, encodeBytesField(2, decoration()))));
    assert.ok(index.incompleteIdentityNamespaces.includes('gil:scene-owner'));
    assert.notEqual(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolution, 'resolved');
  }
});

test('two-field additional owner references retain their discriminator without inferring prefab equivalence', () => {
  const owner = concatenateBytes([encodeUnsignedField(1, parentIdentity),
    message(2, encodeUnsignedField(1, parentIdentity), encodeUnsignedField(2, 1n)),
    ownership(5, [childIdentity]), message(6, encodeUnsignedField(1, 1n)), encodeUnsignedField(8, modelIdentity)]);
  const index = buildResourceIndex(gil(message(8, encodeBytesField(1, owner)),
    message(4, encodeBytesField(1, prefab(parentIdentity))), message(27, encodeBytesField(2, decoration()))));
  assert.equal(index.resources.find(resource => resource.path === '8[0]/1[0]')!.category, 'scene-owner');
  assert.deepEqual(index.dependencies.find(dependency => dependency.kind === 'decoration-parent')!.resolvedPaths, ['8[0]/1[0]']);
  const modelReference = index.dependencies.find(dependency => dependency.sourcePath === '8[0]/1[0]/2[0]/1[0]')!;
  assert.equal(modelReference.kind, 'unclassified-reference');
  assert.equal(modelReference.resolution, 'unclassified');
  assert.equal(index.dependencies.filter(dependency => dependency.kind === 'prefab-reference').length, 0);
  assert.equal(index.diagnosticCount, 0);
});
