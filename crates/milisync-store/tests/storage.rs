use milisync_store::{hash_bytes, validate_gil, RevisionKind, Store};
use std::fs;
use std::path::Path;
use tempfile::TempDir;

fn save_bytes(value: u8) -> Vec<u8> {
    let payload = [0x08, value];
    let mut bytes = Vec::new();
    for word in [22_u32, 1, 0x0326, 2, payload.len() as u32] {
        bytes.extend_from_slice(&word.to_be_bytes());
    }
    bytes.extend_from_slice(&payload);
    bytes.extend_from_slice(&0x0679_u32.to_be_bytes());
    bytes
}

fn create_fixture() -> (TempDir, Store, std::path::PathBuf) {
    let temporary = tempfile::tempdir().unwrap();
    let source = temporary.path().join("Original.gil");
    fs::write(&source, save_bytes(1)).unwrap();
    let store = Store::open(temporary.path().join("history")).unwrap();
    (temporary, store, source)
}

#[test]
fn snapshots_survive_restart_without_modifying_the_source() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let original = fs::read(&source).unwrap();
    assert_eq!(baseline.revisions.len(), 1);
    assert_eq!(
        store
            .read_revision(&baseline.project_id, &baseline.revisions[0].revision_id)
            .unwrap(),
        original
    );
    drop(store);
    let reopened = Store::open(temporary.path().join("history")).unwrap();
    let workspace = reopened.get_workspace().unwrap();
    assert_eq!(workspace.projects[0].project_id, baseline.project_id);
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn incoming_history_does_not_change_the_source_capture_fingerprint() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let incoming_path = temporary.path().join("Teammate.gil");
    fs::write(&incoming_path, save_bytes(2)).unwrap();
    let imported = store
        .import_revision(&baseline.project_id, &incoming_path)
        .unwrap();
    assert_eq!(imported.revisions.len(), 2);
    let unchanged = store
        .capture_revision(&baseline.project_id, "Checkpoint", RevisionKind::Checkpoint)
        .unwrap();
    assert_eq!(unchanged.revisions.len(), 2);
    assert!(!store.refresh_monitored().unwrap());
    fs::write(&source, save_bytes(3)).unwrap();
    assert!(store.refresh_monitored().unwrap());
    let updated = store.get_workspace().unwrap().projects.remove(0);
    assert_eq!(updated.revisions.len(), 3);
    assert_eq!(updated.revisions[2].kind, RevisionKind::Automatic);
    assert_eq!(
        store
            .read_revision(&updated.project_id, &updated.revisions[0].revision_id)
            .unwrap(),
        save_bytes(1)
    );
}

#[test]
fn imports_preserve_a_separate_record_even_when_the_bytes_match() {
    let (_temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let imported = store
        .import_revision(&baseline.project_id, &source)
        .unwrap();
    assert_eq!(imported.revisions.len(), 2);
    assert_eq!(
        imported.revisions[0].content_hash,
        imported.revisions[1].content_hash
    );
    assert_ne!(
        imported.revisions[0].revision_id,
        imported.revisions[1].revision_id
    );
    assert_eq!(imported.revisions[1].kind, RevisionKind::Incoming);
}

#[test]
fn damaged_snapshot_is_never_read_or_exported() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let revision = &baseline.revisions[0];
    let object_path = temporary
        .path()
        .join("history/objects")
        .join(format!("{}.gil", revision.content_hash));
    fs::write(object_path, save_bytes(9)).unwrap();
    let error = store
        .read_revision(&baseline.project_id, &revision.revision_id)
        .unwrap_err();
    assert!(error.to_string().contains("integrity"));
    let destination = temporary.path().join("Export.gil");
    assert!(store
        .export_revision(&baseline.project_id, &revision.revision_id, &destination)
        .is_err());
    assert!(!destination.exists());
}

#[test]
fn exports_refuse_original_existing_and_managed_paths() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let revision = &baseline.revisions[0];
    assert!(store
        .export_revision(&baseline.project_id, &revision.revision_id, &source)
        .unwrap_err()
        .to_string()
        .contains("monitored"));
    let existing = temporary.path().join("Existing.gil");
    fs::write(&existing, save_bytes(4)).unwrap();
    assert!(store
        .export_revision(&baseline.project_id, &revision.revision_id, &existing)
        .is_err());
    assert_eq!(fs::read(&existing).unwrap(), save_bytes(4));
    let managed = temporary.path().join("history/objects/Export.gil");
    assert!(store
        .export_revision(&baseline.project_id, &revision.revision_id, &managed)
        .is_err());
    fs::remove_file(&source).unwrap();
    assert!(store
        .export_revision(&baseline.project_id, &revision.revision_id, &source)
        .is_err());
    assert!(!source.exists());
}

#[test]
fn successful_merge_export_adds_history_after_writing_a_new_file() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let destination = temporary.path().join("Merged.gil");
    let merged = save_bytes(7);
    let updated = store
        .export_merge(
            &baseline.project_id,
            &merged,
            "Reviewed merge",
            &destination,
        )
        .unwrap();
    assert_eq!(fs::read(&destination).unwrap(), merged);
    assert_eq!(fs::read(&source).unwrap(), save_bytes(1));
    assert_eq!(updated.revisions.len(), 2);
    assert_eq!(updated.revisions[1].kind, RevisionKind::Merge);
    assert_eq!(updated.revisions[1].content_hash, hash_bytes(&merged));
    assert!(store
        .export_merge(&baseline.project_id, &merged, "Again", &destination)
        .is_err());
    assert_eq!(
        store.get_workspace().unwrap().projects[0].revisions.len(),
        2
    );
}

#[test]
fn traversal_and_cross_project_revision_access_are_rejected() {
    let (temporary, mut store, source) = create_fixture();
    let first = store.create_project(&source).unwrap();
    let second_source = temporary.path().join("Second.gil");
    fs::write(&second_source, save_bytes(8)).unwrap();
    let second = store.create_project(&second_source).unwrap();
    assert!(store
        .read_revision("../objects", &first.revisions[0].revision_id)
        .is_err());
    assert!(store
        .read_revision(&first.project_id, "../../secret")
        .is_err());
    assert!(store
        .read_revision(&first.project_id, &second.revisions[0].revision_id)
        .is_err());
}

#[test]
fn incomplete_pending_files_do_not_replace_the_last_published_manifest() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let project_directory = temporary
        .path()
        .join("history/projects")
        .join(&baseline.project_id);
    fs::write(
        project_directory.join(".pending-interrupted-write"),
        b"{\"project\":",
    )
    .unwrap();
    fs::write(
        temporary
            .path()
            .join("history/objects/.pending-incomplete-save"),
        b"partial",
    )
    .unwrap();
    drop(store);
    let reopened = Store::open(temporary.path().join("history")).unwrap();
    assert_eq!(
        reopened.get_workspace().unwrap().projects[0]
            .revisions
            .len(),
        1
    );
    assert_eq!(
        reopened
            .read_revision(&baseline.project_id, &baseline.revisions[0].revision_id)
            .unwrap(),
        save_bytes(1)
    );
}

#[test]
fn redundant_manifest_compaction_preserves_every_revision_through_restart() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    for value in 2..=8 {
        fs::write(&source, save_bytes(value)).unwrap();
        store
            .capture_revision(
                &baseline.project_id,
                "Saved changes",
                RevisionKind::Checkpoint,
            )
            .unwrap();
    }
    let directory = temporary
        .path()
        .join("history/projects")
        .join(&baseline.project_id);
    let manifests = fs::read_dir(&directory)
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("manifest-"))
        .count();
    assert_eq!(manifests, 3);
    drop(store);
    let reopened = Store::open(temporary.path().join("history")).unwrap();
    let project = reopened.get_workspace().unwrap().projects.remove(0);
    assert_eq!(project.revisions.len(), 8);
    for (index, revision) in project.revisions.iter().enumerate() {
        assert_eq!(
            reopened
                .read_revision(&project.project_id, &revision.revision_id)
                .unwrap(),
            save_bytes(index as u8 + 1)
        );
    }
}

#[test]
fn corrupt_latest_manifest_is_reported_instead_of_silently_rolling_back() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let directory = temporary
        .path()
        .join("history/projects")
        .join(&baseline.project_id);
    fs::write(
        directory.join("manifest-00000000000000000002.json"),
        b"{broken",
    )
    .unwrap();
    assert!(store
        .get_workspace()
        .unwrap_err()
        .to_string()
        .contains("metadata"));
    assert!(directory
        .join("manifest-00000000000000000001.json")
        .exists());
}

#[test]
fn partial_source_exports_do_not_create_a_revision_and_recover_automatically() {
    let (_temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    fs::write(&source, &save_bytes(3)[..22]).unwrap();
    assert!(store.refresh_monitored().unwrap());
    let failed = store.get_workspace().unwrap().projects.remove(0);
    assert_eq!(failed.revisions.len(), 1);
    assert!(failed.source_status.is_some());
    assert!(!store.refresh_monitored().unwrap());
    fs::write(&source, save_bytes(3)).unwrap();
    assert!(store.refresh_monitored().unwrap());
    let recovered = store.get_workspace().unwrap().projects.remove(0);
    assert_eq!(recovered.project_id, baseline.project_id);
    assert_eq!(recovered.revisions.len(), 2);
    assert!(recovered.source_status.is_none());
}

#[test]
fn missing_source_does_not_remove_history_and_pause_stops_capture() {
    let (_temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    store.set_monitoring(&baseline.project_id, false).unwrap();
    fs::write(&source, save_bytes(5)).unwrap();
    assert!(!store.refresh_monitored().unwrap());
    store.set_monitoring(&baseline.project_id, true).unwrap();
    fs::remove_file(&source).unwrap();
    assert!(store.refresh_monitored().unwrap());
    assert_eq!(
        store
            .read_revision(&baseline.project_id, &baseline.revisions[0].revision_id)
            .unwrap(),
        save_bytes(1)
    );
}

#[test]
fn workspace_lock_prevents_two_writers_and_is_released_on_close() {
    let (temporary, store, _) = create_fixture();
    assert!(Store::open(temporary.path().join("history")).is_err());
    drop(store);
    assert!(Store::open(temporary.path().join("history")).is_ok());
}

#[test]
fn malformed_and_wrong_container_files_are_rejected() {
    assert!(validate_gil(b"not a save").is_err());
    let mut bytes = save_bytes(1);
    bytes[15] = 3;
    assert!(validate_gil(&bytes).is_err());
    let mut bytes = save_bytes(1);
    bytes[0] = 0xff;
    assert!(validate_gil(&bytes).is_err());
    let (_temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    assert!(store
        .export_merge(
            &baseline.project_id,
            b"partial",
            "Invalid",
            Path::new("does-not-exist.gil")
        )
        .is_err());
}

#[cfg(unix)]
#[test]
fn managed_snapshot_links_and_export_parent_links_are_not_allowed_to_escape_safety_rules() {
    use std::os::unix::fs::symlink;
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    let revision = &baseline.revisions[0];
    let redirected = temporary.path().join("Redirected");
    symlink(temporary.path().join("history/objects"), &redirected).unwrap();
    assert!(store
        .export_revision(
            &baseline.project_id,
            &revision.revision_id,
            &redirected.join("Hidden.gil")
        )
        .is_err());
    let object = temporary
        .path()
        .join("history/objects")
        .join(format!("{}.gil", revision.content_hash));
    fs::remove_file(&object).unwrap();
    symlink(&source, &object).unwrap();
    assert!(store
        .read_revision(&baseline.project_id, &revision.revision_id)
        .is_err());
}
#[test]
fn archive_and_restore_preserve_history_across_restart_without_reading_or_writing_the_source() {
    let (temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    fs::write(&source, save_bytes(2)).unwrap();
    let captured = store.capture_revision(&baseline.project_id, "Local edits", RevisionKind::Checkpoint).unwrap();
    let identifiers: Vec<_> = captured.revisions.iter().map(|revision| revision.revision_id.clone()).collect();
    store.archive_project(&baseline.project_id).unwrap();
    let workspace = store.get_workspace().unwrap();
    assert!(workspace.projects.is_empty());
    assert_eq!(workspace.archived_projects.len(), 1);
    assert_eq!(workspace.archived_projects[0].revisions.len(), 2);
    assert!(!workspace.archived_projects[0].monitoring);
    assert!(store.read_revision(&baseline.project_id, &identifiers[0]).is_err());
    assert!(store.set_monitoring(&baseline.project_id, true).is_err());
    assert_eq!(fs::read(&source).unwrap(), save_bytes(2));
    fs::write(&source, save_bytes(3)).unwrap();
    assert!(!store.refresh_monitored().unwrap());
    drop(store);
    let mut reopened = Store::open(temporary.path().join("history")).unwrap();
    assert_eq!(reopened.get_workspace().unwrap().archived_projects[0].project_id, baseline.project_id);
    let restored = reopened.restore_project(&baseline.project_id).unwrap();
    assert!(!restored.monitoring);
    assert_eq!(restored.revisions.iter().map(|revision| revision.revision_id.clone()).collect::<Vec<_>>(), identifiers);
    assert_eq!(reopened.read_revision(&baseline.project_id, &identifiers[0]).unwrap(), save_bytes(1));
    assert_eq!(reopened.read_revision(&baseline.project_id, &identifiers[1]).unwrap(), save_bytes(2));
    assert_eq!(fs::read(&source).unwrap(), save_bytes(3));
    assert!(reopened.get_workspace().unwrap().archived_projects.is_empty());
    assert!(!reopened.refresh_monitored().unwrap());
    reopened.set_monitoring(&baseline.project_id, true).unwrap();
    assert!(reopened.refresh_monitored().unwrap());
    assert_eq!(reopened.get_workspace().unwrap().projects[0].revisions.len(), 3);
}

#[test]
fn opening_an_archived_working_path_restores_its_existing_project() {
    let (_temporary, mut store, source) = create_fixture();
    let baseline = store.create_project(&source).unwrap();
    store.archive_project(&baseline.project_id).unwrap();
    let restored = store.create_project(&source).unwrap();
    assert_eq!(restored.project_id, baseline.project_id);
    assert_eq!(restored.revisions[0].revision_id, baseline.revisions[0].revision_id);
    assert!(!restored.monitoring);
    assert!(store.get_workspace().unwrap().archived_projects.is_empty());
}

#[test]
fn archived_sources_remain_protected_even_when_missing_and_restore_does_not_require_the_source() {
    let (temporary, mut store, source) = create_fixture();
    let first = store.create_project(&source).unwrap();
    let other_source = temporary.path().join("Other.gil");
    fs::write(&other_source, save_bytes(2)).unwrap();
    let second = store.create_project(&other_source).unwrap();
    store.archive_project(&first.project_id).unwrap();
    fs::remove_file(&source).unwrap();
    assert!(store.export_revision(&second.project_id, &second.revisions[0].revision_id, &source).is_err());
    assert!(!source.exists());
    let restored = store.restore_project(&first.project_id).unwrap();
    assert_eq!(restored.project_id, first.project_id);
    assert_eq!(store.read_revision(&first.project_id, &first.revisions[0].revision_id).unwrap(), save_bytes(1));
    assert!(!source.exists());
    assert!(store.archive_project("../outside").is_err());
    assert!(store.restore_project("../outside").is_err());
    assert!(store.archive_project("00000000000000000000000000000000").is_err());
}
