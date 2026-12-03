import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import type { ViteDevServer } from 'vite';
import { inspectGil } from '../src/core/gil.ts';
import { planMerge } from '../src/core/merge.ts';
import { planDesktopMerge } from '../src/core/unified-standalone.ts';
import type { DesktopMergePlan } from '../src/core/unified-standalone.ts';
import { syntheticStandaloneSave } from './fixtures/standalone-addition-fixtures.ts';
import type { DecorationTransformConflict, DecorationTransformTarget, MergePlan, MergeResolutions, TransformConflict } from '../src/core/types.ts';
import { decorationUiFixture, decorationUiIdentities } from './fixtures/decoration-ui-fixtures.ts';

let compiler: ViteDevServer;
let MergeReview: typeof import('../src/ui/MergeView.tsx').MergeReview;

before(async () => {
  compiler = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
  assert.equal(compiler.httpServer, null, 'Component checks must not open an HTTP server.');
  MergeReview = (await compiler.ssrLoadModule('/src/ui/MergeView.tsx')).MergeReview;
});

after(async () => { await compiler?.close(); });

function targets(): DecorationTransformTarget[] {
  return [
    { kind: 'decoration', decorationId: decorationUiIdentities.firstDecoration.toString(), name: 'Lantern',
      parentEntityId: decorationUiIdentities.firstParent.toString(), parentName: 'North platform', coordinateSpace: 'parent-local' },
    { kind: 'decoration', decorationId: decorationUiIdentities.secondDecoration.toString(), name: 'Lantern',
      parentEntityId: decorationUiIdentities.secondParent.toString(), parentName: 'South platform', coordinateSpace: 'parent-local' },
  ];
}

function reviewPlan(decorationTargets = targets()): MergePlan {
  const summary = inspectGil(decorationUiFixture());
  const conflicts: DecorationTransformConflict[] = decorationTargets.map(target => ({
    id: `decoration-transform:${target.decorationId}:position`, kind: 'decoration-transform',
    decorationId: target.decorationId, target, property: 'position', label: 'Core decoration label',
    description: 'Choose one complete position vector.', base: { x: 2, y: 0, z: 0 },
    local: { x: 8, y: 0, z: 0 }, incoming: { x: 2, y: 3, z: 0 },
  }));
  return { base: summary, local: summary, incoming: summary, conflicts,
    changes: conflicts.map(conflict => ({ ...conflict, result: null, source: 'conflict' as const })),
    localChanges: conflicts.map(conflict => ({ id: conflict.id, kind: 'transform', label: conflict.label,
      description: 'Changed the decoration position.', target: conflict.target, property: conflict.property,
      before: conflict.base, after: conflict.local })),
    incomingChanges: conflicts.map(conflict => ({ id: conflict.id, kind: 'transform', label: conflict.label,
      description: 'Changed the decoration position.', target: conflict.target, property: conflict.property,
      before: conflict.base, after: conflict.incoming })),
    blockers: [], warnings: [], status: 'conflicts' };
}

function render(plan: DesktopMergePlan, resolutions: MergeResolutions = {}, disabled = false): string {
  return renderToStaticMarkup(createElement(MergeReview, { plan, resolutions, disabled, exporting: false,
    mergeLabel: 'Merged changes', onLabelChange: () => {}, onResolve: () => {}, onExport: () => {} }));
}

function conflictGroups(markup: string): string[] {
  return [...markup.matchAll(/<fieldset\b[\s\S]*?<\/fieldset>/g)].map(match => match[0]);
}

function exportButton(markup: string): string {
  const button = markup.match(/<button\b[^>]*>[\s\S]*?Export merged GIL<\/button>/)?.[0];
  assert.ok(button, 'The existing export control must remain available.');
  return button;
}

test('decoration review markup names the child and parent and renders three whole-vector conflict choices', () => {
  const markup = render(reviewPlan());
  const groups = conflictGroups(markup);
  assert.equal(groups.length, 2);
  assert.ok(groups[0]!.includes(`aria-label="Lantern · position · Decoration ${decorationUiIdentities.firstDecoration} in North platform · Local to parent"`));
  assert.ok(groups[1]!.includes(`aria-label="Lantern · position · Decoration ${decorationUiIdentities.secondDecoration} in South platform · Local to parent"`));
  for (const group of groups) {
    assert.equal((group.match(/type="radio"/g) ?? []).length, 3);
    assert.equal((group.match(/class="vector-value"/g) ?? []).length, 3);
    assert.match(group, /title="X: 8"/);
    assert.match(group, /title="Y: 3"/);
  }
  assert.match(markup, /Decoration values are relative to their parent/);
  assert.match(markup, /2 decorations with changes/);
  assert.match(markup, /aria-label="Changes in my copy"/);
  assert.match(exportButton(markup), /disabled=""/);
});

test('duplicate parent and sibling names remain identifiable while missing names have readable fallbacks', () => {
  const parentTargets = targets().map(target => ({ ...target, parentName: 'Platform' }));
  const parentGroups = conflictGroups(render(reviewPlan(parentTargets)));
  assert.ok(parentGroups[0]!.includes(`Platform (${decorationUiIdentities.firstParent})`));
  assert.ok(parentGroups[1]!.includes(`Platform (${decorationUiIdentities.secondParent})`));
  const siblingTargets = targets().map(target => ({ ...target, parentEntityId: decorationUiIdentities.firstParent.toString(), parentName: 'North platform' }));
  const siblingGroups = conflictGroups(render(reviewPlan(siblingTargets)));
  assert.ok(siblingGroups[0]!.includes(`Decoration ${decorationUiIdentities.firstDecoration} in North platform`));
  assert.ok(siblingGroups[1]!.includes(`Decoration ${decorationUiIdentities.secondDecoration} in North platform`));
  const unnamed = [{ ...targets()[0]!, name: null, parentName: null }];
  const fallback = render(reviewPlan(unnamed));
  assert.ok(fallback.includes(`Decoration ${decorationUiIdentities.firstDecoration} · position`));
  assert.ok(fallback.includes(`Object ${decorationUiIdentities.firstParent}`));
});

test('all decoration conflicts require a choice and unsupported edits disable the same export workflow', () => {
  const plan = reviewPlan();
  const firstResolution = { [plan.conflicts[0]!.id]: 'local' as const };
  assert.match(exportButton(render(plan, firstResolution)), /disabled=""/);
  const resolutions = { ...firstResolution, [plan.conflicts[1]!.id]: 'incoming' as const };
  assert.doesNotMatch(exportButton(render(plan, resolutions)), /disabled=/);
  assert.match(exportButton(render(plan, resolutions, true)), /disabled=""/);
  const target = targets()[0]!;
  plan.blockers.push({ id: 'parent-changed', code: 'decoration-parent-changed', message: 'The parent also changed.',
    decorationId: target.decorationId, target });
  const blocked = render(plan, resolutions);
  assert.match(blocked, /Changes this build cannot combine/);
  assert.ok(blocked.includes(`Lantern · Decoration ${decorationUiIdentities.firstDecoration} in North platform · Local to parent`));
  assert.match(exportButton(blocked), /disabled=""/);
  assert.ok(conflictGroups(blocked).every(group => /<fieldset\b[^>]*disabled=""/.test(group)));
});

test('legacy entity labels and metadata choices remain compatible beside decoration conflicts', () => {
  const plan = reviewPlan([targets()[0]!]);
  const entityConflict: TransformConflict = { id: 'transform:object:position', kind: 'transform',
    entityId: decorationUiIdentities.unrelatedObject.toString(), property: 'position', label: 'Workshop torch · position',
    description: 'Choose the complete object position.', base: { x: 0, y: 0, z: 2 }, local: { x: 1, y: 0, z: 2 }, incoming: { x: 2, y: 0, z: 2 } };
  plan.conflicts.push(entityConflict, { id: 'save-envelope', kind: 'metadata', label: 'Other save data', description: '',
    rootFields: [40, 46], base: 'Shared information', local: 'Local information', incoming: 'Incoming information' });
  const groups = conflictGroups(render(plan));
  assert.equal(groups.length, 3);
  assert.match(groups[1]!, /Workshop torch · position/);
  assert.equal((groups[1]!.match(/class="vector-value"/g) ?? []).length, 3);
  assert.match(groups[2]!, /Other save information/);
  assert.equal((groups[2]!.match(/type="radio"/g) ?? []).length, 3);
  assert.equal((groups[2]!.match(/class="vector-value"/g) ?? []).length, 0);
});

test('long and untrusted resource names remain complete text without creating markup', () => {
  const childName = `<img src=x onerror=alert(1)> ${'LongChildName'.repeat(20)}`;
  const parentName = 'Platform <west> & shared';
  const markup = render(reviewPlan([{ ...targets()[0]!, name: childName, parentName }]));
  assert.doesNotMatch(markup, /<img\b/);
  assert.match(markup, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.ok(markup.includes('LongChildName'.repeat(20)));
  assert.match(markup, /Platform &lt;west&gt; &amp; shared/);
});

test('normal planner output reaches the existing review with mixed object and decoration changes', () => {
  const base = decorationUiFixture();
  const local = decorationUiFixture({ firstPosition: { x: 8 }, unrelatedPosition: { x: 12 } });
  const incoming = decorationUiFixture({ firstRotation: { y: 15 }, firstScale: { x: 1.25, y: 1.25, z: 1.25 }, secondPosition: { z: 5 } });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'ready');
  const markup = render(plan);
  assert.match(markup, /Workshop torch · position/);
  assert.match(markup, /Lantern · position/);
  assert.match(markup, /Lantern · rotation/);
  assert.match(markup, /Lantern · scale/);
  assert.ok(markup.includes(`Decoration ${decorationUiIdentities.firstDecoration} in North platform · Local to parent`));
  assert.ok(markup.includes(`Decoration ${decorationUiIdentities.secondDecoration} in South platform · Local to parent`));
  assert.match(markup, /Ready to export a merged copy/);
  assert.doesNotMatch(exportButton(markup), /disabled=/);
});

test('one reviewed child keeps its visible identity when an unchanged sibling has the same name and parent', () => {
  const base = decorationUiFixture({ sharedParent: true });
  const local = decorationUiFixture({ sharedParent: true, firstPosition: { x: 8 } });
  const incoming = decorationUiFixture({ sharedParent: true, firstPosition: { y: 3 } });
  const plan = planMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.conflicts.length, 1);
  const markup = render(plan);
  assert.match(markup, /Lantern · position/);
  assert.match(markup, /1 decoration with changes/);
  assert.ok(markup.includes(`<p class="decoration-target-context">Decoration ${decorationUiIdentities.firstDecoration} in North platform · Local to parent</p>`));
  assert.ok(!markup.includes(decorationUiIdentities.secondDecoration.toString()));
  assert.ok(conflictGroups(markup)[0]!.includes(`aria-label="Lantern · position · Decoration ${decorationUiIdentities.firstDecoration} in North platform · Local to parent"`));
});

test('structural review identifies remapped additions and renders an explicit whole-object deletion choice', () => {
  const shared = { identity: 0x40401000n, name: 'Shared crate' };
  const removed = { identity: 0x40401001n, name: 'Conflict target' };
  const added = { identity: 0x40401002n, name: 'Local floor' };
  const base = syntheticStandaloneSave({ entities: [shared, removed] });
  const local = syntheticStandaloneSave({ entities: [shared, added] });
  const incoming = syntheticStandaloneSave({ entities: [shared, { ...removed, scale: { x: 2 } }, { ...added, name: 'Incoming wall' }] });
  const plan = planDesktopMerge(base, local, incoming);
  assert.equal(plan.status, 'conflicts');
  const markup = render(plan);
  assert.match(markup, /Object changes/);
  assert.match(markup, /Preserve both additions/);
  assert.match(markup, /Local floor/);
  assert.match(markup, /Incoming wall/);
  const groups = conflictGroups(markup);
  assert.equal(groups.length, 1);
  assert.match(groups[0]!, /Conflict target/);
  assert.match(groups[0]!, /Delete object/);
  assert.equal((groups[0]!.match(/Keep object/g) ?? []).length, 2);
  assert.match(exportButton(markup), /disabled=""/);
  assert.doesNotMatch(exportButton(render(plan, { ['delete-modify:' + removed.identity]: 'incoming' })), /disabled=/);
});
