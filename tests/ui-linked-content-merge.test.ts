import assert from 'node:assert/strict';
import test from 'node:test';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { inspectLinkedUiControlGroups } from '../src/core/ui-linked-control-groups.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import { uiContentFixture } from './fixtures/ui-content-fixtures.ts';

interface LinkedFixtureOptions {
  projectIdentity?: bigint;
  text?: string;
  fontSize?: number;
  instanceText?: string;
}
function message(number: number, fields: readonly Uint8Array[]): Uint8Array {
  return encodeBytesField(number, concatenateBytes(fields));
}
function info(number: number, selector: bigint, type: bigint, payload: Uint8Array): Uint8Array {
  return message(502, [message(number, [payload]), encodeUnsignedField(501, selector), encodeUnsignedField(502, type)]);
}
function linkedFixture(options: LinkedFixtureOptions = {}): Uint8Array {
  const { text = 'Ready', fontSize = 20, instanceText = text } = options;
  const nodes = [
    { identity: 1001n, children: [1002n], omitTextContent: true },
    { identity: 1002n, parent: 1001n, text, fontSize },
    { identity: 2001n, parent: 4001n, children: [2002n], omitTextContent: true },
    { identity: 2002n, parent: 2001n, text: instanceText, fontSize },
    { identity: 3001n, parent: 4001n, children: [3002n], omitTextContent: true },
    { identity: 3002n, parent: 3001n, text, fontSize },
    { identity: 4001n, children: [2001n, 3001n], omitTextContent: true },
  ];
  const container = readContainer(uiContentFixture({ projectIdentity: options.projectIdentity, uiNodes: nodes }));
  const roots = parseWireMessage(container.payload).map(root => {
    if (root.fieldNumber !== 9) return root.encoded;
    const records = parseWireMessage(root.value).map(record => {
      if (record.fieldNumber !== 502) return record.encoded;
      const fields = parseWireMessage(record.value);
      const identity = readUnsignedValue(fields.find(field => field.fieldNumber === 501)!);
      const index = identity === 4001n ? 30n : identity % 1000n === 1n ? 10n : 11n;
      const metadata = [
        info(11, 1n, 5n, encodeUnsignedField(501, identity)),
        info(12, 2n, 6n, encodeUnsignedField(501, index)),
      ];
      if (identity === 1001n) metadata.push(info(14, 4n, 4n, encodeBytesField(501,
        concatenateBytes([encodeUnsignedVarint(2001n), encodeUnsignedVarint(3001n)]))));
      if (identity === 2001n || identity === 3001n) metadata.push(info(13, 3n, 3n, encodeUnsignedField(501, 1001n)));
      return replaceLengthDelimitedPayload(record, concatenateBytes([fields[0]!.encoded, ...metadata,
        ...fields.slice(1).filter(field => field.fieldNumber !== 502).map(field => field.encoded)]));
    });
    return replaceLengthDelimitedPayload(root, concatenateBytes(records));
  });
  return writeContainer(container, concatenateBytes(roots));
}
function inputs(local: LinkedFixtureOptions, incoming: LinkedFixtureOptions, base: LinkedFixtureOptions = {}) {
  return {
    baseline: linkedFixture(base), localControl: linkedFixture({ ...base, projectIdentity: 101n }),
    incomingControl: linkedFixture({ ...base, projectIdentity: 102n }),
    localEdited: linkedFixture({ ...base, ...local, projectIdentity: 101n }),
    incomingEdited: linkedFixture({ ...base, ...incoming, projectIdentity: 102n }),
    confirmedUntouchedControls: true,
  };
}
test('independent imports review competing linked text as one exact source choice across every instance', () => {
  const sourceInputs = inputs({ text: 'Local' }, { text: 'Incoming', fontSize: 32 });
  const inventory = inspectLinkedUiControlGroups(sourceInputs.baseline);
  assert.equal(inventory.groups.length, 2);
  assert.deepEqual(inventory.groups[1]!.memberIdentities, ['1002', '2002', '3002']);
  const plan = planControlledProjectMerge(sourceInputs);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.uiContentEdits?.length, 2);
  const conflict = plan.uiContentEdits!.find(review => review.kind === 'text')!;
  assert.equal(conflict.source, 'conflict');
  assert.equal(conflict.linkedControlCount, 3);
  assert.equal(plan.uiContentEdits!.find(review => review.kind === 'font-size')?.linkedControlCount, 3);
  assert.throws(() => resolveControlledProjectMerge(plan, {}), /UI content conflict/);
  const hiddenMember = 'ui-content:' + JSON.stringify(['ui-content', '2002', 'text']);
  assert.throws(() => resolveControlledProjectMerge(plan, { [conflict.id]: 'local', [hiddenMember]: 'incoming' }), /Unknown UI content/);
  for (const source of ['base', 'local', 'incoming'] as const) {
    assert.deepEqual(resolveControlledProjectMerge(plan, { [conflict.id]: source }),
      linkedFixture({ text: { base: 'Ready', local: 'Local', incoming: 'Incoming' }[source], fontSize: 32 }));
  }
  const reversed = planControlledProjectMerge({ ...sourceInputs, localControl: sourceInputs.incomingControl,
    localEdited: sourceInputs.incomingEdited, incomingControl: sourceInputs.localControl, incomingEdited: sourceInputs.localEdited });
  assert.deepEqual(resolveControlledProjectMerge(reversed, { [conflict.id]: 'incoming' }), linkedFixture({ text: 'Local', fontSize: 32 }));
});
test('linked text and font merge independently in either contributor order and identical edits deduplicate', () => {
  for (const [local, incoming] of [[{ text: 'Local' }, { fontSize: 25 }], [{ fontSize: 25 }, { text: 'Local' }]]) {
    const plan = planControlledProjectMerge(inputs(local!, incoming!));
    assert.equal(plan.status, 'ready');
    assert.equal(plan.uiContentEdits?.length, 2);
    assert.deepEqual(resolveControlledProjectMerge(plan, {}), linkedFixture({ text: 'Local', fontSize: 25 }));
  }
  const plan = planControlledProjectMerge(inputs({ text: 'Same' }, { text: 'Same' }));
  assert.equal(plan.uiContentEdits?.length, 1);
  assert.equal(plan.uiContentEdits?.[0]?.source, 'both');
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), linkedFixture({ text: 'Same' }));
});
test('partial and divergent linked edits refuse without inventing instance overrides', () => {
  assert.throws(() => planControlledProjectMerge(inputs({ text: 'New', instanceText: 'Ready' }, {})), /Incomplete linked UI content/);
  assert.throws(() => planControlledProjectMerge(inputs({ text: 'New', instanceText: 'Other' }, {})), /Divergent linked UI content/);
  assert.throws(() => planControlledProjectMerge(inputs({ text: 'New', instanceText: 'New' }, {}, { instanceText: 'Override' })), /Divergent linked UI content/);
});
