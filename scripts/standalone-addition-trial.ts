import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { maximumGilBytes } from '../src/core/gil.ts';
import { planStandaloneAdditionTrial, resolveStandaloneAdditionTrial, standaloneAdditionTrialLimits } from '../src/core/standalone-addition-trial.ts';
import type { MergeResolutions, MergeSource } from '../src/core/types.ts';
import { sha256Fingerprint } from '../src/core/vendor/binary/fingerprint.ts';

export interface StandaloneAdditionTrialFiles {
  basePath: string;
  localPath: string;
  incomingPath: string;
  outputPath?: string;
  envelope?: MergeSource;
}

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

function writeNewSave(filename: string, bytes: Uint8Array): void {
  const descriptor = openSync(filename, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  const created = fstatSync(descriptor, { bigint: true });
  try {
    writeFileSync(descriptor, bytes);
    fsyncSync(descriptor);
  } catch (error) {
    try {
      const current = lstatSync(filename, { bigint: true });
      if (current.isFile() && current.dev === created.dev && current.ino === created.ino) unlinkSync(filename);
    } catch {
      // A failed destination is removed only when it still identifies the created file.
    }
    throw error;
  } finally {
    closeSync(descriptor);
  }
}

/** Reports aggregate trial evidence and optionally writes one new verified file. */
export function runStandaloneAdditionTrialFiles(options: StandaloneAdditionTrialFiles) {
  if (options.envelope !== undefined && !['base', 'local', 'incoming'].includes(options.envelope)) {
    throw new TypeError('The envelope must name a complete input source.');
  }
  const snapshots = new Map<string, Uint8Array>();
  function snapshot(filename: string): Uint8Array {
    const absolute = resolve(filename);
    const retained = snapshots.get(absolute);
    if (retained) return retained;
    const bytes = readStableSave(absolute);
    snapshots.set(absolute, bytes);
    return bytes;
  }
  const plan = planStandaloneAdditionTrial(snapshot(options.basePath), snapshot(options.localPath), snapshot(options.incomingPath));
  const blockersByCode: Record<string, number> = Object.create(null);
  for (const blocker of plan.blockers) blockersByCode[blocker.code] = (blockersByCode[blocker.code] ?? 0) + 1;
  const sources = { base: plan.base, local: plan.local, incoming: plan.incoming };
  const report = {
    schemaVersion: 1,
    kind: 'standalone-addition-trial',
    nativeEditorValidation: 'pending',
    completeDependencyClosure: false,
    sources,
    observedAdditions: { ...plan.observedAdditions, total: plan.observedAdditions.local + plan.observedAdditions.incoming },
    reportedAdditions: {
      local: plan.additions.filter(addition => addition.source === 'local').length,
      incoming: plan.additions.filter(addition => addition.source === 'incoming').length,
      total: plan.additions.length,
    },
    blockersByCode,
    envelopeConflictCount: plan.conflicts.length,
    envelopeChoice: options.envelope ?? null,
    inputIdentityScreenBytes: plan.identityScanBytes,
    limits: { ...standaloneAdditionTrialLimits, sourceBytes: maximumGilBytes },
  };
  if (plan.status === 'blocked' || (plan.conflicts.length > 0 && options.envelope === undefined)) {
    return { ...report, status: plan.status, fileWritten: false, verifiedOutput: null };
  }
  const resolutions: MergeResolutions = options.envelope === undefined ? {} : { 'save-envelope': options.envelope };
  const output = resolveStandaloneAdditionTrial(plan, resolutions);
  if (options.outputPath !== undefined) writeNewSave(resolve(options.outputPath), output);
  return { ...report, status: 'verified', fileWritten: options.outputPath !== undefined,
    verifiedOutput: { byteLength: output.length, sha256: sha256Fingerprint(output) } };
}

function readArguments(argumentsList: string[]): StandaloneAdditionTrialFiles {
  const values = new Map<string, string>();
  const allowed = new Set(['--base', '--local', '--incoming', '--output', '--envelope']);
  if (argumentsList.length % 2 !== 0) throw new Error('Arguments must have explicit values.');
  for (let offset = 0; offset < argumentsList.length; offset += 2) {
    const name = argumentsList[offset]!;
    const value = argumentsList[offset + 1]!;
    if (!allowed.has(name) || values.has(name) || !value || value.startsWith('--')) {
      throw new Error('An argument is unknown, repeated or missing its value.');
    }
    values.set(name, value);
  }
  if (!values.has('--base') || !values.has('--local') || !values.has('--incoming')) {
    throw new Error('Three source paths are required.');
  }
  const envelope = values.get('--envelope');
  if (envelope !== undefined && !['base', 'local', 'incoming'].includes(envelope)) {
    throw new Error('Choose one complete save-envelope source.');
  }
  return { basePath: values.get('--base')!, localPath: values.get('--local')!, incomingPath: values.get('--incoming')!,
    ...(values.has('--output') ? { outputPath: values.get('--output')! } : {}),
    ...(envelope !== undefined ? { envelope: envelope as MergeSource } : {}) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const report = runStandaloneAdditionTrialFiles(readArguments(process.argv.slice(2)));
    if (report.status !== 'verified') process.exitCode = 1;
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch {
    process.exitCode = 1;
    process.stdout.write(`${JSON.stringify({ schemaVersion: 1, status: 'failed', nativeEditorValidation: 'pending',
      reason: 'The trial did not complete. Use stable bounded GIL inputs, resolve any envelope conflict, and choose a new output filename. Existing files are never overwritten.',
      usage: 'node scripts/standalone-addition-trial.ts --base BASE.gil --local LOCAL.gil --incoming INCOMING.gil [--envelope base|local|incoming] [--output NEW.gil]' }, null, 2)}\n`);
  }
}
