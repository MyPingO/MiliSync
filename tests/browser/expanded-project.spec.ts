import { test, expect } from '@playwright/test';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { expandedProjectFixture, expandedProjectInputs, expandedLocalOptions, expandedIncomingOptions, expandedMergedOptions } from '../fixtures/expanded-project-fixtures.ts';
import type { UiFixtureNodeOptions } from '../fixtures/ui-property-fixtures.ts';
import { confirmationLabel, prepareControlledMode } from './controlled-project-support.ts';

function panelPosition(horizontal: number): UiFixtureNodeOptions[] {
  return [{ identity: 1001n, name: 'Panel', children: [1002n], platforms: { 0: { position: [horizontal, 20] } } },
    { identity: 1002n, name: 'Panel', parent: 1001n }];
}

async function compareInputs(page: Page, inputs: ReturnType<typeof expandedProjectInputs>): Promise<void> {
  await prepareControlledMode(page, inputs);
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Control snapshot verification' })).toBeVisible();
}

async function downloadedResult(page: Page): Promise<Uint8Array> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  return new Uint8Array(await readFile(outputPath!));
}

async function captureReviewWidths(page: Page, testInfo: TestInfo, label: string, region: Locator): Promise<void> {
  for (const [size, width] of [['wide', 1440], ['compact', 900]] as const) {
    await page.setViewportSize({ width, height: 1000 });
    const bounds = await region.boundingBox();
    if (bounds && bounds.height > 800) await page.setViewportSize({ width, height: Math.ceil(bounds.height) + 200 });
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
    await region.screenshot({ path: testInfo.outputPath(`${label}-${size}.png`) });
  }
}

test('expanded review exports exact combined values, graph properties, UI, scene and Lua changes', async ({ page }, testInfo) => {
  await compareInputs(page, expandedProjectInputs(expandedLocalOptions, expandedIncomingOptions));
  const gameplay = page.getByRole('region', { name: 'Gameplay value changes' });
  await expect(gameplay).toContainText('Fixture graph · Vector default');
  await expect(gameplay).toContainText('Integer list · 0 items');
  await expect(gameplay).toContainText('3 linked records');
  await expect(gameplay).not.toContainText('[object Object]');
  const graph = page.getByRole('region', { name: 'Graph layout changes', exact: true });
  await expect(graph).toContainText('Node 8 · Position');
  await expect(graph).toContainText('Node 8 · Attached note');
  await expect(graph).toContainText('Incoming note');
  const interfaceReview = page.getByRole('region', { name: 'UI layout changes', exact: true });
  await expect(interfaceReview).toContainText('Keyboard · Position offset');
  await expect(interfaceReview).toContainText('Keyboard · Scale');
  await expect(interfaceReview).toContainText('Touchscreen · Size');
  await expect(interfaceReview).toContainText('Control 1001');
  await expect(interfaceReview).toContainText('Control 1002');
  await expect(page.getByRole('region', { name: 'Lua source changes' })).toContainText('FirstScript');
  await expect(page.getByRole('region', { name: 'Lua source changes' })).toContainText('SecondScript');
  await expect(page.getByRole('button', { name: 'Export merged GIL', exact: true })).toBeEnabled();
  await captureReviewWidths(page, testInfo, 'expanded-values', gameplay);
  await captureReviewWidths(page, testInfo, 'expanded-graph-layout', graph);
  await captureReviewWidths(page, testInfo, 'expanded-ui-layout', interfaceReview);
  expect(await downloadedResult(page)).toEqual(expandedProjectFixture(expandedMergedOptions));
});

test('vector, graph-position and UI conflicts all require choices and changed inputs discard the old review', async ({ page }, testInfo) => {
  await compareInputs(page, expandedProjectInputs(
    { vector: [2, 0, 3], graphPosition: [30, 20], uiNodes: panelPosition(11) },
    { vector: [3, 0, 3], graphPosition: [40, 20], uiNodes: panelPosition(12) },
  ));
  const gameplay = page.getByRole('region', { name: 'Gameplay value conflicts' });
  const graph = page.getByRole('region', { name: 'Graph layout conflicts' });
  const interfaceReview = page.getByRole('region', { name: 'UI layout conflicts' });
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(gameplay).toContainText('Vector default');
  await expect(graph).toContainText('Node 8 · Position');
  await expect(interfaceReview).toContainText('Keyboard · Position offset');
  await expect(exportButton).toBeDisabled();
  await gameplay.getByRole('radio', { name: /My copy/ }).check();
  await expect(exportButton).toBeDisabled();
  await graph.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(exportButton).toBeDisabled();
  await interfaceReview.getByRole('radio', { name: /Shared starting version/ }).check();
  await expect(exportButton).toBeEnabled();
  await captureReviewWidths(page, testInfo, 'expanded-vector-conflict', gameplay);
  await captureReviewWidths(page, testInfo, 'expanded-graph-conflict', graph);
  await captureReviewWidths(page, testInfo, 'expanded-ui-conflict', interfaceReview);
  expect(await downloadedResult(page)).toEqual(expandedProjectFixture({ vector: [2, 0, 3], graphPosition: [40, 20] }));

  const originalLocal = await page.getByLabel('My copy', { exact: true }).inputValue();
  const sharedVersion = await page.getByLabel('Shared starting version', { exact: true }).inputValue();
  await page.getByLabel('My copy', { exact: true }).selectOption(sharedVersion);
  await expect(gameplay).toHaveCount(0);
  await expect(graph).toHaveCount(0);
  await expect(interfaceReview).toHaveCount(0);
  await expect(exportButton).toHaveCount(0);
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
  await page.getByLabel('My copy', { exact: true }).selectOption(originalLocal);
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(gameplay).toBeVisible();
  await expect(gameplay.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(graph.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(interfaceReview.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(exportButton).toBeDisabled();
});

test('removing an attached graph note is shown explicitly and preserved in the combined download', async ({ page }, testInfo) => {
  await compareInputs(page, expandedProjectInputs({ graphAnnotation: null, nodeVector: [9, 8, 7] },
    { graphPosition: [50, 60], uiNodes: panelPosition(30) }));
  const graph = page.getByRole('region', { name: 'Graph layout changes', exact: true });
  const removedNote = graph.getByRole('listitem').filter({ hasText: 'Node 8 · Attached note' });
  await expect(removedNote).toContainText('Original note');
  await expect(removedNote).toContainText('No attached note');
  await expect(page.getByRole('region', { name: 'Gameplay value changes' })).toContainText('Node 8, input 3');
  await expect(page.getByRole('region', { name: 'UI layout changes', exact: true })).toContainText('Control 1001');
  await captureReviewWidths(page, testInfo, 'attached-note-removal', graph);
  expect(await downloadedResult(page)).toEqual(expandedProjectFixture({
    graphAnnotation: null, nodeVector: [9, 8, 7], graphPosition: [50, 60], uiNodes: panelPosition(30),
  }));
});

test('long integer, string and vector lists stay readable at compact width without changing their download', async ({ page }, testInfo) => {
  const longText = 'Variant'.repeat(180) + '雪 "quoted" <literal>';
  const integerList = Array.from({ length: 128 }, (_, index) => index - 64);
  const stringList = [longText, '', 'Third item'];
  const vectorList: [number, number, number][] = Array.from({ length: 40 }, (_, index) => [index, -index, index + 0.25]);
  const options = { integerList, stringList, vectorList };
  await compareInputs(page, expandedProjectInputs(options, { vector: [8, 0, 2] }));
  const gameplay = page.getByRole('region', { name: 'Gameplay value changes' });
  await expect(gameplay).toContainText('Integer list · 128 items');
  await expect(gameplay).toContainText('String list · 3 items');
  await expect(gameplay).toContainText('Vector list · 40 items');
  await expect(gameplay.getByText(JSON.stringify(longText), { exact: true })).toHaveCount(1);
  await expect(gameplay).not.toContainText('[object Object]');
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
    expect(await gameplay.locator('.structured-value-items').evaluateAll(elements =>
      elements.every(element => element.scrollWidth <= element.clientWidth + 1))).toBe(true);
    expect(await gameplay.locator('.structured-value-items').evaluateAll(elements =>
      elements.some(element => element.scrollHeight > element.clientHeight))).toBe(true);
  }
  await captureReviewWidths(page, testInfo, 'structured-lists', gameplay);
  expect(await downloadedResult(page)).toEqual(expandedProjectFixture({ ...options, vector: [8, 0, 2] }));
});
