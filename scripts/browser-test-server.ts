import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';

const identityPath = '/__milisync_browser_test_identity__';
const maximumFiles = 10_000;
const maximumBytes = 128 * 1024 * 1024;

export interface BrowserTestIdentity {
  url: string;
  token: string;
  buildFingerprint: string;
}

export interface BrowserTestServer extends BrowserTestIdentity {
  files: number;
  bytes: number;
  close(): Promise<void>;
}

interface ProductionSnapshot {
  files: Map<string, Buffer>;
  fingerprint: string;
  bytes: number;
}

function productionSnapshot(directory: string): ProductionSnapshot {
  const root = resolve(directory);
  const files = new Map<string, Buffer>();
  let byteCount = 0;

  function visit(currentDirectory: string, relativeDirectory: string, depth: number): void {
    const directoryStatus = lstatSync(currentDirectory);
    if (directoryStatus.isSymbolicLink() || !directoryStatus.isDirectory()) {
      throw new Error('Browser acceptance refuses symbolic links or non-directory build paths.');
    }
    if (depth > 32) throw new Error('Browser acceptance build exceeds the directory-depth limit.');
    const names = readdirSync(currentDirectory).sort();
    for (const name of names) {
      const absolutePath = join(currentDirectory, name);
      const relativePath = relativeDirectory ? relativeDirectory + '/' + name : name;
      const status = lstatSync(absolutePath);
      if (status.isSymbolicLink()) throw new Error('Browser acceptance refuses symbolic links in the production build.');
      if (status.isDirectory()) {
        visit(absolutePath, relativePath, depth + 1);
      } else {
        if (!status.isFile()) throw new Error('Browser acceptance requires regular production files.');
        if (files.size >= maximumFiles || byteCount + status.size > maximumBytes) {
          throw new Error('Browser acceptance build exceeds its file or byte limit.');
        }
        const descriptor = openSync(absolutePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        let contents: Buffer;
        try {
          const openedStatus = fstatSync(descriptor);
          if (!openedStatus.isFile() || byteCount + openedStatus.size > maximumBytes) {
            throw new Error('Browser acceptance requires bounded regular production files.');
          }
          contents = readFileSync(descriptor);
        } finally {
          closeSync(descriptor);
        }
        byteCount += contents.length;
        if (byteCount > maximumBytes) throw new Error('Browser acceptance build exceeds its byte limit.');
        files.set('/' + relativePath, contents);
      }
    }
  }

  try {
    visit(root, '', 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Production build is missing. Run npm run build before browser acceptance.');
    }
    throw error;
  }
  if (!files.has('/index.html')) throw new Error('Production build is missing index.html. Run npm run build first.');
  const fingerprint = createHash('sha256');
  for (const [name, contents] of [...files].sort(([firstName], [secondName]) => firstName < secondName ? -1 : firstName > secondName ? 1 : 0)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const lengths = Buffer.alloc(16);
    lengths.writeBigUInt64BE(BigInt(nameBytes.length));
    lengths.writeBigUInt64BE(BigInt(contents.length), 8);
    fingerprint.update(lengths).update(nameBytes).update(contents);
  }
  return { files, fingerprint: fingerprint.digest('hex'), bytes: byteCount };
}

function contentType(pathname: string): string {
  const known: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
    '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
    '.txt': 'text/plain; charset=utf-8',
  };
  return known[extname(pathname).toLowerCase()] ?? 'application/octet-stream';
}

function equalToken(received: string | string[] | undefined, expected: string): boolean {
  return typeof received === 'string' && Buffer.byteLength(received) === Buffer.byteLength(expected)
    && timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

export async function startBrowserTestServer(buildDirectory: string): Promise<BrowserTestServer> {
  const snapshot = productionSnapshot(buildDirectory);
  const token = randomBytes(32).toString('hex');
  const identityBody = Buffer.from(JSON.stringify({
    token, buildFingerprint: snapshot.fingerprint, files: snapshot.files.size, bytes: snapshot.bytes,
  }));

  function respond(request: IncomingMessage, response: ServerResponse): void {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const requestTarget = request.url ?? '';
    let pathname: string;
    try {
      if (!requestTarget.startsWith('/') || requestTarget.startsWith('//')) throw new Error('Invalid request target');
      pathname = decodeURIComponent(requestTarget.split('?')[0]);
      if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some(part => part === '..' || part === '.')) {
        throw new Error('Invalid build path');
      }
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (pathname === identityPath) {
      if (!equalToken(request.headers['x-milisync-browser-token'], token)) {
        response.writeHead(403).end();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': identityBody.length });
      response.end(request.method === 'HEAD' ? undefined : identityBody);
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const contents = snapshot.files.get(pathname);
    if (!contents) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': contentType(pathname), 'Content-Length': contents.length });
    response.end(request.method === 'HEAD' ? undefined : contents);
  }

  const server = createServer(respond);
  await new Promise<void>((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      accept();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Browser acceptance could not determine its owned server address.');
  }
  let closing: Promise<void> | undefined;
  return Object.freeze({
    url: 'http://127.0.0.1:' + address.port,
    token,
    buildFingerprint: snapshot.fingerprint,
    files: snapshot.files.size,
    bytes: snapshot.bytes,
    close(): Promise<void> {
      if (!closing) {
        closing = new Promise<void>((accept, reject) => {
          server.close(error => error ? reject(error) : accept());
          server.closeAllConnections();
        });
      }
      return closing;
    },
  });
}

export function browserTestIdentityFromEnvironment(environment: NodeJS.ProcessEnv = process.env): BrowserTestIdentity {
  const url = environment.MILISYNC_BROWSER_TEST_URL;
  const token = environment.MILISYNC_BROWSER_TEST_TOKEN;
  const buildFingerprint = environment.MILISYNC_BROWSER_TEST_BUILD_SHA256;
  const guidance = 'Browser acceptance requires its owned production server. Use npm run test:browser.';
  if (!url || !token || !buildFingerprint) throw new Error(guidance);
  let parsedUrl: URL;
  try { parsedUrl = new URL(url); } catch { throw new Error(guidance); }
  if (parsedUrl.protocol !== 'http:' || parsedUrl.hostname !== '127.0.0.1' || !parsedUrl.port
    || parsedUrl.origin !== url || !/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(buildFingerprint)) {
    throw new Error(guidance);
  }
  return { url, token, buildFingerprint };
}

export async function verifyBrowserTestServer(identity: BrowserTestIdentity): Promise<void> {
  const verified = browserTestIdentityFromEnvironment({
    MILISYNC_BROWSER_TEST_URL: identity.url,
    MILISYNC_BROWSER_TEST_TOKEN: identity.token,
    MILISYNC_BROWSER_TEST_BUILD_SHA256: identity.buildFingerprint,
  });
  const response = await fetch(verified.url + identityPath, {
    headers: { 'x-milisync-browser-token': verified.token },
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Browser acceptance server ownership verification failed.');
  const received = await response.json() as Record<string, unknown>;
  if (received.token !== verified.token || received.buildFingerprint !== verified.buildFingerprint) {
    throw new Error('Browser acceptance server ownership or production build fingerprint does not match this run.');
  }
}
