import { graphFixture, rewriteGraphFixture } from './graph-structure-fixtures.ts';
import type { GraphFixtureOptions } from './graph-structure-fixtures.ts';
import { concatenateBytes, encodeBytesField, encodeFloat32Field, parseWireMessage, readUnsignedValue, replaceLengthDelimitedPayload } from '../../src/core/vendor/binary/wire.ts';
import type { WireField } from '../../src/core/vendor/binary/wire.ts';

export interface NodePresentationFixtureOptions {
  graphOrdinal?: number;
  nodeIdentity: number;
  horizontal?: number | null;
  vertical?: number | null;
  annotation?: string | null;
  annotationHorizontal?: number;
  annotationVertical?: number;
}
export interface GraphPresentationFixtureOptions extends GraphFixtureOptions { nodePresentations?: NodePresentationFixtureOptions[] }

export function rewritePresentationFixtureNode(bytes: Uint8Array, graphOrdinal: number, nodeIdentity: number,
  transform: (fields: readonly WireField[]) => readonly Uint8Array[]): Uint8Array {
  return rewriteGraphFixture(bytes, graphOrdinal, fields => fields.map(field => {
    if (field.fieldNumber !== 3) return field.encoded;
    const parts = parseWireMessage(field.value), identity = parts.find(part => part.fieldNumber === 1);
    return identity?.wireType === 0 && readUnsignedValue(identity) === BigInt(nodeIdentity)
      ? replaceLengthDelimitedPayload(field, concatenateBytes(transform(parts))) : field.encoded;
  }));
}

export function graphPresentationFixture(options: GraphPresentationFixtureOptions = {}): Uint8Array {
  let bytes = graphFixture(options);
  for (const presentation of options.nodePresentations ?? []) {
    bytes = rewritePresentationFixtureNode(bytes, presentation.graphOrdinal ?? 0, presentation.nodeIdentity, fields => {
      const replacements = new Map<number, Uint8Array | null>();
      if (presentation.horizontal !== undefined) replacements.set(5, presentation.horizontal === null ? null : encodeFloat32Field(5, presentation.horizontal));
      if (presentation.vertical !== undefined) replacements.set(6, presentation.vertical === null ? null : encodeFloat32Field(6, presentation.vertical));
      if (presentation.annotation !== undefined) replacements.set(7, presentation.annotation === null ? null : encodeBytesField(7, concatenateBytes([
        encodeBytesField(1, new TextEncoder().encode(presentation.annotation)),
        ...(presentation.annotationHorizontal === undefined ? [] : [encodeFloat32Field(2, presentation.annotationHorizontal)]),
        ...(presentation.annotationVertical === undefined ? [] : [encodeFloat32Field(3, presentation.annotationVertical)]),
      ])));
      const ordered = fields.filter(field => !replacements.has(field.fieldNumber)).map(field => ({ number: field.fieldNumber, encoded: field.encoded }));
      for (const [number, encoded] of replacements) if (encoded) ordered.push({ number, encoded });
      return ordered.sort((first, second) => first.number - second.number).map(field => field.encoded);
    });
  }
  return bytes;
}
