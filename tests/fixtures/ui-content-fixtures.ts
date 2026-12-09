import { uiPropertyFixture } from './ui-property-fixtures.ts';
import type { UiFixtureNodeOptions, UiPropertyFixtureOptions } from './ui-property-fixtures.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeUnsignedField, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';

export interface UiContentFixtureNodeOptions extends UiFixtureNodeOptions {
  text?: string;
  fontSize?: number;
  omitTextContent?: boolean;
  explicitEmptyText?: boolean;
}
export interface UiContentFixtureOptions extends Omit<UiPropertyFixtureOptions, 'uiNodes'> {
  uiNodes?: UiContentFixtureNodeOptions[];
}
function message(number: number, fields: readonly Uint8Array[]): Uint8Array { return encodeBytesField(number, concatenateBytes(fields)); }
function textbox(options: UiContentFixtureNodeOptions): Uint8Array {
  const text = options.text ?? 'Ready';
  return message(505, [
    message(19, []), encodeUnsignedField(501, 9n), encodeUnsignedField(502, 25n),
    message(503, [
      message(19, [
        encodeUnsignedField(501, 1n), encodeUnsignedField(502, BigInt(options.fontSize ?? 20)), encodeUnsignedField(503, 1n),
        message(505, text === '' && !options.explicitEmptyText ? [] : [encodeBytesField(501, new TextEncoder().encode(text))]),
        encodeUnsignedField(506, 2n), encodeUnsignedField(510, 1n), encodeUnsignedField(515, 1n),
      ]),
      encodeUnsignedField(501, 10n), encodeUnsignedField(502, 25n), encodeUnsignedField(503, 1n),
      message(504, [encodeUnsignedField(2, 1n), encodeUnsignedField(3, 8n), encodeUnsignedField(4, options.identity)]),
    ]),
  ]);
}
export function uiContentFixture(options: UiContentFixtureOptions = {}): Uint8Array {
  const nodes = options.uiNodes ?? [
    { identity: 1001n, name: 'Panel', children: [1002n] },
    { identity: 1002n, name: 'Panel', parent: 1001n },
  ];
  const indexed = new Map(nodes.map(node => [String(node.identity), node]));
  const container = readContainer(uiPropertyFixture({ ...options, uiNodes: nodes }));
  const roots = parseWireMessage(container.payload).map(root => {
    if (root.fieldNumber !== 9) return root.encoded;
    const section = parseWireMessage(root.value).map(node => {
      if (node.fieldNumber !== 502) return node.encoded;
      const fields = parseWireMessage(node.value);
      const identity = fields.find(field => field.fieldNumber === 501)!;
      const settings = indexed.get(String(readUnsignedValue(identity)))!;
      return settings.omitTextContent ? node.encoded : replaceLengthDelimitedPayload(node, concatenateBytes([
        ...fields.map(field => field.encoded), textbox(settings),
      ]));
    });
    return replaceLengthDelimitedPayload(root, concatenateBytes(section));
  });
  return writeContainer(container, concatenateBytes(roots));
}
