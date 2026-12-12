export interface ControlSearchRevision {
  revisionId: string;
  contentHash: string;
  byteLength: number;
}

export interface ControlCandidateMatch {
  local: boolean;
  incoming: boolean;
}

export interface ControlSearchSelection {
  baseline: string;
  local: string;
  incoming: string;
}

export interface ControlSearchResult {
  status: 'complete' | 'limited';
  local: string[];
  incoming: string[];
  checked: number;
}

export const controlSearchLimits = Object.freeze({
  individualBytes: 64 * 1024 * 1024,
  candidateCount: 32,
  candidateBytes: 512 * 1024 * 1024,
});

/** Search immutable history without treating a filename, timestamp or project title as proof of ancestry. */
export async function findSavedControlSnapshots(
  revisions: readonly ControlSearchRevision[], selection: ControlSearchSelection,
  readRevision: (revisionId: string) => Promise<Uint8Array>,
  checkCandidate: (bytes: Uint8Array) => Promise<ControlCandidateMatch>,
): Promise<ControlSearchResult> {
  const indexed = new Map<string, ControlSearchRevision>();
  for (const revision of revisions) {
    if (!revision.revisionId || indexed.has(revision.revisionId)
      || !/^[a-f0-9]{64}$/.test(revision.contentHash)
      || !Number.isSafeInteger(revision.byteLength) || revision.byteLength < 24) {
      throw new Error('The saved history contains an invalid or duplicate revision. Refresh History before searching.');
    }
    indexed.set(revision.revisionId, revision);
  }
  const baseline = indexed.get(selection.baseline), local = indexed.get(selection.local), incoming = indexed.get(selection.incoming);
  if (!baseline || !local || !incoming) throw new Error('Choose the shared version and both edited copies before finding controls.');
  if ([baseline, local, incoming].some(revision => revision.byteLength > controlSearchLimits.individualBytes)) {
    throw new Error('Control search requires GIL snapshots of at most 64 MiB.');
  }
  const selectedHashes = new Set([baseline.contentHash, local.contentHash, incoming.contentHash]);
  const seen = new Set<string>();
  const candidates: ControlSearchRevision[] = [];
  let totalBytes = 0;
  for (const revision of revisions) {
    if (selectedHashes.has(revision.contentHash) || seen.has(revision.contentHash)) continue;
    if (revision.byteLength > controlSearchLimits.individualBytes
      || baseline.byteLength + revision.byteLength + Math.min(local.byteLength, incoming.byteLength) > controlSearchLimits.individualBytes) continue;
    seen.add(revision.contentHash);
    candidates.push(revision);
    totalBytes += revision.byteLength;
    if (candidates.length > controlSearchLimits.candidateCount || totalBytes > controlSearchLimits.candidateBytes) {
      return { status: 'limited', local: [], incoming: [], checked: 0 };
    }
  }
  const result: ControlSearchResult = { status: 'complete', local: [], incoming: [], checked: 0 };
  for (const candidate of candidates) {
    const bytes = await readRevision(candidate.revisionId);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== candidate.byteLength) {
      throw new Error('A saved snapshot changed or could not be read completely. Refresh History before searching.');
    }
    const matches = await checkCandidate(bytes);
    result.checked += 1;
    if (matches.local && baseline.byteLength + candidate.byteLength + local.byteLength <= controlSearchLimits.individualBytes) {
      result.local.push(candidate.revisionId);
    }
    if (matches.incoming && baseline.byteLength + candidate.byteLength + incoming.byteLength <= controlSearchLimits.individualBytes) {
      result.incoming.push(candidate.revisionId);
    }
  }
  return result;
}
