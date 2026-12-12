import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { controlledFixture } from '../fixtures/controlled-project-fixtures.ts';
import { gameplayFixture, gameplayFixtureInputs } from '../fixtures/gameplay-value-fixtures.ts';
import { graphFixture, graphFixtureInputs } from '../fixtures/graph-structure-fixtures.ts';
import { chooseSave, confirmationLabel, prepareControlledMode } from './controlled-project-support.ts';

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

test('saved controls can be discovered from History and still require untouched-import confirmation', async ({ page }) => {
  await prepareControlledMode(page);
  const localSelector = page.getByLabel('My untouched import', { exact: true });
  const incomingSelector = page.getByLabel('Teammate untouched import', { exact: true });
  await localSelector.selectOption('');
  await incomingSelector.selectOption('');
  await page.getByRole('button', { name: 'Find saved controls', exact: true }).click();
  await expect(localSelector.locator('option:checked')).toContainText('Local-Control.gil');
  await expect(incomingSelector.locator('option:checked')).toContainText('Incoming-Control.gil');
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Control snapshot verification' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(
    controlledFixture({ position: 8, firstSource: 'return 11\n', secondSource: 'return 22\n' }));
});

test('saved-control discovery leaves ambiguous controls unselected rather than guessing', async ({ page }) => {
  await prepareControlledMode(page);
  await chooseSave(page, page.getByRole('button', { name: 'My untouched import: import control', exact: true }),
    'Another-Control.gil', controlledFixture({ projectIdentity: 101n, descriptorValue: 211n }));
  await page.getByRole('button', { name: 'Find saved controls', exact: true }).click();
  await expect(page.getByText(/2 compatible controls; choose manually/)).toBeVisible();
  await expect(page.getByLabel('My untouched import', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Teammate untouched import', { exact: true }).locator('option:checked')).toContainText('Incoming-Control.gil');
  await expect(page.getByRole('button', { name: 'Compare changes', exact: true })).toBeDisabled();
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

test('complete graph changes combine with the scene, Lua and linked gameplay edits through browser export', async ({ page }) => {
  await prepareControlledMode(page, graphFixtureInputs());
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const graphs = page.getByRole('region', { name: 'Graph changes', exact: true });
  await expect(graphs).toContainText('First graph');
  await expect(page.getByRole('region', { name: 'Graph layout changes', exact: true })).toContainText('Second graph');
  await expect(graphs).toContainText('1 added node');
  await expect(page.getByRole('region', { name: 'Gameplay value changes' })).toContainText('101');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(graphFixture({ position: 8, firstSource: 'return 11\n',
    secondSource: 'return 22\n', maximum: 101, firstGraph: { addNode: true }, secondGraph: { moveFirstNode: 20 } }));
});

test('graph and linked-value conflicts gate export and are invalidated by new inputs', async ({ page }, testInfo) => {
  await prepareControlledMode(page, { ...graphFixtureInputs(),
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { addNode: true }, maximum: 101 }),
    incomingEdited: graphFixture({ projectIdentity: 102n, firstGraph: { moveFirstNode: 20 }, maximum: 102 }),
  });
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const graphs = page.getByRole('region', { name: 'Graph conflicts' });
  const values = page.getByRole('region', { name: 'Gameplay value conflicts' });
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(exportButton).toBeDisabled();
  await graphs.getByRole('radio', { name: /Teammate copy/ }).check();
  await expect(exportButton).toBeDisabled();
  await values.getByRole('radio', { name: /My copy/ }).check();
  await expect(exportButton).toBeEnabled();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await graphs.screenshot({ path: testInfo.outputPath('graph-conflicts-wide.png') });
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 900);
  await graphs.screenshot({ path: testInfo.outputPath('graph-conflicts-compact.png') });
  const download = page.waitForEvent('download');
  await exportButton.click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(graphFixture({ firstGraph: { moveFirstNode: 20 }, maximum: 101 }));
  const sharedVersion = await page.getByLabel('Shared starting version', { exact: true }).inputValue();
  await page.getByLabel('My copy', { exact: true }).selectOption(sharedVersion);
  await expect(graphs).toHaveCount(0);
  await expect(exportButton).toHaveCount(0);
  await expect(page.getByLabel(confirmationLabel)).not.toBeChecked();
});

test('unrelated graph layout changes retain existing primitive review and exact values', async ({ page }) => {
  await prepareControlledMode(page, {
    baseline: graphFixture({ firstGraph: { graphExtra: true } }),
    localControl: graphFixture({ projectIdentity: 101n, firstGraph: { graphExtra: true } }),
    incomingControl: graphFixture({ projectIdentity: 102n, firstGraph: { graphExtra: true } }),
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { graphExtra: true, variableValue: 6 } }),
    incomingEdited: graphFixture({ projectIdentity: 102n, firstGraph: { graphExtra: true }, secondGraph: { moveFirstNode: 20 } }),
    confirmedUntouchedControls: true,
  });
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Gameplay value changes' })).toContainText('First graph · Countdown');
  await expect(page.getByRole('region', { name: 'Graph layout changes', exact: true })).toContainText('Second graph');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export merged GIL', exact: true }).click();
  const outputPath = await (await download).path();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(graphFixture({ firstGraph: { graphExtra: true, variableValue: 6 }, secondGraph: { moveFirstNode: 20 } }));
});

test('a blocked comparison shows changed resources and clears its report when inputs change', async ({ page }, testInfo) => {
  await prepareControlledMode(page, { ...graphFixtureInputs(),
    localEdited: graphFixture({ projectIdentity: 101n, firstGraph: { graphExtra: true } }),
  });
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('My copy:');
  const report = page.getByRole('region', { name: 'Changed resources' });
  await expect(report).toContainText('First graph');
  await expect(report).toContainText('Coverage is partial');
  await expect(page.getByRole('button', { name: 'Export merged GIL', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 900);
  await report.screenshot({ path: testInfo.outputPath('blocked-resources-compact.png') });
  const sharedVersion = await page.getByLabel('Shared starting version', { exact: true }).inputValue();
  await page.getByLabel('My copy', { exact: true }).selectOption(sharedVersion);
  await expect(report).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('competing Lua and linked gameplay values require both choices and preserve selected script bytes', async ({ page }, testInfo) => {
  const inputs = gameplayFixtureInputs();
  await prepareControlledMode(page, { ...inputs,
    localEdited: gameplayFixture({ projectIdentity: 101n, firstSource: 'return 11\n', maximum: 101, position: 8 }),
    incomingEdited: gameplayFixture({ projectIdentity: 102n, firstSource: 'return "<script>"\n', maximum: 102, secondSource: 'return 22\n' }),
  });
  await page.getByLabel(confirmationLabel).check();
  await page.getByRole('button', { name: 'Compare changes', exact: true }).click();
  const scripts = page.getByRole('region', { name: 'Lua source conflicts', exact: true });
  const values = page.getByRole('region', { name: 'Gameplay value conflicts', exact: true });
  const exportButton = page.getByRole('button', { name: 'Export merged GIL', exact: true });
  await expect(scripts).toContainText('FirstScript');
  await expect(exportButton).toBeDisabled();
  await scripts.getByRole('radio', { name: /Teammate copy/ }).check();
  await scripts.getByText('View complete source', { exact: true }).nth(2).click();
  await expect(scripts.locator('pre')).toContainText('return "<script>"');
  await expect(scripts.locator('pre script')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await scripts.screenshot({ path: testInfo.outputPath('lua-source-conflicts-wide.png') });
  await page.setViewportSize({ width: 900, height: 1000 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 900);
  await scripts.screenshot({ path: testInfo.outputPath('lua-source-conflicts-compact.png') });
  await expect(exportButton).toBeDisabled();
  await values.getByRole('radio', { name: /My copy/ }).check();
  await expect(exportButton).toBeEnabled();
  const download = page.waitForEvent('download');
  await exportButton.click();
  const outputPath = await (await download).path();
  expect(outputPath).toBeTruthy();
  expect(new Uint8Array(await readFile(outputPath!))).toEqual(gameplayFixture({
    firstSource: 'return "<script>"\n', secondSource: 'return 22\n', maximum: 101, position: 8,
  }));
});
