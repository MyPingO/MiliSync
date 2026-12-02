import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { buildResourceIndex, resourceIndexLimits, summarizeResourceIndex } from '../src/core/resource-index.ts';

function readBoundedFile(inputPath: string): Uint8Array {
  const fileDescriptor = openSync(inputPath, 'r');
  try {
    const before = fstatSync(fileDescriptor);
    if (!before.isFile() || before.size > resourceIndexLimits.bytes) throw new Error('Unsupported input.');
    const bytes = new Uint8Array(before.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const readBytes = readSync(fileDescriptor, bytes, offset, bytes.length - offset, offset);
      if (readBytes === 0) break;
      offset += readBytes;
    }
    const after = fstatSync(fileDescriptor);
    if (offset !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs
      || before.ctimeMs !== after.ctimeMs) throw new Error('Input changed during inspection.');
    return bytes.subarray(0, offset);
  } finally {
    closeSync(fileDescriptor);
  }
}

const inputPaths = process.argv.slice(2);
if (inputPaths.length === 0) {
  console.error('Usage: node scripts/inspect-resource-index.ts SAVE.gil [RESOURCE.gia ...]');
  process.exitCode = 1;
} else {
  const reports = inputPaths.map((inputPath, inputIndex) => {
    const started = performance.now();
    try {
      const index = buildResourceIndex(readBoundedFile(inputPath));
      return { inputIndex, ...summarizeResourceIndex(index), elapsedMilliseconds: Math.round(performance.now() - started) };
    } catch {
      process.exitCode = 1;
      return { inputIndex, error: 'Input could not be indexed within the supported framing and inspection limits.' };
    }
  });
  console.log(JSON.stringify({ readOnly: true, nativeEditorValidation: 'not performed', reports }, null, 2));
}
