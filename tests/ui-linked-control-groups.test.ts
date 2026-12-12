import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectLinkedUiControlGroups } from '../src/core/ui-linked-control-groups.ts';
import { writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint } from '../src/core/vendor/binary/wire.ts';

interface ControlOptions {
  identity: number;
  index?: number;
  parent?: number;
  children?: number[];
  template?: number;
  related?: number[];
  self?: number;
}
function scalar(number: number, value: number): Uint8Array { return encodeUnsignedField(number, BigInt(value)); }
function message(number: number, fields: readonly Uint8Array[]): Uint8Array { return encodeBytesField(number, concatenateBytes(fields)); }
function references(number: number, values: readonly number[]): Uint8Array {
  return message(number, values.map(value => encodeUnsignedVarint(BigInt(value))));
}
function info(number: number, selector: number, type: number, payload: Uint8Array): Uint8Array {
  return message(502, [message(number, [payload]), scalar(501, selector), scalar(502, type)]);
}
function control(options: ControlOptions): Uint8Array {
  return message(502, [scalar(501, options.identity), info(11, 1, 5, scalar(501, options.self ?? options.identity)),
    ...(options.index === undefined ? [] : [info(12, 2, 6, scalar(501, options.index))]),
    ...(options.template === undefined ? [] : [info(13, 3, 3, scalar(501, options.template))]),
    ...(options.related === undefined ? [] : [info(14, 4, 4, references(501, options.related))]),
    ...(options.children?.length ? [references(503, options.children)] : []),
    ...(options.parent === undefined ? [] : [scalar(504, options.parent)]),
  ]);
}
function project(options: readonly ControlOptions[]): Uint8Array {
  const header = new Uint8Array(20), headerView = new DataView(header.buffer);
  headerView.setUint32(4, 1, false);
  headerView.setUint32(8, 0x0326, false);
  headerView.setUint32(12, 2, false);
  return writeContainer({ kind: 'gil', version: 1, header, footer: Uint8Array.of(0, 0, 6, 121), payload: message(9, options.map(control)) });
}
function family(): ControlOptions[] {
  return [
    { identity: 1, index: 100, children: [2, 3], related: [10, 20] },
    { identity: 2, index: 101, parent: 1 }, { identity: 3, index: 102, parent: 1 },
    { identity: 10, index: 100, children: [11, 12], template: 1, parent: 30 },
    { identity: 11, index: 101, parent: 10 }, { identity: 12, index: 102, parent: 10 },
    { identity: 20, index: 100, children: [21, 22], template: 1, parent: 30 },
    { identity: 21, index: 101, parent: 20 }, { identity: 22, index: 102, parent: 20 },
    { identity: 30, children: [10, 20] }, { identity: 40, index: 101 },
  ];
}
function change(identity: number, settings: Partial<ControlOptions>): ControlOptions[] {
  return family().map(record => record.identity === identity ? { ...record, ...settings } : record);
}
test('reciprocal root references and matching indexed descendants identify a complete multi-instance family', () => {
  const bytes = project(family()), original = bytes.slice();
  assert.deepEqual(inspectLinkedUiControlGroups(bytes), {
    groups: [
      { templateRootIdentity: '1', templateIdentity: '1', memberIdentities: ['1', '10', '20'] },
      { templateRootIdentity: '1', templateIdentity: '2', memberIdentities: ['2', '11', '21'] },
      { templateRootIdentity: '1', templateIdentity: '3', memberIdentities: ['3', '12', '22'] },
    ], matchedTemplates: 1, matchedInstances: 2, missingTemplateReferences: 0, unmatchedInstances: 0,
  });
  assert.deepEqual(bytes, original);
});
test('equal indices without explicit reciprocal links do not form a family', () => {
  const records = family().map(record => ({ ...record, template: undefined, related: undefined }));
  assert.deepEqual(inspectLinkedUiControlGroups(project(records)).groups, []);
});
test('missing template references are reported separately from matched families', () => {
  const bytes = project([...family(), { identity: 50, index: 101, template: 999, parent: 30 }]);
  const inventory = inspectLinkedUiControlGroups(bytes);
  assert.equal(inventory.missingTemplateReferences, 1);
  assert.equal(inventory.unmatchedInstances, 1);
  assert.equal(inventory.matchedInstances, 2);
});
test('partial backlink lists or wrong instance links cannot authorize a family', () => {
  for (const records of [change(1, { related: [10] }), change(20, { template: 99 }),
    [...family(), { identity: 50, index: 100, template: 1, parent: 30 }]]) {
    assert.deepEqual(inspectLinkedUiControlGroups(project(records)).groups, []);
  }
});
test('different or ambiguous descendant indices and reordered child rows exclude the entire family', () => {
  for (const records of [change(11, { index: 103 }), change(11, { index: 102 }), change(10, { children: [12, 11] })]) {
    assert.deepEqual(inspectLinkedUiControlGroups(project(records)).groups, []);
  }
});
test('nonreciprocal hierarchy, self identity drift and nested instance metadata exclude a family', () => {
  for (const records of [change(11, { parent: 20 }), change(11, { self: 12 }), change(11, { template: 2 }),
    change(30, { children: [20] }), change(1, { parent: 30 })]) {
    assert.deepEqual(inspectLinkedUiControlGroups(project(records)).groups, []);
  }
});
test('duplicate identities and duplicate related references are rejected rather than resolved arbitrarily', () => {
  assert.throws(() => inspectLinkedUiControlGroups(project([...family(), { identity: 2 }])), /Duplicate linked UI control identity/);
  assert.throws(() => inspectLinkedUiControlGroups(project(change(1, { related: [10, 10] }))), /Duplicate linked UI reference/);
});
test('damaged container framing and oversized inputs fail closed', () => {
  const damaged = project(family()); damaged[8] = 255;
  assert.throws(() => inspectLinkedUiControlGroups(damaged), /header marker/);
  assert.throws(() => inspectLinkedUiControlGroups(new Uint8Array()), /nonempty GIL/);
  assert.throws(() => inspectLinkedUiControlGroups(new Uint8Array(64 * 1024 * 1024 + 1)), /64 MiB/);
});
