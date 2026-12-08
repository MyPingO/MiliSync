import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { inspectProjectChanges, projectChangeLimits } from '../src/core/project-change-report.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

function message(number: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(number, concatenateBytes(fields));
}

function textField(number: number, value: string): Uint8Array {
  return encodeBytesField(number, new TextEncoder().encode(value));
}

function save(...roots: Uint8Array[]): Uint8Array {
  return syntheticContainer(concatenateBytes(roots));
}

function object(identity: bigint, value: bigint, name = 'Saved object', components: Uint8Array[] = []): Uint8Array {
  return message(1, encodeUnsignedField(1, identity), message(5, encodeUnsignedField(1, 1n), message(11, textField(1, name))),
    encodeUnsignedField(90, value), ...components);
}

function additionalScene(identity: bigint, name: string): Uint8Array {
  return message(1, encodeUnsignedField(1, identity), message(2, encodeUnsignedField(1, 20001219n)),
    message(5, encodeUnsignedField(1, 1n), message(11, textField(1, name))), message(6), encodeUnsignedField(8, 20001219n));
}

function graph(identity: bigint, value: bigint, category = 20000n, asset?: bigint): Uint8Array {
  return message(1, message(1, message(1, encodeUnsignedField(1, 10000n), encodeUnsignedField(2, category),
    encodeUnsignedField(3, 21001n), ...(asset === undefined ? [] : [encodeUnsignedField(4, asset)]), encodeUnsignedField(5, identity)),
    textField(2, 'Saved graph'), message(3, encodeUnsignedField(1, value))));
}

test('changed-resource identities stay separate across domains and complete graph descriptors', () => {
  const original = save(message(4, object(7n, 1n)), message(5, object(7n, 1n)), message(8, additionalScene(7n, 'Before')),
    message(9, message(502, encodeUnsignedField(501, 7n), encodeUnsignedField(506, 1n))),
    message(10, graph(7n, 1n), graph(7n, 1n, 20001n), graph(7n, 1n, 20000n, 0n)));
  const edited = save(message(4, object(7n, 2n)), message(5, object(7n, 2n)), message(8, additionalScene(7n, 'After')),
    message(9, message(502, encodeUnsignedField(501, 7n), encodeUnsignedField(506, 2n))),
    message(10, graph(7n, 2n), graph(7n, 2n, 20001n), graph(7n, 2n, 20000n, 0n)));
  const report = inspectProjectChanges(original, edited);
  assert.equal(report.resourceChangeCount, 7);
  assert.deepEqual(report.resources.map(resource => resource.domain), ['prefabs', 'scene-objects', 'additional-scene', 'ui', 'node-graphs', 'node-graphs', 'node-graphs']);
  assert.equal(new Set(report.resources.filter(resource => resource.domain === 'node-graphs').map(resource => resource.identity)).size, 3);
  assert.equal(report.resources.find(resource => resource.domain === 'scene-objects')!.name, 'Saved object');
  assert.equal(report.resources.find(resource => resource.domain === 'additional-scene')!.name, 'After');
  assert.equal(report.diagnosticCount, 0);
  assert.equal(report.completeIdentityCoverage, false);
  assert.equal(report.completeDependencyClosure, false);
  assert.equal(report.mergePermission, 'none');
});

test('duplicate identities stay ambiguous while independent unique records can still be reported', () => {
  const original = save(message(5, object(1n, 1n), object(1n, 1n), object(2n, 1n)));
  const edited = save(message(5, object(1n, 2n), object(1n, 1n), object(2n, 2n)));
  const report = inspectProjectChanges(original, edited);
  assert.deepEqual(report.resources.map(resource => resource.identity), ['2']);
  assert.equal(report.diagnostics[0]!.code, 'duplicate-identity');
});

test('unreadable record identities and unsupported additional owners withhold matching in their domain', () => {
  const malformed = message(1, encodeUnsignedField(1, 2n), encodeUnsignedField(1, 3n));
  const original = save(message(5, object(1n, 1n), malformed), message(8, message(1, encodeUnsignedField(1, 7n))));
  const edited = save(message(5, object(1n, 2n), malformed), message(8, message(1, encodeUnsignedField(1, 8n))));
  const report = inspectProjectChanges(original, edited);
  assert.equal(report.resourceChangeCount, 0);
  assert.equal(report.sectionChangeCount, 2);
  assert.equal(report.diagnosticCount, 4);
  assert.ok(report.diagnostics.every(diagnostic => diagnostic.code === 'unreadable-identity'));
});

test('repeated root collections report section changes without guessing resource correspondence', () => {
  const original = save(message(5, object(1n, 1n)), message(5, object(2n, 1n)));
  const edited = save(message(5, object(1n, 2n)), message(5, object(2n, 1n)));
  const report = inspectProjectChanges(original, edited);
  assert.equal(report.resourceChangeCount, 0);
  assert.equal(report.sections[0]!.beforeOccurrences, 2);
  assert.equal(report.sections[0]!.afterOccurrences, 2);
  assert.ok(report.diagnostics.every(diagnostic => diagnostic.code === 'repeated-section'));
  const broken = inspectProjectChanges(save(encodeBytesField(5, Uint8Array.of(0xff))), save(message(5, object(1n, 2n))));
  assert.equal(broken.resourceChangeCount, 0);
  assert.ok(broken.diagnostics.some(diagnostic => diagnostic.code === 'unreadable-collection' && diagnostic.message.includes('unknown')));
});

test('opaque sections and saved scripts stay inert and their contents are not exposed in reports', () => {
  const privateText = 'globalThis.changedResourceUnexpectedExecution = true; return "private"';
  const report = inspectProjectChanges(save(textField(50, privateText), textField(777, 'Original private bytes')),
    save(textField(50, `${privateText} -- changed`), textField(777, 'Edited private bytes')));
  assert.equal(report.sectionChangeCount, 2);
  assert.equal(report.resourceChangeCount, 0);
  assert.equal(report.diagnosticCount, 0);
  assert.ok(!JSON.stringify(report).includes('private'));
  assert.ok(!Object.hasOwn(globalThis, 'changedResourceUnexpectedExecution'));
});

test('known names require bounded strict UTF-8 and cannot conceal a matched byte change', () => {
  const malformedName = message(1, encodeUnsignedField(1, 1n), message(5, encodeUnsignedField(1, 1n),
    message(11, encodeBytesField(1, Uint8Array.of(0xff)))), encodeUnsignedField(90, 2n));
  const report = inspectProjectChanges(save(message(5, object(1n, 1n, ''))), save(message(5, malformedName)));
  assert.equal(report.resources[0]!.identity, '1');
  assert.equal(report.resources[0]!.name, null);
  assert.equal(report.diagnostics[0]!.code, 'unreadable-name');
  const long = inspectProjectChanges(save(message(5, object(1n, 1n, ''))), save(message(5, object(1n, 2n, 'x'.repeat(projectChangeLimits.nameBytes + 1)))));
  assert.equal(long.resources[0]!.name, null);
  assert.equal(long.resourceChangeCount, 1);
  const control = inspectProjectChanges(save(message(5)), save(message(5, object(1n, 2n, 'Hidden\nlabel'))));
  assert.equal(control.resources[0]!.name, null);
});

test('resource, field, component and section details disclose full observed counts and omitted examples', () => {
  const components = Array.from({ length: 25 }, (_, index) => message(7, encodeUnsignedField(1, BigInt(index + 2)), encodeUnsignedField(99, 1n)));
  const extraFields = Array.from({ length: 80 }, (_, index) => encodeUnsignedField(index + 100, 1n));
  const rich = message(1, encodeUnsignedField(1, 1n), ...components, ...extraFields);
  const added = [rich, ...Array.from({ length: 104 }, (_, index) => object(BigInt(index + 2), 1n))];
  const roots = Array.from({ length: 105 }, (_, index) => encodeUnsignedField(index + 100, 1n));
  const report = inspectProjectChanges(save(), save(message(5, ...added), ...roots));
  assert.equal(report.resourceChangeCount, 105);
  assert.equal(report.resources.length, 100);
  assert.equal(report.omittedResourceChangeCount, 5);
  assert.equal(report.sectionChangeCount, 106);
  assert.equal(report.sections.length, 100);
  assert.equal(report.omittedSectionChangeCount, 6);
  assert.equal(report.resources[0]!.changedFieldCount, 82);
  assert.equal(report.resources[0]!.changedFieldNumbers.length, 64);
  assert.equal(report.resources[0]!.omittedChangedFieldCount, 18);
  assert.equal(report.resources[0]!.componentChangeCount, 25);
  assert.equal(report.resources[0]!.components.length, 20);
  assert.equal(report.resources[0]!.omittedComponentChangeCount, 5);
  assert.ok(report.resources[0]!.components.every(component => component.opaque));
});

test('component groups retain repeated types and malformed payloads as opaque aggregate changes', () => {
  const original = save(message(5, object(1n, 1n, 'Object', [message(7, encodeUnsignedField(1, 2n)), message(7, encodeUnsignedField(1, 2n))])));
  const edited = save(message(5, object(1n, 1n, 'Object', [message(7, encodeUnsignedField(1, 2n), encodeUnsignedField(5, 2n)),
    message(7, encodeUnsignedField(1, 2n)), encodeBytesField(6, Uint8Array.of(0xff))])));
  const report = inspectProjectChanges(original, edited);
  assert.equal(report.resources[0]!.components.length, 2);
  const repeated = report.resources[0]!.components.find(component => component.collectionNumber === 7)!;
  assert.equal(repeated.beforeCount, 2);
  assert.equal(repeated.afterCount, 2);
  assert.equal(repeated.componentType, '2');
  assert.equal(report.resources[0]!.components.find(component => component.collectionNumber === 6)!.componentType, null);
});

test('diagnostic detail caps count only observed malformed records', () => {
  const records = Array.from({ length: 53 }, () => message(1));
  const report = inspectProjectChanges(save(), save(message(5, ...records)));
  assert.equal(report.diagnosticCount, 53);
  assert.equal(report.diagnostics.length, 50);
  assert.equal(report.omittedDiagnosticCount, 3);
  assert.equal(report.resourceChangeCount, 0);
});

test('byte views, exact unchanged inputs and root order retain owned report values', () => {
  const original = save(encodeUnsignedField(80, 1n), encodeUnsignedField(81, 2n));
  const edited = save(encodeUnsignedField(81, 2n), encodeUnsignedField(80, 1n));
  const beforeCopy = original.slice(), afterCopy = edited.slice();
  const backing = new Uint8Array(edited.length + 8);
  backing.set(edited, 4);
  const view = backing.subarray(4, -4);
  const report = inspectProjectChanges(original, view);
  assert.equal(report.sectionOrderChanged, true);
  assert.equal(report.sectionChangeCount, 0);
  assert.equal(report.afterFingerprint, createHash('sha256').update(edited).digest('hex'));
  assert.deepEqual(original, beforeCopy);
  assert.deepEqual(view, afterCopy);
  view.fill(0);
  assert.equal(report.afterFingerprint, createHash('sha256').update(edited).digest('hex'));
  const same = inspectProjectChanges(original, original);
  assert.equal(same.identical, true);
  assert.equal(same.resourceChangeCount, 0);
  assert.equal(same.mergePermission, 'none');
});

test('invalid containers, file types and hard parsing bounds fail instead of producing partial success', () => {
  assert.throws(() => inspectProjectChanges(new Uint8Array(), save()), /short/);
  const packageBytes = save();
  new DataView(packageBytes.buffer).setUint32(12, 3, false);
  assert.throws(() => inspectProjectChanges(save(), packageBytes), /GIL/);
  assert.throws(() => inspectProjectChanges(save(), new Uint8Array(projectChangeLimits.bytes + 1)), /byte limit/);
  const tooManyFields = concatenateBytes(Array.from({ length: 100_001 }, () => encodeUnsignedField(1, 0n)));
  assert.throws(() => inspectProjectChanges(save(), save(encodeBytesField(5, tooManyFields))), /wire parsing limit/);
});

test('record budgets apply across both snapshots and cannot be swallowed by record decoding', () => {
  const originalRecords = Array.from({ length: 50_000 }, (_, index) => message(1, encodeUnsignedField(1, BigInt(index + 1))));
  const original = save(encodeBytesField(5, concatenateBytes(originalRecords)));
  const edited = save(encodeBytesField(5, concatenateBytes([...originalRecords, message(1, encodeUnsignedField(1, 50_001n))])));
  assert.throws(() => inspectProjectChanges(original, edited), /record limit/);
});
