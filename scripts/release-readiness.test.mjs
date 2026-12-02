import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { inspectReleaseBundle, verifyReleaseReadiness } from './release-readiness.mjs';

const source = { version: '2.0.0', updaterVersion: '2.14.1', sourceCommit: '1'.repeat(40) };
const installerName = 'MiliSync_2.0.0_x64-setup.exe';
const publicKey = Buffer.from('Artificial public-key placeholder for metadata-only tests.');
const signature = Buffer.from('Artificial signature placeholder; this is not authenticated release evidence.').toString('base64');
const scriptPath = fileURLToPath(new URL('./release-readiness.mjs', import.meta.url));
const buildChecks = ['merge and package tests', 'updater manifest and source tests', 'release readiness tests', 'storage tests',
  'release signature tests', 'native check and tests', 'frontend build', 'browser tests',
  'signed NSIS build', 'installer signature and signed version'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function writeJson(filename, value) {
  writeFileSync(filename, `${JSON.stringify(value, null, 2)}\n`);
}

function checksums(directory) {
  const filenames = [installerName, `${installerName}.sig`, 'latest.json', 'build-receipt.json'];
  writeFileSync(join(directory, 'SHA256SUMS.txt'), filenames.sort()
    .map(name => `${hash(readFileSync(join(directory, name)))}  ${name}\n`).join(''));
}

function writeBundle(directory, candidate = source, authenticatedFixture = null) {
  mkdirSync(directory, { recursive: true });
  const installer = authenticatedFixture?.payload ?? Buffer.from('Artificial metadata-only installer fixture; not an executable.');
  const bundleSignature = authenticatedFixture?.signature ?? signature;
  const pinnedKey = authenticatedFixture?.publicKey ?? publicKey;
  writeFileSync(join(directory, installerName), installer);
  writeFileSync(join(directory, `${installerName}.sig`), `${bundleSignature}\n`);
  writeJson(join(directory, 'latest.json'), { version: candidate.version, notes: 'Artificial release notes',
    pub_date: '2026-12-02T00:00:00.000Z', platforms: { 'windows-x86_64': { signature: bundleSignature,
      url: `https://github.com/MyPingO/MiliSync/releases/download/v${candidate.version}/${installerName}` } } });
  writeJson(join(directory, 'build-receipt.json'), { schemaVersion: 1, repository: 'MyPingO/MiliSync',
    releaseTag: `v${candidate.version}`, version: candidate.version, sourceCommit: candidate.sourceCommit,
    updaterVersion: candidate.updaterVersion, target: 'x86_64-pc-windows-msvc', createdAt: '2026-12-02T00:00:00.000Z',
    installerSha256: hash(installer), publicKeySha256: hash(pinnedKey), checked: buildChecks,
    windowsUpgradeAcceptance: 'pending' });
  checksums(directory);
}

function withBundle(action) {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-bundle-test-'));
  try {
    writeBundle(directory);
    action(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function changeJson(directory, name, modify) {
  const filename = join(directory, name);
  const value = JSON.parse(readFileSync(filename, 'utf8'));
  modify(value);
  writeJson(filename, value);
  checksums(directory);
}

test('bundle relationships and hashes never stand in for authentication or release authorization', () => withBundle(directory => {
  const originals = new Map(readdirSync(directory).map(name => [name, readFileSync(join(directory, name))]));
  const inspection = inspectReleaseBundle(directory, source, publicKey);
  assert.equal(inspection.integrityVerified, true);
  assert.equal(inspection.signatureVerification, 'not performed');
  assert.equal(inspection.publicationAuthorized, false);
  assert.equal(inspection.windowsUpgradeAcceptance, 'pending');
  assert.equal(inspection.releaseTag, 'v2.0.0');
  assert.equal(inspection.assets.length, 5);
  assert.ok(!JSON.stringify(inspection).includes(directory));
  for (const [name, bytes] of originals) assert.deepEqual(readFileSync(join(directory, name)), bytes);
}));

test('the exact five-asset set excludes missing files, directories and unintended uploads', () => {
  for (const mutate of [
    directory => rmSync(join(directory, `${installerName}.sig`)),
    directory => writeFileSync(join(directory, 'private-signing.key'), 'Artificial secret marker'),
    directory => mkdirSync(join(directory, 'extra-directory')),
    directory => { rmSync(join(directory, 'latest.json')); mkdirSync(join(directory, 'latest.json')); },
  ]) withBundle(directory => {
    mutate(directory);
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'assets');
  });
});

test('bundle file links are rejected before reading another file', context => withBundle(directory => {
  const filename = join(directory, 'latest.json');
  rmSync(filename);
  try {
    symlinkSync(join(directory, 'build-receipt.json'), filename);
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { context.skip('Symbolic-link creation is unavailable.'); return; }
    throw error;
  }
  assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'assets');
}));

test('receipt version source tag target key and installer must agree even with regenerated checksums', () => {
  for (const modify of [
    receipt => { receipt.sourceCommit = '2'.repeat(40); },
    receipt => { receipt.releaseTag = 'v2.0.1'; },
    receipt => { receipt.version = '2.0.1'; },
    receipt => { receipt.repository = 'Other/Repository'; },
    receipt => { receipt.target = 'aarch64-pc-windows-msvc'; },
    receipt => { receipt.updaterVersion = '2.13.0'; },
    receipt => { receipt.installerSha256 = '3'.repeat(64); },
    receipt => { receipt.publicKeySha256 = '4'.repeat(64); },
    receipt => { receipt.checked = receipt.checked.filter(check => check !== 'browser tests'); },
    receipt => { receipt.checked = [...receipt.checked, 'Unrelated local-path detail']; },
    receipt => { receipt.unexpectedPrivateDetail = 'This extra field must never be published.'; },
    receipt => { receipt.windowsUpgradeAcceptance = 'passed'; },
  ]) withBundle(directory => {
    changeJson(directory, 'build-receipt.json', modify);
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'receipt');
  });
  withBundle(directory => {
    const filename = join(directory, 'build-receipt.json');
    writeFileSync(filename, readFileSync(filename, 'utf8').replace('{\n', `{\n  "sourceCommit": "${'2'.repeat(40)}",\n`));
    checksums(directory);
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), /noncanonical or duplicate JSON/);
  });
});

test('manifest destinations signatures platforms and JSON serialization are checked independently', () => {
  for (const modify of [
    manifest => { manifest.version = '2.0.1'; },
    manifest => { manifest.platforms['windows-x86_64'].url = 'https://example.invalid/installer.exe'; },
    manifest => { manifest.platforms['windows-x86_64'].url += '?download=1'; },
    manifest => { manifest.platforms['windows-x86_64'].signature = Buffer.from('different').toString('base64'); },
    manifest => { manifest.platforms['windows-aarch64'] = manifest.platforms['windows-x86_64']; },
    manifest => { manifest.pub_date = 'invalid'; },
    manifest => { manifest.pub_date = '1'; },
    manifest => { manifest.notes = {}; },
  ]) withBundle(directory => {
    changeJson(directory, 'latest.json', modify);
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'manifest');
  });
  withBundle(directory => {
    const filename = join(directory, 'latest.json');
    writeFileSync(filename, readFileSync(filename, 'utf8').replace('{\n', '{\n  "version": "1.0.0",\n'));
    checksums(directory);
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), /noncanonical or duplicate JSON/);
  });
});

test('checksums cannot omit repeat rename or redirect payload entries', () => {
  for (const modify of [
    lines => lines.slice(1),
    lines => [lines[0], ...lines],
    lines => lines.map((line, ordinal) => ordinal ? line : `${'0'.repeat(64)}  latest.json`),
    lines => lines.map((line, ordinal) => ordinal ? line : `${'0'.repeat(64)}  ../outside`),
    lines => [...lines, `${'0'.repeat(64)}  SHA256SUMS.txt`],
  ]) withBundle(directory => {
    const filename = join(directory, 'SHA256SUMS.txt');
    writeFileSync(filename, `${modify(readFileSync(filename, 'utf8').trim().split('\n')).join('\n')}\n`);
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'checksums');
  });
});

test('empty oversized and malformed files fail without unbounded allocation', () => {
  for (const [name, length] of [[installerName, 0], [installerName, 512 * 1024 * 1024 + 1], ['latest.json', 256 * 1024 + 1]]) {
    withBundle(directory => {
      truncateSync(join(directory, name), length);
      assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'assets');
    });
  }
  withBundle(directory => {
    writeFileSync(join(directory, 'latest.json'), Uint8Array.of(255));
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'manifest');
  });
  withBundle(directory => {
    writeFileSync(join(directory, `${installerName}.sig`), 'noncanonical signature');
    assert.throws(() => inspectReleaseBundle(directory, source, publicKey), error => error.stage === 'signature');
  });
});

function git(directory, argumentsList) {
  const result = spawnSync('git', ['-C', directory, ...argumentsList], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function candidateFixture(directory, pinnedKey = publicKey, verifierSourceDirectory = null) {
  mkdirSync(join(directory, 'scripts'), { recursive: true });
  mkdirSync(join(directory, 'src-tauri'));
  writeFileSync(join(directory, 'src-tauri/updater-public.key'), pinnedKey);
  writeFileSync(join(directory, '.gitignore'), '**/target/\n');
  if (verifierSourceDirectory) {
    const relativeCrate = 'crates/milisync-release-verify';
    mkdirSync(join(directory, relativeCrate, 'src'), { recursive: true });
    for (const filename of ['Cargo.toml', 'Cargo.lock', 'src/lib.rs', 'src/main.rs']) {
      copyFileSync(join(verifierSourceDirectory, relativeCrate, filename), join(directory, relativeCrate, filename));
    }
  }
  writeFileSync(join(directory, 'scripts/release-source.mjs'), `import { execFileSync } from 'node:child_process';
const directory = process.argv[2];
const git = argumentsList => execFileSync('git', ['-C', directory, ...argumentsList], { encoding: 'utf8' }).trim();
if (git(['status', '--porcelain=v1'])) process.exit(1);
console.log(JSON.stringify({ version: '2.0.0', updaterVersion: '2.14.1', sourceCommit: git(['rev-parse', 'HEAD']) }));
`);
  git(directory, ['init', '--quiet']);
  git(directory, ['add', '.']);
  git(directory, ['-c', 'user.name=Release fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Artificial release preflight fixture']);
  return { ...source, sourceCommit: git(directory, ['rev-parse', 'HEAD']) };
}

test('CLI refuses absent keys and source/tag mismatches without logging private paths or payloads', () => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-release-cli-'));
  try {
    const candidate = join(directory, 'candidate');
    const bundle = join(directory, 'private-bundle-location');
    const information = candidateFixture(candidate);
    writeBundle(bundle, information);
    const command = () => spawnSync(process.execPath, [scriptPath, '--source', candidate, '--bundle', bundle], { encoding: 'utf8' });
    git(candidate, ['tag', 'v2.0.0']);
    writeFileSync(join(candidate, 'new-source.txt'), 'Artificial source update');
    git(candidate, ['add', '.']);
    git(candidate, ['-c', 'user.name=Release fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Advance artificial source']);
    writeBundle(bundle, { ...information, sourceCommit: git(candidate, ['rev-parse', 'HEAD']) });
    let result = command();
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).stage, 'tag');
    assert.ok(!result.stdout.includes(directory));
    assert.equal(result.stderr, '');
    rmSync(join(candidate, 'src-tauri/updater-public.key'));
    git(candidate, ['add', '-u']);
    git(candidate, ['-c', 'user.name=Release fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Remove artificial public key']);
    result = command();
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).stage, 'key');
    assert.equal(JSON.parse(result.stdout).publicationAuthorized, false);
    assert.ok(!result.stdout.includes(directory));
    assert.ok(!result.stdout.includes(publicKey.toString()));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a complete hash-consistent bundle still fails when the cryptographic verifier cannot run', context => {
  if (process.platform === 'win32') { context.skip('The isolated executable-path check uses POSIX symbolic links.'); return; }
  const directory = mkdtempSync(join(tmpdir(), 'milisync-release-authentication-'));
  try {
    const candidate = join(directory, 'candidate');
    const bundle = join(directory, 'bundle');
    const information = candidateFixture(candidate);
    writeBundle(bundle, information);
    const commands = join(directory, 'commands');
    mkdirSync(commands);
    const gitPath = process.env.PATH.split(delimiter).map(entry => join(entry, 'git')).find(filename => existsSync(filename) && lstatSync(filename).isFile());
    assert.ok(gitPath);
    symlinkSync(gitPath, join(commands, 'git'));
    const result = spawnSync(process.execPath, [scriptPath, '--source', candidate, '--bundle', bundle],
      { encoding: 'utf8', env: { ...process.env, PATH: commands } });
    assert.equal(result.status, 1, result.stdout);
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    assert.equal(report.stage, 'authentication');
    assert.equal(report.publicationAuthorized, false);
    assert.match(report.reason, /Cargo is unavailable/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('offline readiness authenticates the public upstream fixture and rejects hash-consistent tampering', context => {
  const verifierSourceDirectory = process.env.MILISYNC_RELEASE_VERIFIER_SOURCE;
  if (!verifierSourceDirectory) {
    context.skip('Set MILISYNC_RELEASE_VERIFIER_SOURCE to a trusted updater candidate with cached locked Rust dependencies.');
    return;
  }
  const directory = mkdtempSync(join(tmpdir(), 'milisync-release-crypto-'));
  try {
    const fixtureDirectory = join(verifierSourceDirectory, 'crates/milisync-release-verify/tests/fixtures');
    const authenticatedFixture = {
      payload: readFileSync(join(fixtureDirectory, 'payload.txt')),
      publicKey: readFileSync(join(fixtureDirectory, 'versioned-public-key.txt')),
      signature: readFileSync(join(fixtureDirectory, 'versioned-signature.txt'), 'utf8').trim(),
    };
    assert.equal(authenticatedFixture.payload.toString(), 'test');
    const candidate = join(directory, 'candidate');
    const bundle = join(directory, 'bundle');
    const information = candidateFixture(candidate, authenticatedFixture.publicKey, verifierSourceDirectory);
    writeBundle(bundle, information, authenticatedFixture);
    git(candidate, ['tag', 'v2.0.0']);
    const command = () => spawnSync(process.execPath, [scriptPath, '--source', candidate, '--bundle', bundle],
      { encoding: 'utf8', timeout: 120_000 });
    const originals = new Map(readdirSync(bundle).map(name => [name, readFileSync(join(bundle, name))]));
    const success = command();
    assert.equal(success.status, 0, success.stdout + success.stderr);
    assert.equal(success.stderr, '');
    const report = JSON.parse(success.stdout);
    assert.equal(report.signatureVerification.status, 'passed');
    assert.equal(report.signatureVerification.version, '2.0.0');
    assert.equal(report.signatureVerification.verifiedBytes, 4);
    assert.equal(report.localTag, 'matches candidate commit');
    assert.equal(report.publicationAuthorized, false);
    assert.match(report.windowsUpgradeAcceptance, /^pending/);
    assert.ok(!success.stdout.includes(directory));
    for (const [name, bytes] of originals) assert.deepEqual(readFileSync(join(bundle, name)), bytes);

    const tamperedPayload = Buffer.from('fest');
    writeFileSync(join(bundle, installerName), tamperedPayload);
    changeJson(bundle, 'build-receipt.json', receipt => { receipt.installerSha256 = hash(tamperedPayload); });
    const hashOnly = inspectReleaseBundle(bundle, information, authenticatedFixture.publicKey);
    assert.equal(hashOnly.integrityVerified, true);
    assert.equal(hashOnly.signatureVerification, 'not performed');
    const failure = command();
    assert.equal(failure.status, 1, failure.stdout);
    assert.equal(failure.stderr, '');
    const blocked = JSON.parse(failure.stdout);
    assert.equal(blocked.stage, 'authentication');
    assert.equal(blocked.publicationAuthorized, false);
    assert.ok(!failure.stdout.includes(directory));
    assert.deepEqual(readFileSync(join(bundle, installerName)), tamperedPayload);

    const originalSpawnSync = childProcess.spawnSync;
    let verifierInvocationCount = 0;
    let verificationDirectory;
    childProcess.spawnSync = (commandName, argumentsList, options) => {
      if (commandName !== 'cargo') return originalSpawnSync(commandName, argumentsList, options);
      verifierInvocationCount += 1;
      verificationDirectory = join(argumentsList.at(-2), '..');
      writeFileSync(join(bundle, installerName), authenticatedFixture.payload);
      try {
        return originalSpawnSync(commandName, argumentsList, options);
      } finally {
        writeFileSync(join(bundle, installerName), tamperedPayload);
      }
    };
    syncBuiltinESMExports();
    try {
      assert.throws(() => verifyReleaseReadiness(candidate, bundle), error => error.stage === 'authentication');
      assert.equal(verifierInvocationCount, 1);
    } finally {
      childProcess.spawnSync = originalSpawnSync;
      syncBuiltinESMExports();
    }
    assert.ok(verificationDirectory && !existsSync(verificationDirectory));
    assert.deepEqual(readFileSync(join(bundle, installerName)), tamperedPayload);
    assert.equal(git(candidate, ['status', '--porcelain=v1']), '');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
