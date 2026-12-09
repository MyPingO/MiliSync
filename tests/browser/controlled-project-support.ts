import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { ControlledProjectInputs } from '../../src/core/controlled-project-inputs.ts';
import { controlledFixtureInputs } from '../fixtures/controlled-project-fixtures.ts';

export const confirmationLabel = 'Both controls came from the shared starting version, before edits, and each edited copy came from its respective imported project without reimporting.';

export async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

export async function prepareControlledMode(page: Page, inputs: ControlledProjectInputs = controlledFixtureInputs()): Promise<void> {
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
