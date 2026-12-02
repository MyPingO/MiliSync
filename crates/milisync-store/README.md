# Local workspace storage

The storage crate is independent of Tauri. Its public operations own project paths and serialize through one desktop mutex. An operating-system file lock prevents a second MiliSync process from opening the same workspace for writing.

## Capturing versions

Each selected GIL is sampled twice, 150 milliseconds apart. Both bytes and file metadata must remain stable. Captures validate the version-1 GIL container and enforce a 64 MiB limit. The desktop monitor checks file metadata approximately every two seconds, with a full content recheck every 30 seconds. It watches the selected exported file; it does not read the native editor's open scene or internal autosave state.

Snapshots are keyed by SHA-256 and verified before they can be read or exported. Repeated source captures reuse identical content without adding history entries. Incoming files retain a distinct revision record even when their bytes match an existing version. Importing or exporting a merge does not change the monitored source fingerprint.

## Persistence and recovery

Writes first create and sync a new temporary file, then publish it under a new immutable filename. Manifests use monotonically increasing generations, avoiding replacement of open files on Windows. On Unix, parent directories are synced as well. Incomplete temporary files do not replace the last published state. A corrupt latest manifest is reported rather than silently reverting history.

After successful publication, MiliSync retains the three newest complete metadata manifests. Every one of those manifests contains the full revision history. This removes redundant metadata copies without deleting any revision or content snapshot. Cleanup failures leave extra copies and do not fail the already completed capture. Automatic content pruning is not implemented.

Exports use exclusive file creation and refuse all existing destinations, monitored source paths, and the managed history directory. A failed export cannot overwrite the source. Closing the desktop app stops monitoring; reopening it checks for changes made while it was closed.

Run storage checks with `cargo test --manifest-path crates/milisync-store/Cargo.toml` from the repository root. Native Windows file dialogs, packaging and official-editor re-import require separate Windows verification.
