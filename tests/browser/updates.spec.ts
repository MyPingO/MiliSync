import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

interface UpdateResponse {
  enabled: boolean;
  currentVersion: string;
  available: { version: string; notes: string } | null;
}

interface ProgressMessage {
  phase: 'downloading' | 'verifying' | 'installing';
  downloadedBytes: number;
  totalBytes: number | null;
}

interface UpdateTestState {
  response: UpdateResponse;
  checkFailure: string | null;
  checkCount: number;
  installVersions: string[];
  progress: (message: ProgressMessage) => void;
  failInstall: (message: string) => void;
}

type UpdateTestWindow = Window & { updateTestState: UpdateTestState };

async function mockDesktopUpdates(page: Page, options: { available?: boolean; enabled?: boolean; failure?: string } = {}) {
  await page.addInitScript(configuration => {
    const callbacks = new Map<number, (message: unknown) => void>();
    let nextCallbackIdentity = 1;
    let progressChannel: { onmessage: (message: ProgressMessage) => void } | undefined;
    let rejectInstallation: ((error: Error) => void) | undefined;
    const state: UpdateTestState = {
      response: {
        enabled: configuration.enabled ?? true,
        currentVersion: '0.3.0',
        available: configuration.available ? {
          version: '0.3.1',
          notes: 'Updates install in place.\nPreserves local history.\n<img src=x onerror=alert(1)>',
        } : null,
      },
      checkFailure: configuration.failure ?? null,
      checkCount: 0,
      installVersions: [],
      progress: message => progressChannel?.onmessage(message),
      failInstall: message => rejectInstallation?.(new Error(message)),
    };
    Object.assign(window, {
      isTauri: true,
      updateTestState: state,
      __TAURI_INTERNALS__: {
        transformCallback: (callback: (message: unknown) => void) => {
          const identity = nextCallbackIdentity++;
          callbacks.set(identity, callback);
          return identity;
        },
        unregisterCallback: (identity: number) => callbacks.delete(identity),
        invoke: async (command: string, payload: Record<string, unknown>) => {
          if (command === 'get_workspace') return { projects: [], archivedProjects: [], storagePath: 'Test workspace' };
          if (command === 'plugin:event|listen') return payload.handler;
          if (command === 'plugin:event|unlisten') return;
          if (command === 'check_for_updates') {
            state.checkCount += 1;
            if (state.checkFailure) throw new Error(state.checkFailure);
            return structuredClone(state.response);
          }
          if (command === 'install_update') {
            state.installVersions.push(String(payload.expectedVersion));
            progressChannel = payload.progress as typeof progressChannel;
            return new Promise((_resolve, reject) => { rejectInstallation = reject; });
          }
          throw new Error(`Unexpected desktop command: ${command}`);
        },
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (_event: string, identity: number) => callbacks.delete(identity),
      },
    });
  }, options);
}

test('an available update is reviewed without downloading until installation is requested', async ({ page }) => {
  await mockDesktopUpdates(page, { available: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Update available 0.3.1' }).click();
  const dialog = page.getByRole('dialog', { name: 'MiliSync updates' });
  await expect(dialog.getByRole('heading', { name: 'Version 0.3.1 is available' })).toBeVisible();
  await expect(dialog.getByText('<img src=x onerror=alert(1)>', { exact: false })).toBeVisible();
  await expect(dialog.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.installVersions)).toEqual([]);
  await mkdir('validation/screenshots', { recursive: true });
  await page.screenshot({ path: 'validation/screenshots/updater-wide.png', fullPage: true });
  await page.setViewportSize({ width: 900, height: 650 });
  await expect(dialog.getByRole('button', { name: 'Install and restart' })).toBeVisible();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: 'validation/screenshots/updater-compact.png', fullPage: true });
  await dialog.getByRole('button', { name: 'Later' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.installVersions)).toEqual([]);
  await expect(page.getByRole('button', { name: 'Open a GIL save' })).toBeEnabled();
});

test('an offline update check leaves project access usable and supports retry', async ({ page }) => {
  await mockDesktopUpdates(page, { failure: 'The release server could not be reached.' });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.checkCount)).toBe(1);
  await expect(page.getByRole('button', { name: 'Open a GIL save' })).toBeEnabled();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  const dialog = page.getByRole('dialog', { name: 'MiliSync updates' });
  await expect(dialog.getByRole('alert')).toContainText('The release server could not be reached.');
  await page.evaluate(() => { (window as unknown as UpdateTestWindow).updateTestState.checkFailure = null; });
  await dialog.getByRole('button', { name: 'Check again' }).click();
  await expect(dialog.getByText("You're using the latest available version.")).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Install and restart' })).toHaveCount(0);
});

test('installation sends the reviewed version, reports progress, and recovers from verification failure', async ({ page }) => {
  await mockDesktopUpdates(page, { available: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Update available 0.3.1' }).click();
  const dialog = page.getByRole('dialog', { name: 'MiliSync updates' });
  await dialog.getByRole('button', { name: 'Install and restart' }).click();
  expect(await page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.installVersions)).toEqual(['0.3.1']);
  await expect(dialog.getByRole('button', { name: 'Install and restart' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Later' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.progress({ phase: 'downloading', downloadedBytes: 512, totalBytes: 1024 }));
  await expect(dialog.locator('progress')).toHaveAttribute('value', '512');
  await expect(dialog.locator('progress')).toHaveAttribute('max', '1024');
  await page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.progress({ phase: 'verifying', downloadedBytes: 0, totalBytes: null }));
  await expect(dialog.getByRole('status')).toContainText('Verifying the downloaded update');
  await page.evaluate(() => (window as unknown as UpdateTestWindow).updateTestState.failInstall('The update signature is invalid.'));
  await expect(dialog.getByRole('alert')).toContainText('The update signature is invalid.');
  await expect(dialog.getByRole('button', { name: 'Install and restart' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Check again' }).click();
  await expect(dialog.getByRole('button', { name: 'Install and restart' })).toBeEnabled();
});

test('a development build explains unavailable signing without offering installation', async ({ page }) => {
  await mockDesktopUpdates(page, { enabled: false });
  await page.goto('/');
  await page.getByRole('button', { name: 'Check for updates' }).click();
  const dialog = page.getByRole('dialog', { name: 'MiliSync updates' });
  await expect(dialog.getByText('This development build is not configured for signed updates.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Install and restart' })).toHaveCount(0);
});
