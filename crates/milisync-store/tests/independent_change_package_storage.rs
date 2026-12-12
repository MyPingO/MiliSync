use milisync_store::change_package::{read_independent_change_package, write_change_package, write_independent_change_package};
use milisync_store::{hash_bytes, ProjectSummary, RevisionKind, Store};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::TempDir;

fn save_bytes(value: u8) -> Vec<u8> {
    let mut bytes = Vec::new();
    for word in [22_u32, 1, 0x0326, 2, 2] {
        bytes.extend_from_slice(&word.to_be_bytes());
    }
    bytes.extend_from_slice(&[8, value]);
    bytes.extend_from_slice(&0x0679_u32.to_be_bytes());
    bytes
}

fn create_fixture() -> (TempDir, Store, PathBuf, ProjectSummary) {
    let temporary = tempfile::tempdir().unwrap();
    let source = temporary.path().join("Original.gil");
    fs::write(&source, save_bytes(1)).unwrap();
    let mut store = Store::open(temporary.path().join("history")).unwrap();
    let project = store.create_project(&source).unwrap();
    (temporary, store, source, project)
}

fn write_package(directory: &Path, base: u8, control: u8, edited: u8) -> PathBuf {
    let path = directory.join("Contributor.milisync");
    fs::write(&path, write_independent_change_package(
        "Sender", "Shared work", "2000-01-01T00:00:00.000Z",
        &save_bytes(base), &save_bytes(control), &save_bytes(edited),
    ).unwrap()).unwrap();
    path
}

fn second_manifest(directory: &Path, project_id: &str) -> PathBuf {
    directory.join("history/projects").join(project_id).join("manifest-00000000000000000002.json")
}

#[test]
fn imported_control_and_edited_revision_are_published_together_and_survive_restart() {
    let (temporary, mut store, source, project) = create_fixture();
    let path = write_package(temporary.path(), 1, 3, 2);
    let imported = store.import_revision(&project.project_id, &path).unwrap();
    assert_eq!(imported.revisions.len(), 3);
    let control = &imported.revisions[1];
    let edited = &imported.revisions[2];
    assert_eq!(control.kind, RevisionKind::Incoming);
    assert_eq!(edited.kind, RevisionKind::Incoming);
    assert_eq!(edited.control_revision_id.as_deref(), Some(control.revision_id.as_str()));
    assert_eq!(edited.control_content_hash.as_deref(), Some(control.content_hash.as_str()));
    assert_eq!(edited.base_revision_id.as_deref(), Some(project.revisions[0].revision_id.as_str()));
    assert_eq!(edited.base_content_hash.as_deref(), Some(project.revisions[0].content_hash.as_str()));
    assert_eq!(control.created_at, edited.created_at);
    assert_ne!(edited.created_at, "2000-01-01T00:00:00.000Z");
    assert!(control.control_revision_id.is_none());
    assert!(control.base_revision_id.is_none());
    assert_eq!(store.read_revision(&project.project_id, &control.revision_id).unwrap(), save_bytes(3));
    assert_eq!(store.read_revision(&project.project_id, &edited.revision_id).unwrap(), save_bytes(2));
    let manifest: Value = serde_json::from_slice(&fs::read(second_manifest(temporary.path(), &project.project_id)).unwrap()).unwrap();
    assert_eq!(manifest["schemaVersion"], json!(2));
    assert_eq!(manifest["project"]["revisions"].as_array().unwrap().len(), 3);
    assert_eq!(fs::read(&source).unwrap(), save_bytes(1));
    assert_eq!(store.capture_revision(&project.project_id, "No source change", RevisionKind::Checkpoint).unwrap().revisions.len(), 3);
    drop(store);
    let reopened = Store::open(temporary.path().join("history")).unwrap();
    let reopened_project = reopened.get_workspace().unwrap().projects.remove(0);
    assert_eq!(reopened_project.revisions[2].control_revision_id, edited.control_revision_id);
    assert_eq!(reopened_project.revisions[2].control_content_hash, edited.control_content_hash);
}

#[test]
fn missing_or_damaged_base_and_tampered_control_do_not_publish_history() {
    let (temporary, mut store, source, project) = create_fixture();
    let path = write_package(temporary.path(), 9, 3, 2);
    assert!(store.import_revision(&project.project_id, &path).is_err());
    let path = write_package(temporary.path(), 1, 3, 2);
    let mut tampered = fs::read(&path).unwrap();
    let manifest_length = u32::from_le_bytes(tampered[8..12].try_into().unwrap()) as usize;
    tampered[12 + manifest_length + 26 + 21] ^= 1;
    fs::write(&path, tampered).unwrap();
    assert!(store.import_revision(&project.project_id, &path).is_err());
    let path = write_package(temporary.path(), 1, 3, 2);
    let stored_base = temporary.path().join("history/objects").join(format!("{}.gil", project.revisions[0].content_hash));
    fs::write(&stored_base, save_bytes(9)).unwrap();
    assert!(store.import_revision(&project.project_id, &path).is_err());
    assert_eq!(fs::read(stored_base).unwrap(), save_bytes(9));
    assert_eq!(store.get_workspace().unwrap().projects[0].revisions.len(), 1);
    assert!(!second_manifest(temporary.path(), &project.project_id).exists());
    assert_eq!(fs::read_dir(temporary.path().join("history/objects")).unwrap().count(), 1);
    assert_eq!(fs::read(source).unwrap(), save_bytes(1));
}

#[test]
fn repeated_packages_retain_distinct_linked_records_and_deduplicate_objects() {
    let (temporary, mut store, _, project) = create_fixture();
    let path = write_package(temporary.path(), 1, 3, 2);
    store.import_revision(&project.project_id, &path).unwrap();
    let repeated = store.import_revision(&project.project_id, &path).unwrap();
    assert_eq!(repeated.revisions.len(), 5);
    for pair in repeated.revisions[1..].chunks_exact(2) {
        assert_eq!(pair[1].control_revision_id.as_deref(), Some(pair[0].revision_id.as_str()));
        assert_eq!(pair[1].base_revision_id.as_deref(), Some(project.revisions[0].revision_id.as_str()));
    }
    assert_ne!(repeated.revisions[1].revision_id, repeated.revisions[3].revision_id);
    assert_eq!(fs::read_dir(temporary.path().join("history/objects")).unwrap().count(), 3);
}

#[test]
fn old_packages_still_import_after_a_version_two_history_is_created() {
    let (temporary, mut store, _, project) = create_fixture();
    let path = write_package(temporary.path(), 1, 3, 2);
    store.import_revision(&project.project_id, &path).unwrap();
    let legacy = temporary.path().join("Legacy.milisync");
    fs::write(&legacy, write_change_package(
        "Sender", "Legacy change", "2000-01-01T00:00:00.000Z", &save_bytes(1), &save_bytes(4),
    ).unwrap()).unwrap();
    let imported = store.import_revision(&project.project_id, &legacy).unwrap();
    assert_eq!(imported.revisions.len(), 4);
    assert!(imported.revisions[3].control_revision_id.is_none());
    assert_eq!(imported.revisions[3].base_revision_id.as_deref(), Some(project.revisions[0].revision_id.as_str()));
    assert_eq!(imported.revisions[2].control_revision_id.as_deref(), Some(imported.revisions[1].revision_id.as_str()));
}

#[test]
fn invalid_link_metadata_is_rejected_without_changing_original_objects() {
    for mutation in ["missing hash", "wrong hash", "unknown control", "base as control", "self reference", "nonincoming", "no base", "old schema", "wrong timestamp"] {
        let (temporary, mut store, _, project) = create_fixture();
        let path = write_package(temporary.path(), 1, 3, 2);
        let imported = store.import_revision(&project.project_id, &path).unwrap();
        let manifest_path = second_manifest(temporary.path(), &project.project_id);
        let mut manifest: Value = serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        if mutation == "old schema" {
            manifest["schemaVersion"] = json!(1);
        } else {
            let incoming = &mut manifest["project"]["revisions"][2];
            match mutation {
                "missing hash" => { incoming.as_object_mut().unwrap().remove("controlContentHash"); }
                "wrong hash" => incoming["controlContentHash"] = json!(hash_bytes(&save_bytes(9))),
                "unknown control" => incoming["controlRevisionId"] = json!("0".repeat(32)),
                "base as control" => {
                    incoming["controlRevisionId"] = json!(project.revisions[0].revision_id);
                    incoming["controlContentHash"] = json!(project.revisions[0].content_hash);
                }
                "self reference" => incoming["controlRevisionId"] = json!(imported.revisions[2].revision_id),
                "nonincoming" => incoming["kind"] = json!("checkpoint"),
                "no base" => {
                    incoming.as_object_mut().unwrap().remove("baseRevisionId");
                    incoming.as_object_mut().unwrap().remove("baseContentHash");
                }
                "wrong timestamp" => incoming["createdAt"] = json!("2000-01-01T00:00:00.000Z"),
                _ => unreachable!(),
            }
        }
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        assert!(store.get_workspace().is_err(), "{mutation}");
        for value in [1, 2, 3] {
            let bytes = save_bytes(value);
            let object = temporary.path().join("history/objects").join(format!("{}.gil", hash_bytes(&bytes)));
            assert_eq!(fs::read(object).unwrap(), bytes);
        }
    }
}

#[test]
fn export_retains_all_three_saves_and_protects_history_and_existing_files() {
    let (temporary, mut store, source, project) = create_fixture();
    let path = write_package(temporary.path(), 1, 3, 2);
    let imported = store.import_revision(&project.project_id, &path).unwrap();
    let base = &imported.revisions[0].revision_id;
    let control = &imported.revisions[1].revision_id;
    let edited = &imported.revisions[2].revision_id;
    let destination = temporary.path().join("Export.milisync");
    store.export_independent_change_package(&project.project_id, base, control, edited, "Exported", &destination).unwrap();
    let parsed = read_independent_change_package(&fs::read(&destination).unwrap()).unwrap();
    assert_eq!(parsed.base_bytes, save_bytes(1));
    assert_eq!(parsed.control_bytes, save_bytes(3));
    assert_eq!(parsed.revision_bytes, save_bytes(2));
    for protected in [&destination, &source, &temporary.path().join("history/Protected.milisync")] {
        assert!(store.export_independent_change_package(&project.project_id, base, control, edited, "Exported", protected).is_err());
    }
    let second_source = temporary.path().join("Second.gil");
    fs::write(&second_source, save_bytes(8)).unwrap();
    let second = store.create_project(&second_source).unwrap();
    let failed = temporary.path().join("Failed.milisync");
    assert!(store.export_independent_change_package(&project.project_id, base, &second.revisions[0].revision_id, edited, "Exported", &failed).is_err());
    let control_object = temporary.path().join("history/objects").join(format!("{}.gil", imported.revisions[1].content_hash));
    fs::write(control_object, save_bytes(9)).unwrap();
    assert!(store.export_independent_change_package(&project.project_id, base, control, edited, "Exported", &failed).is_err());
    assert!(!failed.exists());
    assert_eq!(fs::read(&source).unwrap(), save_bytes(1));
}
