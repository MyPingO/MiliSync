import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function packageVersion(toml, packageName, repeated) {
  const sectionMarker = repeated ? /\[\[package\]\]/ : /\[package\]/;
  const sections = toml.split(sectionMarker).slice(1);
  for (const section of sections) {
    const packageSection = section.split(/^\s*\[/m)[0];
    const name = packageSection.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    if (name === packageName) return packageSection.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  }
  return undefined;
}

export function inspectReleaseSources(sources) {
  const version = sources.tauriConfiguration.version;
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('A stable three-part release version is required.');
  }
  const versions = {
    'package.json': sources.packageManifest.version,
    'package-lock.json': sources.packageLock.version,
    'package-lock.json root package': sources.packageLock.packages?.['']?.version,
    'src-tauri/Cargo.toml': packageVersion(sources.cargoManifest, 'milisync', false),
    'src-tauri/Cargo.lock': packageVersion(sources.cargoLock, 'milisync', true),
  };
  for (const [filename, recordedVersion] of Object.entries(versions)) {
    if (recordedVersion !== version) {
      throw new Error(`${filename} must use release version ${version}; found ${recordedVersion ?? 'no version'}.`);
    }
  }
  const updaterVersion = sources.cargoManifest.match(/^tauri-plugin-updater\s*=\s*"=([^"]+)"/m)?.[1];
  if (!updaterVersion || packageVersion(sources.cargoLock, 'tauri-plugin-updater', true) !== updaterVersion) {
    throw new Error('Resolve and commit Cargo.lock with the pinned updater dependency before building a release.');
  }
  if (sources.tauriConfiguration.identifier !== 'io.milisync.desktop'
    || sources.tauriConfiguration.productName !== 'MiliSync'
    || sources.tauriConfiguration.bundle?.windows?.nsis?.installMode !== 'currentUser') {
    throw new Error('The installed application identity and current-user NSIS installation mode must remain unchanged.');
  }
  return { version, updaterVersion };
}

export function readReleaseSources(repositoryDirectory) {
  const readText = filename => readFileSync(resolve(repositoryDirectory, filename), 'utf8');
  return inspectReleaseSources({
    packageManifest: JSON.parse(readText('package.json')),
    packageLock: JSON.parse(readText('package-lock.json')),
    tauriConfiguration: JSON.parse(readText('src-tauri/tauri.conf.json')),
    cargoManifest: readText('src-tauri/Cargo.toml'),
    cargoLock: readText('src-tauri/Cargo.lock'),
  });
}

export function verifyReleaseSource(repositoryDirectory) {
  const information = readReleaseSources(repositoryDirectory);
  const runGit = argumentsList => execFileSync('git', argumentsList, {
    cwd: repositoryDirectory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (runGit(['status', '--porcelain=v1', '--untracked-files=normal'])) {
    throw new Error('Commit the reviewed release sources and remove unrelated untracked files before building a release.');
  }
  return { ...information, sourceCommit: runGit(['rev-parse', 'HEAD']) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const repositoryDirectory = resolve(process.argv[2] ?? '.');
  process.stdout.write(`${JSON.stringify(verifyReleaseSource(repositoryDirectory))}\n`);
}
