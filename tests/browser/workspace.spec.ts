import { test, expect } from '@playwright/test';
import type { Page, Locator } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
import { syntheticGil } from '../fixtures/gil-fixtures.ts';
import { inspectGil } from '../../src/core/index.ts';

async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const chooserPromise = page.waitForEvent('filechooser');
  await trigger.click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

async function openProject(page: Page): Promise<void> {
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Workshop.gil', syntheticGil());
  await expect(page.getByRole('heading', { name: 'Workshop', exact: true })).toBeVisible();
}

async function prepareMerge(page: Page, incomingBytes: Uint8Array): Promise<void> {
  await openProject(page);
  await page.getByLabel('Create a checkpoint').fill('Moved the torch');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Workshop.gil', syntheticGil({
    entities: [{ position: { x: 8 } }], metadata: { first: 2n, second: 18014398509481992n },
  }));
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Teammate.gil', incomingBytes);
  await expect(page.getByRole('heading', { name: 'Two copies. One next version.' })).toBeVisible();
  await page.getByLabel('Both copies started from the selected shared version.').check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
}

test('onboarding and compact desktop layout are readable without horizontal overflow', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open a GIL save' })).toBeVisible();
  await expect(page.getByText(/Browser preview.*history lasts only for this tab/)).toBeVisible();
  await mkdir('validation/screenshots', { recursive: true });
  await page.screenshot({ path: 'validation/screenshots/onboarding-wide.png', fullPage: true });
  await page.setViewportSize({ width: 900, height: 650 });
  await expect(page.getByRole('button', { name: 'Open a GIL save' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'validation/screenshots/onboarding-compact.png', fullPage: true });
});

test('real file flow preserves history and exports a resolved two-author merge', async ({ page }) => {
  const browserErrors: string[] = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  await prepareMerge(page, syntheticGil({ entities: [{ rotation: { y: 45 } }], metadata: { first: 3n, second: 18014398509481993n } }));
  await expect(page.getByText('Synthetic torch · position', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic torch · rotation', { exact: true })).toBeVisible();
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeDisabled();
  const envelope = page.getByRole('group', { name: /Other save information/ });
  await envelope.getByRole('radio', { name: /My copy/ }).check();
  await expect(exportButton).toBeEnabled();
  await page.screenshot({ path: 'validation/screenshots/merge-reviewed.png', fullPage: true });
  await page.setViewportSize({ width: 900, height: 650 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'validation/screenshots/merge-compact.png', fullPage: true });
  const downloadPromise = page.waitForEvent('download');
  await exportButton.click();
  const downloaded = await downloadPromise;
  const downloadPath = await downloaded.path();
  expect(downloadPath).toBeTruthy();
  const merged = inspectGil(new Uint8Array(await readFile(downloadPath!)));
  expect(merged.entities[0]!.transform!.position.x).toBe(8);
  expect(merged.entities[0]!.transform!.rotation.y).toBe(45);
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(4);
  expect(browserErrors).toEqual([]);
});

test('conflicts require explicit selection and changing an input invalidates the old review', async ({ page }) => {
  await prepareMerge(page, syntheticGil({ entities: [{ position: { x: 19 } }] }));
  const transformConflict = page.getByRole('group', { name: /Synthetic torch · position/ });
  await expect(transformConflict).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
  await transformConflict.getByRole('radio', { name: /Teammate copy/ }).check();
  await page.getByRole('group', { name: /Other save information/ }).getByRole('radio', { name: /My copy/ }).check();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeEnabled();
  const baselineId = await page.getByLabel('Shared starting version').inputValue();
  await page.getByRole('combobox', { name: 'My copy', exact: true }).selectOption(baselineId);
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toHaveCount(0);
  await expect(page.getByLabel('Both copies started from the selected shared version.')).not.toBeChecked();
});

test('unsupported added entities block export and malformed imports do not replace a project', async ({ page }) => {
  await prepareMerge(page, syntheticGil({ entities: [{}, { identity: 1077936131n, name: 'Added torch' }] }));
  await expect(page.getByRole('heading', { name: 'Changes this build cannot combine' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'broken.gil', new Uint8Array([1, 2, 3]));
  await expect(page.getByRole('alert')).toContainText(/too short/);
  await expect(page.getByRole('heading', { name: 'Workshop', exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Automatic capture' })).toBeDisabled();
});
