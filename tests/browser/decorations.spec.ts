import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { parseGil } from '../../src/core/gil.ts';
import { parseDecorationTrialSource } from '../../src/core/decoration-trial-source.ts';
import { encodeUnsignedField } from '../../src/core/vendor/binary/wire.ts';
import { decorationUiFixture, decorationUiIdentities } from '../fixtures/decoration-ui-fixtures.ts';

async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const fileChooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await fileChooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

async function prepareReview(page: Page, base: Uint8Array, local: Uint8Array, incoming: Uint8Array): Promise<void> {
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Decoration Workshop.gil', base);
  await expect(page.getByRole('heading', { name: 'Decoration Workshop', exact: true })).toBeVisible();
  await page.getByLabel('Create a checkpoint').fill('Local decoration edits');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Decoration Workshop.gil', local);
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Teammate.gil', incoming);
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

test('normal review combines named decorations and an unrelated object into one exported GIL', async ({ page }) => {
  const browserErrors: string[] = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  await prepareReview(page, decorationUiFixture(),
    decorationUiFixture({ firstPosition: { x: 8 }, unrelatedPosition: { x: 12 } }),
    decorationUiFixture({ firstRotation: { y: 15 }, firstScale: { x: 1.25, y: 1.25, z: 1.25 }, secondPosition: { z: 5 } }));
  const localChanges = page.getByRole('region', { name: 'Changes in my copy', exact: true });
  await expect(localChanges.getByText('Workshop torch · position', { exact: true })).toBeVisible();
  await expect(localChanges.getByText('Lantern · position', { exact: true })).toBeVisible();
  await expect(localChanges.getByText(`Decoration ${decorationUiIdentities.firstDecoration} in North platform · Local to parent`, { exact: true })).toBeVisible();
  await expect(page.getByText('Decoration values are relative to their parent. The parent must stay unchanged in both copies.')).toBeVisible();
  await expect(page.getByText('Ready to export a merged copy', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeEnabled();
  const output = await exportResult(page);
  const decorations = parseDecorationTrialSource(output).decorations;
  const first = decorations.find(child => child.decorationId === decorationUiIdentities.firstDecoration.toString())!;
  const second = decorations.find(child => child.decorationId === decorationUiIdentities.secondDecoration.toString())!;
  expect(first.transform).toEqual({ position: { x: 8, y: 0, z: 0 }, rotation: { x: 0, y: 15, z: 0 }, scale: { x: 1.25, y: 1.25, z: 1.25 } });
  expect(second.transform!.position).toEqual({ x: 4, y: 0, z: 5 });
  expect(parseGil(output).entities.find(entity => entity.object.entityId === decorationUiIdentities.unrelatedObject.toString())!.object.transform!.position.x).toBe(12);
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(4);
  expect(browserErrors).toEqual([]);
});

test('same-name children under different parents retain separate whole-vector choices and review invalidation', async ({ page }) => {
  await prepareReview(page, decorationUiFixture(),
    decorationUiFixture({ firstPosition: { x: 8 }, secondPosition: { x: 9 } }),
    decorationUiFixture({ firstPosition: { y: 2 }, secondPosition: { y: 3 } }));
  const firstConflict = page.getByRole('group', { name: /Lantern · position.*North platform/ });
  const secondConflict = page.getByRole('group', { name: /Lantern · position.*South platform/ });
  await expect(firstConflict).toBeVisible();
  await expect(secondConflict).toBeVisible();
  await expect(firstConflict.locator('.vector-value')).toHaveCount(3);
  await expect(secondConflict.locator('.vector-value')).toHaveCount(3);
  await firstConflict.getByRole('radio', { name: /My copy/ }).check();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
  await secondConflict.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeEnabled();
  const decorations = parseDecorationTrialSource(await exportResult(page)).decorations;
  expect(decorations[0]!.transform!.position).toEqual({ x: 8, y: 0, z: 0 });
  expect(decorations[1]!.transform!.position).toEqual({ x: 4, y: 3, z: 0 });
  const baselineId = await page.getByLabel('Shared starting version').inputValue();
  await page.getByRole('combobox', { name: 'My copy', exact: true }).selectOption(baselineId);
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toHaveCount(0);
  await expect(page.getByLabel('Both copies started from the selected shared version.')).not.toBeChecked();
});

test('a single edited same-name sibling shows its stable identity in the review and conflict', async ({ page }) => {
  await prepareReview(page, decorationUiFixture({ sharedParent: true }),
    decorationUiFixture({ sharedParent: true, firstPosition: { x: 8 } }),
    decorationUiFixture({ sharedParent: true, firstPosition: { y: 3 } }));
  const identity = decorationUiIdentities.firstDecoration.toString();
  const localChanges = page.getByRole('region', { name: 'Changes in my copy', exact: true });
  await expect(localChanges.getByText('Lantern · position', { exact: true })).toBeVisible();
  await expect(localChanges.getByText(`Decoration ${identity} in North platform · Local to parent`, { exact: true })).toBeVisible();
  const conflict = page.getByRole('group', { name: new RegExp(`Lantern · position.*Decoration ${identity} in North platform`) });
  await expect(conflict).toBeVisible();
  await expect(page.getByRole('group', { name: new RegExp(decorationUiIdentities.secondDecoration.toString()) })).toHaveCount(0);
  await conflict.getByRole('radio', { name: /My copy/ }).check();
  const decorations = parseDecorationTrialSource(await exportResult(page)).decorations;
  expect(decorations[0]!.transform!.position).toEqual({ x: 8, y: 0, z: 0 });
  expect(decorations[1]!.transform!.position).toEqual({ x: 4, y: 0, z: 0 });
});

test('unsupported decoration metadata and parent changes stay visible and block export', async ({ page }) => {
  const metadata = encodeUnsignedField(1, 1n);
  await prepareReview(page, decorationUiFixture({ firstMetadata: metadata }),
    decorationUiFixture({ firstMetadata: metadata, firstPosition: { x: 8 } }),
    decorationUiFixture({ firstMetadata: metadata, secondRotation: { y: 15 } }));
  await expect(page.getByRole('heading', { name: 'Changes this build cannot combine' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
  await expect(page.getByText('This result cannot be exported.', { exact: false })).toBeVisible();
  await prepareReview(page, decorationUiFixture(),
    decorationUiFixture({ firstParentPosition: { x: 3 } }), decorationUiFixture({ firstPosition: { x: 8 } }));
  await expect(page.getByRole('heading', { name: 'Changes this build cannot combine' })).toBeVisible();
  await expect(page.locator('.blockers-panel')).toContainText(/parent/i);
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
});

test('duplicate parent names and long labels remain identifiable at wide and compact widths', async ({ page }) => {
  const names = { firstName: `Lantern ${'LongChildName'.repeat(8)}`, secondName: `Lantern ${'LongChildName'.repeat(8)}`,
    firstParentName: `Platform ${'LongParentName'.repeat(8)}`, secondParentName: `Platform ${'LongParentName'.repeat(8)}` };
  await prepareReview(page, decorationUiFixture(names),
    decorationUiFixture({ ...names, firstPosition: { x: 8 }, secondPosition: { x: 9 } }),
    decorationUiFixture({ ...names, firstPosition: { y: 2 }, secondPosition: { y: 3 } }));
  const firstConflict = page.getByRole('group', { name: new RegExp(decorationUiIdentities.firstParent.toString()) });
  const secondConflict = page.getByRole('group', { name: new RegExp(decorationUiIdentities.secondParent.toString()) });
  await expect(firstConflict).toBeVisible();
  await expect(secondConflict).toBeVisible();
  await mkdir('validation/screenshots', { recursive: true });
  for (const viewport of [{ width: 1440, height: 900, label: 'wide' }, { width: 900, height: 650, label: 'compact' }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await expect(firstConflict.getByRole('radio', { name: /Shared version/ })).toBeVisible();
    await expect(secondConflict.getByRole('radio', { name: /Teammate copy/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await firstConflict.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await secondConflict.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await firstConflict.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `validation/screenshots/merge-decorations-${viewport.label}.png`, fullPage: true });
  }
});
