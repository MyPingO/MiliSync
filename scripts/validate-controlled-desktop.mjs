import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const receiptPath = 'validation/project-preservation/native-independent-controls-2026-12-05.json';

function git(repository, args) {
  const result = spawnSync('git', args, { cwd: repository, encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Git check failed: ' + (result.error?.message ?? result.stderr.trim()));
  return result.stdout.trim();
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyCorpus(repository, directory, gameplay = false) {
  const receipt = JSON.parse(readFileSync(join(repository, receiptPath), 'utf8'));
  const files = {
    'Conquest_Baseline.gil': receipt.baseline,
    'Control_A.gil': receipt.local.control,
    'Edited_A.gil': receipt.local.edited,
    'Control_B.gil': receipt.incoming.control,
    'Edited_B.gil': receipt.incoming.edited,
    'Conquest_Control_Assisted_Merged.gil': receipt.candidate,
  };
  if (gameplay) {
    const gameplayReceipt = JSON.parse(readFileSync(join(repository, 'validation/project-preservation/gameplay-native-scalar-candidate-2026-12-06.json'), 'utf8'));
    files['Conquest_Gameplay_Scalar_Corrected.gil'] = gameplayReceipt.correction.correctedCandidate;
    files['Conquest_Gameplay_Scalar_Corrected Re-Export.gil'] = gameplayReceipt.correction.nativeReturn;
  }
  const verified = {};
  for (const [name, expected] of Object.entries(files)) {
    const path = join(directory, name);
    if (!existsSync(path) || !statSync(path).isFile()) throw new Error('Missing corpus file: ' + name);
    const size = statSync(path).size;
    if (size !== expected.bytes) throw new Error('Unexpected corpus file size: ' + name);
    const sha256 = await hashFile(path);
    if (sha256 !== expected.sha256) throw new Error('Unexpected corpus fingerprint: ' + name);
    verified[name] = { bytes: size, sha256 };
  }
  return verified;
}

export function runGate(repository, outputDirectory, name, executable, args, environment) {
  const logName = name + '.log';
  const logPath = join(outputDirectory, logName);
  const descriptor = openSync(logPath, 'wx');
  const started = Date.now();
  let result;
  try {
    result = spawnSync(executable, args, {
      cwd: repository, env: environment, stdio: ['ignore', descriptor, descriptor], windowsHide: true,
      timeout: 30 * 60 * 1000,
    });
  } finally {
    closeSync(descriptor);
  }
  const gate = {
    name, status: result.status === 0 && !result.error ? 'passed' : 'failed', exitCode: result.status,
    signal: result.signal, error: result.error?.message ?? null, durationMs: Date.now() - started, log: logName,
  };
  console.log(name + ': ' + gate.status + ' (' + logPath + ')');
  return gate;
}

async function main() {
  const argumentsList = process.argv.slice(2);
  const gameplay = argumentsList[0] === '--gameplay';
  const [directoryArgument, ...extra] = gameplay ? argumentsList.slice(1) : argumentsList;
  if (!directoryArgument || extra.length) throw new Error('Usage: npm run validate:controlled -- <corpus-directory> or npm run validate:gameplay -- <expanded-corpus-directory>');
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('This repository requires Node.js 24 or newer.');
  const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const directory = resolve(directoryArgument);
  const npmEntry = process.env.npm_execpath;
  if (!npmEntry || !existsSync(npmEntry)) throw new Error('Start this validator with npm run validate:controlled.');
  const commit = git(repository, ['rev-parse', 'HEAD']);
  if (git(repository, ['status', '--porcelain'])) throw new Error('Use a clean, isolated checkout.');
  if (!existsSync(join(repository, 'node_modules', 'typescript'))) throw new Error('Install locked dependencies with npm ci first.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputDirectory = join(repository, 'local-evidence', (gameplay ? 'gameplay-desktop-' : 'controlled-desktop-') + commit.slice(0, 12) + '-' + stamp);
  mkdirSync(outputDirectory, { recursive: true });
  const summaryPath = join(outputDirectory, 'summary.json');
  const summary = {
    schemaVersion: 1, commit, nodeVersion: process.version, platform: process.platform, gameplay,
    startedAt: new Date().toISOString(), status: 'running', corpus: null, gates: [],
    sourceUnchanged: false, corpusUnchanged: false, nativeInstallerBuilt: false,
    releasePublished: false, error: null,
  };
  const save = () => writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');
  save();
  const environment = { ...process.env, CI: '1' };
  const npm = args => [process.execPath, [npmEntry, ...args]];
  try {
    summary.corpus = await verifyCorpus(repository, directory, gameplay);
    save();
    const gates = [
      ['core-regression', ...npm(['test'])],
      ['production-build', ...npm(['run', 'build'])],
      ['controlled-conquest-corpus', process.execPath, ['scripts/verify-controlled-desktop-corpus.ts', directory]],
      ...(gameplay ? [['gameplay-conquest-corpus', process.execPath, ['scripts/verify-gameplay-desktop-corpus.ts', directory]]] : []),
      ...(gameplay ? [['graph-conquest-corpus', process.execPath, ['scripts/verify-graph-desktop-corpus.ts', directory]]] : []),
      ['browser-acceptance', process.execPath, ['scripts/test-browser.ts']],
    ];
    for (const [name, executable, args] of gates) {
      console.log('Running ' + name + '...');
      summary.gates.push(runGate(repository, outputDirectory, name, executable, args, environment));
      save();
    }
    summary.corpusUnchanged = JSON.stringify(await verifyCorpus(repository, directory, gameplay)) === JSON.stringify(summary.corpus);
    summary.sourceUnchanged = git(repository, ['rev-parse', 'HEAD']) === commit && !git(repository, ['status', '--porcelain']);
    summary.status = summary.gates.length === gates.length && summary.gates.every(gate => gate.status === 'passed')
      && summary.corpusUnchanged && summary.sourceUnchanged ? 'passed' : 'failed';
  } catch (error) {
    summary.error = error instanceof Error ? error.message : String(error);
    summary.status = 'failed';
  } finally {
    summary.finishedAt = new Date().toISOString();
    save();
    console.log('Validation: ' + summary.status + '\nSummary: ' + summaryPath);
  }
  if (summary.status !== 'passed') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
