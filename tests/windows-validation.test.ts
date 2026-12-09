import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { test } from 'node:test';
import { createValidationGates, findWindowsBrowser, parseValidationArguments, prepareWindowsValidationEnvironment, windowsValidationTarget } from '../scripts/windows-validation.ts';
import type { ValidationGate, ValidationMode } from '../scripts/windows-validation.ts';

interface GateResult { name: string; status: 'passed' | 'failed'; error: string | null }
const { runValidationGates } = await import(new URL('../scripts/validate-controlled-desktop.mjs', import.meta.url).href) as {
  runValidationGates(repository: string, outputDirectory: string, gates: readonly ValidationGate[], environment: NodeJS.ProcessEnv,
    onResult?: (result: GateResult) => void): GateResult[];
};

const windowsCorpus = 'C:\\Users\\Creator\\Saved projects & tests\\Conquest';
const windowsNode = 'C:\\Program Files\\nodejs\\node.exe';
const windowsNpm = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
const edgePath = (directory: string) => win32.join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe');

test('validation arguments keep each corpus path intact and reserve the Windows mode for Windows', () => {
  const argumentsList = Object.freeze(['--windows', windowsCorpus]);
  assert.deepEqual(parseValidationArguments(argumentsList, 'win32'), { mode: 'windows', directoryArgument: windowsCorpus });
  assert.deepEqual(argumentsList, ['--windows', windowsCorpus]);
  for (const platform of ['linux', 'darwin', 'win32']) {
    assert.deepEqual(parseValidationArguments(['/projects/saved games'], platform), { mode: 'controlled', directoryArgument: '/projects/saved games' });
    assert.deepEqual(parseValidationArguments(['--gameplay', '/projects/saved games'], platform), { mode: 'gameplay', directoryArgument: '/projects/saved games' });
  }
  for (const platform of ['linux', 'darwin']) assert.throws(() => parseValidationArguments(argumentsList, platform), /must run on Windows/);
  for (const invalid of [[], ['--windows'], ['--gameplay'], ['--unknown', windowsCorpus], ['--windows', '--gameplay', windowsCorpus],
    ['--gameplay', '--windows', windowsCorpus], [windowsCorpus, 'extra'], ['--windows', ''], ['--windows', '   ']]) {
    assert.throws(() => parseValidationArguments(invalid, 'win32'), /Usage:/);
  }
});

test('an explicit browser path has priority and an invalid explicit choice never falls back', () => {
  const explicitPath = 'D:\\Browsers & tools\\Chromium\\chrome.exe';
  const environment = Object.freeze({ MILISYNC_CHROMIUM_PATH: explicitPath, ProgramFiles: 'C:\\Program Files' });
  const inspected: string[] = [];
  assert.deepEqual(findWindowsBrowser(environment, filename => { inspected.push(filename); return true; }),
    { executablePath: explicitPath, source: 'MILISYNC_CHROMIUM_PATH' });
  assert.deepEqual(inspected, [explicitPath]);
  inspected.length = 0;
  assert.throws(() => findWindowsBrowser(environment, filename => { inspected.push(filename); return filename !== explicitPath; }), /No alternate browser/);
  assert.deepEqual(inspected, [explicitPath]);
  for (const invalid of ['', ' ', 'relative\\chrome.exe', 'C:\\Browser\\launcher.cmd', '"C:\\Browser\\chrome.exe"']) {
    let lookedUp = false;
    assert.throws(() => findWindowsBrowser({ ...environment, MILISYNC_CHROMIUM_PATH: invalid }, () => { lookedUp = true; return true; }), /MILISYNC_CHROMIUM_PATH/);
    assert.equal(lookedUp, false);
  }
  assert.equal(environment.MILISYNC_CHROMIUM_PATH, explicitPath);
});

test('installed Edge lookup uses Program Files, x86 Program Files, then the local user location', () => {
  const environment = Object.freeze({ ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\Creator Name\\AppData\\Local' });
  const candidates = [edgePath(environment.ProgramFiles), edgePath(environment['ProgramFiles(x86)']), edgePath(environment.LOCALAPPDATA)];
  for (const [selectedIndex, variable] of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].entries()) {
    const inspected: string[] = [];
    const browser = findWindowsBrowser(environment, filename => { inspected.push(filename); return filename === candidates[selectedIndex]; });
    assert.deepEqual(browser, { executablePath: candidates[selectedIndex], source: variable });
    assert.deepEqual(inspected, candidates.slice(0, selectedIndex + 1));
  }
  assert.equal(findWindowsBrowser({ PROGRAMFILES: environment.ProgramFiles }, filename => filename === candidates[0]).executablePath, candidates[0]);
  assert.throws(() => findWindowsBrowser(environment, () => false), /does not download browsers/);
  assert.throws(() => findWindowsBrowser({ ProgramFiles: 'C:\\One', PROGRAMFILES: 'D:\\Two' }, () => true), /Conflicting environment/);
});

test('Windows preparation retains caller settings without changing them or forwarding signing configuration', () => {
  const environment = Object.freeze({ CI: '0', CARGO_HOME: 'D:\\Rust cache', ProgramFiles: 'C:\\Program Files',
    TAURI_SIGNING_PRIVATE_KEY: 'artificial-test-key', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'artificial-test-password',
    MILISYNC_SIGNED_RELEASE: '1', TAURI_CONFIG: '{"test":true}', MILISYNC_RELEASE_VERIFIER_SOURCE: 'D:\\Previous candidate' });
  const before = { ...environment };
  const prepared = prepareWindowsValidationEnvironment(environment, 'D:\\MiliSync source', () => true);
  assert.deepEqual(environment, before);
  assert.equal(prepared.environment.CI, '1');
  assert.equal(prepared.environment.CARGO_HOME, environment.CARGO_HOME);
  assert.equal(prepared.environment.MILISYNC_CHROMIUM_PATH, edgePath(environment.ProgramFiles));
  assert.equal(prepared.environment.MILISYNC_RELEASE_VERIFIER_SOURCE, 'D:\\MiliSync source');
  for (const name of ['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD', 'MILISYNC_SIGNED_RELEASE', 'TAURI_CONFIG']) {
    assert.equal(Object.hasOwn(prepared.environment, name), false);
  }
  assert.deepEqual(prepared.browser, { status: 'selected', source: 'ProgramFiles', executable: 'msedge.exe', error: null });
  const failed = prepareWindowsValidationEnvironment({ ...environment, MILISYNC_CHROMIUM_PATH: 'D:\\Missing\\chrome.exe' }, 'D:\\MiliSync source', () => false);
  assert.equal(failed.browser.status, 'failed');
  assert.match(failed.browser.error!, /MILISYNC_CHROMIUM_PATH/);
  assert.equal(failed.environment.CARGO_HOME, environment.CARGO_HOME);
});

test('Windows validation plans all sixteen nonpublishing gates with locked native commands and separate arguments', () => {
  const options = Object.freeze({ mode: 'windows' as ValidationMode, nodeExecutable: windowsNode, npmEntryPath: windowsNpm, corpusDirectory: windowsCorpus });
  const gates = createValidationGates(options);
  assert.deepEqual(gates.map(gate => gate.name), ['core-regression', 'production-build', 'controlled-conquest-corpus', 'gameplay-conquest-corpus',
    'graph-conquest-corpus', 'expanded-conquest-corpus', 'lua-conflict-conquest-corpus', 'native-rewire-conquest-corpus',
    'prefab-variable-conquest-corpus', 'ui-content-conquest-corpus', 'browser-acceptance', 'rust-storage', 'rust-release-verifier', 'update-tooling', 'release-readiness-tooling', 'windows-desktop-check']);
  assert.deepEqual(gates[0], { name: 'core-regression', executable: windowsNode, argumentsList: [windowsNpm, 'test'] });
  for (const gate of gates.filter(gate => gate.name.endsWith('-corpus'))) assert.equal(gate.argumentsList[1], windowsCorpus);
  assert.deepEqual(gates.find(gate => gate.name === 'rust-storage')!.argumentsList,
    ['test', '--locked', '--manifest-path', 'crates/milisync-store/Cargo.toml']);
  assert.deepEqual(gates.find(gate => gate.name === 'rust-release-verifier')!.argumentsList,
    ['test', '--locked', '--offline', '--manifest-path', 'crates/milisync-release-verify/Cargo.toml']);
  assert.deepEqual(gates.at(-1)!.argumentsList,
    ['check', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--target', windowsValidationTarget]);
  assert.equal(windowsValidationTarget, 'x86_64-pc-windows-msvc');
  assert.ok(gates.every(gate => gate.executable === windowsNode || gate.executable === 'cargo'));
  assert.ok(gates.every(gate => !gate.argumentsList.some(argument => ['publish', 'install', 'ci', 'desktop:build', 'windows-release.ps1', 'rustup'].includes(argument))));
  assert.equal(createValidationGates({ ...options, mode: 'controlled' }).length, 4);
  assert.equal(createValidationGates({ ...options, mode: 'gameplay' }).length, 11);
  assert.throws(() => createValidationGates({ ...options, mode: 'invalid' as ValidationMode }), /Unknown validation mode/);
  const failedBrowser = createValidationGates({ ...options, browserError: 'Explicit browser path is absent.' });
  assert.equal(failedBrowser.find(gate => gate.name === 'browser-acceptance')!.preflightError, 'Explicit browser path is absent.');
  assert.ok(failedBrowser.filter(gate => gate.name !== 'browser-acceptance').every(gate => !gate.preflightError));
});

test('a failed gate, missing executable and browser preflight failure still retain later gate logs without shell interpolation', context => {
  const directory = mkdtempSync(join(tmpdir(), 'milisync validation & spaces-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const marker = join(directory, 'unexpected-browser-marker.txt');
  const literalArguments = [windowsCorpus, 'name; echo unexpected', '$(echo unexpected)', '`echo unexpected`', 'a"quoted"name'];
  const resultsSeen: string[] = [];
  const gates: ValidationGate[] = [
    { name: 'failed-test', executable: process.execPath, argumentsList: ['-e', 'process.exitCode = 7;'] },
    { name: 'browser-preflight', executable: process.execPath, argumentsList: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'unexpected')`], preflightError: 'Explicit browser path is absent.' },
    { name: 'missing-command', executable: join(directory, 'missing-command.exe'), argumentsList: [] },
    { name: 'passed-test', executable: process.execPath, argumentsList: ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '--', ...literalArguments] },
  ];
  const results = runValidationGates(directory, directory, gates, { ...process.env }, result => resultsSeen.push(result.name));
  assert.deepEqual(results.map(result => result.status), ['failed', 'failed', 'failed', 'passed']);
  assert.deepEqual(resultsSeen, gates.map(gate => gate.name));
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'passed-test.log'), 'utf8')), literalArguments);
  assert.match(readFileSync(join(directory, 'browser-preflight.log'), 'utf8'), /Explicit browser path is absent/);
  assert.match(readFileSync(join(directory, 'missing-command.log'), 'utf8'), /missing-command\.exe.*ENOENT/);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(readdirSync(directory).sort(), gates.map(gate => `${gate.name}.log`).sort());
});

test('browser acceptance requires a successful build in the same run while independent later gates continue', context => {
  for (const buildSucceeded of [false, true]) {
    const directory = mkdtempSync(join(tmpdir(), 'milisync-build-precondition-'));
    context.after(() => rmSync(directory, { recursive: true, force: true }));
    const marker = join(directory, 'browser-started.txt');
    const gates: ValidationGate[] = [
      { name: 'production-build', executable: process.execPath, argumentsList: ['-e', `process.exitCode = ${buildSucceeded ? 0 : 1};`] },
      { name: 'browser-acceptance', executable: process.execPath,
        argumentsList: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started')`] },
      { name: 'independent-check', executable: process.execPath, argumentsList: ['-e', 'console.log("Independent check ran.")'] },
    ];
    const results = runValidationGates(directory, directory, gates, { ...process.env });
    assert.deepEqual(results.map(result => result.status), buildSucceeded ? ['passed', 'passed', 'passed'] : ['failed', 'failed', 'passed']);
    assert.equal(existsSync(marker), buildSucceeded);
    if (!buildSucceeded) assert.match(readFileSync(join(directory, 'browser-acceptance.log'), 'utf8'), /successful production-build gate from this validation run/);
    assert.match(readFileSync(join(directory, 'independent-check.log'), 'utf8'), /Independent check ran/);
  }
});
