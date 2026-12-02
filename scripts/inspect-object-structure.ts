import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { maximumGilBytes } from '../src/core/gil.ts';
import { planObjectStructureMerge, summarizeObjectStructurePlan } from '../src/core/object-structure.ts';

function readStableSave(filename: string): Uint8Array {
  const descriptor = openSync(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (!before.isFile() || before.size < 24n || before.size > BigInt(maximumGilBytes)) {
      throw new Error('A bounded regular GIL file is required.');
    }
    const bytes = new Uint8Array(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (count === 0) throw new Error('The input changed during reading.');
      offset += count;
    }
    if (readSync(descriptor, new Uint8Array(1), 0, 1, null) !== 0) {
      throw new Error('The input grew during reading.');
    }
    const after = fstatSync(descriptor, { bigint: true });
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error('The input changed during reading.');
    }
    return bytes;
  } finally {
    closeSync(descriptor);
  }
}

/** Reads immutable analysis buffers and emits aggregate diagnostics without writing game files. */
export function inspectObjectStructureFiles(basePath: string, localPath: string, incomingPath: string) {
  const snapshots = new Map<string, Uint8Array>();
  function readSnapshot(filename: string): Uint8Array {
    const absolutePath = resolve(filename);
    const retained = snapshots.get(absolutePath);
    if (retained) return retained;
    const bytes = readStableSave(absolutePath);
    snapshots.set(absolutePath, bytes);
    return bytes;
  }
  const plan = planObjectStructureMerge(readSnapshot(basePath), readSnapshot(localPath), readSnapshot(incomingPath));
  return { schemaVersion: 1, readOnly: true, nativeEditorImport: 'not performed',
    summary: summarizeObjectStructurePlan(plan) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const filenames = process.argv.slice(2);
    if (filenames.length !== 3) throw new Error('Three source files are required.');
    console.log(JSON.stringify(inspectObjectStructureFiles(filenames[0]!, filenames[1]!, filenames[2]!), null, 2));
  } catch {
    console.error('Object structure inspection failed. Supply three stable regular GIL files within the supported size limit. No game files were written.');
    process.exitCode = 1;
  }
}
