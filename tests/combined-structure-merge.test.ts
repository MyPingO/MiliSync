import assert from 'node:assert/strict';
import test from 'node:test';
import { planControlledProjectMerge, resolveControlledProjectMerge } from '../src/core/controlled-project-merge.ts';
import { combinedStructureFixture, combinedStructureInputs, combinedMergedOptions } from './fixtures/combined-structure-fixtures.ts';

test('scene structure, automatic Lua lines, UI content and layout, and graph connections compose exactly', () => {
  const inputs = combinedStructureInputs();
  const original = structuredClone(inputs);
  const plan = planControlledProjectMerge(inputs);
  assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
  assert.equal(plan.structuralOperations?.length, 3);
  assert.equal(plan.luaSourceEdits?.filter(edit => edit.combinedSource).length, 1);
  assert.equal(plan.uiContentEdits?.length, 3);
  assert.equal(plan.uiPropertyEdits?.length, 1);
  assert.equal(plan.graphStructureEdits?.length, 2);
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), combinedStructureFixture(combinedMergedOptions));
  assert.deepEqual(inputs, original);
  plan.structuralOperations!.length = 0;
  plan.uiContentEdits!.length = 0;
  plan.luaSourceEdits![0]!.combinedSource!.text = 'untrusted replacement';
  assert.deepEqual(resolveControlledProjectMerge(plan, {}), combinedStructureFixture(combinedMergedOptions));
});
