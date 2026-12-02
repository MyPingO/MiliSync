import { BinaryFormatError, concatenateBytes } from "./wire.ts";

export type ContainerKind = "gil" | "gia";

export interface MiliastraContainer {
  readonly kind: ContainerKind;
  readonly version: number;
  readonly header: Uint8Array;
  readonly payload: Uint8Array;
  readonly footer: Uint8Array;
}

const headerLength = 20;
const footerLength = 4;
const headerMarker = 0x0326;
const footerMarker = 0x0679;

function validateHeader(header: Uint8Array, footer: Uint8Array): ContainerKind {
  if (header.length !== headerLength || footer.length !== footerLength) {
    throw new BinaryFormatError("Container requires a 20-byte header and 4-byte footer");
  }
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const footerView = new DataView(footer.buffer, footer.byteOffset, footer.byteLength);
  if (headerView.getUint32(4, false) !== 1) {
    throw new BinaryFormatError("Unsupported container version; only version 1 is verified", 4);
  }
  if (headerView.getUint32(8, false) !== headerMarker) {
    throw new BinaryFormatError("Invalid container header marker", 8);
  }
  if (footerView.getUint32(0, false) !== footerMarker) {
    throw new BinaryFormatError("Invalid container footer marker");
  }
  const fileType = headerView.getUint32(12, false);
  if (fileType !== 2 && fileType !== 3) {
    throw new BinaryFormatError(`Unsupported container type ${fileType}`, 12);
  }
  return fileType === 2 ? "gil" : "gia";
}

/** Owns a copy so mutations of the caller's input cannot affect later exports. */
export function readContainer(bytes: Uint8Array): MiliastraContainer {
  if (bytes.length < headerLength + footerLength) {
    throw new BinaryFormatError("File is too short for a GIL/GIA container");
  }
  const ownedBytes = new Uint8Array(bytes);
  const header = ownedBytes.subarray(0, headerLength);
  const payload = ownedBytes.subarray(headerLength, -footerLength);
  const footer = ownedBytes.subarray(-footerLength);
  const kind = validateHeader(header, footer);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (view.getUint32(0, false) !== bytes.length - footerLength) {
    throw new BinaryFormatError("Container file length does not match header", 0);
  }
  if (view.getUint32(16, false) !== payload.length) {
    throw new BinaryFormatError("Container payload length does not match header", 16);
  }
  return { kind, version: view.getUint32(4, false), header, payload, footer };
}

/** Seed metadata stays intact; the two verified length fields track the new payload. */
export function writeContainer(
  container: MiliastraContainer,
  payload: Uint8Array = container.payload,
): Uint8Array {
  const kind = validateHeader(container.header, container.footer);
  if (kind !== container.kind || container.version !== 1) {
    throw new BinaryFormatError("Container metadata does not match its header");
  }
  if (payload.length > 0xffffffff - headerLength) {
    throw new RangeError("Payload is too large for the container length fields");
  }
  const header = new Uint8Array(container.header);
  const view = new DataView(header.buffer);
  view.setUint32(0, payload.length + headerLength, false);
  view.setUint32(16, payload.length, false);
  return concatenateBytes([header, payload, container.footer]);
}
