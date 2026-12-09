import { controlledSceneFixture, controlledSceneEntities, controlledSceneIdentities } from './controlled-scene-fixtures.ts';
import type { ControlledSceneFixtureOptions } from './controlled-scene-fixtures.ts';
import { nativeRewireFixture } from './native-graph-rewire-fixtures.ts';
import type { NativeRewireGraphOptions } from './native-graph-rewire-fixtures.ts';
import { uiContentFixture } from './ui-content-fixtures.ts';
import type { UiContentFixtureNodeOptions } from './ui-content-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, parseWireMessage } from '../../src/core/vendor/binary/wire.ts';

export interface CombinedStructureOptions extends ControlledSceneFixtureOptions {
  uiNodes?: UiContentFixtureNodeOptions[];
  firstGraph?: NativeRewireGraphOptions;
  secondGraph?: NativeRewireGraphOptions;
}

export const combinedSharedSource = 'local speed = 1\nlocal message = "Ready"\nreturn speed, message\n';
export const combinedLocalSource = 'local speed = 2\nlocal message = "Ready"\nreturn speed, message\n';
export const combinedIncomingSource = 'local speed = 1\nlocal message = "Combined"\nreturn speed, message\n';
export const combinedExpectedSource = 'local speed = 2\nlocal message = "Combined"\nreturn speed, message\n';

export function combinedStructureFixture(options: CombinedStructureOptions = {}): Uint8Array {
  const { uiNodes, firstGraph, secondGraph, ...sceneOptions } = options;
  const container = readContainer(controlledSceneFixture({ firstSource: combinedSharedSource, ...sceneOptions }));
  const interfaceRoot = parseWireMessage(readContainer(uiContentFixture({ uiNodes })).payload).find(field => field.fieldNumber === 9)!;
  const graphRoot = parseWireMessage(readContainer(nativeRewireFixture({
    firstGraph: { firstConnected: false, ...firstGraph }, secondGraph,
  })).payload).find(field => field.fieldNumber === 10)!;
  return writeContainer(container, concatenateBytes([
    ...parseWireMessage(container.payload).map(field => field.encoded), interfaceRoot.encoded, graphRoot.encoded,
  ]));
}

export const combinedLocalOptions: CombinedStructureOptions = {
  firstSource: combinedLocalSource,
  entities: [{ ...controlledSceneEntities[0], position: { x: 7 } },
    { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' }],
  firstGraph: { firstConnected: true, firstTarget: 2n },
  uiNodes: [
    { identity: 1001n, name: 'Panel', children: [1002n], text: '<b>Shared objective</b>', platforms: { 0: { size: [240, 80] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n },
  ],
};

export const combinedIncomingOptions: CombinedStructureOptions = {
  firstSource: combinedIncomingSource,
  entities: [{ ...controlledSceneEntities[0], rotation: { y: 45 } }, { ...controlledSceneEntities[1] },
    { identity: controlledSceneIdentities.remapped, name: 'Artificial incoming addition', position: { z: 10 } }],
  secondGraph: { firstConnected: false },
  uiNodes: [
    { identity: 1001n, name: 'Panel', children: [1002n], fontSize: 32 },
    { identity: 1002n, name: 'Panel', parent: 1001n, text: '共同目標' },
  ],
};

export const combinedMergedOptions: CombinedStructureOptions = {
  firstSource: combinedExpectedSource,
  entities: [{ ...controlledSceneEntities[0], position: { x: 7 }, rotation: { y: 45 } },
    { identity: controlledSceneIdentities.addition, name: 'Artificial local addition' },
    { identity: controlledSceneIdentities.remapped, name: 'Artificial incoming addition', position: { z: 10 } }],
  firstGraph: { firstConnected: true, firstTarget: 2n }, secondGraph: { firstConnected: false },
  uiNodes: [
    { identity: 1001n, name: 'Panel', children: [1002n], text: '<b>Shared objective</b>', fontSize: 32, platforms: { 0: { size: [240, 80] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n, text: '共同目標' },
  ],
};

export function combinedStructureInputs(local: CombinedStructureOptions = combinedLocalOptions,
  incoming: CombinedStructureOptions = combinedIncomingOptions) {
  const localMetadata = { projectIdentity: 0x40001001n, descriptorValue: 201n, title: 'Artificial local import' };
  const incomingMetadata = { projectIdentity: 0x40001002n, descriptorValue: 202n, title: 'Artificial incoming import' };
  return {
    baseline: combinedStructureFixture(),
    localControl: combinedStructureFixture(localMetadata), localEdited: combinedStructureFixture({ ...localMetadata, ...local }),
    incomingControl: combinedStructureFixture(incomingMetadata), incomingEdited: combinedStructureFixture({ ...incomingMetadata, ...incoming }),
    confirmedUntouchedControls: true,
  };
}
