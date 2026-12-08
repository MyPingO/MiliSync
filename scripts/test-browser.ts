import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startBrowserTestServer, verifyBrowserTestServer } from './browser-test-server.ts';

export interface BrowserTestRunOptions {
  repositoryDirectory?: string;
  argumentsList?: string[];
  environment?: NodeJS.ProcessEnv;
  runnerScript?: string;
}

export async function runBrowserTests(options: BrowserTestRunOptions = {}): Promise<number> {
  const repositoryDirectory = options.repositoryDirectory ?? resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const runnerScript = options.runnerScript ?? createRequire(import.meta.url).resolve('@playwright/test/cli');
  const server = await startBrowserTestServer(join(repositoryDirectory, 'dist'));
  try {
    await verifyBrowserTestServer(server);
    console.log('Browser acceptance build: ' + server.buildFingerprint + ' (' + server.files + ' files, ' + server.bytes + ' bytes)');
    const environment = {
      ...process.env, ...options.environment,
      MILISYNC_BROWSER_TEST_URL: server.url,
      MILISYNC_BROWSER_TEST_TOKEN: server.token,
      MILISYNC_BROWSER_TEST_BUILD_SHA256: server.buildFingerprint,
    };
    const child = spawn(process.execPath, [runnerScript, 'test', ...(options.argumentsList ?? [])], {
      cwd: repositoryDirectory, env: environment, stdio: 'inherit', windowsHide: true,
    });
    let interruption: 'SIGINT' | 'SIGTERM' | undefined;
    let terminationTimer: ReturnType<typeof setTimeout> | undefined;
    const interrupt = (signal: 'SIGINT' | 'SIGTERM'): void => {
      interruption ??= signal;
      child.kill(signal);
      terminationTimer ??= setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    };
    const onInterrupt = (): void => interrupt('SIGINT');
    const onTerminate = (): void => interrupt('SIGTERM');
    process.on('SIGINT', onInterrupt);
    process.on('SIGTERM', onTerminate);
    try {
      return await new Promise<number>((accept, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => {
          const receivedSignal = interruption ?? signal;
          accept(receivedSignal === 'SIGINT' ? 130 : receivedSignal === 'SIGTERM' ? 143 : code ?? 1);
        });
      });
    } finally {
      if (terminationTimer) clearTimeout(terminationTimer);
      process.removeListener('SIGINT', onInterrupt);
      process.removeListener('SIGTERM', onTerminate);
    }
  } finally {
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runBrowserTests({ argumentsList: process.argv.slice(2) }).then(
    code => { process.exitCode = code; },
    error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; },
  );
}
