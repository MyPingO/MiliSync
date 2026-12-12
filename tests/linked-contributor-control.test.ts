import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkedContributorControlId } from '../src/core/linked-contributor-control.ts';
import type { ContributorHistoryRevision } from '../src/core/linked-contributor-control.ts';

function history(): ContributorHistoryRevision[] {
  return [
    { revisionId: 'base', contentHash: 'a'.repeat(64), kind: 'baseline', createdAt: '2026-12-01T00:00:00Z' },
    { revisionId: 'control', contentHash: 'b'.repeat(64), kind: 'incoming', createdAt: '2026-12-02T00:00:00Z' },
    { revisionId: 'edited', contentHash: 'c'.repeat(64), kind: 'incoming', createdAt: '2026-12-02T00:00:00Z',
      baseRevisionId: 'base', baseContentHash: 'a'.repeat(64), controlRevisionId: 'control', controlContentHash: 'b'.repeat(64) },
  ];
}
const select = (revisions: ContributorHistoryRevision[], base = 'base', edited = 'edited') => linkedContributorControlId(revisions, base, edited);

test('a complete retained package pair resolves its declared control', () => {
  assert.equal(select(history()), 'control');
});

test('legacy packages and ordinary checkpoints have no linked control', () => {
  const revisions = history();
  delete revisions[2]!.controlRevisionId;
  delete revisions[2]!.controlContentHash;
  assert.equal(select(revisions), '');
  assert.equal(select(revisions, 'base', 'control'), '');
});

test('a different selected shared revision invalidates the association even if its bytes match', () => {
  const revisions = history();
  revisions.splice(1, 0, { ...revisions[0]!, revisionId: 'other' });
  assert.equal(select(revisions, 'other'), '');
  assert.equal(select(revisions), 'control');
});

test('stale hashes, missing links, and malformed fingerprints refuse automatic selection', () => {
  for (const change of [
    { baseContentHash: 'd'.repeat(64) }, { controlContentHash: 'd'.repeat(64) },
    { controlRevisionId: undefined }, { controlContentHash: undefined },
    { controlRevisionId: 'unknown' }, { contentHash: 'invalid' }, { kind: 'checkpoint' },
  ]) {
    const revisions = history();
    Object.assign(revisions[2]!, change);
    assert.equal(select(revisions), '');
  }
});

test('a linked control must be an adjacent independent incoming snapshot from the same import', () => {
  for (const change of [
    { kind: 'baseline' }, { createdAt: '2026-12-03T00:00:00Z' },
    { baseRevisionId: 'base' }, { baseContentHash: 'a'.repeat(64) },
    { controlRevisionId: 'base' }, { controlContentHash: 'a'.repeat(64) },
  ]) {
    const revisions = history();
    Object.assign(revisions[1]!, change);
    assert.equal(select(revisions), '');
  }
  const revisions = history();
  revisions.splice(2, 0, { ...revisions[0]!, revisionId: 'intervening' });
  assert.equal(select(revisions), '');
});

test('missing and duplicate identities never select a control', () => {
  assert.equal(select(history().slice(0, 2)), '');
  assert.equal(select(history(), 'control'), '');
  assert.equal(select(history(), 'edited'), '');
  assert.equal(select([...history(), { ...history()[1]! }]), '');
  assert.equal(select(history(), ''), '');
});

test('identical save content does not collapse separately retained revision identities', () => {
  const revisions = history();
  revisions[1]!.contentHash = revisions[0]!.contentHash;
  revisions[2]!.controlContentHash = revisions[0]!.contentHash;
  assert.equal(select(revisions), 'control');
});
