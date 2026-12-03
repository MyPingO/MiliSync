export interface IdentityValueSpan {
  start: number;
  end: number;
}

export interface IdentityScreenBudget {
  screenedBytes: number;
}

export const standaloneCollisionIdentityLimits = Object.freeze({
  inputBytes: 64 * 1024 * 1024,
  screenedBytes: 1024 * 1024 * 1024,
  allocationAttempts: 32,
});

function identityValue(identity: string): number {
  if (typeof identity !== 'string' || !/^[1-9][0-9]{0,9}$/.test(identity)) {
    throw new TypeError('A canonical positive decimal identity is required.');
  }
  const value = Number(identity);
  if (!Number.isSafeInteger(value) || value < 0x40400001 || value > 0x407fffff) {
    throw new RangeError('Identity is outside the verified placed-object range.');
  }
  return value;
}

function canonicalVarint(identity: number): Uint8Array {
  const bytes: number[] = [];
  let remaining = identity;
  do {
    const part = remaining % 128;
    remaining = Math.floor(remaining / 128);
    bytes.push(part + (remaining ? 128 : 0));
  } while (remaining);
  return Uint8Array.from(bytes);
}

function matchesAt(bytes: Uint8Array, pattern: Uint8Array, start: number): boolean {
  if (start < 0 || start + pattern.length > bytes.length) return false;
  return pattern.every((value, offset) => bytes[start + offset] === value);
}

function validatedSpans(bytes: Uint8Array, identity: Uint8Array, spans: readonly IdentityValueSpan[]): Set<number> {
  if (spans.length !== 0 && spans.length !== 2) throw new TypeError('An identity must have zero or two approved value spans.');
  const starts = new Set<number>();
  const ordered = [...spans].sort((first, second) => first.start - second.start);
  let end = 0;
  for (const span of ordered) {
    if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) || span.start < end
      || span.end - span.start !== identity.length || span.end > bytes.length || !matchesAt(bytes, identity, span.start)) {
      throw new RangeError('Approved identity spans are invalid, overlap or do not contain the canonical identity.');
    }
    starts.add(span.start);
    end = span.end;
  }
  return starts;
}

function chargeScreen(bytes: Uint8Array, budget: IdentityScreenBudget): void {
  if (!(bytes instanceof Uint8Array) || bytes.length > standaloneCollisionIdentityLimits.inputBytes) {
    throw new RangeError('Identity screening requires bounded file bytes.');
  }
  if (!Number.isSafeInteger(budget.screenedBytes) || budget.screenedBytes < 0) throw new TypeError('Invalid identity screen budget.');
  // Four complete searches: varint (including padding), both fixed-width byte orders and decimal text.
  const next = budget.screenedBytes + 4 * bytes.length;
  if (next > standaloneCollisionIdentityLimits.screenedBytes) throw new RangeError('Collision identity screening exceeded its work limit.');
  budget.screenedBytes = next;
}

/**
 * Conservative raw-byte guard, not dependency closure. Only exact canonical varint
 * occurrences in the approved value spans may be ignored; overlapping matches are checked.
 * Fixed-width forms (including the 32-bit portion of 64-bit values) and decimal text
 * are also refused. Other encodings and semantic references may remain unknown.
 */
export function hasUnapprovedIdentityOccurrence(bytes: Uint8Array, identity: string,
  spans: readonly IdentityValueSpan[], budget: IdentityScreenBudget): boolean {
  const numeric = identityValue(identity);
  const encoded = canonicalVarint(numeric);
  chargeScreen(bytes, budget);
  const approved = validatedSpans(bytes, encoded, spans);
  const fixedLittleEndian = new Uint8Array(4);
  new DataView(fixedLittleEndian.buffer).setUint32(0, numeric, true);
  const fixedBigEndian = fixedLittleEndian.slice().reverse();
  const decimal = new TextEncoder().encode(identity);
  const prefix = encoded.subarray(0, -1);
  for (let start = bytes.indexOf(encoded[0]!); start >= 0; start = bytes.indexOf(encoded[0]!, start + 1)) {
    if (start + encoded.length > bytes.length) break;
    if (!matchesAt(bytes, prefix, start)) continue;
    const last = encoded.at(-1)!;
    const lastOffset = start + encoded.length - 1;
    if (bytes[lastOffset] === last) {
      if (!approved.has(start)) return true;
    } else if (bytes[lastOffset] === (last | 128)) {
      for (let offset = encoded.length; offset < 10 && start + offset < bytes.length; offset++) {
        const next = bytes[start + offset];
        if (next === 0) return true;
        if (next !== 128) break;
      }
    }
  }
  for (const pattern of [fixedLittleEndian, fixedBigEndian, decimal]) {
    for (let start = bytes.indexOf(pattern[0]!); start >= 0; start = bytes.indexOf(pattern[0]!, start + 1)) {
      if (start + pattern.length > bytes.length) break;
      if (matchesAt(bytes, pattern, start)) return true;
    }
  }
  return false;
}

/** Internal byte operation; a caller must separately prove the two fields' schema and ownership. */
export function rewriteIsolatedIdentityValues(bytes: Uint8Array, originalIdentity: string, replacementIdentity: string,
  spans: readonly IdentityValueSpan[], budget: IdentityScreenBudget): Uint8Array {
  const original = canonicalVarint(identityValue(originalIdentity));
  const replacement = canonicalVarint(identityValue(replacementIdentity));
  if (spans.length !== 2 || originalIdentity === replacementIdentity || original.length !== replacement.length) {
    throw new TypeError('Exactly two equal-width identity replacements are required.');
  }
  if (hasUnapprovedIdentityOccurrence(bytes, originalIdentity, spans, budget)
    || hasUnapprovedIdentityOccurrence(bytes, replacementIdentity, [], budget)) {
    throw new Error('An original or replacement identity occurs outside the approved fields.');
  }
  const output = new Uint8Array(bytes);
  for (const span of spans) output.set(replacement, span.start);
  if (hasUnapprovedIdentityOccurrence(output, originalIdentity, [], budget)
    || hasUnapprovedIdentityOccurrence(output, replacementIdentity, spans, budget)) {
    throw new Error('Identity screening failed after rewriting the approved fields.');
  }
  return output;
}
