import { structuredGameplayFixture, rewriteFixturePath } from './structured-gameplay-fixtures.ts';
import type { StructuredGameplayFixtureOptions } from './structured-gameplay-fixtures.ts';
import { uiPropertyFixture } from './ui-property-fixtures.ts';
import type { UiFixtureNodeOptions } from './ui-property-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, parseWireMessage, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';

export interface ExpandedProjectFixtureOptions extends StructuredGameplayFixtureOptions {
  graphPosition?: [number, number];
  graphAnnotation?: string | null;
  uiNodes?: UiFixtureNodeOptions[];
}

export function expandedProjectFixture(options: ExpandedProjectFixtureOptions = {}): Uint8Array {
  const source = readContainer(structuredGameplayFixture(options));
  const position = options.graphPosition ?? [10, 20];
  const annotation = options.graphAnnotation === undefined ? 'Original note' : options.graphAnnotation;
  const graphPayload = rewriteFixturePath(source.payload, [10, 1, 1], fields => concatenateBytes(fields.map(field =>
    field.fieldNumber !== 3 ? field.encoded : replaceLengthDelimitedPayload(field, concatenateBytes([
      field.value, encodeFloat32Field(5, position[0]), encodeFloat32Field(6, position[1]),
      ...(annotation === null ? [] : [encodeBytesField(7, encodeBytesField(1, new TextEncoder().encode(annotation)))]),
    ])))));
  const interfaceRoot = parseWireMessage(readContainer(uiPropertyFixture({ uiNodes: options.uiNodes })).payload)
    .find(field => field.fieldNumber === 9)!;
  return writeContainer(source, concatenateBytes([graphPayload, interfaceRoot.encoded]));
}

export function expandedProjectInputs(local: ExpandedProjectFixtureOptions = {}, incoming: ExpandedProjectFixtureOptions = {}) {
  return {
    baseline: expandedProjectFixture(),
    localControl: expandedProjectFixture({ projectIdentity: 101n }),
    incomingControl: expandedProjectFixture({ projectIdentity: 102n }),
    localEdited: expandedProjectFixture({ ...local, projectIdentity: 101n }),
    incomingEdited: expandedProjectFixture({ ...incoming, projectIdentity: 102n }),
    confirmedUntouchedControls: true,
  };
}

export const expandedLocalOptions: ExpandedProjectFixtureOptions = {
  position: 8, firstSource: 'return 11\n', vector: [4, 5, 6], nodeVector: [8, 0, 2], graphPosition: [30, 40],
  uiNodes: [{ identity: 1001n, name: 'Panel', children: [1002n], platforms: { 0: { position: [70, 80] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n }],
};
export const expandedIncomingOptions: ExpandedProjectFixtureOptions = {
  secondSource: 'return 22\n', maximum: 101, integerList: [3, 2, 1], nodeIntegerList: [], graphAnnotation: 'Incoming note',
  uiNodes: [{ identity: 1001n, name: 'Panel', children: [1002n], platforms: { 0: { scale: [2, 2, 2] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n, platforms: { 1: { size: [400, 200] } } }],
};
export const expandedMergedOptions: ExpandedProjectFixtureOptions = {
  ...expandedLocalOptions, ...expandedIncomingOptions,
  uiNodes: [{ identity: 1001n, name: 'Panel', children: [1002n], platforms: { 0: { position: [70, 80], scale: [2, 2, 2] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n, platforms: { 1: { size: [400, 200] } } }],
};
