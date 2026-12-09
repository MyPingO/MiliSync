import { graphFixture } from './graph-structure-fixtures.ts';
import type { GraphFixtureOptions } from './graph-structure-fixtures.ts';
import type { UiPropertyKind, UiPropertyTuple } from '../../src/core/ui-property-edits.ts';
import { readContainer, writeContainer } from '../../src/core/vendor/binary/container.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, encodeUnsignedField, encodeUnsignedVarint, parseWireMessage, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';
import type { WireField } from '../../src/core/vendor/binary/wire.ts';

export interface UiFixtureNodeOptions {
  identity: bigint;
  name?: string;
  parent?: bigint;
  children?: bigint[];
  platforms?: Partial<Record<0 | 1 | 2 | 3, Partial<Record<UiPropertyKind, UiPropertyTuple>>>>;
  omitLayout?: boolean;
  opaqueValue?: bigint;
}
export interface UiPropertyFixtureOptions extends GraphFixtureOptions {
  uiNodes?: UiFixtureNodeOptions[];
  uiRoots?: bigint[];
  uiRootExtras?: Uint8Array[];
}
function message(number: number, fields: readonly Uint8Array[]): Uint8Array { return encodeBytesField(number, concatenateBytes(fields)); }
function text(number: number, value: string): Uint8Array { return encodeBytesField(number, new TextEncoder().encode(value)); }
const defaults: readonly { kind: UiPropertyKind; number: number; value: UiPropertyTuple }[] = [
  { kind: 'scale', number: 501, value: [1, 1, 1] },
  { kind: 'anchor-min', number: 502, value: [0, 0] },
  { kind: 'anchor-max', number: 503, value: [1, 1] },
  { kind: 'position', number: 504, value: [10, 20] },
  { kind: 'size', number: 505, value: [100, 60] },
  { kind: 'pivot', number: 506, value: [0.5, 0.5] },
];
function vector(number: number, kind: UiPropertyKind, values: UiPropertyTuple): Uint8Array {
  return message(number, values.flatMap((value, ordinal) => value === 0 ? [] : [encodeFloat32Field(kind === 'scale' ? ordinal + 1 : ordinal + 501, value)]));
}
export function uiFixtureNode(options: UiFixtureNodeOptions): Uint8Array {
  const platforms = ([0, 1, 2, 3] as const).map(platform => message(501, [
    ...(platform === 0 ? [] : [encodeUnsignedField(501, BigInt(platform))]),
    message(502, [
      ...defaults.map(property => vector(property.number, property.kind, options.platforms?.[platform]?.[property.kind] ?? property.value)),
      encodeUnsignedField(507, 1n), message(508, [encodeFloat32Field(3, 15)]),
    ]),
  ]));
  const layout = message(505, [
    message(11, [message(12, []), encodeUnsignedField(501, 2n)]),
    encodeUnsignedField(501, 1n), encodeUnsignedField(502, 12n),
    message(503, [
      message(13, [message(12, [...platforms, encodeUnsignedField(502, 9n), encodeUnsignedField(504, 1n)]), encodeUnsignedField(501, 2n)]),
      encodeUnsignedField(501, 4n), encodeUnsignedField(502, 12n), encodeUnsignedField(503, 1n),
      message(504, [encodeUnsignedField(2, 1n), encodeUnsignedField(3, 8n), encodeUnsignedField(4, options.identity)]),
    ]),
  ]);
  return message(502, [
    encodeUnsignedField(501, options.identity),
    message(502, [message(11, [encodeUnsignedField(501, 7n)]), encodeUnsignedField(501, 1n), encodeUnsignedField(502, 5n)]),
    ...(options.children?.length ? [encodeBytesField(503, concatenateBytes(options.children.map(encodeUnsignedVarint)))] : []),
    ...(options.parent ? [encodeUnsignedField(504, options.parent)] : []),
    message(505, [message(12, options.name === '' ? [] : [text(501, options.name ?? 'Panel')]), encodeUnsignedField(501, 2n), encodeUnsignedField(502, 15n)]),
    ...(options.omitLayout ? [] : [layout]),
    message(505, [message(73, []), encodeUnsignedField(501, 63n), encodeUnsignedField(502, 83n),
      message(503, [message(74, [message(502, [message(1, [encodeUnsignedField(1, 901n)])])])])]),
    message(505, [encodeBytesField(99, Uint8Array.of(0xff, 0x00)), encodeUnsignedField(501, 99n), encodeUnsignedField(502, 199n), encodeUnsignedField(800, options.opaqueValue ?? 7n)]),
  ]);
}
export function uiPropertyFixture(options: UiPropertyFixtureOptions = {}): Uint8Array {
  const nodes = options.uiNodes ?? [
    { identity: 1001n, name: 'Panel', children: [1002n] },
    { identity: 1002n, name: 'Panel', parent: 1001n },
  ];
  const roots = options.uiRoots ?? nodes.filter(node => !node.parent).map(node => node.identity);
  const root = message(9, [encodeBytesField(501, concatenateBytes(roots.map(encodeUnsignedVarint))),
    ...nodes.map(uiFixtureNode), encodeUnsignedField(503, 7n), ...(options.uiRootExtras ?? []),
  ]);
  const container = readContainer(graphFixture(options));
  return writeContainer(container, concatenateBytes([...parseWireMessage(container.payload).map(field => field.encoded), root]));
}
export function rewriteUiFixture(bytes: Uint8Array, path: readonly number[], transform: (field: WireField) => Uint8Array): Uint8Array {
  const container = readContainer(bytes);
  function rewrite(field: WireField, remaining: readonly number[]): Uint8Array {
    if (remaining.length === 0) return transform(field);
    return replaceLengthDelimitedPayload(field, concatenateBytes(parseWireMessage(field.value).map((child, ordinal) =>
      ordinal === remaining[0] ? rewrite(child, remaining.slice(1)) : child.encoded)));
  }
  return writeContainer(container, concatenateBytes(parseWireMessage(container.payload).map(field => field.fieldNumber === 9 ? rewrite(field, path) : field.encoded)));
}
