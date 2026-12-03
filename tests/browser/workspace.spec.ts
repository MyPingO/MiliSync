import { test, expect } from '@playwright/test';
import type { Page, Locator } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
import { syntheticGil } from '../fixtures/gil-fixtures.ts';
import { standaloneFixtureIdentities, syntheticStandaloneSave } from '../fixtures/standalone-addition-fixtures.ts';
import { inspectGil } from '../../src/core/index.ts';
import { readChangePackage, writeChangePackage } from '../../src/core/change-package.ts';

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

test('sharing a saved version selects a matching later ancestor for a teammate and produces the combined GIL', async ({ page }) => {
  const sharedStartingBytes = syntheticGil({ entities: [{ position: { x: 2 } }] });
  const teammateBytes = syntheticGil({ entities: [{ position: { x: 2 }, rotation: { y: 45 } }] });
  await openProject(page);
  await page.getByLabel('Create a checkpoint').fill('Shared layout');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Workshop.gil', sharedStartingBytes);
  await page.getByLabel('Create a checkpoint').fill('Rotated the torch');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Workshop.gil', teammateBytes);
  await page.getByRole('button', { name: 'Share changes', exact: true }).click();
  const sharingDialog = page.getByRole('dialog', { name: 'Share your changes' });
  const sharedOptionValue = await sharingDialog.getByRole('option', { name: /^Shared layout/ }).first().getAttribute('value');
  await sharingDialog.getByRole('combobox', { name: 'Starting version', exact: true }).selectOption(sharedOptionValue!);
  await sharingDialog.getByRole('textbox', { name: 'Name these changes' }).fill('Torch rotation');
  await mkdir('validation/screenshots', { recursive: true });
  await page.screenshot({ path: 'validation/screenshots/share-wide.png', fullPage: true });
  await page.setViewportSize({ width: 900, height: 650 });
  await expect(sharingDialog).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'validation/screenshots/share-compact.png', fullPage: true });
  const sharingDownloadPromise = page.waitForEvent('download');
  await sharingDialog.getByRole('button', { name: 'Export sharing file' }).click();
  const sharingDownload = await sharingDownloadPromise;
  expect(sharingDownload.suggestedFilename()).toBe('Workshop-changes.milisync');
  const sharingBytes = new Uint8Array(await readFile((await sharingDownload.path())!));
  const sharingPackage = readChangePackage(sharingBytes);
  expect(sharingPackage.baseBytes).toEqual(sharedStartingBytes);
  expect(sharingPackage.revisionBytes).toEqual(teammateBytes);
  expect(sharingPackage.manifest.label).toBe('Torch rotation');
  await expect(sharingDialog).toHaveCount(0);
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(3);

  const receivingPage = await page.context().newPage();
  await openProject(receivingPage);
  await receivingPage.getByLabel('Create a checkpoint').fill('Shared layout');
  await chooseSave(receivingPage, receivingPage.getByRole('button', { name: 'Save', exact: true }), 'Workshop.gil', sharedStartingBytes);
  await receivingPage.getByLabel('Create a checkpoint').fill('Moved the torch');
  await chooseSave(receivingPage, receivingPage.getByRole('button', { name: 'Save', exact: true }), 'Workshop.gil', syntheticGil({ entities: [{ position: { x: 8 } }] }));
  await chooseSave(receivingPage, receivingPage.getByRole('button', { name: 'Import teammate copy' }), 'Teammate.milisync', sharingBytes);
  await expect(receivingPage.getByText('Starting version matched from the sharing file.', { exact: true })).toBeVisible();
  await expect(receivingPage.getByLabel('Shared starting version').locator('option:checked')).toContainText('Shared layout');
  await expect(receivingPage.getByRole('combobox', { name: 'My copy', exact: true }).locator('option:checked')).toContainText('Moved the torch');
  await expect(receivingPage.getByLabel('Both copies started from the selected shared version.')).toHaveCount(0);
  await receivingPage.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const mergedDownloadPromise = receivingPage.waitForEvent('download');
  await receivingPage.getByRole('button', { name: 'Export merged GIL' }).click();
  const mergedDownload = await mergedDownloadPromise;
  const merged = inspectGil(new Uint8Array(await readFile((await mergedDownload.path())!)));
  expect(merged.entities[0]!.transform!.position.x).toBe(8);
  expect(merged.entities[0]!.transform!.rotation.y).toBe(45);
  const localRevisionId = await receivingPage.getByRole('combobox', { name: 'My copy', exact: true }).inputValue();
  await receivingPage.getByLabel('Shared starting version').selectOption(localRevisionId);
  await expect(receivingPage.getByLabel('Both copies started from the selected shared version.')).not.toBeChecked();
  await expect(receivingPage.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
  await receivingPage.close();
});

test('a missing starting version or damaged sharing file leaves project history unchanged', async ({ page }) => {
  await openProject(page);
  const metadata = { projectName: 'Workshop', label: 'Teammate changes', createdAt: '2026-12-01T12:00:00.000Z' };
  const unknownStartingPackage = writeChangePackage({ ...metadata,
    baseBytes: syntheticGil({ entities: [{ position: { x: 9 } }] }),
    revisionBytes: syntheticGil({ entities: [{ rotation: { y: 45 } }] }),
  });
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Wrong-start.milisync', unknownStartingPackage);
  await expect(page.getByRole('alert')).toContainText(/starting version.*missing/i);
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(1);
  const damagedPackage = writeChangePackage({ ...metadata, baseBytes: syntheticGil(), revisionBytes: syntheticGil({ entities: [{ rotation: { y: 45 } }] }) });
  damagedPackage[damagedPackage.length - 9] = damagedPackage[damagedPackage.length - 9]! ^ 1;
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Damaged.milisync', damagedPackage);
  await expect(page.getByRole('alert')).toContainText(/hash|integrity/i);
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Workshop', exact: true })).toBeVisible();
});

test('standalone additions use the same review, export and compact layout workflow', async ({ page }) => {
  const ancestor = syntheticStandaloneSave();
  const localObject = { identity: standaloneFixtureIdentities.local, name: 'New scenery', position: { x: 7 } };
  const incomingObject = { identity: standaloneFixtureIdentities.incoming, name: 'New scenery', position: { z: 12 } };
  const local = syntheticStandaloneSave({ entities: [{}, localObject] });
  const incoming = syntheticStandaloneSave({ entities: [{}, incomingObject] });
  const expected = syntheticStandaloneSave({ entities: [{}, localObject, incomingObject] });
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Scenery.gil', ancestor);
  await expect(page.getByRole('heading', { name: 'Scenery', exact: true })).toBeVisible();
  await page.getByLabel('Create a checkpoint').fill('My new scenery');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Scenery.gil', local);
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Teammate.gil', incoming);
  await expect(page.getByRole('heading', { name: 'Two copies. One next version.' })).toBeVisible();
  await page.getByLabel('Both copies started from the selected shared version.').check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByText('2 new objects', { exact: true })).toBeVisible();
  await expect(page.getByText('New scenery · added', { exact: true })).toHaveCount(2);
  await expect(page.getByText('ID ' + localObject.identity, { exact: false })).toBeVisible();
  await expect(page.getByText('ID ' + incomingObject.identity, { exact: false })).toBeVisible();
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeEnabled();
  await page.setViewportSize({ width: 900, height: 650 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const downloadPromise = page.waitForEvent('download');
  await exportButton.click();
  const download = await downloadPromise;
  expect(new Uint8Array(await readFile((await download.path())!))).toEqual(expected);
});
