import assert from 'node:assert/strict';
import test from 'node:test';
import { auditNativeDescriptorChanges } from '../src/core/native-descriptor-audit.ts';
import { planProjectMerge, resolveProjectMerge } from '../src/core/project-merge.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage } from '../src/core/vendor/binary/wire.ts';
import { syntheticGil } from './fixtures/gil-fixtures.ts';

function nestedDescriptor(path: readonly number[], value: bigint, kind = 28n, extra = false): Uint8Array {
  return path.reduceRight((payload, number) => encodeBytesField(number, payload), concatenateBytes([
    encodeUnsignedField(2, kind), encodeUnsignedField(4, value), ...(extra ? [encodeUnsignedField(6, 1n)] : []),
  ]));
}

const prefabPath = [4, 1, 8, 11, 1, 4, 35, 502];
const entityPath = [5, 1, 7, 11, 1, 4, 36, 1, 35, 502];
const graphPath = [10, 6, 2, 3, 3, 37, 1, 35, 502];

function audit(original: Uint8Array[], changed: Uint8Array[]) {
  return auditNativeDescriptorChanges(parseWireMessage(concatenateBytes(original)), parseWireMessage(concatenateBytes(changed)));
}

test('observed descriptor shapes reconstruct three affected roots exactly', () => {
  const paths = [prefabPath, entityPath, graphPath];
  const result = audit(paths.map(path => nestedDescriptor(path, 7n)), paths.map(path => nestedDescriptor(path, 16384n)));
  assert.equal(result.matchedValueChanges, 3);
  assert.deepEqual(result.roots.map(root => [root.rootField, root.matchedValueChanges, root.descriptorOnlyReconstruction]),
    [[4, 1, true], [5, 1, true], [10, 1, true]]);
  assert.equal(result.referenceClosureVerified, false);
});

test('unknown paths, wrong descriptor types and extra descriptor fields are not recognized', () => {
  for (const [path, kind, extra] of [
    [[4, 1, 35, 502], 28n, false], [prefabPath, 27n, false], [prefabPath, 28n, true],
  ] as const) {
    assert.equal(audit([nestedDescriptor(path, 7n, kind, extra)], [nestedDescriptor(path, 8n, kind, extra)]).matchedValueChanges, 0);
  }
});

test('mixed descriptor and other record changes do not establish exact root reconstruction', () => {
  function root(value: bigint, other: bigint): Uint8Array {
    const descriptor = parseWireMessage(nestedDescriptor(prefabPath, value))[0]!;
    return encodeBytesField(4, concatenateBytes([descriptor.value, encodeUnsignedField(77, other)]));
  }
  const result = audit([root(7n, 1n)], [root(8n, 2n)]);
  assert.equal(result.matchedValueChanges, 1);
  assert.equal(result.roots[0]!.descriptorOnlyReconstruction, false);
});

test('ambiguous repeated roots are never treated as verified native changes', () => {
  const root = nestedDescriptor(prefabPath, 7n);
  const changed = nestedDescriptor(prefabPath, 8n);
  assert.equal(audit([root, root], [changed, changed]).matchedValueChanges, 0);
});

test('a diagnostic cannot authorize export of two independently changed opaque project copies', () => {
  const base = syntheticGil({ otherRoots: [nestedDescriptor(prefabPath, 7n), encodeUnsignedField(100, 1n)] });
  const local = syntheticGil({ otherRoots: [nestedDescriptor(prefabPath, 8n), encodeUnsignedField(100, 1n)] });
  const incoming = syntheticGil({ otherRoots: [nestedDescriptor(prefabPath, 9n), encodeUnsignedField(100, 2n)] });
  const plan = planProjectMerge(base, local, incoming);
  assert.equal(plan.status, 'blocked');
  assert.equal(plan.nativeDescriptorAudit?.local.matchedValueChanges, 1);
  assert.equal(plan.nativeDescriptorAudit?.incoming.matchedValueChanges, 1);
  plan.blockers.length = 0;
  plan.status = 'ready';
  assert.throws(() => resolveProjectMerge(plan, {}), /unsupported/);
});
