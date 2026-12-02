const maximumByteLength = 64 * 1024 * 1024;

export function encodeBytes(bytes: Uint8Array): string {
  if (bytes.byteLength > maximumByteLength) throw new Error('GIL files must be 64 MiB or smaller.');
  const fragments: string[] = [];
  const chunkSize = 16_384;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    fragments.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(fragments.join(''));
}

export function decodeBytes(encoded: string): Uint8Array {
  if (encoded.length > Math.ceil(maximumByteLength / 3) * 4) {
    throw new Error('The saved revision exceeds the supported size.');
  }
  const decoded = atob(encoded);
  if (decoded.length > maximumByteLength) throw new Error('The saved revision exceeds the supported size.');
  return Uint8Array.from(decoded, character => character.charCodeAt(0));
}
