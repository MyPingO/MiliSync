import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { syntheticStandaloneSave } from '../fixtures/standalone-addition-fixtures.ts';

async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

test('remove is reversible and retains every saved version in the preview workspace', async ({ page }) => {
  await page.goto('/');
  const baseline = syntheticStandaloneSave({ entities: [{ identity: 0x40401000n, name: 'Archive fixture' }] });
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Archive Trial.gil', baseline);
  await expect(page.getByRole('heading', { name: 'Archive Trial', exact: true })).toBeVisible();
  await page.getByLabel('Create a checkpoint').fill('Local changes');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Archive Trial.gil',
    syntheticStandaloneSave({ entities: [{ identity: 0x40401000n, name: 'Archive fixture', position: { x: 3 } }] }));
  await expect(page.getByRole('tab', { name: /History/ })).toContainText('2');
  await page.getByRole('button', { name: 'Remove project', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Remove project?' });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText('No source files or saved versions will be deleted.');
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Archive Trial', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove project', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Remove project', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Archive Trial', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open a GIL save' })).toBeVisible();
  await page.getByText('Archived projects', { exact: false }).filter({ has: page.locator('span') }).first().click();
  await page.getByRole('button', { name: 'Restore Archive Trial' }).click();
  await expect(page.getByRole('heading', { name: 'Archive Trial', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(2);
  await expect(page.getByText('Local changes', { exact: true })).toBeVisible();
});
