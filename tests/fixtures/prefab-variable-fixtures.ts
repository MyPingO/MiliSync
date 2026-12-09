import { gameplayFixture } from './gameplay-value-fixtures.ts';
import type { GameplayFixtureOptions } from './gameplay-value-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';
import type { WireField } from '../../src/core/vendor/binary/wire.ts';

type PrefabValues = Pick<GameplayFixtureOptions, 'maximum' | 'customBoolean' | 'customString'>;

export interface PrefabFixtureOptions extends GameplayFixtureOptions {
  placedCount?: number;
  groupCount?: number;
  changedGroup?: number;
  groupValues?: readonly PrefabValues[];
  partialInstance?: number;
  missingModel?: boolean;
  mismatchedModel?: boolean;
  ambiguousReference?: boolean;
  duplicateInstance?: boolean;
  duplicateAdditionalIdentity?: boolean;
  reverseInstances?: boolean;
  additionalCount?: number;
  extraVariables?: number;
  unknownMemberMetadata?: boolean;
}

function fieldByNumber(fields: readonly WireField[], number: number): WireField {
  const matches = fields.filter(field => field.fieldNumber === number);
  if (matches.length !== 1) throw new Error('Expected one fixture field.');
  return matches[0]!;
}

function textField(number: number, text: string): Uint8Array {
  return encodeBytesField(number, new TextEncoder().encode(text));
}

function extendCustomComponent(component: WireField, additionalVariables: number): Uint8Array {
  if (!additionalVariables) return component.encoded;
  const fields = parseWireMessage(component.value);
  const collection = fieldByNumber(fields, 11);
  const variables = parseWireMessage(collection.value);
  const template = variables[0]!;
  const variableFields = parseWireMessage(template.value);
  const added = Array.from({ length: additionalVariables }, (_, index) => replaceLengthDelimitedPayload(template,
    concatenateBytes(variableFields.map(field => field.fieldNumber === 2 ? textField(2, 'Additional value ' + index) : field.encoded))));
  return replaceLengthDelimitedPayload(component, concatenateBytes(fields.map(field => field === collection
    ? replaceLengthDelimitedPayload(field, concatenateBytes([...variables.map(variable => variable.encoded), ...added])) : field.encoded)));
}

export function prefabFixture(options: PrefabFixtureOptions = {}): Uint8Array {
  const container = readContainer(gameplayFixture(options));
  const roots = parseWireMessage(container.payload);
  const prefabs: Uint8Array[] = [], instances: Uint8Array[] = [], additional: Uint8Array[] = [];
  for (let groupIndex = 0; groupIndex < (options.groupCount ?? 1); groupIndex += 1) {
    const values = options.changedGroup === undefined || options.changedGroup === groupIndex
      ? options : { ...options, maximum: undefined, customBoolean: undefined, customString: undefined };
    const groupOptions = { ...values, ...options.groupValues?.[groupIndex] };
    const groupContainer = readContainer(gameplayFixture({ ...groupOptions, extraOwner: false }));
    const groupRoots = parseWireMessage(groupContainer.payload);
    const prefabIdentity = 1077936200n + BigInt(groupIndex * 10);
    const prefabRoot = fieldByNumber(groupRoots, 4);
    const prefabRecord = fieldByNumber(parseWireMessage(prefabRoot.value), 1);
    const prefabFields = parseWireMessage(prefabRecord.value);
    const model = fieldByNumber(prefabFields, 2);
    prefabs.push(replaceLengthDelimitedPayload(prefabRecord, concatenateBytes(prefabFields.map(field => {
      if (field.fieldNumber === 1) return encodeUnsignedField(1, prefabIdentity);
      if (field.fieldNumber === 8) return extendCustomComponent(field, options.extraVariables ?? 0);
      return field.encoded;
    }))));
    const instanceRoot = fieldByNumber(groupRoots, 5);
    const instanceRecord = fieldByNumber(parseWireMessage(instanceRoot.value), 1);
    const instanceFields = parseWireMessage(instanceRecord.value);
    const currentInstances: Uint8Array[] = [];
    for (let instanceIndex = 0; instanceIndex < (options.placedCount ?? 3); instanceIndex += 1) {
      const instanceIdentity = 1078000000n + BigInt(groupIndex * 1_000 + (options.duplicateInstance && instanceIndex === 1 ? 0 : instanceIndex));
      const selected = groupIndex === 0 && instanceIndex === (options.partialInstance ?? -1);
      const partialRoots = selected ? parseWireMessage(readContainer(gameplayFixture({ ...groupOptions, maximum: 100 })).payload) : undefined;
      const partialRecord = partialRoots ? fieldByNumber(parseWireMessage(fieldByNumber(partialRoots, 5).value), 1) : undefined;
      const partialComponent = partialRecord ? fieldByNumber(parseWireMessage(partialRecord.value), 7) : undefined;
      const fields = instanceFields.filter(field => field.fieldNumber !== 8).map(field => {
        if (field.fieldNumber === 1) return encodeUnsignedField(1, instanceIdentity);
        if (field.fieldNumber === 2) return encodeBytesField(2, concatenateBytes([
          encodeUnsignedField(1, prefabIdentity), ...(options.ambiguousReference && instanceIndex === 0 ? [encodeUnsignedField(2, 1n)] : []),
        ]));
        if (field.fieldNumber === 7) return extendCustomComponent(partialComponent ?? field, options.extraVariables ?? 0);
        return field.encoded;
      });
      if (!(options.missingModel && instanceIndex === 0)) fields.push(encodeUnsignedField(8,
        options.mismatchedModel && instanceIndex === 0 ? 20001220n : readUnsignedValue(model)));
      if (options.unknownMemberMetadata && instanceIndex === 0) fields.push(encodeUnsignedField(91, 3n));
      currentInstances.push(replaceLengthDelimitedPayload(instanceRecord, concatenateBytes(fields)));
    }
    instances.push(...(options.reverseInstances ? currentInstances.reverse() : currentInstances));
    const additionalRoot = fieldByNumber(groupRoots, 8);
    const additionalRecord = fieldByNumber(parseWireMessage(additionalRoot.value), 1);
    const additionalFields = parseWireMessage(additionalRecord.value);
    for (let additionalIndex = 0; additionalIndex < (options.additionalCount ?? (options.extraOwner ? 2 : 1)); additionalIndex += 1) {
      additional.push(replaceLengthDelimitedPayload(additionalRecord, concatenateBytes([
        ...additionalFields.filter(field => field.fieldNumber !== 8).map(field => {
          if (field.fieldNumber === 1) return encodeUnsignedField(1, options.duplicateAdditionalIdentity
            ? 1078000000n + BigInt(groupIndex * 1_000) : 1077946200n + BigInt(groupIndex * 10 + additionalIndex));
          if (field.fieldNumber === 2) return encodeBytesField(2, encodeUnsignedField(1, prefabIdentity));
          if (field.fieldNumber === 7) return extendCustomComponent(field, options.extraVariables ?? 0);
          return field.encoded;
        }), encodeUnsignedField(8, readUnsignedValue(model)),
      ])));
    }
  }
  return writeContainer(container, concatenateBytes(roots.map(root => {
    if (root.fieldNumber === 4) return replaceLengthDelimitedPayload(root, concatenateBytes(prefabs));
    if (root.fieldNumber === 5) return replaceLengthDelimitedPayload(root, concatenateBytes(instances));
    if (root.fieldNumber === 8) return replaceLengthDelimitedPayload(root, concatenateBytes(additional));
    return root.encoded;
  })));
}

export function prefabFixtureInputs(local: PrefabFixtureOptions = {}, incoming: PrefabFixtureOptions = {}, common: PrefabFixtureOptions = {}) {
  return {
    baseline: prefabFixture(common), localControl: prefabFixture({ ...common, projectIdentity: 101n }),
    localEdited: prefabFixture({ ...common, ...local, projectIdentity: 101n }),
    incomingControl: prefabFixture({ ...common, projectIdentity: 102n }),
    incomingEdited: prefabFixture({ ...common, ...incoming, projectIdentity: 102n }), confirmedUntouchedControls: true,
  };
}
