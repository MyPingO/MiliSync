export interface ContributorHistoryRevision {
  revisionId: string;
  contentHash: string;
  createdAt: string;
  kind: string;
  baseRevisionId?: string;
  baseContentHash?: string;
  controlRevisionId?: string;
  controlContentHash?: string;
}

/** Resolve a declared package association, not proof of an untouched native import. */
export function linkedContributorControlId(
  revisions: readonly ContributorHistoryRevision[], baseRevisionId: string, editedRevisionId: string,
): string {
  const identifiers = new Set(revisions.map(revision => revision.revisionId));
  if (identifiers.size !== revisions.length || !baseRevisionId || !editedRevisionId || baseRevisionId === editedRevisionId) return '';
  const baseIndex = revisions.findIndex(revision => revision.revisionId === baseRevisionId);
  const editedIndex = revisions.findIndex(revision => revision.revisionId === editedRevisionId);
  if (baseIndex < 0 || editedIndex < 2 || baseIndex >= editedIndex - 1) return '';
  const base = revisions[baseIndex]!;
  const control = revisions[editedIndex - 1]!;
  const edited = revisions[editedIndex]!;
  if (edited.kind !== 'incoming' || control.kind !== 'incoming'
    || edited.baseRevisionId !== base.revisionId || edited.baseContentHash !== base.contentHash
    || edited.controlRevisionId !== control.revisionId || edited.controlContentHash !== control.contentHash
    || control.createdAt !== edited.createdAt
    || control.baseRevisionId !== undefined || control.baseContentHash !== undefined
    || control.controlRevisionId !== undefined || control.controlContentHash !== undefined
    || ![base, control, edited].every(revision => /^[a-f0-9]{64}$/.test(revision.contentHash))) return '';
  return control.revisionId;
}
