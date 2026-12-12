import { readContainer } from './vendor/binary/container.ts';
import { bytesEqual, parseWireMessage, readUnsignedValue } from './vendor/binary/wire.ts';
import type { WireField } from './vendor/binary/wire.ts';
import { auditNativeDescriptorChanges } from './native-descriptor-audit.ts';
import { controlSearchLimits } from './control-discovery.ts';
import type { ControlCandidateMatch } from './control-discovery.ts';

const metadataRoots = new Set([1, 2, 40, 46]);
const descriptorRoots = new Set([4, 5, 10]);
const decoder = new TextDecoder('utf-8', { fatal: true });

interface ProjectSnapshot {
  byteLength: number;
  roots: readonly WireField[];
  identity: WireField | undefined;
  title: WireField | undefined;
}

function snapshot(bytes: Uint8Array): ProjectSnapshot {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > controlSearchLimits.individualBytes) {
    throw new Error('Control discovery requires a GIL of at most 64 MiB.');
  }
  const container = readContainer(bytes);
  if (container.kind !== 'gil') throw new Error('Control discovery requires GIL project exports.');
  const roots = parseWireMessage(container.payload);
  if (new Set(roots.map(field => field.fieldNumber)).size !== roots.length) {
    throw new Error('The saved project root layout is ambiguous. Choose its controls manually.');
  }
  return { byteLength: bytes.byteLength, roots, identity: roots.find(field => field.fieldNumber === 1),
    title: roots.find(field => field.fieldNumber === 2) };
}

function validMetadata(field: WireField): boolean {
  if (field.fieldNumber === 1 || field.fieldNumber === 40) {
    return field.wireType === 0 && readUnsignedValue(field) > 0n;
  }
  if (field.fieldNumber === 2) {
    if (field.wireType !== 2) return false;
    decoder.decode(field.value);
    return true;
  }
  if (field.wireType !== 2) return false;
  const pairs = parseWireMessage(field.value);
  return pairs.length > 0 && pairs.length <= 4096 && pairs.every(pair => {
    if (pair.fieldNumber !== 1 || pair.wireType !== 2) return false;
    const fields = parseWireMessage(pair.value);
    return fields.length === 2 && fields[0]!.fieldNumber === 1 && fields[0]!.wireType === 0
      && fields[1]!.fieldNumber === 2 && fields[1]!.wireType === 0;
  });
}

function sameProject(candidate: ProjectSnapshot, edited: ProjectSnapshot): boolean {
  if (!candidate.identity || !edited.identity || !validMetadata(candidate.identity) || !validMetadata(edited.identity)
    || !bytesEqual(candidate.identity.encoded, edited.identity.encoded)) return false;
  if (!candidate.title || !edited.title) return !candidate.title && !edited.title;
  return validMetadata(candidate.title) && validMetadata(edited.title) && bytesEqual(candidate.title.encoded, edited.title.encoded);
}

/** Suggestions deliberately cover a subset of the merge projection: exact metadata and descriptor-only import drift. */
function compatibleImport(baseline: ProjectSnapshot, candidate: ProjectSnapshot): boolean {
  if (baseline.roots.length !== candidate.roots.length || !baseline.roots.every((field, ordinal) =>
    field.fieldNumber === candidate.roots[ordinal]!.fieldNumber && field.wireType === candidate.roots[ordinal]!.wireType)) return false;
  const changed = baseline.roots.flatMap((field, ordinal) => bytesEqual(field.encoded, candidate.roots[ordinal]!.encoded)
    ? [] : [{ original: field, candidate: candidate.roots[ordinal]! }]);
  for (const pair of changed) {
    if (metadataRoots.has(pair.original.fieldNumber)) {
      if (!validMetadata(pair.original) || !validMetadata(pair.candidate)) return false;
    } else if (!descriptorRoots.has(pair.original.fieldNumber)) return false;
  }
  const descriptors = changed.filter(pair => descriptorRoots.has(pair.original.fieldNumber));
  if (descriptors.length === 0) return true;
  const audit = auditNativeDescriptorChanges(baseline.roots, candidate.roots);
  return descriptors.every(pair => audit.roots.some(root => root.rootField === pair.original.fieldNumber
    && root.descriptorOnlyReconstruction));
}

/** Prepare a read-only check. Matching metadata and import drift never prove a snapshot's actual editing history. */
export function createNativeControlInspector(baselineBytes: Uint8Array, localBytes: Uint8Array, incomingBytes: Uint8Array):
  (candidateBytes: Uint8Array) => ControlCandidateMatch {
  const baseline = snapshot(baselineBytes), local = snapshot(localBytes), incoming = snapshot(incomingBytes);
  return candidateBytes => {
    const candidate = snapshot(candidateBytes);
    try {
      const fits = (edited: ProjectSnapshot) => baseline.byteLength + candidate.byteLength + edited.byteLength <= controlSearchLimits.individualBytes;
      const localMatch = fits(local) && sameProject(candidate, local);
      const incomingMatch = fits(incoming) && sameProject(candidate, incoming);
      if ((!localMatch && !incomingMatch) || !compatibleImport(baseline, candidate)) return { local: false, incoming: false };
      return { local: localMatch, incoming: incomingMatch };
    } catch {
      return { local: false, incoming: false };
    }
  };
}
