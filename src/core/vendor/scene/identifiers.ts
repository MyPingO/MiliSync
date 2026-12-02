import { encodeUnsignedVarint } from "../binary/wire.ts";
import { SceneFormatError } from "./types.ts";

export const firstNativeObjectIdentity = 0x40400001n;
export const lastNativeObjectIdentity = 0x407fffffn;

export function isNativeObjectIdentity(identity: bigint): boolean {
  return identity >= firstNativeObjectIdentity && identity <= lastNativeObjectIdentity;
}

function includesBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    if (haystack[start] !== needle[0]) continue;
    let matches = true;
    for (let offset = 1; offset < needle.length - 1; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;
    const lastOffset = start + needle.length - 1;
    const finalByte = needle[needle.length - 1]!;
    if (haystack[lastOffset] === finalByte) return true;
    if (haystack[lastOffset] !== (finalByte | 0x80)) continue;
    for (let paddingOffset = needle.length; paddingOffset < 10 && start + paddingOffset < haystack.length; paddingOffset += 1) {
      const byte = haystack[start + paddingOffset];
      if (byte === 0) return true;
      if (byte !== 0x80) break;
    }
  }
  return false;
}

export function containsNativeObjectIdentity(bytes: Uint8Array, entityId: string): boolean {
  return includesBytes(bytes, encodeUnsignedVarint(BigInt(entityId)));
}

function parseRequestedIdentity(value: string): bigint {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value)) {
    throw new SceneFormatError("newEntityId must be a canonical positive decimal string");
  }
  const identity = BigInt(value);
  if (!isNativeObjectIdentity(identity)) {
    throw new SceneFormatError("Native object IDs must be in 0x40400001..0x407fffff; namespace bases and other entity kinds are reserved");
  }
  return identity;
}

/** Raw-byte collisions are skipped conservatively, including IDs in opaque data. */
export function allocateNativeObjectIdentity(
  payload: Uint8Array,
  knownIdentities: ReadonlySet<string>,
  requestedIdentity?: string,
  additionalPayloads: readonly Uint8Array[] = [],
): string {
  const occupied = (identity: bigint): boolean => knownIdentities.has(identity.toString())
    || includesBytes(payload, encodeUnsignedVarint(identity))
    || additionalPayloads.some(additional => includesBytes(additional, encodeUnsignedVarint(identity)));
  if (requestedIdentity !== undefined) {
    const identity = parseRequestedIdentity(requestedIdentity);
    if (occupied(identity)) throw new SceneFormatError(`Entity ID ${identity} is already present or referenced in the destination`);
    return identity.toString();
  }
  let candidate = firstNativeObjectIdentity;
  for (const identityText of knownIdentities) {
    const identity = BigInt(identityText);
    if (isNativeObjectIdentity(identity) && identity >= candidate) candidate = identity + 1n;
  }
  while (candidate <= lastNativeObjectIdentity) {
    if (!occupied(candidate)) return candidate.toString();
    candidate += 1n;
  }
  throw new SceneFormatError("Native object ID namespace is exhausted above the current allocation high-water mark");
}
