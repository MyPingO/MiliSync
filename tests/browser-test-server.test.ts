import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { browserTestIdentityFromEnvironment, startBrowserTestServer, verifyBrowserTestServer } from '../scripts/browser-test-server.ts';
import { runBrowserTests } from '../scripts/test-browser.ts';

function temporaryBuild(context: TestContext): { directory: string; build: string } {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-browser-'));
  const build = join(directory, 'dist');
  mkdirSync(join(build, 'assets'), { recursive: true });
  writeFileSync(join(build, 'index.html'), '<!doctype html><title>Production fixture</title>');
  writeFileSync(join(build, 'assets', 'app.js'), 'globalThis.fixture = 1;');
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, build };
}

async function rawRequest(url: string, path: string, method = 'GET'): Promise<{ status: number; body: string }> {
  return new Promise((accept, reject) => {
    const address = new URL(url);
    const pending = request({ hostname: address.hostname, port: address.port, path, method }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => accept({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    pending.on('error', reject);
    pending.end();
  });
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((accept, reject) => {
    server.close(error => error ? reject(error) : accept());
    server.closeAllConnections();
  });
}

function childRunner(directory: string, exitCode: number, keepAlive = false): string {
  const script = join(directory, 'browser-child.mjs');
  writeFileSync(script, `import { writeFileSync } from 'node:fs';
const identity = {
  url: process.env.MILISYNC_BROWSER_TEST_URL,
  token: process.env.MILISYNC_BROWSER_TEST_TOKEN,
  buildFingerprint: process.env.MILISYNC_BROWSER_TEST_BUILD_SHA256,
};
const response = await fetch(identity.url + '/__milisync_browser_test_identity__', {
  headers: { 'x-milisync-browser-token': identity.token },
});
const actualIdentity = await response.json();
if (!response.ok || actualIdentity.token !== identity.token || actualIdentity.buildFingerprint !== identity.buildFingerprint) process.exit(99);
writeFileSync(process.env.MILISYNC_TEST_CHILD_RESULT, JSON.stringify({ ...identity, arguments: process.argv.slice(2), processId: process.pid }));
${keepAlive ? 'setInterval(() => {}, 1000);' : 'process.exitCode = ' + exitCode + ';'}
`);
  return script;
}

test('owned production server verifies its token and exact build fingerprint', async context => {
  const fixture = temporaryBuild(context);
  const server = await startBrowserTestServer(fixture.build);
  context.after(() => server.close());
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(server.token, /^[a-f0-9]{64}$/);
  assert.match(server.buildFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(server.files, 2);
  await verifyBrowserTestServer(server);
  await assert.rejects(verifyBrowserTestServer({ ...server, token: 'a'.repeat(64) }), /ownership/);
  await assert.rejects(verifyBrowserTestServer({ ...server, buildFingerprint: 'b'.repeat(64) }), /fingerprint/);
  const response = await fetch(server.url + '/__milisync_browser_test_identity__');
  assert.equal(response.status, 403);
  await server.close();
  await server.close();
  await assert.rejects(fetch(server.url));
});

test('production assets remain immutable when the build on disk changes', async context => {
  const fixture = temporaryBuild(context);
  const originalIndex = readFileSync(join(fixture.build, 'index.html'), 'utf8');
  const server = await startBrowserTestServer(fixture.build);
  context.after(() => server.close());
  writeFileSync(join(fixture.build, 'index.html'), 'Different build');
  rmSync(join(fixture.build, 'assets', 'app.js'));
  writeFileSync(join(fixture.build, 'new.js'), 'New file');
  assert.equal(await (await fetch(server.url + '/?source=acceptance')).text(), originalIndex);
  const asset = await fetch(server.url + '/assets/app.js');
  assert.equal(await asset.text(), 'globalThis.fixture = 1;');
  assert.match(asset.headers.get('content-type') ?? '', /javascript/);
  assert.equal(asset.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(server.url + '/new.js')).status, 404);
  const headersOnly = await fetch(server.url + '/assets/app.js', { method: 'HEAD' });
  assert.equal(await headersOnly.text(), '');
  assert.equal(Number(headersOnly.headers.get('content-length')), Buffer.byteLength('globalThis.fixture = 1;'));
  await verifyBrowserTestServer(server);
});

test('static server rejects traversal, malformed paths and writes without exposing sibling files', async context => {
  const fixture = temporaryBuild(context);
  writeFileSync(join(fixture.directory, 'private.txt'), 'Sibling file');
  const server = await startBrowserTestServer(fixture.build);
  context.after(() => server.close());
  for (const path of ['/../private.txt', '/%2e%2e/private.txt', '/assets/..%2f../private.txt', '/%5cprivate.txt', '/%00', '/%broken', '//outside.example/file']) {
    assert.equal((await rawRequest(server.url, path)).status, 400, path);
  }
  assert.equal((await rawRequest(server.url, '/assets/app.js', 'POST')).status, 405);
  assert.equal((await rawRequest(server.url, '/private.txt')).status, 404);
  assert.equal(readFileSync(join(fixture.build, 'assets', 'app.js'), 'utf8'), 'globalThis.fixture = 1;');
});

test('missing production output and missing index fail before a browser child starts', async context => {
  const fixture = temporaryBuild(context);
  await assert.rejects(startBrowserTestServer(join(fixture.directory, 'absent')), /Production build is missing/);
  rmSync(join(fixture.build, 'index.html'));
  await assert.rejects(startBrowserTestServer(fixture.build), /missing index.html/);
  await assert.rejects(runBrowserTests({ repositoryDirectory: fixture.directory, runnerScript: join(fixture.directory, 'never-started.mjs') }), /missing index.html/);
});

test('production snapshot refuses file, directory and root symbolic links', async context => {
  const fixture = temporaryBuild(context);
  const fileLink = join(fixture.build, 'linked.js');
  try {
    symlinkSync(join(fixture.build, 'assets', 'app.js'), fileLink, 'file');
  } catch (error) {
    if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      context.skip('This account cannot create symbolic links.');
      return;
    }
    throw error;
  }
  await assert.rejects(startBrowserTestServer(fixture.build), /symbolic links/);
  rmSync(fileLink);
  const directoryLink = join(fixture.build, 'linked-assets');
  symlinkSync(join(fixture.build, 'assets'), directoryLink, 'junction');
  await assert.rejects(startBrowserTestServer(fixture.build), /symbolic links/);
  rmSync(directoryLink);
  const rootLink = join(fixture.directory, 'linked-dist');
  symlinkSync(fixture.build, rootLink, 'junction');
  await assert.rejects(startBrowserTestServer(rootLink), /symbolic links/);
});

test('browser wrapper forwards arguments and child failure, then closes only its owned server', async context => {
  const fixture = temporaryBuild(context);
  const resultPath = join(fixture.directory, 'child-result.json');
  const exitCode = await runBrowserTests({
    repositoryDirectory: fixture.directory,
    runnerScript: childRunner(fixture.directory, 17),
    argumentsList: ['--reporter=line', '--grep', 'a test with spaces'],
    environment: { MILISYNC_TEST_CHILD_RESULT: resultPath, MILISYNC_BROWSER_TEST_URL: 'http://127.0.0.1:1' },
  });
  assert.equal(exitCode, 17);
  const result = JSON.parse(readFileSync(resultPath, 'utf8'));
  assert.deepEqual(result.arguments, ['test', '--reporter=line', '--grep', 'a test with spaces']);
  assert.notEqual(result.url, 'http://127.0.0.1:1');
  await assert.rejects(fetch(result.url));
});

test('an unrelated preview on port 1420 survives a complete acceptance child run', async context => {
  const fixture = temporaryBuild(context);
  const unrelated = createServer((_request, response) => response.end('Unrelated preview'));
  try {
    await new Promise<void>((accept, reject) => {
      unrelated.once('error', reject);
      unrelated.listen(1420, '127.0.0.1', accept);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      context.skip('Port 1420 already belongs to another process; the test leaves it untouched.');
      return;
    }
    throw error;
  }
  context.after(() => stopServer(unrelated));
  const resultPath = join(fixture.directory, 'child-result.json');
  assert.equal(await runBrowserTests({
    repositoryDirectory: fixture.directory,
    runnerScript: childRunner(fixture.directory, 0),
    environment: { MILISYNC_TEST_CHILD_RESULT: resultPath },
  }), 0);
  const result = JSON.parse(readFileSync(resultPath, 'utf8'));
  assert.notEqual(new URL(result.url).port, '1420');
  assert.equal(await (await fetch('http://127.0.0.1:1420')).text(), 'Unrelated preview');
});

test('interrupting the wrapper forwards interruption to its child and closes the owned listener', async context => {
  const fixture = temporaryBuild(context);
  const resultPath = join(fixture.directory, 'child-result.json');
  const runnerScript = childRunner(fixture.directory, 0, true);
  const launcher = join(fixture.directory, 'interrupt-wrapper.mjs');
  const importUrl = pathToFileURL(resolve('scripts/test-browser.ts')).href;
  writeFileSync(launcher, `import { existsSync } from 'node:fs';
import { runBrowserTests } from ${JSON.stringify(importUrl)};
const resultPath = ${JSON.stringify(resultPath)};
const interruption = setInterval(() => {
  if (existsSync(resultPath)) { clearInterval(interruption); process.emit('SIGINT'); }
}, 20);
try {
  process.exitCode = await runBrowserTests(${JSON.stringify({ repositoryDirectory: fixture.directory, runnerScript, environment: { MILISYNC_TEST_CHILD_RESULT: resultPath } })});
} finally { clearInterval(interruption); }
`);
  const wrapper = spawn(process.execPath, [launcher], { stdio: 'pipe', windowsHide: true });
  context.after(() => { if (wrapper.exitCode === null && wrapper.signalCode === null) wrapper.kill(); });
  let output = '';
  wrapper.stdout.on('data', chunk => { output += chunk; });
  wrapper.stderr.on('data', chunk => { output += chunk; });
  const timeout = setTimeout(() => wrapper.kill(), 10_000).unref();
  const [exitCode, signal] = await once(wrapper, 'exit');
  clearTimeout(timeout);
  assert.equal(signal, null, output);
  assert.equal(exitCode, 130, output);
  assert.ok(existsSync(resultPath));
  const result = JSON.parse(readFileSync(resultPath, 'utf8'));
  await assert.rejects(fetch(result.url));
  assert.throws(() => process.kill(result.processId, 0), { code: 'ESRCH' });
});

test('direct Playwright use and foreign origins are rejected with the wrapper command', () => {
  assert.throws(() => browserTestIdentityFromEnvironment({}), /npm run test:browser/);
  for (const url of ['https://outside.example', 'http://localhost:1420', 'http://127.0.0.1:1420/path', 'http://name:password@127.0.0.1:1420', 'http://127.0.0.1']) {
    assert.throws(() => browserTestIdentityFromEnvironment({
      MILISYNC_BROWSER_TEST_URL: url,
      MILISYNC_BROWSER_TEST_TOKEN: 'a'.repeat(64),
      MILISYNC_BROWSER_TEST_BUILD_SHA256: 'b'.repeat(64),
    }), /npm run test:browser/);
  }
});
