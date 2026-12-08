import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectGameplayValues } from '../src/core/gameplay-values.ts';
import { readContainer, writeContainer } from '../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, replaceLengthDelimitedPayload } from '../src/core/vendor/binary/wire.ts';
import type { WireField } from '../src/core/vendor/binary/wire.ts';
import { gameplayFixture } from './fixtures/gameplay-value-fixtures.ts';

function onlyField(fields: readonly WireField[], number: number): WireField {
  const matches = fields.filter(field => field.fieldNumber === number);
  assert.equal(matches.length, 1);
  return matches[0]!;
}

function rewritePath(bytes: Uint8Array, path: readonly number[], edit: (fields: readonly WireField[]) => Uint8Array): Uint8Array {
  const fields = parseWireMessage(bytes);
  if (!path.length) return edit(fields);
  const selected = onlyField(fields, path[0]!);
  return concatenateBytes(fields.map(field => field === selected
    ? replaceLengthDelimitedPayload(field, rewritePath(field.value, path.slice(1), edit)) : field.encoded));
}

function textField(number: number, value: string): Uint8Array {
  return encodeBytesField(number, new TextEncoder().encode(value));
}

test('large gameplay inventories retain late malformed duplicate names and implicit zero input ambiguity', () => {
  const container = readContainer(gameplayFixture());
  const count = 5_000;
  const changedPayload = rewritePath(container.payload, [10, 1, 1], graphFields => {
    const variableTemplate = graphFields.find(field => field.fieldNumber === 6)!;
    const variableFields = parseWireMessage(variableTemplate.value);
    const variables = Array.from({ length: count }, (_, index) => replaceLengthDelimitedPayload(variableTemplate,
      concatenateBytes(variableFields.map(field => field.fieldNumber === 2 ? textField(2, `Variable ${index}`) : field.encoded))));
    variables.push(encodeBytesField(6, textField(2, 'Variable 0')), encodeBytesField(6, textField(2, `Variable ${count - 1}`)));

    const nodeTemplate = onlyField(graphFields, 3);
    const nodeFields = parseWireMessage(nodeTemplate.value);
    const pinTemplate = nodeFields.find(field => field.fieldNumber === 4)!;
    const pinFields = parseWireMessage(pinTemplate.value);
    const pins = Array.from({ length: count }, (_, index) => {
      const port = concatenateBytes([encodeUnsignedField(1, 3n), encodeUnsignedField(2, BigInt(index))]);
      return replaceLengthDelimitedPayload(pinTemplate, concatenateBytes(pinFields.map(field => field.fieldNumber === 1 || field.fieldNumber === 2
        ? replaceLengthDelimitedPayload(field, port) : field.encoded)));
    });
    const implicitZero = replaceLengthDelimitedPayload(pinTemplate, concatenateBytes(pinFields.map(field => field.fieldNumber === 1 || field.fieldNumber === 2
      ? replaceLengthDelimitedPayload(field, encodeUnsignedField(1, 3n)) : field.encoded)));
    const malformedLast = encodeBytesField(4, concatenateBytes([
      encodeBytesField(1, concatenateBytes([encodeUnsignedField(1, 3n), encodeUnsignedField(2, BigInt(count - 1))])),
      encodeUnsignedField(99, 1n),
    ]));
    pins.push(implicitZero, malformedLast);
    const node = replaceLengthDelimitedPayload(nodeTemplate,
      concatenateBytes([...nodeFields.filter(field => field.fieldNumber !== 4).map(field => field.encoded), ...pins]));
    return concatenateBytes([...graphFields.filter(field => field.fieldNumber !== 6 && field.fieldNumber !== 3).map(field => field.encoded), node, ...variables]);
  });
  const input = writeContainer(container, changedPayload), original = input.slice();
  const inventory = inspectGameplayValues(input, { graph: true, custom: false });
  const variables = inventory.filter(site => site.kind === 'graph-variable');
  const inputs = inventory.filter(site => site.kind === 'node-input');
  assert.equal(variables.length, count - 2);
  assert.deepEqual(variables.map(site => site.name), Array.from({ length: count - 2 }, (_, index) => `Variable ${index + 1}`));
  assert.ok(variables.every(site => site.value === 5));
  assert.equal(inputs.length, count - 2);
  assert.deepEqual(inputs.map(site => JSON.parse(site.identity)[3]), Array.from({ length: count - 2 }, (_, index) => String(index + 1)));
  assert.ok(inputs.every(site => site.value === 50));
  assert.deepEqual(input, original);
});

test('linked custom groups preserve name ambiguity across all three copies and reject an extra owner', () => {
  const original = gameplayFixture();
  const custom = inspectGameplayValues(original, { graph: false, custom: true });
  assert.deepEqual(custom.map(site => site.name), ['Maximum', 'Captured', 'Label']);
  assert.ok(custom.every(site => site.members.length === 3));
  const container = readContainer(original);
  const mutated = parseWireMessage(container.payload).map(root => {
    if (![4, 5, 8].includes(root.fieldNumber)) return root.encoded;
    return replaceLengthDelimitedPayload(root, concatenateBytes(parseWireMessage(root.value).map(record => {
      if (record.fieldNumber !== 1) return record.encoded;
      const collectionNumber = root.fieldNumber === 4 ? 8 : 7;
      return replaceLengthDelimitedPayload(record, rewritePath(record.value, [collectionNumber, 11], fields =>
        concatenateBytes([...fields.map(field => field.encoded), encodeBytesField(1, textField(2, 'Maximum'))])));
    })));
  });
  const duplicated = writeContainer(container, concatenateBytes(mutated)), unchanged = duplicated.slice();
  const inventory = inspectGameplayValues(duplicated, { graph: false, custom: true });
  assert.deepEqual(inventory.map(site => site.name), ['Captured', 'Label']);
  assert.ok(inventory.every(site => site.members.length === 3));
  assert.deepEqual(duplicated, unchanged);
  assert.deepEqual(inspectGameplayValues(gameplayFixture({ extraOwner: true }), { graph: false, custom: true }), []);
});
