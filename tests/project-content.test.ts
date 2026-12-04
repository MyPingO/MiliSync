import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { inspectProjectContent, projectContentLimits } from '../src/core/project-content.ts';
import type { ProjectContentDomainKey, ProjectContentSummary } from '../src/core/project-content.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';
import { syntheticContainer } from './fixtures/gil-fixtures.ts';

function message(fieldNumber: number, ...fields: Uint8Array[]): Uint8Array {
  return encodeBytesField(fieldNumber, concatenateBytes(fields));
}

function textField(fieldNumber: number, text: string): Uint8Array {
  return encodeBytesField(fieldNumber, new TextEncoder().encode(text));
}

function save(...roots: Uint8Array[]): Uint8Array {
  return syntheticContainer(concatenateBytes(roots));
}

function counts(summary: ProjectContentSummary, key: ProjectContentDomainKey): Record<string, number> {
  return summary.domains.find(domain => domain.key === key)!.counts;
}

function script(identity: bigint, source = 'return "fixture-only"', extraFields: Uint8Array[] = []): Uint8Array {
  return message(1, encodeUnsignedField(1, identity), textField(2, 'Private fixture title'),
    textField(3, 'private-fixture.lua'), textField(5, source), ...extraFields);
}

function graph(runtimeIdentity: bigint, domain = 20000n, assetIdentity?: bigint): Uint8Array {
  return message(1, message(1,
    message(1, encodeUnsignedField(1, 10000n), encodeUnsignedField(2, domain),
      encodeUnsignedField(3, 21001n), ...(assetIdentity === undefined ? [] : [encodeUnsignedField(4, assetIdentity)]),
      encodeUnsignedField(5, runtimeIdentity)),
    textField(2, 'Private graph title'), message(3, encodeUnsignedField(1, 1n)),
    message(6, textField(2, 'Private variable title'))));
}

function binding(scriptIdentity: bigint): Uint8Array {
  return message(505, encodeUnsignedField(501, 63n), encodeUnsignedField(502, 83n),
    message(503, message(74, message(502, message(1, encodeUnsignedField(1, scriptIdentity))))));
}

function uiNode(identity: bigint, children: bigint[] = [], parent?: bigint, scriptIdentity?: bigint): Uint8Array {
  return message(502, encodeUnsignedField(501, identity),
    ...(children.length ? [encodeBytesField(503, concatenateBytes(children.map(encodeUnsignedVarint)))] : []),
    ...(parent === undefined ? [] : [encodeUnsignedField(504, parent)]),
    ...(scriptIdentity === undefined ? [] : [binding(scriptIdentity)]));
}

function uiRoots(...identities: bigint[]): Uint8Array {
  return encodeBytesField(501, concatenateBytes(identities.map(encodeUnsignedVarint)));
}

test('project inventory preserves opaque bytes, repeated root order and caller ownership', () => {
  const firstOpaque = textField(90, 'Unrecognized payload');
  const secondOpaque = message(90, encodeUnsignedField(2, 8n));
  const bytes = save(firstOpaque, message(5, message(1)), secondOpaque, message(11, textField(7, 'Opaque level settings')));
  const storage = new Uint8Array(bytes.length + 16);
  storage.set(bytes, 8);
  const view = storage.subarray(8, -8);
  const summary = inspectProjectContent(view);
  assert.deepEqual(view, bytes);
  assert.equal(summary.fingerprint, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(summary.sections.map(section => [section.fieldNumber, section.occurrence]), [[90, 0], [5, 0], [90, 1], [11, 0]]);
  assert.equal(summary.sections[0]!.fingerprint, createHash('sha256').update(firstOpaque).digest('hex'));
  assert.equal(summary.sections[2]!.fingerprint, createHash('sha256').update(secondOpaque).digest('hex'));
  assert.equal(summary.sections[0]!.coverage, 'opaque');
  assert.equal(summary.domains.find(domain => domain.key === 'game-settings')!.coverage, 'opaque');
  assert.equal(counts(summary, 'scene').entities, 1);
  assert.equal(summary.completeDependencyClosure, false);
  assert.equal(summary.referenceCoverage, 'partial');
  view.fill(0);
  assert.equal(summary.fingerprint, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(!JSON.stringify(summary).includes('Unrecognized payload'));
});

test('Lua inspection counts UTF-8 source and retains unknown metadata without exposing or running it', () => {
  const source = 'globalThis.unexpectedExecution = true; return "λ"';
  const bytes = save(message(50, script(1n, source, [message(7, encodeUnsignedField(3, 8n)), message(8)]), script(2n)));
  const summary = inspectProjectContent(bytes);
  assert.equal(counts(summary, 'scripts').records, 2);
  assert.equal(counts(summary, 'scripts').distinctIdentities, 2);
  assert.equal(counts(summary, 'scripts').sourceBytes, new TextEncoder().encode(source + 'return "fixture-only"').length);
  assert.equal(counts(summary, 'scripts').opaqueMetadataRecords, 1);
  assert.equal(summary.diagnosticCount, 0);
  assert.ok(!Object.hasOwn(globalThis, 'unexpectedExecution'));
  const serialized = JSON.stringify(summary);
  assert.ok(!serialized.includes('Private fixture title'));
  assert.ok(!serialized.includes('private-fixture.lua'));
  assert.ok(!serialized.includes('fixture-only'));
});

test('graph identities keep domains and absent versus explicit asset fields distinct', () => {
  const summary = inspectProjectContent(save(message(10, graph(1n), graph(1n, 20001n), graph(1n, 20000n, 0n),
    message(2), message(4), message(6))));
  assert.equal(counts(summary, 'node-graphs').records, 3);
  assert.equal(counts(summary, 'node-graphs').distinctIdentities, 3);
  assert.equal(counts(summary, 'node-graphs').duplicateIdentities, 0);
  assert.equal(counts(summary, 'node-graphs').nodes, 3);
  assert.equal(counts(summary, 'node-graphs').graphVariables, 3);
  assert.equal(counts(summary, 'node-graphs').opaqueInterfaceRecords, 1);
  assert.equal(counts(summary, 'node-graphs').opaqueCompositeRecords, 1);
  assert.equal(counts(summary, 'node-graphs').opaqueStructureRecords, 1);
  assert.ok(!JSON.stringify(summary).includes('Private variable title'));
  const duplicate = inspectProjectContent(save(message(10, graph(1n), graph(1n))));
  assert.equal(counts(duplicate, 'node-graphs').duplicateIdentities, 1);
  assert.ok(duplicate.diagnostics.some(diagnostic => diagnostic.code === 'duplicate-identity'));
});

test('UI inventory corroborates root, child, parent and existing Lua binding relationships', () => {
  const summary = inspectProjectContent(save(message(9, uiRoots(1n), uiNode(1n, [2n]), uiNode(2n, [], 1n, 9n)),
    message(50, script(9n))));
  const ui = counts(summary, 'ui');
  assert.equal(ui.records, 2);
  assert.equal(ui.declaredRoots, 1);
  assert.equal(ui.childReferences, 1);
  assert.equal(ui.parentReferences, 1);
  assert.equal(ui.scriptBindings, 1);
  assert.equal(ui.resolvedScriptBindings, 1);
  assert.equal(ui.unresolvedScriptBindings, 0);
  assert.equal(ui.nonreciprocalChildren, 0);
  assert.equal(ui.nonreciprocalParents, 0);
  assert.equal(ui.cyclicNodes, 0);
  assert.equal(summary.diagnosticCount, 0);
});

test('ambiguous and nonreciprocal UI relationships remain visible', () => {
  const summary = inspectProjectContent(save(message(9, uiRoots(1n, 99n), uiNode(1n, [2n, 2n, 88n]),
    uiNode(2n, [], 1n, 9n), uiNode(3n, [], 1n), uiNode(3n)), message(50, script(9n), script(9n))));
  const ui = counts(summary, 'ui');
  assert.equal(ui.duplicateIdentities, 1);
  assert.equal(ui.unresolvedRoots, 1);
  assert.equal(ui.unresolvedChildren, 1);
  assert.equal(ui.nonreciprocalChildren, 2);
  assert.equal(ui.nonreciprocalParents, 1);
  assert.equal(ui.unresolvedParents, 1);
  assert.equal(ui.unresolvedScriptBindings, 1);
  assert.equal(ui.resolvedScriptBindings ?? 0, 0);
  assert.ok(summary.diagnosticCount > 0);
});

test('reciprocal UI cycles are diagnosed and traversal stays bounded', () => {
  const summary = inspectProjectContent(save(message(9, uiRoots(1n), uiNode(1n, [2n], 2n), uiNode(2n, [1n], 1n))));
  const ui = counts(summary, 'ui');
  assert.equal(ui.nonreciprocalChildren, 0);
  assert.equal(ui.nonreciprocalParents, 0);
  assert.equal(ui.rootsWithParents, 1);
  assert.equal(ui.cyclicNodes, 2);
});

test('malformed Lua records cannot conceal competing identities and produce apparently resolved bindings', () => {
  const invalidSource = message(1, encodeUnsignedField(1, 9n), textField(2, 'A'), textField(3, 'A.lua'),
    encodeBytesField(5, Uint8Array.of(0xff)));
  const summary = inspectProjectContent(save(message(50, script(9n), invalidSource), message(9, uiRoots(1n), uiNode(1n, [], undefined, 9n))));
  assert.equal(counts(summary, 'scripts').malformedRecords, 1);
  assert.equal(counts(summary, 'ui').unresolvedScriptBindings, 1);
  assert.equal(counts(summary, 'ui').resolvedScriptBindings ?? 0, 0);
});

test('malformed UI records prevent unique relationship claims across the incomplete inventory', () => {
  const summary = inspectProjectContent(save(message(9, uiRoots(1n), uiNode(1n, [2n]), uiNode(2n, [], 1n),
    message(502, encodeUnsignedField(501, 2n), encodeUnsignedField(501, 3n)))));
  assert.equal(counts(summary, 'ui').malformedRecords, 1);
  assert.equal(counts(summary, 'ui').unresolvedRoots, 1);
  assert.equal(counts(summary, 'ui').unresolvedChildren, 1);
  assert.equal(counts(summary, 'ui').unresolvedParents, 1);
});

test('environment classes and unclassified root-eight scene records do not become write profiles', () => {
  const summary = inspectProjectContent(save(message(8, message(1, encodeUnsignedField(1, 8n))),
    message(15, message(1, encodeUnsignedField(1, 1n), encodeUnsignedField(2, 26n)),
      message(1, encodeUnsignedField(1, 2n), encodeUnsignedField(2, 27n)),
      message(1, encodeUnsignedField(1, 3n), encodeUnsignedField(2, 99n)))));
  assert.equal(counts(summary, 'scene').additionalSceneRecords, 1);
  assert.equal(summary.sections.find(section => section.fieldNumber === 8)!.coverage, 'opaque');
  assert.equal(counts(summary, 'environment').configurations, 1);
  assert.equal(counts(summary, 'environment').lights, 1);
  assert.equal(counts(summary, 'environment').opaqueResourceRecords, 1);
  assert.equal(summary.completeDependencyClosure, false);
});

test('diagnostic examples are bounded while the full count remains visible', () => {
  const records = Array.from({ length: projectContentLimits.diagnostics + 3 }, () => message(1));
  const summary = inspectProjectContent(save(message(50, ...records)));
  assert.equal(summary.diagnosticCount, projectContentLimits.diagnostics + 3);
  assert.equal(summary.diagnostics.length, projectContentLimits.diagnostics);
  assert.equal(summary.omittedDiagnosticCount, 3);
  assert.equal(counts(summary, 'scripts').records, projectContentLimits.diagnostics + 3);
});

test('invalid containers and hard byte or reference limits stop inspection', () => {
  assert.throws(() => inspectProjectContent(new Uint8Array(8)));
  const packageBytes = save();
  new DataView(packageBytes.buffer).setUint32(12, 3, false);
  assert.throws(() => inspectProjectContent(packageBytes), /GIL save/);
  assert.throws(() => inspectProjectContent(new Uint8Array(projectContentLimits.bytes + 1)), /byte limit/);
  assert.throws(() => inspectProjectContent(save(message(9, encodeBytesField(501,
    new Uint8Array(projectContentLimits.references + 1))))), /reference limit/);
});
