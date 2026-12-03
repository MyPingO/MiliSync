import { Channel, invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, formatBytes } from './format';

interface UpdateCheck {
  enabled: boolean;
  currentVersion: string;
  available: { version: string; notes: string } | null;
}

interface UpdateProgress {
  phase: 'downloading' | 'verifying' | 'installing';
  downloadedBytes: number;
  totalBytes: number | null;
}

export function UpdateControl({ disabled }: { disabled: boolean }) {
  const [result, setResult] = useState<UpdateCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [opened, setOpened] = useState(false);
  const active = useRef(false);

  const check = useCallback(async () => {
    if (active.current) return;
    active.current = true;
    setChecking(true);
    setFailure(null);
    setResult(null);
    try {
      setResult(await invoke<UpdateCheck>('check_for_updates'));
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      active.current = false;
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void check(); }, 500);
    return () => window.clearTimeout(timer);
  }, [check]);

  async function install() {
    if (active.current || disabled || !result?.available || !result.enabled) return;
    active.current = true;
    setInstalling(true);
    setFailure(null);
    setProgress({ phase: 'downloading', downloadedBytes: 0, totalBytes: null });
    const progressChannel = new Channel<UpdateProgress>();
    progressChannel.onmessage = setProgress;

    try {
      await invoke('install_update', {
        expectedVersion: result.available.version,
        progress: progressChannel,
      });
      // Windows exits and the updater installer restarts MiliSync.
    } catch (error) {
      setFailure(errorMessage(error));
      setResult(null);
      setProgress(null);
      setInstalling(false);
      active.current = false;
    }
  }

  return <>
    <button
      type="button"
      className="update-sidebar-button"
      disabled={disabled || installing}
      onClick={() => setOpened(true)}
    >
      {result?.available ? <>Update available <span>{result.available.version}</span></> : 'Check for updates'}
    </button>
    {opened && <UpdateDialog
      result={result}
      checking={checking}
      installing={installing}
      failure={failure}
      progress={progress}
      disabled={disabled}
      onCheck={() => { void check(); }}
      onInstall={() => { void install(); }}
      onClose={() => { if (!installing) setOpened(false); }}
    />}
  </>;
}

interface UpdateDialogProperties {
  result: UpdateCheck | null;
  checking: boolean;
  installing: boolean;
  failure: string | null;
  progress: UpdateProgress | null;
  disabled: boolean;
  onCheck: () => void;
  onInstall: () => void;
  onClose: () => void;
}

function UpdateDialog({ result, checking, installing, failure, progress, disabled, onCheck, onInstall, onClose }: UpdateDialogProperties) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog
    ref={dialog}
    className="share-dialog update-dialog"
    aria-labelledby="update-title"
    onCancel={event => { event.preventDefault(); if (!installing) onClose(); }}
  >
    <div className="share-dialog-heading">
      <h2 id="update-title">MiliSync updates</h2>
      {result && <span className="subtle-tag">Version {result.currentVersion}</span>}
    </div>
    <div aria-live="polite">
      {checking && <p className="share-intro">Checking the release channel…</p>}
      {!checking && failure && <div className="notice notice-error" role="alert"><span>{failure}</span></div>}
      {!checking && result && !result.enabled && <p className="share-intro">This development build is not configured for signed updates.</p>}
      {!checking && result?.enabled && !result.available && <p className="share-intro">You're using the latest available version.</p>}
      {!checking && !result && !failure && <p className="share-intro">Check for a new version of MiliSync.</p>}
      {result?.available && <div className="update-release">
        <h3>Version {result.available.version} is available</h3>
        {result.available.notes && <p className="update-release-notes">{result.available.notes}</p>}
        <p className="help-text">Finish exporting any reviewed merges first. Installation closes and restarts MiliSync. Your saved local history and project files are kept.</p>
      </div>}
    </div>
    {installing && <div className="update-progress" role="status">
      <p>{progress?.phase === 'installing' ? 'Installing update…' : progress?.phase === 'verifying' ? 'Verifying the downloaded update…' : 'Downloading update…'}</p>
      {progress?.phase === 'downloading' && progress.totalBytes && progress.totalBytes > 0
        ? <><progress max={progress.totalBytes} value={Math.min(progress.downloadedBytes, progress.totalBytes)} /><small>{formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes)}</small></>
        : <progress />}
    </div>}
    <div className="share-dialog-actions">
      <button className="button button-quiet" type="button" disabled={installing} onClick={onClose}>{result?.available ? 'Later' : 'Close'}</button>
      <button className="button button-secondary" type="button" disabled={checking || installing} onClick={onCheck}>Check again</button>
      {result?.available && <button className="button button-primary" type="button" disabled={checking || installing || disabled} onClick={onInstall}>Install and restart</button>}
    </div>
  </dialog>;
}
