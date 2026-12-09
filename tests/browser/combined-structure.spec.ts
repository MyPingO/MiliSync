import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { combinedStructureFixture, combinedStructureInputs, combinedLocalOptions, combinedIncomingOptions,
  combinedMergedOptions, combinedExpectedSource, combinedLocalSource } from '../fixtures/combined-structure-fixtures.ts';
import { controlledSceneEntities } from '../fixtures/controlled-scene-fixtures.ts';
import { confirmationLabel, prepareControlledMode } from './controlled-project-support.ts';

async function compare(page: Page, inputs = combinedStructureInputs()): Promise<void> {
  await prepareControlledMode(page, inputs);
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Control snapshot verification' })).toBeVisible();
}

async function download(page: Page): Promise<Uint8Array> {
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  return new Uint8Array(await readFile((await (await downloaded).path())!));
}

test('independent review combines scene structure, Lua lines, UI text and connection creation or removal', async ({ page }, testInfo) => {
  await compare(page);
  const objects = page.getByRole('region', { name: 'Object changes', exact: true });
  const scripts = page.getByRole('region', { name: 'Lua source changes', exact: true });
  const interfaceReview = page.getByRole('region', { name: 'UI text and font changes', exact: true });
  const graphs = page.getByRole('region', { name: 'Graph changes', exact: true });
  await expect(objects).toContainText('Add object');
  await expect(objects).toContainText('Delete object');
  await expect(scripts).toContainText('Combined non-overlapping lines');
  await expect(scripts.locator('pre')).toHaveCount(0);
  await scripts.getByText('View complete combined source', { exact: true }).click();
  await expect(scripts.locator('pre')).toHaveText(combinedExpectedSource);
  await expect(interfaceReview).toContainText('<b>Shared objective</b>');
  await expect(interfaceReview.locator('b')).toHaveCount(0);
  await expect(interfaceReview).toContainText('Font size');
  await expect(interfaceReview).toContainText('共同目標');
  await expect(graphs).toContainText('Rewire graph 5');
  await expect(graphs).toContainText('Rewire graph 6');
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
    await scripts.screenshot({ path: testInfo.outputPath('combined-lua-' + width + '.png') });
    await interfaceReview.screenshot({ path: testInfo.outputPath('combined-ui-content-' + width + '.png') });
    await objects.screenshot({ path: testInfo.outputPath('combined-scene-' + width + '.png') });
  }
  expect(await download(page)).toEqual(combinedStructureFixture(combinedMergedOptions));
});

test('scene, Lua, UI content and graph conflicts all require independent decisions before export', async ({ page }, testInfo) => {
  const local = { ...combinedLocalOptions, uiNodes: [
    { identity: 1001n, name: 'Panel', children: [1002n], text: 'Local objective', fontSize: 24 },
    { identity: 1002n, name: 'Panel', parent: 1001n },
  ] };
  const incoming = { ...combinedIncomingOptions, firstSource: combinedLocalSource.replace('speed = 2', 'speed = 3'),
    entities: [{ ...controlledSceneEntities[0], rotation: { y: 45 } }, { ...controlledSceneEntities[1], scale: { x: 2 } },
      combinedIncomingOptions.entities![2]!],
    firstGraph: { firstConnected: true, firstTarget: 5n },
    uiNodes: [
      { identity: 1001n, name: 'Panel', children: [1002n], text: 'Incoming objective', fontSize: 32 },
      { identity: 1002n, name: 'Panel', parent: 1001n, text: '共同目標' },
    ],
  };
  await compare(page, combinedStructureInputs(local, incoming));
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  const scene = page.getByRole('group', { name: 'Artificial disputed object · delete or keep', exact: true });
  const scripts = page.getByRole('region', { name: 'Lua source conflicts', exact: true });
  const graphs = page.getByRole('region', { name: 'Graph conflicts', exact: true });
  const interfaceConflicts = page.getByRole('region', { name: 'UI content conflicts', exact: true });
  await expect(exportButton).toBeDisabled();
  await scene.getByRole('radio', { name: 'My copy Delete object', exact: true }).check();
  await expect(exportButton).toBeDisabled();
  await scripts.getByRole('radio', { name: /My copy/ }).check();
  await expect(exportButton).toBeDisabled();
  await graphs.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(exportButton).toBeDisabled();
  await interfaceConflicts.getByRole('group', { name: /Text content/ }).getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(exportButton).toBeDisabled();
  await interfaceConflicts.getByRole('group', { name: /Font size/ }).getByRole('radio', { name: /Shared starting version/ }).check();
  await expect(exportButton).toBeEnabled();
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 900);
  await interfaceConflicts.screenshot({ path: testInfo.outputPath('combined-ui-conflicts.png') });
  expect(await download(page)).toEqual(combinedStructureFixture({ ...combinedMergedOptions,
    firstSource: combinedLocalSource, firstGraph: incoming.firstGraph,
    uiNodes: [
      { identity: 1001n, name: 'Panel', children: [1002n], text: 'Incoming objective' },
      { identity: 1002n, name: 'Panel', parent: 1001n, text: '共同目標' },
    ],
  }));
  const sharedVersion = await page.getByLabel('Shared starting version', { exact: true }).inputValue();
  await page.getByLabel('My copy', { exact: true }).selectOption(sharedVersion);
  await expect(interfaceConflicts).toHaveCount(0);
  await expect(scripts).toHaveCount(0);
  await expect(exportButton).toHaveCount(0);
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
});

test('long UI text remains literal and scrollable at compact width with an exact export', async ({ page }, testInfo) => {
  const text = '<img src="missing" onerror="window.interfaceExecuted=true">\n' + 'Long shared objective 雪 '.repeat(300);
  const uiNodes = [{ identity: 1001n, name: 'Panel', children: [1002n], text }, { identity: 1002n, name: 'Panel', parent: 1001n }];
  await compare(page, combinedStructureInputs({ uiNodes }, {}));
  const review = page.getByRole('region', { name: 'UI text and font changes', exact: true });
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(review.locator('img')).toHaveCount(0);
  await expect(review).toContainText(text);
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 900);
  expect(await review.locator('.property-annotation').evaluateAll(elements =>
    elements.some(element => element.scrollHeight > element.clientHeight))).toBe(true);
  expect(await page.evaluate(() => Object.hasOwn(window, 'interfaceExecuted'))).toBe(false);
  await review.screenshot({ path: testInfo.outputPath('long-ui-content.png') });
  expect(await download(page)).toEqual(combinedStructureFixture({ uiNodes }));
});
