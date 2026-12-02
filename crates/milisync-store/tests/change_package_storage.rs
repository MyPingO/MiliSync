use milisync_store::change_package::{read_change_package, write_change_package};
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

fn write_package(directory: &Path, base: u8, revision: u8) -> PathBuf {
    let package = directory.join("Shared.milisync");
    fs::write(
        &package,
        write_change_package(
            "Sender's project name",
            "Shared revision",
            "2000-01-01T00:00:00.000Z",
            &save_bytes(base),
            &save_bytes(revision),
        )
        .unwrap(),
    )
    .unwrap();
    package
}

#[test]
fn valid_import_links_an_existing_base_without_changing_the_source_fingerprint() {
    let (temporary, mut store, source, project) = create_fixture();
    let package = write_package(temporary.path(), 1, 2);
    let imported = store
        .import_revision(&project.project_id, &package)
        .unwrap();
    let incoming = &imported.revisions[1];
    assert_eq!(incoming.kind, RevisionKind::Incoming);
    assert_eq!(incoming.label, "Shared revision");
    assert_eq!(
        incoming.base_revision_id.as_deref(),
        Some(project.revisions[0].revision_id.as_str())
    );
    assert_eq!(
        incoming.base_content_hash.as_deref(),
        Some(project.revisions[0].content_hash.as_str())
    );
    assert_ne!(incoming.created_at, "2000-01-01T00:00:00.000Z");
    assert_eq!(
        store
            .read_revision(&project.project_id, &incoming.revision_id)
            .unwrap(),
        save_bytes(2)
    );
    assert_eq!(fs::read(&source).unwrap(), save_bytes(1));
    let unchanged = store
        .capture_revision(&project.project_id, "Checkpoint", RevisionKind::Checkpoint)
        .unwrap();
    assert_eq!(unchanged.revisions.len(), 2);
    assert!(!store.refresh_monitored().unwrap());
    drop(store);
    let reopened = Store::open(temporary.path().join("history")).unwrap();
    assert_eq!(
        reopened.get_workspace().unwrap().projects[0].revisions[1].base_revision_id,
        incoming.base_revision_id
    );
}

#[test]
fn missing_base_rejects_the_entire_import_without_adding_objects_or_history() {
    let (temporary, mut store, _source, project) = create_fixture();
    let package = write_package(temporary.path(), 8, 9);
    let error = store
        .import_revision(&project.project_id, &package)
        .unwrap_err();
    assert!(error
        .to_string()
        .contains("starting version is not in this project's history"));
    assert_eq!(
        store.get_workspace().unwrap().projects[0].revisions.len(),
        1
    );
    assert_eq!(
        fs::read_dir(temporary.path().join("history/objects"))
            .unwrap()
            .count(),
        1
    );
}

#[test]
fn a_base_in_a_different_project_does_not_authorize_import_into_the_selected_project() {
    let (temporary, mut store, _source, first) = create_fixture();
    let second_source = temporary.path().join("Second.gil");
    fs::write(&second_source, save_bytes(8)).unwrap();
    let second = store.create_project(&second_source).unwrap();
    let package = write_package(temporary.path(), 1, 2);
    assert!(store.import_revision(&second.project_id, &package).is_err());
    assert!(store
        .get_workspace()
        .unwrap()
        .projects
        .iter()
        .all(|project| project.revisions.len() == 1));
    assert!(store.import_revision(&first.project_id, &package).is_ok());
}

#[test]
fn a_damaged_stored_base_is_not_repaired_or_replaced_by_the_embedded_base() {
    let (temporary, mut store, _source, project) = create_fixture();
    let object_path = temporary
        .path()
        .join("history/objects")
        .join(format!("{}.gil", project.revisions[0].content_hash));
    fs::write(&object_path, save_bytes(9)).unwrap();
    let package = write_package(temporary.path(), 1, 2);
    let error = store
        .import_revision(&project.project_id, &package)
        .unwrap_err();
    assert!(error.to_string().contains("integrity"));
    assert_eq!(fs::read(object_path).unwrap(), save_bytes(9));
    assert_eq!(
        store.get_workspace().unwrap().projects[0].revisions.len(),
        1
    );
}

#[test]
fn duplicate_base_content_uses_the_first_matching_revision_and_reimports_remain_separate() {
    let (temporary, mut store, source, project) = create_fixture();
    store.import_revision(&project.project_id, &source).unwrap();
    let package = write_package(temporary.path(), 1, 2);
    store
        .import_revision(&project.project_id, &package)
        .unwrap();
    let reimported = store
        .import_revision(&project.project_id, &package)
        .unwrap();
    assert_eq!(reimported.revisions.len(), 4);
    for incoming in &reimported.revisions[2..] {
        assert_eq!(
            incoming.base_revision_id.as_deref(),
            Some(project.revisions[0].revision_id.as_str())
        );
    }
    assert_ne!(
        reimported.revisions[2].revision_id,
        reimported.revisions[3].revision_id
    );
    assert_eq!(
        fs::read_dir(temporary.path().join("history/objects"))
            .unwrap()
            .count(),
        2
    );
}

#[test]
fn truncated_or_tampered_packages_never_add_a_revision() {
    let (temporary, mut store, _source, project) = create_fixture();
    let package = write_package(temporary.path(), 1, 2);
    let original = fs::read(&package).unwrap();
    fs::write(&package, &original[..original.len() - 1]).unwrap();
    assert!(store
        .import_revision(&project.project_id, &package)
        .is_err());
    let mut tampered = original;
    let changed_byte = tampered.len() - 5;
    tampered[changed_byte] ^= 1;
    fs::write(&package, tampered).unwrap();
    assert!(store
        .import_revision(&project.project_id, &package)
        .is_err());
    assert_eq!(
        store.get_workspace().unwrap().projects[0].revisions.len(),
        1
    );
}

#[test]
fn package_exports_verify_both_snapshots_and_add_no_history() {
    let (temporary, mut store, source, project) = create_fixture();
    fs::write(&source, save_bytes(2)).unwrap();
    let edited = store
        .capture_revision(&project.project_id, "Edited", RevisionKind::Checkpoint)
        .unwrap();
    let destination = temporary.path().join("Export.milisync");
    store
        .export_change_package(
            &project.project_id,
            &project.revisions[0].revision_id,
            &edited.revisions[1].revision_id,
            "Shared changes",
            &destination,
        )
        .unwrap();
    let parsed = read_change_package(&fs::read(&destination).unwrap()).unwrap();
    assert_eq!(parsed.base_bytes, save_bytes(1));
    assert_eq!(parsed.revision_bytes, save_bytes(2));
    assert_eq!(parsed.manifest.project_name, project.name);
    assert_eq!(
        store.get_workspace().unwrap().projects[0].revisions.len(),
        2
    );
    let damaged_object = temporary
        .path()
        .join("history/objects")
        .join(format!("{}.gil", edited.revisions[1].content_hash));
    fs::write(damaged_object, save_bytes(9)).unwrap();
    let failed_destination = temporary.path().join("Damaged.milisync");
    assert!(store
        .export_change_package(
            &project.project_id,
            &project.revisions[0].revision_id,
            &edited.revisions[1].revision_id,
            "Shared changes",
            &failed_destination
        )
        .is_err());
    assert!(!failed_destination.exists());
}

#[test]
fn package_exports_refuse_existing_managed_source_wrong_extension_and_cross_project_paths() {
    let (temporary, mut store, source, project) = create_fixture();
    let revision_id = &project.revisions[0].revision_id;
    let existing = temporary.path().join("Existing.milisync");
    fs::write(&existing, b"keep this file").unwrap();
    for destination in [
        &existing,
        &source,
        &temporary.path().join("history/Export.milisync"),
        &temporary.path().join("Wrong.gil"),
    ] {
        assert!(store
            .export_change_package(
                &project.project_id,
                revision_id,
                revision_id,
                "Changes",
                destination
            )
            .is_err());
    }
    assert_eq!(fs::read(&existing).unwrap(), b"keep this file");
    assert_eq!(fs::read(&source).unwrap(), save_bytes(1));
    let second_source = temporary.path().join("Second.gil");
    fs::write(&second_source, save_bytes(2)).unwrap();
    let second = store.create_project(&second_source).unwrap();
    let destination = temporary.path().join("Cross-project.milisync");
    for (base_revision_id, selected_revision_id) in [
        (revision_id, &second.revisions[0].revision_id),
        (&second.revisions[0].revision_id, revision_id),
    ] {
        assert!(store
            .export_change_package(
                &project.project_id,
                base_revision_id,
                selected_revision_id,
                "Changes",
                &destination
            )
            .is_err());
    }
    assert!(!destination.exists());
    assert!(store
        .export_revision(
            &project.project_id,
            revision_id,
            &temporary.path().join("Save.milisync")
        )
        .is_err());
}

#[test]
fn incomplete_wrong_hash_cross_project_and_nonincoming_lineage_are_rejected_on_load() {
    for mutation in [
        "missing hash",
        "missing id",
        "wrong hash",
        "unknown revision",
        "nonincoming",
        "self reference",
    ] {
        let (temporary, mut store, _source, project) = create_fixture();
        let package = write_package(temporary.path(), 1, 2);
        let imported = store
            .import_revision(&project.project_id, &package)
            .unwrap();
        let manifest_path = temporary
            .path()
            .join("history/projects")
            .join(&project.project_id)
            .join("manifest-00000000000000000002.json");
        let mut manifest: Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        let incoming = &mut manifest["project"]["revisions"][1];
        match mutation {
            "missing hash" => {
                incoming.as_object_mut().unwrap().remove("baseContentHash");
            }
            "missing id" => {
                incoming.as_object_mut().unwrap().remove("baseRevisionId");
            }
            "wrong hash" => incoming["baseContentHash"] = json!(hash_bytes(&save_bytes(9))),
            "unknown revision" => incoming["baseRevisionId"] = json!("0".repeat(32)),
            "nonincoming" => incoming["kind"] = json!("checkpoint"),
            "self reference" => {
                incoming["baseRevisionId"] = json!(imported.revisions[1].revision_id)
            }
            _ => unreachable!(),
        }
        fs::write(&manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        assert!(store.get_workspace().is_err(), "{mutation}");
    }
}
