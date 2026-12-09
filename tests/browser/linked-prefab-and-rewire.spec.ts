import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { nativeRewireFixture, nativeRewireFixtureInputs } from '../fixtures/native-graph-rewire-fixtures.ts';
import { prefabFixture, prefabFixtureInputs } from '../fixtures/prefab-variable-fixtures.ts';
import { confirmationLabel, prepareControlledMode } from './controlled-project-support.ts';

test('linked prefab variables review every instance and export with independent scene and Lua changes', async ({ page }, testInfo) => {
  const local = { maximum: 101, position: 8, firstSource: 'return 11\n' };
  const incoming = { customString: 'Shared objective', secondSource: 'return 22\n' };
  await prepareControlledMode(page, prefabFixtureInputs(local, incoming, { placedCount: 33 }));
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const review = page.getByRole('region', { name: 'Gameplay value changes', exact: true });
  await expect(review).toContainText('33 instances');
  await expect(review).toContainText('Custom variable · 35 linked records');
  await expect(review).toContainText('101');
  await expect(review).toContainText('Shared objective');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await review.screenshot({ path: testInfo.outputPath('linked-prefab-wide.png') });
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 900);
  await review.screenshot({ path: testInfo.outputPath('linked-prefab-compact.png') });
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeEnabled();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(prefabFixture({ ...local, ...incoming, placedCount: 33 }));
});

test('a multi-instance value conflict requires one choice for the complete group and clears with changed inputs', async ({ page }) => {
  await prepareControlledMode(page, prefabFixtureInputs({ maximum: 101 }, { maximum: 102 }));
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const conflicts = page.getByRole('region', { name: 'Gameplay value conflicts', exact: true });
  await expect(conflicts).toContainText('5 linked records');
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeDisabled();
  await conflicts.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(exportButton).toBeEnabled();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(prefabFixture({ maximum: 102 }));
  const sharedVersion = await page.getByLabel('Shared starting version', { exact: true }).inputValue();
  await page.getByLabel('My copy', { exact: true }).selectOption(sharedVersion);
  await expect(conflicts).toHaveCount(0);
  await expect(exportButton).toHaveCount(0);
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
});

test('a partially changed prefab group remains visible and cannot export', async ({ page }) => {
  await prepareControlledMode(page, prefabFixtureInputs({}, { maximum: 101, partialInstance: 1 }));
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Teammate copy:');
  await expect(page.getByRole('region', { name: 'Changed resources', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL', exact: true })).toHaveCount(0);
});

test('witnessed native connections export through complete graph review with other supported edits', async ({ page }) => {
  await prepareControlledMode(page, nativeRewireFixtureInputs());
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const graphs = page.getByRole('region', { name: 'Graph changes', exact: true });
  await expect(graphs).toContainText('Rewire graph 5');
  await expect(graphs).toContainText('Rewire graph 6');
  await expect(graphs).toContainText('1 connection change');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(nativeRewireFixture({ position: 8, maximum: 101,
    firstSource: 'return 11\n', secondSource: 'return 22\n', firstGraph: { firstTarget: 2n }, secondGraph: { firstTarget: 5n } }));
});

test('competing native connections keep the selected complete graph at browser export', async ({ page }) => {
  const inputs = nativeRewireFixtureInputs();
  await prepareControlledMode(page, { ...inputs, incomingEdited: nativeRewireFixture({ projectIdentity: 102n,
    maximum: 101, secondSource: 'return 22\n', firstGraph: { firstTarget: 5n } }) });
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const conflicts = page.getByRole('region', { name: 'Graph conflicts', exact: true });
  await expect(conflicts).toContainText('Rewire graph 5');
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeDisabled();
  await conflicts.getByRole('radio', { name: /Teammate copy/ }).check();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(nativeRewireFixture({ position: 8, maximum: 101,
    firstSource: 'return 11\n', secondSource: 'return 22\n', firstGraph: { firstTarget: 5n } }));
});
