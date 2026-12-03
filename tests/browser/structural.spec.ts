import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { syntheticStandaloneSave } from '../fixtures/standalone-addition-fixtures.ts';
import { encodeBytesField, encodeUnsignedVarint } from '../../src/core/vendor/binary/wire.ts';

const directory = process.env.MILISYNC_INDEPENDENT_NATIVE_DIRECTORY;
const shared = { identity: 0x40401000n, name: 'Shared platform' };
const removed = { identity: 0x40401001n, name: 'Conflict target' };
const localAddition = { identity: 0x40401002n, name: 'Local floor' };
const incomingAddition = { ...localAddition, name: 'Incoming wall', position: { z: 12 } };
const remappedAddition = { ...incomingAddition, identity: 0x40401003n };

async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

async function prepareReview(page: Page, base: Uint8Array, local: Uint8Array, incoming: Uint8Array): Promise<void> {
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Structural Workshop.gil', base);
  await expect(page.getByRole('heading', { name: 'Structural Workshop', exact: true })).toBeVisible();
  await page.getByLabel('Create a checkpoint').fill('Local structural edits');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Structural Workshop.gil', local);
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Teammate.gil', incoming);
  await expect(page.getByRole('heading', { name: 'Two copies. One next version.' })).toBeVisible();
  await page.getByLabel('Both copies started from the selected shared version.').check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
}

async function exportResult(page: Page): Promise<Uint8Array> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  return new Uint8Array(await readFile(outputPath!));
}

async function assertFits(page: Page, conflict: Locator): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await conflict.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  for (const choice of await conflict.locator('.conflict-choice').all()) {
    expect(await choice.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
}

function syntheticBranches() {
  return {
    base: syntheticStandaloneSave({ entities: [shared, removed] }),
    local: syntheticStandaloneSave({ entities: [{ ...shared, position: { x: 11 } }, localAddition] }),
    incoming: syntheticStandaloneSave({ entities: [{ ...shared, rotation: { y: 90 } }, { ...removed, scale: { x: 2 } }, incomingAddition] }),
  };
}

for (const choice of ['local', 'incoming'] as const) {
  test('structural review exports exact ' + (choice === 'local' ? 'delete' : 'keep') + ' result', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const { base, local, incoming } = syntheticBranches();
    await prepareReview(page, base, local, incoming);
    await expect(page.getByRole('heading', { name: 'Object changes', exact: true })).toBeVisible();
    const operations = page.locator('.structural-review');
    await expect(operations.getByText('Local floor', { exact: true })).toBeVisible();
    await expect(operations.getByText('Incoming wall', { exact: true })).toBeVisible();
    await expect(operations.getByText(/Preserve both additions/)).toBeVisible();
    const conflict = page.getByRole('group', { name: /Conflict target · delete or keep/ });
    const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
    await expect(conflict.getByText('Delete object', { exact: true })).toBeVisible();
    await expect(conflict.getByText('Keep object', { exact: true })).toHaveCount(2);
    await expect(exportButton).toBeDisabled();
    await mkdir('validation/screenshots', { recursive: true });
    for (const viewport of [{ width: 1440, height: 900, label: 'wide' }, { width: 900, height: 650, label: 'compact' }]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await assertFits(page, conflict);
      await conflict.scrollIntoViewIfNeeded();
      if (choice === 'incoming') await page.screenshot({ path: 'validation/screenshots/merge-structural-' + viewport.label + '.png', fullPage: true });
    }
    await conflict.getByRole('radio', { name: choice === 'local' ? /My copy/ : /Teammate copy/ }).check();
    await expect(exportButton).toBeEnabled();
    const expected = syntheticStandaloneSave({ entities: [
      { ...shared, position: { x: 11 }, rotation: { y: 90 } },
      ...(choice === 'local' ? [] : [{ ...removed, scale: { x: 2 } }]),
      localAddition, remappedAddition,
    ] });
    expect(await exportResult(page)).toEqual(expected);
    await page.getByRole('tab', { name: /History/ }).click();
    await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(4);
    expect(pageErrors).toEqual([]);
  });
}

test('structural review refuses an opaque reference and changing inputs clears a previous decision', async ({ page }) => {
  const { base, local, incoming } = syntheticBranches();
  await prepareReview(page, base, local, incoming);
  await page.getByRole('group', { name: /Conflict target · delete or keep/ }).getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeEnabled();
  const baseline = await page.getByLabel('Shared starting version').inputValue();
  await page.getByRole('combobox', { name: 'My copy', exact: true }).selectOption(baseline);
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toHaveCount(0);
  await expect(page.getByLabel('Both copies started from the selected shared version.')).not.toBeChecked();

  const otherRoots = [encodeBytesField(100, encodeUnsignedVarint(removed.identity))];
  await prepareReview(page,
    syntheticStandaloneSave({ entities: [shared, removed], otherRoots }),
    syntheticStandaloneSave({ entities: [shared, localAddition], otherRoots }),
    syntheticStandaloneSave({ entities: [shared, { ...removed, scale: { x: 2 } }, incomingAddition], otherRoots }));
  await expect(page.getByRole('heading', { name: 'Changes this build cannot combine' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
});

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function nativeFile(name: string, fingerprint: string): Promise<Uint8Array> {
  const bytes = new Uint8Array(await readFile(join(directory!, name)));
  expect(hash(bytes)).toBe(fingerprint);
  return bytes;
}

for (const choice of ['local', 'incoming'] as const) {
  test('native independent branches export accepted ' + (choice === 'local' ? 'delete' : 'keep') + ' bytes through browser review', async ({ page }) => {
    test.skip(!directory, 'Private native regression files are not configured');
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const [base, local, incoming] = await Promise.all([
      nativeFile('MiliSync_Independent_Base.gil', 'ece008b4146c6973ecc48aab0fe27fe1723286d137a33f54cfc07cd52a26c2a7'),
      nativeFile('Native_Local.gil', 'a11df9a9390d80f6c3ee408d70e044a43161810419910d466f172250bca0aa7e'),
      nativeFile('Native_Incoming.gil', '5227ad09fdf559b403a7d2b3bb74d840c9f953a8a82d5d6dfb9441533e561290'),
    ]);
    await prepareReview(page, base, local, incoming);
    const conflict = page.getByRole('group', { name: /delete or keep/ });
    const envelope = page.getByRole('group', { name: /Other save information/ });
    const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
    await expect(page.locator('.structural-review').getByText(/Preserve both additions/)).toBeVisible();
    await expect(exportButton).toBeDisabled();
    await conflict.getByRole('radio', { name: choice === 'local' ? /My copy/ : /Teammate copy/ }).check();
    await expect(exportButton).toBeDisabled();
    await envelope.getByRole('radio', { name: /My copy/ }).check();
    await expect(exportButton).toBeEnabled();
    const output = await exportResult(page);
    expect(hash(output)).toBe(choice === 'local'
      ? '13de2dab0e2547af8975ce557e3efa4c5ec2d2a216b67626034d7d69ab1b4077'
      : '4dab38ef52ff448d35cc580b8c39d848f869bae4e689441ff7f191234adbcf73');
    await page.getByRole('tab', { name: /History/ }).click();
    await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(4);
    expect(pageErrors).toEqual([]);
  });
}
