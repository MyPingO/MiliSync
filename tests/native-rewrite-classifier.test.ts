import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { classifyNativeRewrite } from '../scripts/classify-native-rewrite.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer, syntheticEntity } from './fixtures/gil-fixtures.ts';

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function pair(first = 9007199254740993n, second = 9007199254740995n): Uint8Array {
  return message(1, encodeUnsignedField(1, first), encodeUnsignedField(2, second));
}

function fiveOpaqueChildren(changed = false): Uint8Array {
  return message(29, ...[1, 2, 3, 4, 5].map(fieldNumber => encodeBytesField(fieldNumber,
    new TextEncoder().encode(changed && fieldNumber === 4 ? 'Changed private payload' : 'Private opaque payload'))));
}

function placedTab(identities = [1077936130n]): Uint8Array {
  return message(1, encodeUnsignedField(1, 3n), message(3, encodeUnsignedField(3, 2n),
    ...identities.map(identity => message(5, encodeUnsignedField(1, 200n), encodeUnsignedField(2, identity)))));
}

function opaqueTab(value: bigint): Uint8Array {
  return message(1, encodeUnsignedField(1, 109n), encodeUnsignedField(8, value));
}

function save(options: { root1?: Uint8Array; root2?: Uint8Array; entities?: Uint8Array; registry?: Uint8Array;
  root29?: Uint8Array; root40?: Uint8Array; root46?: Uint8Array; extras?: Uint8Array[]; swapFirstRoots?: boolean } = {}): Uint8Array {
  const firstRoots = [options.root1 ?? encodeUnsignedField(1, 8123456789012345678n),
    options.root2 ?? encodeBytesField(2, new TextEncoder().encode('Private imported filename'))];
  if (options.swapFirstRoots) firstRoots.reverse();
  return syntheticContainer(concatenateBytes([
    ...firstRoots,
    message(4, message(1, encodeUnsignedField(1, 1077936132n))),
    options.entities ?? message(5, message(1, syntheticEntity({ name: 'Private object label' }))),
    options.registry ?? message(6, placedTab(), opaqueTab(7n)),
    message(27, message(1, encodeUnsignedField(1, 1073741825n)), message(2, encodeUnsignedField(1, 1073741826n))),
    options.root29 ?? fiveOpaqueChildren(), options.root40 ?? encodeUnsignedField(40, 17n),
    options.root46 ?? message(46, pair()), ...(options.extras ?? []),
  ]));
}

test('classifies observed root rewrites without exposing values or authorizing their discard', () => {
  const before = save({ root46: message(46, pair(), pair(9007199254740997n, 9007199254740999n)) });
  const after = save({ root1: encodeUnsignedField(1, 8123456789012345679n),
    root2: encodeBytesField(2, new TextEncoder().encode('Different private imported filename')),
    root29: fiveOpaqueChildren(true), root40: encodeUnsignedField(40, 18n),
    root46: message(46, pair(9007199254741001n, 9007199254741003n), pair(9007199254741005n, 9007199254741007n), pair()),
  });
  const beforeCopy = before.slice();
  const afterCopy = after.slice();
  const report = classifyNativeRewrite(before, after);
  assert.deepEqual(report.roots.changedRootFields, [1, 2, 29, 40, 46]);
  assert.deepEqual(report.observations.changedOtherRoots, []);
  assert.equal(report.observations.changesConfinedToObservedRoots, true);
  assert.equal(report.protectedCollections.allUnchanged, true);
  assert.equal(report.protectedCollections.framingAndOrderAlsoUnchanged, true);
  assert.equal(report.registry.placedEntityTabByteIdentical, true);
  assert.equal(report.opaqueRoot29.before.matchesObservedShape, true);
  assert.deepEqual(report.opaqueRoot29.comparison!.differences.map(change => change.afterPath!.at(-1)!.fieldNumber), [4]);
  assert.equal(report.opaqueRoot46.before.recordCount, 2);
  assert.equal(report.opaqueRoot46.after.recordCount, 3);
  assert.equal(report.opaqueRoot46.before.valuesAboveSafeIntegerCount, 4);
  assert.equal(report.opaqueRoot46.after.valuesAboveSafeIntegerCount, 6);
  assert.equal(report.opaqueRoot46.changedScalarCount, 4);
  assert.equal(report.opaqueRoot46.identicalPairCount, 0);
  assert.equal(report.opaqueRoot46.existingPrefixByteIdentical, false);
  assert.deepEqual(report.mergeAuthorization, { granted: false, changedRootsMayBeDiscarded: false, mergePolicyChanged: false });
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /Private imported filename|Different private|Private object label|Private opaque payload|Changed private payload|8123456789012345678|9007199254740993|1077936130|1073741825/);
  assert.deepEqual(before, beforeCopy);
  assert.deepEqual(after, afterCopy);
  before.fill(0);
  after.fill(0);
  assert.equal(JSON.stringify(report), serialized);
});

test('entity or opaque-root edits are separate from the observed rewrite set', () => {
  const before = save({ extras: [message(22, encodeUnsignedField(1, 7n))] });
  const after = save({ entities: message(5, message(1, syntheticEntity({ position: { x: 4 } }))),
    extras: [message(22, encodeUnsignedField(1, 8n))], root40: encodeUnsignedField(40, 18n) });
  const report = classifyNativeRewrite(before, after);
  assert.deepEqual(report.observations.changedOtherRoots, [5, 22]);
  assert.equal(report.observations.changesConfinedToObservedRoots, false);
  assert.equal(report.protectedCollections.allUnchanged, false);
  assert.equal(report.protectedCollections.collections.find(collection => collection.fieldNumber === 5)!.unchanged, false);
  assert.equal(report.mergeAuthorization.granted, false);
});

test('registry rewrites preserve the distinction between known placed membership and opaque tabs', () => {
  const before = save();
  const after = save({ registry: message(6, placedTab(), opaqueTab(8n), opaqueTab(9n), message(1, encodeUnsignedField(8, 10n))) });
  const report = classifyNativeRewrite(before, after);
  assert.deepEqual(report.roots.changedRootFields, [6]);
  assert.equal(report.registry.before.tabCount, 2);
  assert.equal(report.registry.after.tabCount, 4);
  assert.equal(report.registry.after.tabsWithoutKind, 1);
  assert.equal(report.registry.after.opaqueTabCount, 3);
  assert.equal(report.registry.placedEntityTabByteIdentical, true);
  assert.equal(report.registry.placedEntityTabOrdinalUnchanged, true);
  assert.equal(report.registry.before.membershipCount, 1);
  assert.equal(report.registry.after.membershipCount, 1);
  assert.equal(report.registry.comparison!.differenceCount, 3);
  assert.equal(report.mergeAuthorization.changedRootsMayBeDiscarded, false);
  const membershipChange = classifyNativeRewrite(before, save({ registry: message(6, placedTab([1077936130n, 1077936131n]), opaqueTab(7n)) }));
  assert.equal(membershipChange.registry.placedEntityTabByteIdentical, false);
  assert.equal(membershipChange.registry.after.membershipCount, 2);
});

test('duplicate or unreadable registry identities cannot establish unique placed membership', () => {
  const malformedTab = message(1, encodeUnsignedField(1, 3n), encodeUnsignedField(1, 109n));
  const hiddenTab = encodeBytesField(1, Uint8Array.of(255));
  const variants = [
    message(6, placedTab(), placedTab()),
    message(6, placedTab(), malformedTab),
    message(6, placedTab(), hiddenTab),
    message(6, placedTab([1077936130n, 1077936130n])),
    message(6, placedTab(), encodeUnsignedField(7, 1n)),
  ];
  for (const registry of variants) {
    const report = classifyNativeRewrite(save(), save({ registry }));
    assert.equal(report.registry.after.knownTabUnambiguous, false);
    assert.equal(report.registry.placedEntityTabByteIdentical, false);
  }
  const duplicated = classifyNativeRewrite(save(), save({ registry: variants[3]! }));
  assert.equal(duplicated.registry.after.duplicateMembershipIdentityCount, 1);
});

test('root29 structural observations reject duplicate, extra, wrong-wire and malformed child forms', () => {
  const variants = [
    message(29, ...[1, 2, 3, 4, 4].map(fieldNumber => encodeBytesField(fieldNumber, Uint8Array.of(8)))),
    message(29, ...[1, 2, 3, 4, 5, 6].map(fieldNumber => encodeBytesField(fieldNumber, Uint8Array.of(8)))),
    message(29, ...[1, 2, 3, 5].map(fieldNumber => encodeBytesField(fieldNumber, Uint8Array.of(8))), encodeUnsignedField(4, 9n)),
    encodeBytesField(29, Uint8Array.of(255)),
  ];
  for (const root29 of variants) {
    const report = classifyNativeRewrite(save(), save({ root29 }));
    assert.equal(report.opaqueRoot29.after.matchesObservedShape, false);
    assert.equal(report.mergeAuthorization.granted, false);
  }
  const duplicate = classifyNativeRewrite(save(), save({ extras: [fiveOpaqueChildren()] }));
  assert.equal(duplicate.opaqueRoot29.after.status, 'ambiguous');
  assert.equal(duplicate.opaqueRoot29.after.messageInspectable, false);
  assert.equal(duplicate.opaqueRoot29.comparison, null);
});

test('root46 unknown forms remain opaque and never become scalar pair evidence', () => {
  const variants = [
    message(46, message(1, encodeUnsignedField(1, 7n), encodeUnsignedField(1, 8n))),
    message(46, message(1, encodeUnsignedField(1, 7n), encodeUnsignedField(2, 8n), encodeUnsignedField(9, 9n))),
    message(46, encodeUnsignedField(1, 7n)),
    message(46, message(2, encodeUnsignedField(1, 7n))),
    message(46),
    encodeBytesField(46, Uint8Array.of(255)),
  ];
  for (const root46 of variants) {
    const report = classifyNativeRewrite(save(), save({ root46 }));
    assert.equal(report.opaqueRoot46.after.matchesObservedShape, false);
    assert.equal(report.opaqueRoot46.comparablePairCount, 0);
    assert.equal(report.opaqueRoot46.changedScalarCount, 0);
    assert.equal(report.opaqueRoot46.existingPrefixByteIdentical, false);
    assert.equal(report.mergeAuthorization.changedRootsMayBeDiscarded, false);
  }
});

test('repeated roots and reordered entries retain ordinal evidence', () => {
  const first = encodeUnsignedField(100, 7n);
  const second = encodeUnsignedField(100, 8n);
  const repeated = classifyNativeRewrite(save({ extras: [first, second] }), save({ extras: [second, first] }));
  assert.deepEqual(repeated.roots.changedRootFields, [100]);
  assert.equal(repeated.roots.layoutUnchanged, true);
  assert.equal(repeated.roots.differenceCount, 2);
  assert.notDeepEqual(repeated.roots.differences[0]!.beforePath, repeated.roots.differences[1]!.beforePath);
  const reordered = classifyNativeRewrite(save(), save({ swapFirstRoots: true }));
  assert.equal(reordered.roots.layoutUnchanged, false);
  assert.equal(reordered.observations.changesConfinedToObservedRoots, false);
  assert.equal(reordered.protectedCollections.framingAndOrderAlsoUnchanged, false);
  const registryReordered = classifyNativeRewrite(save(), save({ registry: message(6, opaqueTab(7n), placedTab()) }));
  assert.equal(registryReordered.registry.placedEntityTabByteIdentical, true);
  assert.equal(registryReordered.registry.placedEntityTabOrdinalUnchanged, false);
  const pairsReordered = classifyNativeRewrite(save({ root46: message(46, pair(), pair(11n, 12n)) }),
    save({ root46: message(46, pair(11n, 12n), pair()) }));
  assert.equal(pairsReordered.opaqueRoot46.identicalPairCount, 0);
  assert.equal(pairsReordered.opaqueRoot46.changedScalarCount, 4);
  assert.equal(pairsReordered.opaqueRoot46.existingPrefixByteIdentical, false);
});

test('duplicate protected collections cannot masquerade as exact preservation', () => {
  for (const fieldNumber of [4, 5, 27]) {
    const bytes = save({ extras: [message(fieldNumber)] });
    const report = classifyNativeRewrite(bytes, bytes);
    assert.equal(report.entireFileByteIdentical, true);
    assert.equal(report.protectedCollections.allUnchanged, false);
    assert.equal(report.protectedCollections.collections.find(collection => collection.fieldNumber === fieldNumber)!.before.status, 'ambiguous');
  }
  const registry = classifyNativeRewrite(save(), save({ extras: [message(6, placedTab())] }));
  assert.equal(registry.registry.after.status, 'ambiguous');
  assert.equal(registry.registry.after.knownTabUnambiguous, false);
});

test('different tag encodings stay visible even when the value bytes are identical', () => {
  const before = save({ root40: encodeUnsignedField(40, 7n) });
  const after = save({ root40: Uint8Array.of(192, 130, 0, 7) });
  const report = classifyNativeRewrite(before, after);
  assert.equal(report.entireFileByteIdentical, false);
  assert.deepEqual(report.roots.changedRootFields, [40]);
  assert.equal(report.roots.differences[0]!.valueBytesIdentical, true);
  assert.deepEqual(report.container.changedHeaderWordOffsets, [0, 16]);
  assert.equal(report.mergeAuthorization.granted, false);
});

test('difference sampling is bounded while full aggregate counts remain accurate', () => {
  const before = save({ extras: Array.from({ length: 2101 }, () => encodeUnsignedField(100, 7n)) });
  const after = save({ extras: Array.from({ length: 2101 }, () => encodeUnsignedField(100, 8n)), root46: message(46, pair(11n, 12n)) });
  const report = classifyNativeRewrite(before, after);
  assert.equal(report.roots.differenceCount, 2102);
  assert.equal(report.roots.differences.length, 2000);
  assert.equal(report.roots.omittedDifferenceCount, 102);
  assert.deepEqual(report.roots.changedRootFields, [46, 100]);
  assert.equal(report.opaqueRoot46.changedScalarCount, 2);
  assert.equal(report.opaqueRoot46.omittedScalarDifferenceCount, 2);
  assert.equal(report.inspection.reportedDifferenceCount, 2000);
  assert.equal(report.inspection.allDifferencesReported, false);
});

test('invalid framing, unsupported containers and excessive input size fail before classification', () => {
  const valid = save();
  assert.throws(() => classifyNativeRewrite(new Uint8Array(23), valid), /24 bytes/);
  assert.throws(() => classifyNativeRewrite(new Uint8Array(64 * 1024 * 1024 + 1), valid), /64 MiB/);
  assert.throws(() => classifyNativeRewrite(valid.subarray(1), valid));
  const wrongKind = valid.slice();
  new DataView(wrongKind.buffer).setUint32(12, 3, false);
  assert.throws(() => classifyNativeRewrite(wrongKind, valid), /GIL save/);
});

test('CLI prints only an aggregate report and never writes or exposes input paths', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-rewrite-test-'));
  try {
    const beforePath = join(directory, 'Private before.gil');
    const afterPath = join(directory, 'Private after.gil');
    const before = save();
    const after = save({ root40: encodeUnsignedField(40, 18n) });
    writeFileSync(beforePath, before);
    writeFileSync(afterPath, after);
    const successful = spawnSync(process.execPath, ['scripts/classify-native-rewrite.ts', '--before', beforePath, '--after', afterPath], { encoding: 'utf8' });
    assert.equal(successful.status, 0, successful.stderr);
    assert.equal(successful.stderr, '');
    const report = JSON.parse(successful.stdout);
    assert.deepEqual(report.roots.changedRootFields, [40]);
    assert.equal(report.mergeAuthorization.granted, false);
    assert.doesNotMatch(successful.stdout, /Private before|Private after|Private imported filename/);
    assert.deepEqual(readdirSync(directory).sort(), ['Private after.gil', 'Private before.gil']);
    assert.deepEqual(new Uint8Array(readFileSync(beforePath)), before);
    assert.deepEqual(new Uint8Array(readFileSync(afterPath)), after);
    const failed = spawnSync(process.execPath, ['scripts/classify-native-rewrite.ts', '--before', `${beforePath}.missing`, '--after', afterPath], { encoding: 'utf8' });
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, '');
    assert.doesNotMatch(failed.stderr, /Private before|Private after|ENOENT/);
    const extraArgument = spawnSync(process.execPath, ['scripts/classify-native-rewrite.ts', '--before', beforePath, '--after', afterPath, '--output', beforePath], { encoding: 'utf8' });
    assert.equal(extraArgument.status, 1);
    assert.deepEqual(new Uint8Array(readFileSync(beforePath)), before);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI refuses oversized regular files before allocation', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-rewrite-size-'));
  try {
    const oversizedPath = join(directory, 'oversized.gil');
    const descriptor = openSync(oversizedPath, 'wx');
    try { ftruncateSync(descriptor, 64 * 1024 * 1024 + 1); } finally { closeSync(descriptor); }
    const result = spawnSync(process.execPath, ['scripts/classify-native-rewrite.ts', '--before', oversizedPath, '--after', oversizedPath],
      { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CLI refuses a FIFO without blocking on its open', { skip: process.platform === 'win32' }, context => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-rewrite-pipe-'));
  try {
    const pipePath = join(directory, 'source-pipe');
    const creation = spawnSync('mkfifo', [pipePath], { encoding: 'utf8' });
    if (creation.error && 'code' in creation.error && creation.error.code === 'ENOENT') { context.skip('mkfifo is unavailable.'); return; }
    assert.equal(creation.status, 0, creation.stderr);
    const result = spawnSync(process.execPath, ['scripts/classify-native-rewrite.ts', '--before', pipePath, '--after', pipePath],
      { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
