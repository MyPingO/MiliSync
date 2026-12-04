import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { syntheticProjectGil } from '../fixtures/project-ui-fixtures.ts';

async function chooseSave(page: Page, trigger: Locator, name: string, bytes: Uint8Array): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
}

async function openProject(page: Page, bytes: Uint8Array): Promise<void> {
  await page.goto('/');
  await chooseSave(page, page.getByRole('button', { name: 'Open a GIL save' }), 'Game Workshop.gil', bytes);
  await expect(page.getByRole('heading', { name: 'Game Workshop', exact: true })).toBeVisible();
}

async function prepareCopies(page: Page, base: Uint8Array, local: Uint8Array, incoming: Uint8Array): Promise<void> {
  await openProject(page, base);
  await page.getByLabel('Create a checkpoint').fill('Local game edits');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Game Workshop.gil', local);
  await chooseSave(page, page.getByRole('button', { name: 'Import teammate copy' }), 'Teammate.gil', incoming);
  await expect(page.getByRole('heading', { name: 'Two copies. One next version.' })).toBeVisible();
  await page.getByLabel('Both copies started from the selected shared version.').check();
}

async function compareProjectCopies(page: Page): Promise<void> {
  await page.getByRole('radio', { name: /Game copy \+ object transforms/ }).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
}

async function exportResult(page: Page): Promise<Uint8Array> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  return new Uint8Array(await readFile(outputPath!));
}

function fingerprint(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 12);
}

test('project inventory is lazy, keeps scripts inert, and refreshes the selected saved version', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const base = syntheticProjectGil({ scriptSource: 'window.miliSyncInspectionExecuted = true;' });
  await openProject(page, base);
  const contents = page.getByRole('region', { name: 'Project contents', exact: true });
  const table = contents.getByRole('table', { name: 'Project content coverage' });
  await expect(table).toHaveCount(0);
  await contents.getByRole('button', { name: 'Inspect project', exact: true }).click();
  await expect(table).toBeVisible();
  await expect(table.getByRole('row', { name: /User interface/ })).toContainText('2 UI nodes · 1 root · 1 script link');
  await expect(table.getByRole('row', { name: /Node graphs and variables/ })).toContainText('1 graph · 2 nodes · 1 graph variable');
  await expect(table.getByRole('row', { name: /Lua scripts/ })).toContainText('2 scripts');
  await expect(contents.getByText(fingerprint(base), { exact: true })).toBeVisible();
  await expect(page.getByText('window.miliSyncInspectionExecuted = true;', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { miliSyncInspectionExecuted?: boolean }).miliSyncInspectionExecuted)).toBeUndefined();

  await mkdir('validation/screenshots', { recursive: true });
  for (const viewport of [{ width: 1440, height: 900, label: 'wide' }, { width: 900, height: 650, label: 'compact' }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await table.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await table.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: `validation/screenshots/project-contents-${viewport.label}.png`, fullPage: true });
  }

  const changed = syntheticProjectGil({ scriptSource: 'return "A different saved script"\n' });
  await page.getByLabel('Create a checkpoint').fill('Changed game copy');
  await chooseSave(page, page.getByRole('button', { name: 'Save', exact: true }), 'Game Workshop.gil', changed);
  const versionSelector = contents.getByRole('combobox', { name: 'Version to inspect' });
  const changedVersion = await versionSelector.getByRole('option', { name: /^Changed game copy/ }).getAttribute('value');
  expect(changedVersion).toBeTruthy();
  await versionSelector.selectOption(changedVersion!);
  await expect(table).toHaveCount(0);
  await contents.getByRole('button', { name: 'Inspect project', exact: true }).click();
  await expect(contents.getByText(fingerprint(changed), { exact: true })).toBeVisible();
  await contents.getByRole('button', { name: 'Refresh inspection', exact: true }).click();
  await expect(contents.getByRole('button', { name: 'Refresh inspection', exact: true })).toBeEnabled();
  await expect(contents.getByText(fingerprint(changed), { exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

for (const gameSource of ['local', 'incoming'] as const) {
  test(`preview preserves the complete ${gameSource} game copy and exports the opposite object edit exactly`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const base = syntheticProjectGil();
    const game = syntheticProjectGil({ scriptSource: 'return "Preserved gameplay edit"\n' });
    const scene = syntheticProjectGil({ entities: [{ name: 'Review platform', position: { x: 18 } }] });
    await prepareCopies(page, base, gameSource === 'local' ? game : scene, gameSource === 'local' ? scene : game);
    await expect(page.getByRole('radio', { name: /^Scene changes/ })).toBeChecked();
    await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Changes this build cannot combine' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();

    await compareProjectCopies(page);
    const preservation = page.getByRole('region', { name: 'Preserved game changes' });
    await expect(preservation.getByRole('heading', { name: 'Game changes kept together' })).toBeVisible();
    await expect(preservation).toContainText(gameSource === 'local'
      ? 'My copy supplies the complete game data.' : 'Teammate copy supplies the complete game data.');
    await expect(preservation).toContainText('Lua scripts');
    await expect(page.getByText(/This new mode still needs an import and gameplay check/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeEnabled();

    if (gameSource === 'local') {
      await mkdir('validation/screenshots', { recursive: true });
      for (const viewport of [{ width: 1440, height: 900, label: 'wide' }, { width: 900, height: 650, label: 'compact' }]) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await preservation.scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(await preservation.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        await page.screenshot({ path: `validation/screenshots/project-merge-${viewport.label}.png`, fullPage: true });
      }
    }

    const expected = syntheticProjectGil({
      scriptSource: 'return "Preserved gameplay edit"\n',
      entities: [{ name: 'Review platform', position: { x: 18 } }],
    });
    expect(await exportResult(page)).toEqual(expected);
    await page.getByRole('tab', { name: /History/ }).click();
    await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(4);
    expect(pageErrors).toEqual([]);
  });
}

test('different broader edits in both game copies stay blocked in preview', async ({ page }) => {
  await prepareCopies(page, syntheticProjectGil(),
    syntheticProjectGil({ scriptSource: 'return "Local gameplay"\n' }),
    syntheticProjectGil({ interfaceText: 'Incoming interface change' }));
  await compareProjectCopies(page);
  await expect(page.getByRole('heading', { name: 'Changes this build cannot combine' })).toBeVisible();
  await expect(page.getByText(/Both copies contain broader project edits/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Preserved game changes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
  await page.getByRole('tab', { name: /History/ }).click();
  await expect(page.getByRole('button', { name: /Export copy of/ })).toHaveCount(3);
});

test('game-copy preview requires a whole-vector conflict choice and invalidates the review when inputs change', async ({ page }) => {
  const source = 'return "Gameplay stays with my copy"\n';
  await prepareCopies(page, syntheticProjectGil(),
    syntheticProjectGil({ scriptSource: source, entities: [{ name: 'Review platform', position: { x: 11 } }] }),
    syntheticProjectGil({ entities: [{ name: 'Review platform', position: { x: 17 } }] }));
  await compareProjectCopies(page);
  const conflict = page.getByRole('group', { name: /Review platform · position/ });
  await expect(conflict).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeDisabled();
  await conflict.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toBeEnabled();
  expect(await exportResult(page)).toEqual(syntheticProjectGil({
    scriptSource: source, entities: [{ name: 'Review platform', position: { x: 17 } }],
  }));
  const baseRevision = await page.getByLabel('Shared starting version').inputValue();
  await page.getByRole('combobox', { name: 'My copy', exact: true }).selectOption(baseRevision);
  await expect(page.getByRole('button', { name: 'Export merged GIL' })).toHaveCount(0);
  await expect(page.getByLabel('Both copies started from the selected shared version.')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
});
