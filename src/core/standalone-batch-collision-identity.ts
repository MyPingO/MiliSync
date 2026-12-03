import { standaloneCollisionIdentityLimits } from './standalone-collision-identity.ts';
import type { IdentityScreenBudget, IdentityValueSpan } from './standalone-collision-identity.ts';

export const batchCollisionScreenLimits = Object.freeze({ identities: 256, replacements: 64 });

export interface BatchIdentityRequest {
  identity: string;
  spans: readonly IdentityValueSpan[];
}

export interface BatchIdentityReplacement {
  originalIdentity: string;
  replacementIdentity: string;
  spans: readonly IdentityValueSpan[];
}

interface IdentityPattern {
  identity: string;
  length: number;
  canonical: boolean;
}

interface PatternNode {
  edges: Map<number, number>;
  fallback: number;
  matches: IdentityPattern[];
}

function numericIdentity(identity: string): number {
  if (typeof identity !== 'string' || !/^[1-9][0-9]{0,9}$/.test(identity)) {
    throw new TypeError('A canonical positive decimal identity is required.');
  }
  const numeric = Number(identity);
  if (!Number.isSafeInteger(numeric) || numeric < 0x40400001 || numeric > 0x407fffff) {
    throw new RangeError('Identity is outside the verified placed-object range.');
  }
  return numeric;
}

function canonicalIdentityBytes(identity: string): Uint8Array {
  let remaining = numericIdentity(identity);
  const bytes: number[] = [];
  do {
    const part = remaining % 128;
    remaining = Math.floor(remaining / 128);
    bytes.push(part + (remaining ? 128 : 0));
  } while (remaining);
  return Uint8Array.from(bytes);
}

function newNode(): PatternNode {
  return { edges: new Map(), fallback: 0, matches: [] };
}

function validateRequests(bytes: Uint8Array, requests: readonly BatchIdentityRequest[]): Map<string, Set<number>> {
  if (!(bytes instanceof Uint8Array) || bytes.length > standaloneCollisionIdentityLimits.inputBytes) {
    throw new RangeError('Identity screening requires bounded file bytes.');
  }
  if (requests.length > batchCollisionScreenLimits.identities) throw new RangeError('Too many identities in one batch screen.');
  const approved = new Map<string, Set<number>>();
  const allSpans: IdentityValueSpan[] = [];
  for (const request of requests) {
    if (approved.has(request.identity)) throw new TypeError('Duplicate identity screening request.');
    const encoded = canonicalIdentityBytes(request.identity);
    if (request.spans.length !== 0 && request.spans.length !== 2) throw new TypeError('An identity requires zero or two approved value spans.');
    const starts = new Set<number>();
    for (const span of request.spans) {
      if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) || span.start < 0
        || span.end > bytes.length || span.end - span.start !== encoded.length
        || !encoded.every((value, offset) => bytes[span.start + offset] === value)) {
        throw new RangeError('An approved value span is invalid or does not contain its identity.');
      }
      starts.add(span.start);
      allSpans.push(span);
    }
    approved.set(request.identity, starts);
  }
  allSpans.sort((first, second) => first.start - second.start);
  for (let ordinal = 1; ordinal < allSpans.length; ordinal++) {
    if (allSpans[ordinal]!.start < allSpans[ordinal - 1]!.end) throw new RangeError('Approved identity spans overlap.');
  }
  return approved;
}

/** Build a bounded Aho-Corasick automaton for all screened encodings, including overlapping matches. */
function buildPatterns(requests: readonly BatchIdentityRequest[]) {
  const nodes = [newNode()];
  function insert(bytes: Uint8Array, identity: string, canonical: boolean): void {
    let state = 0;
    for (const value of bytes) {
      let next = nodes[state]!.edges.get(value);
      if (next === undefined) {
        next = nodes.length;
        nodes[state]!.edges.set(value, next);
        nodes.push(newNode());
      }
      state = next;
    }
    nodes[state]!.matches.push({ identity, canonical, length: bytes.length });
  }
  for (const { identity } of requests) {
    const canonical = canonicalIdentityBytes(identity);
    insert(canonical, identity, true);
    for (let length = canonical.length + 1; length <= 10; length++) {
      const padded = new Uint8Array(length);
      padded.set(canonical);
      padded[canonical.length - 1] = padded[canonical.length - 1]! | 128;
      padded.fill(128, canonical.length, length - 1);
      insert(padded, identity, false);
    }
    const fixed = new Uint8Array(4);
    new DataView(fixed.buffer).setUint32(0, numericIdentity(identity), true);
    insert(fixed, identity, false);
    insert(fixed.slice().reverse(), identity, false);
    insert(new TextEncoder().encode(identity), identity, false);
  }
  const transitions = new Uint32Array(nodes.length * 256);
  const queue: number[] = [];
  for (const [value, child] of nodes[0]!.edges) {
    transitions[value] = child;
    queue.push(child);
  }
  for (let ordinal = 0; ordinal < queue.length; ordinal++) {
    const state = queue[ordinal]!;
    const node = nodes[state]!;
    const fallbackOffset = node.fallback * 256;
    const stateOffset = state * 256;
    transitions.set(transitions.subarray(fallbackOffset, fallbackOffset + 256), stateOffset);
    for (const [value, child] of node.edges) {
      const fallback = transitions[fallbackOffset + value]!;
      nodes[child]!.fallback = fallback;
      nodes[child]!.matches.push(...nodes[fallback]!.matches);
      transitions[stateOffset + value] = child;
      queue.push(child);
    }
  }
  return { transitions, nodes };
}

/** Conservative byte matching only. One scan covers every request, not one scan per identity. */
export function screenIdentityBatch(bytes: Uint8Array, requests: readonly BatchIdentityRequest[], budget: IdentityScreenBudget): Set<string> {
  const approved = validateRequests(bytes, requests);
  if (!Number.isSafeInteger(budget.screenedBytes) || budget.screenedBytes < 0) throw new TypeError('Invalid identity screen budget.');
  if (!requests.length) return new Set();
  const next = budget.screenedBytes + bytes.length;
  if (next > standaloneCollisionIdentityLimits.screenedBytes) throw new RangeError('Batch identity screening exceeded its work limit.');
  budget.screenedBytes = next;
  const { transitions, nodes } = buildPatterns(requests);
  const unsafe = new Set<string>();
  let state = 0;
  for (let offset = 0; offset < bytes.length; offset++) {
    state = transitions[state * 256 + bytes[offset]!]!;
    for (const pattern of nodes[state]!.matches) {
      const start = offset + 1 - pattern.length;
      if (!pattern.canonical || !approved.get(pattern.identity)!.has(start)) unsafe.add(pattern.identity);
    }
  }
  return unsafe;
}

/** Change only disjoint, equal-width approved values; screen the complete original and rewritten buffer. */
export function rewriteIdentityBatch(bytes: Uint8Array, replacements: readonly BatchIdentityReplacement[], budget: IdentityScreenBudget): Uint8Array {
  if (!replacements.length || replacements.length > batchCollisionScreenLimits.replacements) throw new RangeError('Unsupported batch replacement count.');
  const before: BatchIdentityRequest[] = [];
  const after: BatchIdentityRequest[] = [];
  for (const replacement of replacements) {
    const original = canonicalIdentityBytes(replacement.originalIdentity);
    const next = canonicalIdentityBytes(replacement.replacementIdentity);
    if (replacement.spans.length !== 2 || original.length !== next.length) throw new TypeError('Two equal-width approved values are required for each replacement.');
    before.push({ identity: replacement.originalIdentity, spans: replacement.spans }, { identity: replacement.replacementIdentity, spans: [] });
    after.push({ identity: replacement.originalIdentity, spans: [] }, { identity: replacement.replacementIdentity, spans: replacement.spans });
  }
  if (screenIdentityBatch(bytes, before, budget).size) throw new Error('A batch identity occurs outside the approved fields.');
  const output = new Uint8Array(bytes);
  for (const replacement of replacements) {
    const encoded = canonicalIdentityBytes(replacement.replacementIdentity);
    for (const span of replacement.spans) output.set(encoded, span.start);
  }
  if (screenIdentityBatch(output, after, budget).size) throw new Error('Identity screening failed after batch rewriting.');
  return output;
}
