import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync, readdirSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const releaseRepository = 'MyPingO/MiliSync';
const releaseTarget = 'x86_64-pc-windows-msvc';
const maximumMetadataBytes = 256 * 1024;
const maximumInstallerBytes = 512 * 1024 * 1024;
const requiredBuildChecks = [
  'merge and package tests', 'updater manifest and source tests', 'release readiness tests', 'storage tests',
  'release signature tests', 'native check and tests', 'frontend build', 'browser tests',
  'signed NSIS build', 'installer signature and signed version',
];

export class ReleaseReadinessError extends Error {
  constructor(stage, message) {
    super(message);
    this.name = 'ReleaseReadinessError';
    this.stage = stage;
  }
}

function requireCheck(condition, stage, message) {
  if (!condition) throw new ReleaseReadinessError(stage, message);
}

function stableVersion(version) {
  return typeof version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
    && version.split('.').every(part => BigInt(part) <= 18446744073709551615n);
}

function fingerprint(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function writeAll(descriptor, bytes) {
  let writtenBytes = 0;
  while (writtenBytes < bytes.length) {
    const count = writeSync(descriptor, bytes, writtenBytes, bytes.length - writtenBytes);
    requireCheck(count > 0, 'snapshot', 'The private verification copy could not be written completely.');
    writtenBytes += count;
  }
}

function stableFile(filename, maximumBytes, capture, stage, destinationDescriptor) {
  let descriptor;
  try {
    requireCheck(lstatSync(filename).isFile(), stage, 'Expected a regular file; symbolic links and special files are not accepted.');
    descriptor = openSync(filename, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    const before = fstatSync(descriptor, { bigint: true });
    requireCheck(before.isFile() && before.size > 0n && before.size <= BigInt(maximumBytes), stage,
      'A required file is empty, not regular, or exceeds the supported size.');
    const hash = createHash('sha256');
    const chunks = [];
    const buffer = Buffer.alloc(64 * 1024);
    let byteLength = 0;
    while (true) {
      const bytesRead = readSync(descriptor, buffer, 0, buffer.length, byteLength);
      if (bytesRead === 0) break;
      byteLength += bytesRead;
      requireCheck(byteLength <= maximumBytes, stage, 'A required file grew beyond the supported size.');
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      if (capture) chunks.push(Buffer.from(chunk));
      if (destinationDescriptor !== undefined) writeAll(destinationDescriptor, chunk);
    }
    const after = fstatSync(descriptor, { bigint: true });
    requireCheck(BigInt(byteLength) === before.size && before.size === after.size
      && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs
      && before.ino === after.ino && before.dev === after.dev, stage, 'A required file changed while being read.');
    return { byteLength, sha256: hash.digest('hex'), ...(capture ? { bytes: Buffer.concat(chunks) } : {}) };
  } catch (error) {
    if (error instanceof ReleaseReadinessError) throw error;
    throw new ReleaseReadinessError(stage, 'A required regular file could not be read.');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function decodeText(bytes, stage) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ReleaseReadinessError(stage, 'A required metadata file is not valid UTF-8.');
  }
}

function decodeJson(bytes, stage) {
  try {
    return JSON.parse(decodeText(bytes, stage));
  } catch {
    throw new ReleaseReadinessError(stage, 'A required metadata file is not valid JSON.');
  }
}

function sameMembers(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length
    && [...actual].sort().every((entry, ordinal) => entry === [...expected].sort()[ordinal]);
}

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && sameMembers(Object.keys(value), keys);
}

function readBundleFiles(bundleDirectory, installerName) {
  const filenames = [installerName, `${installerName}.sig`, 'latest.json', 'build-receipt.json', 'SHA256SUMS.txt'];
  try {
    requireCheck(lstatSync(bundleDirectory).isDirectory(), 'assets', 'The bundle must be a regular directory.');
    requireCheck(sameMembers(readdirSync(bundleDirectory), filenames), 'assets',
      'The bundle must contain exactly the installer, its signature, latest.json, build-receipt.json and SHA256SUMS.txt.');
  } catch (error) {
    if (error instanceof ReleaseReadinessError) throw error;
    throw new ReleaseReadinessError('assets', 'The completed release bundle is absent or unreadable.');
  }
  return new Map(filenames.map(name => [name, stableFile(join(bundleDirectory, name),
    name === installerName ? maximumInstallerBytes : maximumMetadataBytes, name !== installerName, 'assets')]));
}

/** Checks local relationships and hashes only. This result does not authenticate an installer. */
export function inspectReleaseBundle(bundleDirectory, source, pinnedPublicKeyBytes) {
  requireCheck(stableVersion(source.version) && /^[a-f0-9]{40}$/.test(source.sourceCommit ?? '')
    && stableVersion(source.updaterVersion), 'source', 'The candidate source identity is incomplete or invalid.');
  const installerName = `MiliSync_${source.version}_x64-setup.exe`;
  const tag = `v${source.version}`;
  const files = readBundleFiles(bundleDirectory, installerName);
  const installer = files.get(installerName);
  const signature = decodeText(files.get(`${installerName}.sig`).bytes, 'signature').trim();
  requireCheck(/^[A-Za-z0-9+/]+={0,2}$/.test(signature)
    && Buffer.from(signature, 'base64').toString('base64') === signature, 'signature',
  'The installer signature must use canonical Tauri base64.');

  const manifestBytes = files.get('latest.json').bytes;
  const manifest = decodeJson(manifestBytes, 'manifest');
  requireCheck(exactKeys(manifest, ['version', 'notes', 'pub_date', 'platforms'])
    && manifest.version === source.version && typeof manifest.notes === 'string'
    && typeof manifest.pub_date === 'string' && Number.isFinite(Date.parse(manifest.pub_date))
    && new Date(manifest.pub_date).toISOString() === manifest.pub_date
    && exactKeys(manifest.platforms, ['windows-x86_64'])
    && exactKeys(manifest.platforms['windows-x86_64'], ['signature', 'url']), 'manifest',
  'The manifest must describe exactly this stable Windows x64 release.');
  requireCheck(decodeText(manifestBytes, 'manifest') === `${JSON.stringify(manifest, null, 2)}\n`, 'manifest',
    'Regenerate latest.json with the candidate manifest helper; noncanonical or duplicate JSON fields are not accepted.');
  requireCheck(manifest.platforms['windows-x86_64'].signature === signature
    && manifest.platforms['windows-x86_64'].url === `https://github.com/${releaseRepository}/releases/download/${tag}/${installerName}`,
  'manifest', 'The manifest signature or repository/tag/installer destination does not match the bundle.');

  const receiptBytes = files.get('build-receipt.json').bytes;
  const receipt = decodeJson(receiptBytes, 'receipt');
  requireCheck(exactKeys(receipt, ['schemaVersion', 'repository', 'releaseTag', 'version', 'sourceCommit',
    'updaterVersion', 'target', 'createdAt', 'publicKeySha256', 'installerSha256', 'checked', 'windowsUpgradeAcceptance'])
    && receipt.schemaVersion === 1 && receipt.repository === releaseRepository
    && receipt.version === source.version && receipt.releaseTag === tag
    && receipt.sourceCommit === source.sourceCommit && receipt.updaterVersion === source.updaterVersion
    && receipt.target === releaseTarget, 'receipt', 'The build receipt must match the candidate commit, release tag, version and target.');
  requireCheck(decodeText(receiptBytes, 'receipt') === `${JSON.stringify(receipt, null, 2)}\n`, 'receipt',
    'Regenerate build-receipt.json with the portable Windows helper; noncanonical or duplicate JSON fields are not accepted.');
  requireCheck(receipt.publicKeySha256 === fingerprint(pinnedPublicKeyBytes)
    && receipt.installerSha256 === installer.sha256, 'receipt', 'The receipt hashes do not match the pinned key and actual installer.');
  requireCheck(typeof receipt.createdAt === 'string' && Number.isFinite(Date.parse(receipt.createdAt))
    && sameMembers(receipt.checked, requiredBuildChecks)
    && receipt.windowsUpgradeAcceptance === 'pending', 'receipt',
  'The original build receipt must retain its recorded checks and pending Windows upgrade acceptance.');

  const checksumLines = decodeText(files.get('SHA256SUMS.txt').bytes, 'checksums').trim().split(/\r?\n/);
  const coveredFiles = new Set();
  for (const line of checksumLines) {
    const checksum = /^([a-f0-9]{64})  ([^\r\n]+)$/.exec(line);
    requireCheck(checksum && checksum[2] !== 'SHA256SUMS.txt' && files.has(checksum[2])
      && !coveredFiles.has(checksum[2]), 'checksums', 'Checksum entries must name each of the four payload files exactly once.');
    requireCheck(files.get(checksum[2]).sha256 === checksum[1], 'checksums', 'A release asset does not match SHA256SUMS.txt.');
    coveredFiles.add(checksum[2]);
  }
  requireCheck(coveredFiles.size === files.size - 1, 'checksums', 'SHA256SUMS.txt omits a required release asset.');
  return { repository: releaseRepository, version: source.version, sourceCommit: source.sourceCommit,
    releaseTag: tag, target: releaseTarget, installerName,
    assets: [...files].map(([name, file]) => ({ name, byteLength: file.byteLength, sha256: file.sha256 })),
    recordedBuildChecks: [...receipt.checked], windowsUpgradeAcceptance: 'pending',
    integrityVerified: true, signatureVerification: 'not performed', publicationAuthorized: false };
}

function runCommand(command, argumentsList, options = {}) {
  return spawnSync(command, argumentsList, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000, maxBuffer: 2 * 1024 * 1024, ...options });
}

function readCandidateSource(sourceDirectory) {
  const result = runCommand(process.execPath, [join(sourceDirectory, 'scripts/release-source.mjs'), sourceDirectory]);
  requireCheck(!result.error && result.status === 0, 'source',
    'Candidate preflight failed. Use the trusted updater candidate with clean, committed sources and consistent locked versions.');
  try {
    const source = JSON.parse(result.stdout);
    requireCheck(stableVersion(source.version) && stableVersion(source.updaterVersion)
      && /^[a-f0-9]{40}$/.test(source.sourceCommit ?? ''), 'source', 'The candidate preflight did not return a valid source identity.');
    return source;
  } catch {
    throw new ReleaseReadinessError('source', 'The candidate preflight did not return a valid source identity.');
  }
}

function verifyLocalTag(sourceDirectory, source) {
  const tag = `v${source.version}`;
  const existing = runCommand('git', ['-C', sourceDirectory, 'show-ref', '--verify', '--quiet', `refs/tags/${tag}`]);
  if (!existing.error && existing.status === 1) return 'not present locally; must target the recorded commit when created';
  requireCheck(!existing.error && existing.status === 0, 'tag', 'The local release tag could not be inspected.');
  const resolved = runCommand('git', ['-C', sourceDirectory, 'rev-parse', '--verify', `refs/tags/${tag}^{commit}`]);
  requireCheck(!resolved.error && resolved.status === 0 && resolved.stdout.trim() === source.sourceCommit,
    'tag', 'The existing release tag does not point to the candidate source commit. Never move a published tag.');
  return 'matches candidate commit';
}

function verificationSnapshot(bundleDirectory, inspection, publicKey) {
  const directory = mkdtempSync(join(tmpdir(), 'milisync-release-verification-'));
  const installerPath = join(directory, inspection.installerName);
  const publicKeyPath = join(directory, 'updater-public.key');
  const expectedFiles = inspection.assets.filter(asset => asset.name === inspection.installerName
    || asset.name === `${inspection.installerName}.sig`);
  try {
    for (const asset of expectedFiles) {
      const descriptor = openSync(join(directory, asset.name), 'wx', 0o600);
      try {
        const copied = stableFile(join(bundleDirectory, asset.name), asset.name === inspection.installerName
          ? maximumInstallerBytes : maximumMetadataBytes, false, 'snapshot', descriptor);
        requireCheck(copied.sha256 === asset.sha256 && copied.byteLength === asset.byteLength, 'changed-input',
          'A release asset changed before its private verification copy was complete.');
      } finally {
        closeSync(descriptor);
      }
    }
    const keyDescriptor = openSync(publicKeyPath, 'wx', 0o600);
    try { writeAll(keyDescriptor, publicKey.bytes); } finally { closeSync(keyDescriptor); }
    const snapshot = { directory, installerPath, publicKeyPath,
      expectedFiles: [...expectedFiles, { name: 'updater-public.key', byteLength: publicKey.byteLength, sha256: publicKey.sha256 }] };
    verifySnapshot(snapshot);
    return snapshot;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    if (error instanceof ReleaseReadinessError) throw error;
    throw new ReleaseReadinessError('snapshot', 'The private verification copies could not be created.');
  }
}

function verifySnapshot(snapshot) {
  for (const expected of snapshot.expectedFiles) {
    const actual = stableFile(join(snapshot.directory, expected.name), expected.name.endsWith('.exe')
      ? maximumInstallerBytes : maximumMetadataBytes, false, 'snapshot');
    requireCheck(actual.byteLength === expected.byteLength && actual.sha256 === expected.sha256, 'snapshot',
      'A private verification copy does not match its inspected input.');
  }
}

/** Uses private temporary copies and a trusted candidate's locked verifier. Source and bundle inputs remain read-only. */
export function verifyReleaseReadiness(sourceDirectory, bundleDirectory) {
  sourceDirectory = resolve(sourceDirectory);
  bundleDirectory = resolve(bundleDirectory);
  const source = readCandidateSource(sourceDirectory);
  const publicKeyPath = join(sourceDirectory, 'src-tauri/updater-public.key');
  let publicKey;
  try {
    publicKey = stableFile(publicKeyPath, 16 * 1024, true, 'key');
  } catch {
    throw new ReleaseReadinessError('key',
      'The pinned release public key is absent or unreadable. Provision and commit src-tauri/updater-public.key in the candidate before building.');
  }
  const inspection = inspectReleaseBundle(bundleDirectory, source, publicKey.bytes);
  const localTag = verifyLocalTag(sourceDirectory, source);
  const installer = inspection.assets.find(asset => asset.name === inspection.installerName);
  const snapshot = verificationSnapshot(bundleDirectory, inspection, publicKey);
  try {
    const verifier = runCommand('cargo', ['run', '--quiet', '--offline', '--locked', '--manifest-path',
      join(sourceDirectory, 'crates/milisync-release-verify/Cargo.toml'), '--', source.version, snapshot.installerPath, snapshot.publicKeyPath]);
    requireCheck(!verifier.error && verifier.status === 0, 'authentication',
      verifier.error?.code === 'ENOENT'
        ? 'Cargo is unavailable. Install the release toolchain and populate the locked verifier cache before this offline check.'
        : 'The offline locked signature verifier did not authenticate the installer. Check the local toolchain/cache, pinned key, artifact and signed version.');
    requireCheck(verifier.stdout.trim() === `Verified signed release ${source.version} (${installer.byteLength} bytes).`,
      'authentication', 'The signature verifier did not confirm the exact release version and byte count.');
    verifySnapshot(snapshot);
  } finally {
    rmSync(snapshot.directory, { recursive: true, force: true });
  }

  const repeatedSource = readCandidateSource(sourceDirectory);
  const repeatedKey = stableFile(publicKeyPath, 16 * 1024, true, 'key');
  const repeated = inspectReleaseBundle(bundleDirectory, repeatedSource, repeatedKey.bytes);
  requireCheck(source.sourceCommit === repeatedSource.sourceCommit && publicKey.sha256 === repeatedKey.sha256
    && JSON.stringify(inspection) === JSON.stringify(repeated)
    && verifyLocalTag(sourceDirectory, repeatedSource) === localTag, 'changed-input',
  'The candidate source, key, release tag or bundle changed during verification.');
  return { schemaVersion: 1, ...inspection, localTag,
    signatureVerification: { status: 'passed', version: source.version, verifiedBytes: installer.byteLength,
      implementation: 'candidate milisync-release-verify with offline locked Cargo dependencies' },
    remoteTagAndAssets: 'not inspected; this command is offline',
    browserAndBuildChecks: 'recorded in the original build receipt; not rerun by this command',
    windowsUpgradeAcceptance: 'pending; retain separate observed acceptance evidence',
    publicationAuthorized: false,
    nextStep: 'Complete the documented Windows acceptance checks, then review the exact tag, source commit and five assets in a GitHub draft release.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const argumentsList = process.argv.slice(2);
    requireCheck(argumentsList.length === 4 && argumentsList[0] === '--source' && argumentsList[2] === '--bundle',
      'arguments', 'Usage: node scripts/release-readiness.mjs --source TRUSTED_CANDIDATE --bundle COMPLETED_BUNDLE');
    process.stdout.write(`${JSON.stringify(verifyReleaseReadiness(argumentsList[1], argumentsList[3]), null, 2)}\n`);
  } catch (error) {
    process.exitCode = 1;
    process.stdout.write(`${JSON.stringify({ schemaVersion: 1, status: 'blocked', publicationAuthorized: false,
      stage: error instanceof ReleaseReadinessError ? error.stage : 'verification',
      reason: error instanceof ReleaseReadinessError ? error.message : 'Release verification did not complete.' }, null, 2)}\n`);
  }
}
