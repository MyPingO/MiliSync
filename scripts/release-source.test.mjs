import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectReleaseSources } from './release-source.mjs';

function releaseSources() {
  return {
    packageManifest: { version: '0.3.0' },
    packageLock: { version: '0.3.0', packages: { '': { version: '0.3.0' } } },
    tauriConfiguration: {
      version: '0.3.0', productName: 'MiliSync', identifier: 'io.milisync.desktop',
      bundle: { windows: { nsis: { installMode: 'currentUser' } } },
    },
    cargoManifest: '[package]\nname = "milisync"\nversion = "0.3.0"\n\n[dependencies]\ntauri-plugin-updater = "=2.14.1"\n',
    cargoLock: '[[package]]\nname = "milisync"\nversion = "0.3.0"\n\n[[package]]\nname = "tauri-plugin-updater"\nversion = "2.14.1"\n',
  };
}

test('release preflight requires consistent application and locked updater versions', () => {
  assert.deepEqual(inspectReleaseSources(releaseSources()), { version: '0.3.0', updaterVersion: '2.14.1' });
  const outdatedApplicationLock = releaseSources();
  outdatedApplicationLock.cargoLock = outdatedApplicationLock.cargoLock.replace('version = "0.3.0"', 'version = "0.2.0"');
  assert.throws(() => inspectReleaseSources(outdatedApplicationLock), /Cargo.lock must use release version/);
  const missingUpdaterLock = releaseSources();
  missingUpdaterLock.cargoLock = missingUpdaterLock.cargoLock.split('\n\n')[0];
  assert.throws(() => inspectReleaseSources(missingUpdaterLock), /pinned updater dependency/);
  const outdatedUpdaterLock = releaseSources();
  outdatedUpdaterLock.cargoLock = outdatedUpdaterLock.cargoLock.replace('2.14.1', '2.13.0');
  assert.throws(() => inspectReleaseSources(outdatedUpdaterLock), /pinned updater dependency/);
});

test('release preflight catches independent npm root and lock version mismatches', () => {
  for (const changeVersion of [
    sources => { sources.packageManifest.version = '0.2.0'; },
    sources => { sources.packageLock.version = '0.2.0'; },
    sources => { sources.packageLock.packages[''].version = '0.2.0'; },
  ]) {
    const sources = releaseSources();
    changeVersion(sources);
    assert.throws(() => inspectReleaseSources(sources), /must use release version/);
  }
});

test('release preflight prevents changing the destination of an installed application', () => {
  for (const changeIdentity of [
    sources => { sources.tauriConfiguration.identifier = 'io.milisync.other'; },
    sources => { sources.tauriConfiguration.productName = 'Other'; },
    sources => { sources.tauriConfiguration.bundle.windows.nsis.installMode = 'perMachine'; },
  ]) {
    const sources = releaseSources();
    changeIdentity(sources);
    assert.throws(() => inspectReleaseSources(sources), /installed application identity/);
  }
});

test('release preflight does not use another package version in place of the application', () => {
  const sources = releaseSources();
  sources.cargoLock = sources.cargoLock.replace('name = "milisync"', 'name = "different-package"');
  assert.throws(() => inspectReleaseSources(sources), /Cargo.lock must use release version/);
  sources.tauriConfiguration.version = '0.3.0-beta';
  assert.throws(() => inspectReleaseSources(sources), /stable three-part/);
});
