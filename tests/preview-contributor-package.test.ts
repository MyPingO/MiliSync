import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPreviewBridge } from '../src/preview.ts';
import { readSharedChangePackage } from '../src/core/change-package.ts';
import { linkedContributorControlId } from '../src/core/linked-contributor-control.ts';
import type { ProjectSummary } from '../src/contracts.ts';

function fixture(version: number) {
  const data = JSON.parse(readFileSync(new URL('../crates/milisync-store/tests/fixtures/change-package-v' + version + '.json', import.meta.url), 'utf8'));
  return Uint8Array.from(Buffer.from(data.packageHex, 'hex'));
}

function installFileDialogHarness() {
  let selectedFile: File | null = null;
  const downloads: { filename: string; bytes: Promise<Uint8Array> }[] = [];
  const urls: string[] = [];
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  class FileInput extends EventTarget {
    style = {};
    files: File[] = [];
    setAttribute() {}
    remove() {}
    click() {
      this.files = selectedFile ? [selectedFile] : [];
      selectedFile = null;
      queueMicrotask(() => this.dispatchEvent(new Event(this.files.length ? 'change' : 'cancel')));
    }
  }
  class DownloadAnchor {
    href = '';
    download = '';
    remove() {}
    click() {
      const url = this.href;
      downloads.push({ filename: this.download, bytes: fetch(url).then(response => response.arrayBuffer()).then(buffer => new Uint8Array(buffer)) });
      urls.push(url);
    }
  }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    body: { append() {} },
    createElement(tag: string) {
      if (tag === 'input') return new FileInput();
      if (tag === 'a') return new DownloadAnchor();
      throw new Error('Unexpected element: ' + tag);
    },
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout() {} } });
  return {
    choose(name: string, bytes: Uint8Array) { selectedFile = new File([new Uint8Array(bytes)], name); },
    downloads,
    restore() {
      for (const url of urls) URL.revokeObjectURL(url);
      if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
      else Reflect.deleteProperty(globalThis, 'document');
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    },
  };
}

const independentPackage = fixture(2);
const independent = readSharedChangePackage(independentPackage);
assert.ok('controlBytes' in independent);
const { baseBytes, controlBytes, revisionBytes } = independent;

test('preview contributor package storage and exports preserve exact snapshots and links', async context => {
  const dialogs = installFileDialogHarness();
  context.after(dialogs.restore);
  const bridge = createPreviewBridge();
  const observed: Promise<number[]>[] = [];
  const unsubscribe = await bridge.subscribe(() => {
    observed.push(bridge.getWorkspace().then(workspace => workspace.projects.map(project => project.revisions.length)));
  });
  context.after(unsubscribe);
  const openProject = async (name: string, bytes: Uint8Array): Promise<ProjectSummary> => {
    dialogs.choose(name, bytes);
    const project = await bridge.createProject();
    assert.ok(project);
    return project;
  };
  const importPackage = async (projectId: string, bytes: Uint8Array): Promise<ProjectSummary> => {
    dialogs.choose('Contributor.milisync', bytes);
    const project = await bridge.importRevision(projectId);
    assert.ok(project);
    return project;
  };
  const initial = await openProject('Shared.gil', baseBytes);
  const projectId = initial.projectId;
  const base = initial.revisions[0]!;
  const imported = await importPackage(projectId, independentPackage);
  assert.equal(imported.revisions.length, 3);
  const control = imported.revisions[1]!, edited = imported.revisions[2]!;
  assert.equal(edited.baseRevisionId, base.revisionId);
  assert.equal(edited.baseContentHash, base.contentHash);
  assert.equal(edited.controlRevisionId, control.revisionId);
  assert.equal(edited.controlContentHash, control.contentHash);
  assert.equal(control.createdAt, edited.createdAt);
  assert.equal(linkedContributorControlId(imported.revisions, base.revisionId, edited.revisionId), control.revisionId);
  assert.deepEqual(await Promise.all(observed), [[1], [3]]);
  for (const [revision, expected] of [[base, baseBytes], [control, controlBytes], [edited, revisionBytes]] as const) {
    const saved = await bridge.readRevision(projectId, revision.revisionId);
    assert.deepEqual(saved, expected);
    saved.fill(0);
    assert.deepEqual(await bridge.readRevision(projectId, revision.revisionId), expected);
  }

  await context.test('damaged packages and wrong starting versions leave History and notifications unchanged', async () => {
    const before = await bridge.getWorkspace();
    const damaged = independentPackage.slice();
    damaged[damaged.length - 31] ^= 1;
    await assert.rejects(importPackage(projectId, damaged), /control failed its SHA-256 integrity check/);
    assert.deepEqual(await bridge.getWorkspace(), before);
    assert.equal(observed.length, 2);
    const unrelated = await openProject('Unrelated.gil', revisionBytes);
    const beforeMismatch = await bridge.getWorkspace();
    const notificationCount = observed.length;
    await assert.rejects(importPackage(unrelated.projectId, independentPackage), /missing from this project/);
    assert.deepEqual(await bridge.getWorkspace(), beforeMismatch);
    assert.equal(observed.length, notificationCount);
  });

  await context.test('reimport and legacy import preserve distinct contributor links', async () => {
    const repeated = await importPackage(projectId, independentPackage);
    assert.equal(repeated.revisions.length, 5);
    assert.equal(repeated.revisions[2]!.controlRevisionId, repeated.revisions[1]!.revisionId);
    assert.equal(repeated.revisions[4]!.controlRevisionId, repeated.revisions[3]!.revisionId);
    assert.notEqual(repeated.revisions[1]!.revisionId, repeated.revisions[3]!.revisionId);
    const legacy = await importPackage(projectId, fixture(1));
    assert.equal(legacy.revisions.length, 6);
    assert.equal(legacy.revisions[5]!.baseRevisionId, base.revisionId);
    assert.equal(legacy.revisions[5]!.controlRevisionId, undefined);
  });

  await context.test('resharing produces exact complete downloads without adding History records', async () => {
    const before = await bridge.getWorkspace();
    await bridge.exportChangePackage(projectId, base.revisionId, edited.revisionId, 'Re-shared changes', control.revisionId);
    const downloaded = dialogs.downloads.at(-1)!;
    assert.equal(downloaded.filename, 'Shared-changes.milisync');
    const parsed = readSharedChangePackage(await downloaded.bytes);
    assert.ok('controlBytes' in parsed);
    assert.deepEqual(parsed.baseBytes, baseBytes);
    assert.deepEqual(parsed.controlBytes, controlBytes);
    assert.deepEqual(parsed.revisionBytes, revisionBytes);
    assert.deepEqual(await bridge.getWorkspace(), before);
    await bridge.exportChangePackage(projectId, base.revisionId, edited.revisionId, 'Legacy changes');
    const legacy = readSharedChangePackage(await dialogs.downloads.at(-1)!.bytes);
    assert.equal(legacy.manifest.version, 1);
    assert.equal('controlBytes' in legacy, false);
    assert.deepEqual(legacy.baseBytes, baseBytes);
    assert.deepEqual(legacy.revisionBytes, revisionBytes);
    assert.deepEqual(await bridge.getWorkspace(), before);
    const unrelated = before.projects.find(project => project.projectId !== projectId)!;
    const downloadCount = dialogs.downloads.length;
    await assert.rejects(bridge.exportChangePackage(projectId, base.revisionId, edited.revisionId, 'Wrong control', unrelated.revisions[0]!.revisionId), /does not belong/);
    assert.equal(dialogs.downloads.length, downloadCount);
  });

  await context.test('archive and restore preserve links; cancelled imports do not mutate History', async () => {
    const before = (await bridge.getWorkspace()).projects.find(project => project.projectId === projectId)!;
    await bridge.archiveProject(projectId);
    const restored = await bridge.restoreProject(projectId);
    assert.deepEqual(restored.revisions, before.revisions);
    const notificationCount = observed.length;
    assert.equal(await bridge.importRevision(projectId), null);
    assert.equal(observed.length, notificationCount);
    assert.deepEqual((await bridge.getWorkspace()).projects.find(project => project.projectId === projectId)!.revisions, before.revisions);
  });
});
