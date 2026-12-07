import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { controlledFixture, controlledFixtureInputs } from '../fixtures/controlled-project-fixtures.ts';
import { gameplayFixture, gameplayFixtureInputs } from '../fixtures/gameplay-value-fixtures.ts';

async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

async function prepareControlledMode(page: Page, inputs = controlledFixtureInputs()): Promise<void> {
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Shared.gil', inputs.baseline);
  await expect(page.getByRole('heading', { name: 'Shared', exact: true })).toBeVisible();
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Incoming-Edited.gil', inputs.incomingEdited);
  await page.getByRole('radio', { name: /Independent imports/ }).check();
  await expect(page.getByRole('region', { name: 'Untouched control snapshots' })).toBeVisible();
  await chooseSave(page, page.getByRole('button', { name: 'My copy: import edited copy', exact: true }), 'Local-Edited.gil', inputs.localEdited);
  await chooseSave(page, page.getByRole('button', { name: 'My untouched import: import control', exact: true }), 'Local-Control.gil', inputs.localControl);
  await chooseSave(page, page.getByRole('button', { name: 'Teammate untouched import: import control', exact: true }), 'Incoming-Control.gil', inputs.incomingControl);
  await expect(page.getByLabel('My copy', { exact: true }).locator('option:checked')).toContainText('Local-Edited.gil');
  await expect(page.getByLabel('Teammate copy', { exact: true }).locator('option:checked')).toContainText('Incoming-Edited.gil');
  await expect(page.getByLabel('My untouched import', { exact: true }).locator('option:checked')).toContainText('Local-Control.gil');
  await expect(page.getByLabel('Teammate untouched import', { exact: true }).locator('option:checked')).toContainText('Incoming-Control.gil');
}

const confirmationLabel = 'Both controls came from the shared starting version, before edits, and each edited copy came from its respective imported project without reimporting.';

test('controlled merge imports into separate history slots and exports the reviewed result', async ({ page }) => {
  await prepareControlledMode(page);
  const compare = page.getByRole('button', { name: 'Compare changes', exact: true });
  await expect(compare).toBeDisabled();
  await page.getByLabel(confirmationLabel).check();
  await compare.click();
  await expect(page.getByRole('region', { name: 'Control snapshot verification' })).toContainText('1 descriptor changes isolated');
  await expect(page.getByRole('region', { name: 'Lua source changes' })).toContainText('FirstScript');
  await expect(page.getByRole('region', { name: 'Lua source changes' })).toContainText('SecondScript');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(
    controlledFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n' }));
});

test('changing a control invalidates the comparison and mismatched snapshots refuse export', async ({ page }) => {
  await prepareControlledMode(page);
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Control snapshot verification' })).toBeVisible();
  const wrongControl = await page.getByLabel('Teammate untouched import', { exact: true }).inputValue();
  await page.getByLabel('My untouched import', { exact: true }).selectOption(wrongControl);
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
  await expect(page.getByRole('region', { name: 'Control snapshot verification' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('My copy:');
  await expect(page.getByRole('button', { name: 'Export merged GIL', exact: true })).toHaveCount(0);
});

test('combined gameplay changes are reviewed and exported with the scene and Lua edits', async ({ page }) => {
  await prepareControlledMode(page, gameplayFixtureInputs());
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const review = page.getByRole('region', { name: 'Gameplay value changes' });
  await expect(review).toContainText('Fixture graph · Countdown');
  await expect(review).toContainText('Custom variable · 3 linked records');
  await expect(page.getByRole('region', { name: 'Lua source changes' })).toContainText('SecondScript');
  await expect(page.getByRole('button', { name: 'Export merged GIL', exact: true })).toBeEnabled();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(gameplayFixture({
    position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n',
    recovery: 55, nodeInteger: -2, nodeBoolean: true, countdown: 0, enabled: true,
    message: '雪', maximum: 101, customBoolean: true, customString: '',
  }));
});

test('gameplay conflicts prevent export until all linked records have a chosen source', async ({ page }) => {
  const inputs = gameplayFixtureInputs();
  await prepareControlledMode(page, {
    ...inputs,
    localEdited: gameplayFixture({ projectIdentity: 101n, maximum: 101 }),
    incomingEdited: gameplayFixture({ projectIdentity: 102n, maximum: 102 }),
  });
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const conflicts = page.getByRole('region', { name: 'Gameplay value conflicts' });
  await expect(conflicts).toContainText('Maximum');
  await expect(conflicts).toContainText('3 linked records');
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeDisabled();
  await conflicts.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(exportButton).toBeEnabled();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(gameplayFixture({ maximum: 102 }));
});
