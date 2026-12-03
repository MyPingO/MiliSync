import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function createManifest(version, installerName, signature, notes, publishedAt) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('A stable three-part release version is required.');
  }
  if (installerName !== `MiliSync_${version}_x64-setup.exe`) {
    throw new Error('The installer filename must match the release version and architecture.');
  }
  const encodedSignature = signature.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encodedSignature) || Buffer.from(encodedSignature, 'base64').toString('base64') !== encodedSignature) {
    throw new Error('The signature must be a canonical Tauri base64 signature.');
  }
  const signatureLines = Buffer.from(encodedSignature, 'base64').toString('utf8').split(/\r?\n/);
  const trustedComment = signatureLines.find(line => line.startsWith('trusted comment: '));
  const signedVersion = trustedComment?.slice('trusted comment: '.length).split('\t').find(field => field.startsWith('version:'))?.slice('version:'.length);
  if (signedVersion !== version) throw new Error('The signature does not carry the expected release version.');
  if (!Number.isFinite(Date.parse(publishedAt))) throw new Error('The publication date is invalid.');
  return {
    version,
    notes,
    pub_date: new Date(publishedAt).toISOString(),
    platforms: {
      'windows-x86_64': {
        signature: encodedSignature,
        url: `https://github.com/MyPingO/MiliSync/releases/download/v${version}/${installerName}`,
      },
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [version, installerPath, notesPath, outputPath] = process.argv.slice(2);
  if (!version || !installerPath || !notesPath || !outputPath) {
    throw new Error('Usage: node scripts/update-manifest.mjs VERSION INSTALLER RELEASE_NOTES OUTPUT');
  }
  const installer = statSync(installerPath);
  if (!installer.isFile() || installer.size === 0) throw new Error('The installer is missing or empty.');
  const manifest = createManifest(version, basename(installerPath), readFileSync(`${installerPath}.sig`, 'utf8'), readFileSync(notesPath, 'utf8'), new Date().toISOString());
  writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
}
