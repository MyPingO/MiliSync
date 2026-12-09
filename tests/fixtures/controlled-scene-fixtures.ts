import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage } from '../../src/core/vendor/binary/wire.ts';
import { syntheticStandaloneSave } from './standalone-addition-fixtures.ts';
import type { SyntheticStandaloneEntity, SyntheticStandaloneSaveOptions } from './standalone-addition-fixtures.ts';

export const controlledSceneIdentities = Object.freeze({
  retained: 0x40401000n,
  removed: 0x40401001n,
  addition: 0x40401002n,
  remapped: 0x40401003n,
});

export const controlledSceneEntities: readonly SyntheticStandaloneEntity[] = [
  { identity: controlledSceneIdentities.retained, name: 'Artificial shared platform' },
  { identity: controlledSceneIdentities.removed, name: 'Artificial disputed object' },
];

export interface ControlledSceneFixtureOptions extends Omit<SyntheticStandaloneSaveOptions, 'otherRoots'> {
  projectIdentity?: bigint;
  descriptorValue?: bigint;
  title?: string;
  firstSource?: string;
  secondSource?: string;
  extraRoots?: Uint8Array[];
}

function scriptRecord(identity: bigint, name: string, source: string): Uint8Array {
  const encoder = new TextEncoder();
  return encodeBytesField(1, concatenateBytes([
    encodeUnsignedField(1, identity),
    encodeBytesField(2, encoder.encode(name)),
    encodeBytesField(3, encoder.encode(name + '.lua')),
    encodeBytesField(5, encoder.encode(source)),
  ]));
}

/** Artificial scene records, import descriptors and Lua; no native payload is embedded. */
export function controlledSceneFixture(options: ControlledSceneFixtureOptions = {}): Uint8Array {
  const { projectIdentity, descriptorValue, title, firstSource, secondSource, extraRoots, ...sceneOptions } = options;
  const source = syntheticStandaloneSave({
    entities: controlledSceneEntities.map(entity => ({ ...entity })),
    ...sceneOptions,
    otherRoots: [
      encodeUnsignedField(1, projectIdentity ?? 0x40001000n),
      encodeBytesField(50, concatenateBytes([
        scriptRecord(901n, 'ArtificialFirst', firstSource ?? 'return 1\n'),
        scriptRecord(902n, 'ArtificialSecond', secondSource ?? 'return 2\n'),
      ])),
      encodeBytesField(100, Uint8Array.of(0, 255, 128, 17)),
      ...(extraRoots ?? []),
    ],
  });
  const container = readContainer(source);
  const descriptor = [4, 1, 8, 11, 1, 4, 35, 502].reduceRight((payload, fieldNumber) => encodeBytesField(fieldNumber, payload),
    concatenateBytes([encodeUnsignedField(2, 28n), encodeUnsignedField(4, descriptorValue ?? 200n)]));
  const roots = parseWireMessage(container.payload).map(field => field.fieldNumber === 4 ? descriptor : field.fieldNumber === 2
    ? encodeBytesField(2, new TextEncoder().encode(title ?? 'Artificial shared scene')) : field.encoded);
  return writeContainer(container, concatenateBytes(roots));
}

export function controlledSceneFixtureInputs() {
  const local = { projectIdentity: 0x40001001n, descriptorValue: 201n, title: 'Artificial local import' };
  const incoming = { projectIdentity: 0x40001002n, descriptorValue: 202n, title: 'Artificial incoming import' };
  return {
    baseline: controlledSceneFixture(),
    localControl: controlledSceneFixture(local),
    localEdited: controlledSceneFixture({ ...local, metadata: { first: 8n, second: 9n }, entities: [
      { ...controlledSceneEntities[0], position: { x: 7 } },
      { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' },
    ] }),
    incomingControl: controlledSceneFixture(incoming),
    incomingEdited: controlledSceneFixture({ ...incoming, metadata: { first: 10n, second: 11n }, entities: [
      { ...controlledSceneEntities[0], rotation: { y: 45 } },
      { ...controlledSceneEntities[1], scale: { x: 2 } },
      { identity: controlledSceneIdentities.addition, name: 'Artificial incoming addition', position: { z: 10 } },
    ] }),
    confirmedUntouchedControls: true,
  };
}
