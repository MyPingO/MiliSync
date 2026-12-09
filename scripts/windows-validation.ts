import { statSync } from 'node:fs';
import { win32 } from 'node:path';

export type ValidationMode = 'controlled' | 'gameplay' | 'windows';
export interface ValidationGate { name: string; executable: string; argumentsList: string[]; preflightError?: string | null }
export interface WindowsBrowser { executablePath: string; source: string }
export interface PreparedWindowsValidation {
  environment: NodeJS.ProcessEnv;
  browser: { status: 'selected' | 'failed'; source: string | null; executable: string | null; error: string | null };
}

export const windowsValidationTarget = 'x86_64-pc-windows-msvc';
export const validationUsage = 'Usage: npm run validate:controlled -- <corpus-directory>, npm run validate:gameplay -- <expanded-corpus-directory>, or npm run validate:windows -- <expanded-corpus-directory>';

export function parseValidationArguments(argumentsList: readonly string[], platform: string = process.platform): { mode: ValidationMode; directoryArgument: string } {
  if (!Array.isArray(argumentsList) || argumentsList.some(argument => typeof argument !== 'string')) throw new Error(validationUsage);
  const first = argumentsList[0];
  const mode = first === '--windows' ? 'windows' : first === '--gameplay' ? 'gameplay' : 'controlled';
  const remaining = mode === 'controlled' ? argumentsList : argumentsList.slice(1);
  if (remaining.length !== 1 || !remaining[0].trim() || remaining[0].startsWith('--')) throw new Error(validationUsage);
  if (mode === 'windows' && platform !== 'win32') {
    throw new Error('Windows validation must run on Windows. Cross-platform source validation is available through npm run validate:gameplay.');
  }
  return { mode, directoryArgument: remaining[0] };
}

function environmentValue(environment: Readonly<NodeJS.ProcessEnv>, name: string): string | undefined {
  const matches = Object.keys(environment).filter(key => key.toUpperCase() === name.toUpperCase() && environment[key] !== undefined);
  if (!matches.length) return undefined;
  const value = environment[matches[0]];
  if (matches.some(key => environment[key] !== value)) throw new Error(`Conflicting environment values for ${name}.`);
  return value;
}

function regularFile(filename: string): boolean {
  try { return statSync(filename).isFile(); }
  catch { return false; }
}

export function findWindowsBrowser(environment: Readonly<NodeJS.ProcessEnv>, isFile: (filename: string) => boolean = regularFile): WindowsBrowser {
  const explicitPath = environmentValue(environment, 'MILISYNC_CHROMIUM_PATH');
  if (explicitPath !== undefined) {
    if (typeof explicitPath !== 'string' || !explicitPath.trim() || !win32.isAbsolute(explicitPath)
      || win32.extname(explicitPath).toLowerCase() !== '.exe' || !isFile(explicitPath)) {
      throw new Error('MILISYNC_CHROMIUM_PATH must name an existing browser .exe by its full path. No alternate browser was selected.');
    }
    return { executablePath: explicitPath, source: 'MILISYNC_CHROMIUM_PATH' };
  }
  for (const variable of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']) {
    const directory = environmentValue(environment, variable);
    if (typeof directory !== 'string' || !directory.trim() || !win32.isAbsolute(directory)) continue;
    const executablePath = win32.join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (isFile(executablePath)) return { executablePath, source: variable };
  }
  throw new Error('No installed Microsoft Edge executable was found. Set MILISYNC_CHROMIUM_PATH to an existing Chromium-compatible browser .exe; this validator does not download browsers.');
}

export function prepareWindowsValidationEnvironment(environment: Readonly<NodeJS.ProcessEnv>, repositoryDirectory: string, isFile: (filename: string) => boolean = regularFile): PreparedWindowsValidation {
  const prepared: NodeJS.ProcessEnv = { ...environment, CI: '1' };
  const removed = new Set(['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD', 'MILISYNC_SIGNED_RELEASE', 'TAURI_CONFIG', 'MILISYNC_RELEASE_VERIFIER_SOURCE']);
  for (const key of Object.keys(prepared)) if (removed.has(key.toUpperCase())) delete prepared[key];
  prepared.MILISYNC_RELEASE_VERIFIER_SOURCE = repositoryDirectory;
  try {
    const browser = findWindowsBrowser(environment, isFile);
    for (const key of Object.keys(prepared)) if (key.toUpperCase() === 'MILISYNC_CHROMIUM_PATH') delete prepared[key];
    prepared.MILISYNC_CHROMIUM_PATH = browser.executablePath;
    return { environment: prepared, browser: { status: 'selected', source: browser.source, executable: win32.basename(browser.executablePath), error: null } };
  } catch (error) {
    return { environment: prepared, browser: { status: 'failed', source: null, executable: null,
      error: error instanceof Error ? error.message : 'The browser configuration could not be checked.' } };
  }
}

export function createValidationGates({ mode, nodeExecutable, npmEntryPath, corpusDirectory, browserError = null }: {
  mode: ValidationMode; nodeExecutable: string; npmEntryPath: string; corpusDirectory: string; browserError?: string | null;
}): ValidationGate[] {
  if (!['controlled', 'gameplay', 'windows'].includes(mode)) throw new Error('Unknown validation mode.');
  for (const value of [nodeExecutable, npmEntryPath, corpusDirectory]) {
    if (typeof value !== 'string' || !value) throw new Error('Validation commands require an executable, npm entry point and corpus directory.');
  }
  const expanded = mode !== 'controlled';
  const npmGate = (name: string, argumentsList: string[]): ValidationGate => ({ name, executable: nodeExecutable, argumentsList: [npmEntryPath, ...argumentsList] });
  const nodeGate = (name: string, argumentsList: string[]): ValidationGate => ({ name, executable: nodeExecutable, argumentsList });
  const gates = [
    npmGate('core-regression', ['test']),
    npmGate('production-build', ['run', 'build']),
    nodeGate('controlled-conquest-corpus', ['scripts/verify-controlled-desktop-corpus.ts', corpusDirectory]),
    ...(expanded ? [
      nodeGate('gameplay-conquest-corpus', ['scripts/verify-gameplay-desktop-corpus.ts', corpusDirectory]),
      nodeGate('graph-conquest-corpus', ['scripts/verify-graph-desktop-corpus.ts', corpusDirectory]),
      nodeGate('expanded-conquest-corpus', ['scripts/verify-expanded-desktop-corpus.ts', corpusDirectory]),
      nodeGate('lua-conflict-conquest-corpus', ['scripts/verify-lua-conflict-corpus.ts', corpusDirectory]),
      nodeGate('native-rewire-conquest-corpus', ['scripts/verify-native-rewire-corpus.ts', corpusDirectory]),
      nodeGate('prefab-variable-conquest-corpus', ['scripts/verify-prefab-variable-corpus.ts', corpusDirectory]),
      nodeGate('ui-content-conquest-corpus', ['scripts/verify-ui-content-corpus.ts', corpusDirectory]),
    ] : []),
    { ...nodeGate('browser-acceptance', ['scripts/test-browser.ts']), ...(browserError ? { preflightError: browserError } : {}) },
  ];
  if (mode === 'windows') gates.push(
    { name: 'rust-storage', executable: 'cargo', argumentsList: ['test', '--locked', '--manifest-path', 'crates/milisync-store/Cargo.toml'] },
    { name: 'rust-release-verifier', executable: 'cargo', argumentsList: ['test', '--locked', '--offline', '--manifest-path', 'crates/milisync-release-verify/Cargo.toml'] },
    npmGate('update-tooling', ['run', 'test:updates']),
    npmGate('release-readiness-tooling', ['run', 'test:release']),
    { name: 'windows-desktop-check', executable: 'cargo', argumentsList: ['check', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--target', windowsValidationTarget] },
  );
  return gates;
}
