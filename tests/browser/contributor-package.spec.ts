import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { controlledFixture, controlledFixtureInputs } from '../fixtures/controlled-project-fixtures.ts';
import { readIndependentChangePackage, writeIndependentChangePackage } from '../../src/core/change-package.ts';
import { chooseSave, confirmationLabel, prepareControlledMode } from './controlled-project-support.ts';

test('sharing one contributor package retains its control, selects independent imports, and exports an exact reviewed merge', async ({ page, context }) => {
  const inputs = controlledFixtureInputs();
  await prepareControlledMode(page, inputs);
  await page.getByRole('button', { name: 'Share changes', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share your changes' });
  const editedId = await dialog.getByRole('option', { name: /^Incoming-Edited.gil/ }).first().getAttribute('value');
  await dialog.getByLabel('Version to share', { exact: true }).selectOption(editedId!);
  await dialog.getByLabel(/Include untouched import/).check();
  await dialog.getByRole('button', { name: 'Find saved control', exact: true }).click();
  await expect(dialog.getByLabel('Untouched import', { exact: true }).locator('option:checked')).toContainText('Incoming-Control.gil');
  const exportButton = dialog.getByRole('button', { name: 'Export sharing file', exact: true });
  await expect(exportButton).toBeDisabled();
  await dialog.getByLabel('This is the actual untouched import, exported before edits from the same project.').check();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const bytes = new Uint8Array(await readFile((await (await download).path())!));
  const parsed = readIndependentChangePackage(bytes);
  expect(parsed.baseBytes).toEqual(inputs.baseline);
  expect(parsed.controlBytes).toEqual(inputs.incomingControl);
  expect(parsed.revisionBytes).toEqual(inputs.incomingEdited);

  const receiver = await context.newPage();
  await receiver.goto('/');
  await chooseSave(receiver, receiver.getByRole('button', { name: 'Open a GIL save' }), 'Shared.gil', inputs.baseline);
  await chooseSave(receiver, receiver.getByRole('button', { name: 'Import teammate copy' }), 'Contributor.milisync', bytes);
  await expect(receiver.getByRole('radio', { name: /Independent imports/ })).toBeChecked();
  await expect(receiver.getByLabel('Teammate untouched import', { exact: true }).locator('option:checked')).toContainText('Untouched import (shared package)');
  await expect(receiver.getByLabel(confirmationLabel)).not.toBeChecked();
  await chooseSave(receiver, receiver.getByRole('button', { name: 'My copy: import edited copy', exact: true }), 'Local-Edited.gil', inputs.localEdited);
  await chooseSave(receiver, receiver.getByRole('button', { name: 'My untouched import: import control', exact: true }), 'Local-Control.gil', inputs.localControl);
  const compare = receiver.getByRole('button', { name: 'Compare changes', exact: true });
  await expect(compare).toBeDisabled();
  await receiver.getByLabel(confirmationLabel).check();
  await compare.click();
  await expect(receiver.getByRole('region', { name: 'Control snapshot verification' })).toBeVisible();
  const mergedDownload = receiver.waitForEvent('download');
  await receiver.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  expect(new Uint8Array(await readFile((await (await mergedDownload).path())!))).toEqual(
    controlledFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n' }));
  await receiver.close();
});

test('package control association is invalidated when the baseline changes and never confirms provenance automatically', async ({ page }) => {
  const inputs = controlledFixtureInputs();
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Shared.gil', inputs.baseline);
  const packageBytes = writeIndependentChangePackage({ projectName: 'Shared', label: 'Teammate edits', createdAt: '2026-12-12T00:00:00.000Z',
    baseBytes: inputs.baseline, controlBytes: inputs.incomingControl, revisionBytes: inputs.incomingEdited });
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Contributor.milisync', packageBytes);
  const baseSelector = page.getByLabel('Shared starting version', { exact: true });
  const originalBase = await baseSelector.inputValue();
  const edited = await page.getByLabel('Teammate copy', { exact: true }).inputValue();
  const control = page.getByLabel('Teammate untouched import', { exact: true });
  await expect(control.locator('option:checked')).toContainText('Untouched import (shared package)');
  await baseSelector.selectOption(edited);
  await expect(control).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
  await baseSelector.selectOption(originalBase);
  await expect(control.locator('option:checked')).toContainText('Untouched import (shared package)');
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
});

test('an invalid package or unmatched starting version imports neither snapshot', async ({ page }) => {
  const inputs = controlledFixtureInputs();
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Shared.gil', inputs.baseline);
  const options = { projectName: 'Shared', label: 'Teammate edits', createdAt: '2026-12-12T00:00:00.000Z',
    baseBytes: inputs.baseline, controlBytes: inputs.incomingControl, revisionBytes: inputs.incomingEdited };
  const wrongBase = writeIndependentChangePackage({ ...options, baseBytes: controlledFixture({ opaqueValue: 999n }) });
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Wrong-base.milisync', wrongBase);
  await expect(page.getByRole('alert')).toContainText('missing from this project');
  const damaged = writeIndependentChangePackage(options);
  damaged[damaged.length - 5] ^= 1;
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Damaged.milisync', damaged);
  await expect(page.getByRole('alert')).toContainText('integrity check');
  await expect(page.getByRole('navigation', { name: 'Projects' })).toContainText('1 version');
});
