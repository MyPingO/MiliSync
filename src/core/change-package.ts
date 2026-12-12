import { readContainer } from './binary/container.ts';
import { sha256Fingerprint } from './vendor/binary/fingerprint.ts';

export const maximumChangePackageSaveBytes = 64 * 1024 * 1024;
export const maximumChangePackageManifestBytes = 16 * 1024;
export const maximumChangePackageBytes = 12 + maximumChangePackageManifestBytes + 2 * maximumChangePackageSaveBytes;

const packageMagic = new TextEncoder().encode('MILISYNC');
const textEncoder = new TextEncoder();

export interface ChangePackageFileDescriptor {
  contentHash: string;
  byteLength: number;
}

export interface ChangePackageManifest {
  format: 'milisync-change-package';
  version: 1;
  projectName: string;
  label: string;
  createdAt: string;
  base: ChangePackageFileDescriptor;
  revision: ChangePackageFileDescriptor;
}

export interface ChangePackageOptions {
  projectName: string;
  label: string;
  createdAt: string;
  baseBytes: Uint8Array;
  revisionBytes: Uint8Array;
}

export interface ParsedChangePackage {
  manifest: ChangePackageManifest;
  baseBytes: Uint8Array;
  revisionBytes: Uint8Array;
}

function validateText(value: unknown, description: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.includes('\0') || textEncoder.encode(value).length > 512) {
    throw new Error(`The package ${description} must contain between 1 and 512 UTF-8 bytes without null characters.`);
  }
  if (new TextDecoder('utf-8', { fatal: true }).decode(textEncoder.encode(value)) !== value) {
    throw new Error(`The package ${description} contains invalid Unicode.`);
  }
}

function validateTimestamp(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error('The package creation date must be a valid UTC timestamp with millisecond precision.');
  }
}

function requireObject(value: unknown, keys: string[], description: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`The package ${description} is invalid.`);
  }
  const record = value as Record<string, unknown>;
  const actualKeys = Object.keys(record);
  if (actualKeys.length !== keys.length || actualKeys.some(key => !keys.includes(key))) {
    throw new Error(`The package ${description} has missing or unsupported fields.`);
  }
  return record;
}

function readDescriptor(value: unknown, description: string): ChangePackageFileDescriptor {
  const descriptor = requireObject(value, ['contentHash', 'byteLength'], description);
  if (typeof descriptor.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(descriptor.contentHash)) {
    throw new Error(`The package ${description} has an invalid SHA-256 fingerprint.`);
  }
  if (typeof descriptor.byteLength !== 'number' || !Number.isSafeInteger(descriptor.byteLength)
    || descriptor.byteLength < 24 || descriptor.byteLength > maximumChangePackageSaveBytes) {
    throw new Error(`The package ${description} must contain a GIL save between 24 bytes and 64 MiB.`);
  }
  return { contentHash: descriptor.contentHash, byteLength: descriptor.byteLength };
}

function readManifest(value: unknown): ChangePackageManifest {
  const record = requireObject(value, ['format', 'version', 'projectName', 'label', 'createdAt', 'base', 'revision'], 'manifest');
  if (record.format !== 'milisync-change-package' || record.version !== 1) {
    throw new Error('This change package uses an unsupported format or version.');
  }
  validateText(record.projectName, 'project name');
  validateText(record.label, 'label');
  validateTimestamp(record.createdAt);
  return {
    format: 'milisync-change-package',
    version: 1,
    projectName: record.projectName,
    label: record.label,
    createdAt: record.createdAt,
    base: readDescriptor(record.base, 'base'),
    revision: readDescriptor(record.revision, 'revision'),
  };
}

function rejectDuplicateObjectKeys(validJson: string): void {
  const objectKeys: (Set<string> | null)[] = [];
  for (let characterIndex = 0; characterIndex < validJson.length; characterIndex += 1) {
    const character = validJson[characterIndex];
    if (character === '{') objectKeys.push(new Set());
    else if (character === '[') objectKeys.push(null);
    else if (character === '}' || character === ']') objectKeys.pop();
    else if (character === '"') {
      const stringStart = characterIndex;
      characterIndex += 1;
      while (validJson[characterIndex] !== '"') {
        if (validJson[characterIndex] === '\\') characterIndex += 1;
        characterIndex += 1;
      }
      let nextCharacter = characterIndex + 1;
      while (/\s/.test(validJson[nextCharacter] ?? '')) nextCharacter += 1;
      if (validJson[nextCharacter] === ':') {
        const key = JSON.parse(validJson.slice(stringStart, characterIndex + 1)) as string;
        const currentKeys = objectKeys[objectKeys.length - 1]!;
        if (currentKeys!.has(key)) throw new Error(`The package manifest contains a duplicate field: ${key}.`);
        currentKeys!.add(key);
      }
    }
  }
}

function validateSave(bytes: Uint8Array, description: string): void {
  if (!(bytes instanceof Uint8Array) || bytes.length < 24 || bytes.length > maximumChangePackageSaveBytes) {
    throw new Error(`The package ${description} must contain a GIL save between 24 bytes and 64 MiB.`);
  }
  if (readContainer(bytes).kind !== 'gil') {
    throw new Error(`The package ${description} must be a GIL save; GIA assets are not supported.`);
  }
}

export function writeChangePackage(options: ChangePackageOptions): Uint8Array {
  validateText(options.projectName, 'project name');
  validateText(options.label, 'label');
  validateTimestamp(options.createdAt);
  validateSave(options.baseBytes, 'base');
  validateSave(options.revisionBytes, 'revision');
  const manifest: ChangePackageManifest = {
    format: 'milisync-change-package',
    version: 1,
    projectName: options.projectName,
    label: options.label,
    createdAt: options.createdAt,
    base: { contentHash: sha256Fingerprint(options.baseBytes), byteLength: options.baseBytes.length },
    revision: { contentHash: sha256Fingerprint(options.revisionBytes), byteLength: options.revisionBytes.length },
  };
  const manifestBytes = textEncoder.encode(JSON.stringify(manifest));
  if (manifestBytes.length > maximumChangePackageManifestBytes) throw new Error('The package manifest exceeds 16 KiB.');
  const packageBytes = new Uint8Array(12 + manifestBytes.length + options.baseBytes.length + options.revisionBytes.length);
  packageBytes.set(packageMagic);
  new DataView(packageBytes.buffer).setUint32(8, manifestBytes.length, true);
  packageBytes.set(manifestBytes, 12);
  packageBytes.set(options.baseBytes, 12 + manifestBytes.length);
  packageBytes.set(options.revisionBytes, 12 + manifestBytes.length + options.baseBytes.length);
  return packageBytes;
}

function readPackageEnvelope(bytes: Uint8Array, maximumBytes: number): { manifest: unknown; payloadOffset: number } {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12 || bytes.length > maximumBytes) {
    throw new Error('The change package is incomplete or exceeds the supported size limit.');
  }
  if (!packageMagic.every((value, index) => bytes[index] === value)) throw new Error('This is not a MiliSync change package.');
  const manifestLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  if (manifestLength === 0 || manifestLength > maximumChangePackageManifestBytes || 12 + manifestLength > bytes.length) {
    throw new Error('The package manifest length is invalid or exceeds 16 KiB.');
  }
  let decodedManifest: unknown;
  let manifestText: string;
  try {
    manifestText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(12, 12 + manifestLength));
    decodedManifest = JSON.parse(manifestText);
  } catch {
    throw new Error('The package manifest is not valid UTF-8 JSON.');
  }
  rejectDuplicateObjectKeys(manifestText);
  return { manifest: decodedManifest, payloadOffset: 12 + manifestLength };
}

export function readChangePackage(bytes: Uint8Array): ParsedChangePackage {
  const envelope = readPackageEnvelope(bytes, maximumChangePackageBytes);
  const manifest = readManifest(envelope.manifest);
  const baseOffset = envelope.payloadOffset;
  const revisionOffset = baseOffset + manifest.base.byteLength;
  if (revisionOffset + manifest.revision.byteLength !== bytes.length) {
    throw new Error('The package length does not match its manifest; truncated or trailing data is not accepted.');
  }
  const baseBytes = new Uint8Array(bytes.subarray(baseOffset, revisionOffset));
  const revisionBytes = new Uint8Array(bytes.subarray(revisionOffset));
  for (const [description, saveBytes, descriptor] of [
    ['base', baseBytes, manifest.base],
    ['revision', revisionBytes, manifest.revision],
  ] as const) {
    if (sha256Fingerprint(saveBytes) !== descriptor.contentHash) throw new Error(`The package ${description} failed its SHA-256 integrity check.`);
    validateSave(saveBytes, description);
  }
  return { manifest, baseBytes, revisionBytes };
}

export const maximumIndependentChangePackageBytes = 12 + maximumChangePackageManifestBytes + maximumChangePackageSaveBytes;

export interface IndependentChangePackageManifest extends Omit<ChangePackageManifest, 'version'> {
  version: 2;
  control: ChangePackageFileDescriptor;
}

export interface IndependentChangePackageOptions extends ChangePackageOptions {
  controlBytes: Uint8Array;
}

export interface ParsedIndependentChangePackage extends Omit<ParsedChangePackage, 'manifest'> {
  manifest: IndependentChangePackageManifest;
  controlBytes: Uint8Array;
}

function validateIndependentSize(byteLengths: readonly number[]): void {
  if (byteLengths.some(length => !Number.isSafeInteger(length) || length < 24 || length > maximumChangePackageSaveBytes)
    || byteLengths.reduce((total, length) => total + length, 0) > maximumChangePackageSaveBytes) {
    throw new Error('The three independent-import saves must total at most 64 MiB, with each save at least 24 bytes.');
  }
}

function readIndependentManifest(value: unknown): IndependentChangePackageManifest {
  const record = requireObject(value, ['format', 'version', 'projectName', 'label', 'createdAt', 'base', 'control', 'revision'], 'manifest');
  if (record.format !== 'milisync-change-package' || record.version !== 2) {
    throw new Error('This independent-import package uses an unsupported format or version.');
  }
  validateText(record.projectName, 'project name');
  validateText(record.label, 'label');
  validateTimestamp(record.createdAt);
  const manifest: IndependentChangePackageManifest = {
    format: 'milisync-change-package',
    version: 2,
    projectName: record.projectName,
    label: record.label,
    createdAt: record.createdAt,
    base: readDescriptor(record.base, 'base'),
    control: readDescriptor(record.control, 'control'),
    revision: readDescriptor(record.revision, 'revision'),
  };
  validateIndependentSize([manifest.base.byteLength, manifest.control.byteLength, manifest.revision.byteLength]);
  return manifest;
}

export function writeIndependentChangePackage(options: IndependentChangePackageOptions): Uint8Array {
  validateText(options.projectName, 'project name');
  validateText(options.label, 'label');
  validateTimestamp(options.createdAt);
  const saves = [options.baseBytes, options.controlBytes, options.revisionBytes];
  if (saves.some(save => !(save instanceof Uint8Array))) throw new Error('The package requires three GIL saves.');
  validateIndependentSize(saves.map(save => save.byteLength));
  validateSave(options.baseBytes, 'base');
  validateSave(options.controlBytes, 'control');
  validateSave(options.revisionBytes, 'revision');
  const describe = (save: Uint8Array): ChangePackageFileDescriptor => ({ contentHash: sha256Fingerprint(save), byteLength: save.length });
  const manifest: IndependentChangePackageManifest = {
    format: 'milisync-change-package',
    version: 2,
    projectName: options.projectName,
    label: options.label,
    createdAt: options.createdAt,
    base: describe(options.baseBytes),
    control: describe(options.controlBytes),
    revision: describe(options.revisionBytes),
  };
  const manifestBytes = textEncoder.encode(JSON.stringify(manifest));
  if (manifestBytes.length > maximumChangePackageManifestBytes) throw new Error('The package manifest exceeds 16 KiB.');
  const packageBytes = new Uint8Array(12 + manifestBytes.length + saves.reduce((total, save) => total + save.length, 0));
  packageBytes.set(packageMagic);
  new DataView(packageBytes.buffer).setUint32(8, manifestBytes.length, true);
  packageBytes.set(manifestBytes, 12);
  let saveOffset = 12 + manifestBytes.length;
  for (const save of saves) {
    packageBytes.set(save, saveOffset);
    saveOffset += save.length;
  }
  return packageBytes;
}

export function readIndependentChangePackage(bytes: Uint8Array): ParsedIndependentChangePackage {
  const envelope = readPackageEnvelope(bytes, maximumIndependentChangePackageBytes);
  const manifest = readIndependentManifest(envelope.manifest);
  const controlOffset = envelope.payloadOffset + manifest.base.byteLength;
  const revisionOffset = controlOffset + manifest.control.byteLength;
  if (revisionOffset + manifest.revision.byteLength !== bytes.length) {
    throw new Error('The package length does not match its manifest; truncated or trailing data is not accepted.');
  }
  const baseBytes = new Uint8Array(bytes.subarray(envelope.payloadOffset, controlOffset));
  const controlBytes = new Uint8Array(bytes.subarray(controlOffset, revisionOffset));
  const revisionBytes = new Uint8Array(bytes.subarray(revisionOffset));
  for (const [description, saveBytes, descriptor] of [
    ['base', baseBytes, manifest.base],
    ['control', controlBytes, manifest.control],
    ['revision', revisionBytes, manifest.revision],
  ] as const) {
    if (sha256Fingerprint(saveBytes) !== descriptor.contentHash) throw new Error(`The package ${description} failed its SHA-256 integrity check.`);
    validateSave(saveBytes, description);
  }
  return { manifest, baseBytes, controlBytes, revisionBytes };
}

/** Route by declared version, then apply the corresponding full strict reader. */
export function readSharedChangePackage(bytes: Uint8Array): ParsedChangePackage | ParsedIndependentChangePackage {
  const { manifest } = readPackageEnvelope(bytes, maximumChangePackageBytes);
  const version = typeof manifest === 'object' && manifest !== null && !Array.isArray(manifest)
    ? (manifest as Record<string, unknown>).version : undefined;
  if (version === 1) return readChangePackage(bytes);
  if (version === 2) return readIndependentChangePackage(bytes);
  throw new Error('This change package uses an unsupported format or version.');
}
