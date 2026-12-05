import { syntheticGil } from './gil-fixtures.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField } from '../../src/core/vendor/binary/wire.ts';

interface ControlledFixtureOptions {
  projectIdentity?: bigint;
  descriptorValue?: bigint;
  position?: number;
  firstSource?: string;
  secondSource?: string;
  opaqueValue?: bigint;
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

function descriptorRoot(value: bigint): Uint8Array {
  return [4, 1, 8, 11, 1, 4, 35, 502].reduceRight((payload, field) => encodeBytesField(field, payload),
    concatenateBytes([encodeUnsignedField(2, 28n), encodeUnsignedField(4, value)]));
}

export function controlledFixture(options: ControlledFixtureOptions = {}): Uint8Array {
  return syntheticGil({
    entities: [{ name: 'Control fixture object', position: { x: options.position ?? 2 } }],
    otherRoots: [
      encodeUnsignedField(1, options.projectIdentity ?? 100n),
      descriptorRoot(options.descriptorValue ?? 200n),
      encodeUnsignedField(100, options.opaqueValue ?? 12n),
      encodeBytesField(50, concatenateBytes([
        scriptRecord(901n, 'FirstScript', options.firstSource ?? 'return 1\n'),
        scriptRecord(902n, 'SecondScript', options.secondSource ?? 'return 2\n'),
      ])),
    ],
  });
}

export function controlledFixtureInputs() {
  const local = { projectIdentity: 101n, descriptorValue: 201n };
  const incoming = { projectIdentity: 102n, descriptorValue: 202n };
  return {
    baseline: controlledFixture(),
    localControl: controlledFixture(local),
    localEdited: controlledFixture({ ...local, position: 8, firstSource: 'return 11\n' }),
    incomingControl: controlledFixture(incoming),
    incomingEdited: controlledFixture({ ...incoming, secondSource: 'return 22\n' }),
    confirmedUntouchedControls: true,
  };
}
