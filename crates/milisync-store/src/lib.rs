use chrono::{SecondsFormat, Utc};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant, SystemTime};
use uuid::Uuid;

pub mod change_package;

use change_package::{
    read_change_package, read_independent_change_package, read_package_version,
    write_change_package, write_independent_change_package, MAXIMUM_CHANGE_PACKAGE_BYTES,
};

pub const MAXIMUM_SAVE_BYTES: usize = 64 * 1024 * 1024;
const MAXIMUM_MANIFEST_BYTES: usize = 16 * 1024 * 1024;
const STABILITY_INTERVAL: Duration = Duration::from_millis(150);
const CONTENT_RECHECK_INTERVAL: Duration = Duration::from_secs(30);

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{0}")]
    Message(String),
    #[error("File operation failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("Project history metadata is damaged or unsupported: {0}")]
    Json(#[from] serde_json::Error),
}

type StoreResult<Value> = Result<Value, StoreError>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RevisionKind {
    Baseline,
    Checkpoint,
    Automatic,
    Incoming,
    Merge,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionSummary {
    pub revision_id: String,
    pub content_hash: String,
    pub created_at: String,
    pub label: String,
    pub kind: RevisionKind,
    pub byte_length: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_revision_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_content_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_revision_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_content_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub project_id: String,
    pub name: String,
    pub source_path: String,
    pub created_at: String,
    pub updated_at: String,
    pub monitoring: bool,
    pub revisions: Vec<RevisionSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_status: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    pub projects: Vec<ProjectSummary>,
    pub archived_projects: Vec<ProjectSummary>,
    pub storage_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectManifest {
    schema_version: u32,
    generation: u64,
    last_source_hash: String,
    #[serde(default)]
    archived: bool,
    project: ProjectSummary,
}

pub struct Store {
    root: PathBuf,
    _workspace_lock: File,
    source_statuses: HashMap<String, String>,
    source_observations: HashMap<String, SourceObservation>,
}

struct SourceObservation {
    length: u64,
    modified_at: SystemTime,
    checked_at: Instant,
}

impl Store {
    pub fn open(root: impl AsRef<Path>) -> StoreResult<Self> {
        fs::create_dir_all(root.as_ref())?;
        let root = fs::canonicalize(root.as_ref())?;
        let lock_path = root.join("workspace.lock");
        reject_symlink(&lock_path)?;
        let workspace_lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(lock_path)?;
        FileExt::try_lock_exclusive(&workspace_lock).map_err(|_| {
            message(
                "MiliSync is already using this workspace. Close the other instance and try again.",
            )
        })?;
        for directory in ["objects", "projects"] {
            let path = root.join(directory);
            reject_symlink(&path)?;
            fs::create_dir_all(path)?;
        }
        Ok(Self {
            root,
            _workspace_lock: workspace_lock,
            source_statuses: HashMap::new(),
            source_observations: HashMap::new(),
        })
    }

    pub fn get_workspace(&self) -> StoreResult<WorkspaceState> {
        let mut projects = Vec::new();
        let mut archived_projects = Vec::new();
        for entry in fs::read_dir(self.root.join("projects"))? {
            let entry = entry?;
            if entry.file_type()?.is_symlink() {
                return Err(message(
                    "A project folder has been replaced by a link. History was not opened.",
                ));
            }
            if !entry.file_type()?.is_dir() {
                continue;
            }
            let project_id = entry.file_name().to_string_lossy().into_owned();
            validate_identifier(&project_id)?;
            match self.load_manifest(&project_id)? {
                Some(manifest) if manifest.archived => {
                    let mut project = self.summary(manifest.project);
                    project.monitoring = false;
                    archived_projects.push(project);
                }
                Some(manifest) => projects.push(self.summary(manifest.project)),
                None => continue,
            }
        }
        projects.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
        archived_projects.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
        Ok(WorkspaceState {
            projects,
            archived_projects,
            storage_path: self.root.to_string_lossy().into_owned(),
        })
    }

    pub fn create_project(&mut self, source_path: &Path) -> StoreResult<ProjectSummary> {
        validate_extension(source_path)?;
        let source_path = fs::canonicalize(source_path)?;
        if source_path.starts_with(&self.root) {
            return Err(message(
                "Choose an exported save outside MiliSync's history folder.",
            ));
        }
        let source_text = source_path
            .to_str()
            .ok_or_else(|| message("The selected path is not valid Unicode."))?
            .to_owned();
        let workspace = self.get_workspace()?;
        if let Some(existing) = workspace
            .projects
            .into_iter()
            .find(|project| paths_equal(Path::new(&project.source_path), &source_path))
        {
            return Ok(existing);
        }
        if let Some(archived) = workspace
            .archived_projects
            .into_iter()
            .find(|project| paths_equal(Path::new(&project.source_path), &source_path))
        {
            return self.restore_project(&archived.project_id);
        }
        let bytes = read_stable_save(&source_path)?;
        let content_hash = self.store_object(&bytes)?;
        let created_at = timestamp();
        let project_id = new_identifier();
        let project = ProjectSummary {
            project_id: project_id.clone(),
            name: source_path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            source_path: source_text,
            created_at: created_at.clone(),
            updated_at: created_at.clone(),
            monitoring: true,
            revisions: vec![revision(
                &bytes,
                content_hash.clone(),
                RevisionKind::Baseline,
                "Initial version",
                &created_at,
            )],
            source_status: None,
        };
        let manifest = ProjectManifest {
            schema_version: 1,
            generation: 1,
            last_source_hash: content_hash,
            archived: false,
            project: project.clone(),
        };
        fs::create_dir(self.project_directory(&project_id)?)?;
        self.publish_manifest(&manifest)?;
        Ok(project)
    }

    pub fn capture_revision(
        &mut self,
        project_id: &str,
        label: &str,
        kind: RevisionKind,
    ) -> StoreResult<ProjectSummary> {
        if !matches!(kind, RevisionKind::Checkpoint | RevisionKind::Automatic) {
            return Err(message(
                "Only checkpoints and automatic versions can capture the monitored file.",
            ));
        }
        validate_label(label)?;
        let mut manifest = self.require_manifest(project_id)?;
        let bytes = read_stable_save(Path::new(&manifest.project.source_path))?;
        let content_hash = hash_bytes(&bytes);
        self.source_statuses.remove(project_id);
        if content_hash == manifest.last_source_hash {
            self.verify_object(&content_hash, bytes.len())?;
            return Ok(self.summary(manifest.project));
        }
        self.store_object(&bytes)?;
        let created_at = timestamp();
        manifest.project.revisions.push(revision(
            &bytes,
            content_hash.clone(),
            kind,
            label,
            &created_at,
        ));
        manifest.last_source_hash = content_hash;
        manifest.project.updated_at = created_at;
        manifest.generation = next_generation(manifest.generation)?;
        self.publish_manifest(&manifest)?;
        Ok(self.summary(manifest.project))
    }

    pub fn import_revision(
        &mut self,
        project_id: &str,
        incoming_path: &Path,
    ) -> StoreResult<ProjectSummary> {
        if has_extension(incoming_path, "milisync") {
            return self.import_change_package(project_id, incoming_path);
        }
        validate_extension(incoming_path)?;
        let bytes = read_stable_save(incoming_path)?;
        let file_name = incoming_path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy();
        self.append_revision(
            project_id,
            &bytes,
            RevisionKind::Incoming,
            &format!("Incoming: {file_name}"),
        )
    }

    pub fn read_revision(&self, project_id: &str, revision_id: &str) -> StoreResult<Vec<u8>> {
        validate_identifier(revision_id)?;
        let manifest = self.require_manifest(project_id)?;
        let revision = manifest
            .project
            .revisions
            .iter()
            .find(|revision| revision.revision_id == revision_id)
            .ok_or_else(|| message("That version does not belong to this project."))?;
        self.verify_object(&revision.content_hash, revision.byte_length)
    }

    pub fn export_revision(
        &self,
        project_id: &str,
        revision_id: &str,
        destination: &Path,
    ) -> StoreResult<()> {
        let bytes = self.read_revision(project_id, revision_id)?;
        self.export_new_file(&bytes, destination)
    }

    pub fn export_change_package(
        &self,
        project_id: &str,
        base_revision_id: &str,
        revision_id: &str,
        label: &str,
        destination: &Path,
    ) -> StoreResult<()> {
        let manifest = self.require_manifest(project_id)?;
        let base_bytes = self.read_revision(project_id, base_revision_id)?;
        let revision_bytes = self.read_revision(project_id, revision_id)?;
        let package_bytes = write_change_package(
            &manifest.project.name,
            label,
            &timestamp(),
            &base_bytes,
            &revision_bytes,
        )?;
        self.export_protected_file(&package_bytes, destination, "milisync")
    }

    pub fn export_independent_change_package(
        &self,
        project_id: &str,
        base_revision_id: &str,
        control_revision_id: &str,
        revision_id: &str,
        label: &str,
        destination: &Path,
    ) -> StoreResult<()> {
        let manifest = self.require_manifest(project_id)?;
        let base_bytes = self.read_revision(project_id, base_revision_id)?;
        let control_bytes = self.read_revision(project_id, control_revision_id)?;
        let revision_bytes = self.read_revision(project_id, revision_id)?;
        let package_bytes = write_independent_change_package(
            &manifest.project.name,
            label,
            &timestamp(),
            &base_bytes,
            &control_bytes,
            &revision_bytes,
        )?;
        self.export_protected_file(&package_bytes, destination, "milisync")
    }

    pub fn export_merge(
        &mut self,
        project_id: &str,
        bytes: &[u8],
        label: &str,
        destination: &Path,
    ) -> StoreResult<ProjectSummary> {
        validate_label(label)?;
        self.require_manifest(project_id)?;
        validate_gil(bytes)?;
        self.export_new_file(bytes, destination)?;
        self.append_revision(project_id, bytes, RevisionKind::Merge, label).map_err(|error| {
            message(format!("The merged file was exported to {}, but adding it to history failed: {error}. Keep the exported file and import it after the storage issue is fixed.", destination.display()))
        })
    }

    pub fn set_monitoring(
        &mut self,
        project_id: &str,
        monitoring: bool,
    ) -> StoreResult<ProjectSummary> {
        let mut manifest = self.require_manifest(project_id)?;
        if manifest.project.monitoring != monitoring {
            manifest.project.monitoring = monitoring;
            manifest.generation = next_generation(manifest.generation)?;
            self.publish_manifest(&manifest)?;
        }
        if !monitoring {
            self.source_statuses.remove(project_id);
        }
        Ok(self.summary(manifest.project))
    }

    /// Remove an active project from the workspace without deleting its history or source.
    pub fn archive_project(&mut self, project_id: &str) -> StoreResult<()> {
        let mut manifest = self.require_manifest(project_id)?;
        manifest.archived = true;
        manifest.project.monitoring = false;
        manifest.generation = next_generation(manifest.generation)?;
        self.publish_manifest(&manifest)?;
        self.source_statuses.remove(project_id);
        self.source_observations.remove(project_id);
        Ok(())
    }

    /// Restore the original project and its version identifiers. Monitoring stays paused.
    pub fn restore_project(&mut self, project_id: &str) -> StoreResult<ProjectSummary> {
        let mut manifest = self.load_manifest(project_id)?
            .ok_or_else(|| message("This project could not be found."))?;
        if !manifest.archived {
            return Ok(self.summary(manifest.project));
        }
        if self.get_workspace()?.projects.iter().any(|project| {
            project.project_id != project_id
                && paths_equal(Path::new(&project.source_path), Path::new(&manifest.project.source_path))
        }) {
            return Err(message("This working file already belongs to an active project. Remove that project before restoring this history."));
        }
        manifest.archived = false;
        manifest.project.monitoring = false;
        manifest.generation = next_generation(manifest.generation)?;
        self.publish_manifest(&manifest)?;
        self.source_statuses.remove(project_id);
        self.source_observations.remove(project_id);
        Ok(self.summary(manifest.project))
    }

    pub fn refresh_monitored(&mut self) -> StoreResult<bool> {
        let projects = self.get_workspace()?.projects;
        let mut changed = false;
        for project in projects.into_iter().filter(|project| project.monitoring) {
            let previous_status = self.source_statuses.get(&project.project_id).cloned();
            let metadata = fs::metadata(&project.source_path);
            if previous_status.is_none() {
                if let (Ok(metadata), Some(observation)) =
                    (&metadata, self.source_observations.get(&project.project_id))
                {
                    if metadata.is_file()
                        && metadata.len() == observation.length
                        && metadata
                            .modified()
                            .is_ok_and(|modified_at| modified_at == observation.modified_at)
                        && observation.checked_at.elapsed() < CONTENT_RECHECK_INTERVAL
                    {
                        continue;
                    }
                }
            }
            match self.capture_revision(
                &project.project_id,
                "Saved changes",
                RevisionKind::Automatic,
            ) {
                Ok(updated) => {
                    changed |= updated.revisions.len() != project.revisions.len()
                        || previous_status.is_some();
                    if let Ok(metadata) = metadata {
                        if let Ok(modified_at) = metadata.modified() {
                            self.source_observations.insert(
                                project.project_id,
                                SourceObservation {
                                    length: metadata.len(),
                                    modified_at,
                                    checked_at: Instant::now(),
                                },
                            );
                        }
                    }
                }
                Err(error) => {
                    let status = format!("Could not capture this file: {error} Your saved versions are still available.");
                    changed |= previous_status.as_ref() != Some(&status);
                    self.source_statuses.insert(project.project_id, status);
                }
            }
        }
        Ok(changed)
    }

    fn append_revision(
        &mut self,
        project_id: &str,
        bytes: &[u8],
        kind: RevisionKind,
        label: &str,
    ) -> StoreResult<ProjectSummary> {
        validate_label(label)?;
        let mut manifest = self.require_manifest(project_id)?;
        let content_hash = self.store_object(bytes)?;
        let created_at = timestamp();
        manifest
            .project
            .revisions
            .push(revision(bytes, content_hash, kind, label, &created_at));
        manifest.project.updated_at = created_at;
        manifest.generation = next_generation(manifest.generation)?;
        self.publish_manifest(&manifest)?;
        Ok(self.summary(manifest.project))
    }

    fn import_change_package(
        &mut self,
        project_id: &str,
        incoming_path: &Path,
    ) -> StoreResult<ProjectSummary> {
        let mut manifest = self.require_manifest(project_id)?;
        let package_bytes =
            read_stable_file_with_pause(incoming_path, MAXIMUM_CHANGE_PACKAGE_BYTES, || {
                thread::sleep(STABILITY_INTERVAL)
            })?;
        if read_package_version(&package_bytes)? == 2 {
            return self.import_independent_change_package(manifest, &package_bytes);
        }
        let package = read_change_package(&package_bytes)?;
        let (base_revision_id, base_content_hash) = self.verify_package_base(
            &manifest,
            &package.manifest.base.content_hash,
            &package.base_bytes,
        )?;
        let content_hash = self.store_object(&package.revision_bytes)?;
        let created_at = timestamp();
        let mut incoming_revision = revision(
            &package.revision_bytes,
            content_hash,
            RevisionKind::Incoming,
            &package.manifest.label,
            &created_at,
        );
        incoming_revision.base_revision_id = Some(base_revision_id);
        incoming_revision.base_content_hash = Some(base_content_hash);
        manifest.project.revisions.push(incoming_revision);
        manifest.project.updated_at = created_at;
        manifest.generation = next_generation(manifest.generation)?;
        self.publish_manifest(&manifest)?;
        Ok(self.summary(manifest.project))
    }

    fn verify_package_base(
        &self,
        manifest: &ProjectManifest,
        content_hash: &str,
        base_bytes: &[u8],
    ) -> StoreResult<(String, String)> {
        let base_revision = manifest
            .project
            .revisions
            .iter()
            .find(|revision| {
                revision.content_hash == content_hash && revision.byte_length == base_bytes.len()
            })
            .ok_or_else(|| message("This package's starting version is not in this project's history. Open the project that already contains the exact shared starting save, then import the package again."))?;
        let stored_base = self.verify_object(&base_revision.content_hash, base_revision.byte_length)?;
        if stored_base.as_slice() != base_bytes {
            return Err(message("The package's starting save does not match the stored version. No changes were imported."));
        }
        Ok((base_revision.revision_id.clone(), base_revision.content_hash.clone()))
    }

    fn import_independent_change_package(
        &mut self,
        mut manifest: ProjectManifest,
        package_bytes: &[u8],
    ) -> StoreResult<ProjectSummary> {
        let package = read_independent_change_package(package_bytes)?;
        let (base_revision_id, base_content_hash) = self.verify_package_base(
            &manifest,
            &package.manifest.base.content_hash,
            &package.base_bytes,
        )?;
        let generation = next_generation(manifest.generation)?;
        let created_at = timestamp();
        let control_hash = self.store_object(&package.control_bytes)?;
        let revision_hash = self.store_object(&package.revision_bytes)?;
        let control_revision = revision(
            &package.control_bytes,
            control_hash.clone(),
            RevisionKind::Incoming,
            "Untouched import (shared package)",
            &created_at,
        );
        let mut incoming_revision = revision(
            &package.revision_bytes,
            revision_hash,
            RevisionKind::Incoming,
            &package.manifest.label,
            &created_at,
        );
        incoming_revision.base_revision_id = Some(base_revision_id);
        incoming_revision.base_content_hash = Some(base_content_hash);
        incoming_revision.control_revision_id = Some(control_revision.revision_id.clone());
        incoming_revision.control_content_hash = Some(control_hash);
        manifest.project.revisions.push(control_revision);
        manifest.project.revisions.push(incoming_revision);
        manifest.project.updated_at = created_at;
        manifest.generation = generation;
        manifest.schema_version = 2;
        self.publish_manifest(&manifest)?;
        Ok(self.summary(manifest.project))
    }

    fn summary(&self, mut project: ProjectSummary) -> ProjectSummary {
        project.source_status = self.source_statuses.get(&project.project_id).cloned();
        project
    }

    fn project_directory(&self, project_id: &str) -> StoreResult<PathBuf> {
        validate_identifier(project_id)?;
        let path = self.root.join("projects").join(project_id);
        reject_symlink(&path)?;
        Ok(path)
    }

    fn require_manifest(&self, project_id: &str) -> StoreResult<ProjectManifest> {
        let manifest = self.load_manifest(project_id)?
            .ok_or_else(|| message("This project could not be found."))?;
        if manifest.archived {
            return Err(message("This project is archived. Restore it before using its saved versions."));
        }
        Ok(manifest)
    }

    fn load_manifest(&self, project_id: &str) -> StoreResult<Option<ProjectManifest>> {
        let directory = self.project_directory(project_id)?;
        if !directory.exists() {
            return Ok(None);
        }
        let mut generations = Vec::new();
        for entry in fs::read_dir(&directory)? {
            let entry = entry?;
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if !file_name.starts_with("manifest-") || !file_name.ends_with(".json") {
                continue;
            }
            reject_symlink(&entry.path())?;
            let generation_text = &file_name[9..file_name.len() - 5];
            if generation_text.len() != 20
                || !generation_text
                    .chars()
                    .all(|character| character.is_ascii_digit())
            {
                return Err(message(
                    "An unrecognized history manifest was found. No history files were changed.",
                ));
            }
            let generation = generation_text
                .parse::<u64>()
                .map_err(|_| message("History generation is outside the supported range."))?;
            generations.push((generation, entry.path()));
        }
        let Some((generation, manifest_path)) = generations
            .into_iter()
            .max_by_key(|(generation, _)| *generation)
        else {
            return Ok(None);
        };
        let bytes = read_bounded(&manifest_path, MAXIMUM_MANIFEST_BYTES)?;
        let manifest: ProjectManifest = serde_json::from_slice(&bytes)?;
        if !matches!(manifest.schema_version, 1 | 2)
            || manifest.generation != generation
            || manifest.project.project_id != project_id
            || manifest.project.revisions.is_empty()
        {
            return Err(message("Project history metadata is damaged or uses an unsupported version. Original snapshots were preserved."));
        }
        validate_hash(&manifest.last_source_hash)?;
        let mut revision_ids: HashMap<&str, &str> = HashMap::new();
        for (ordinal, revision) in manifest.project.revisions.iter().enumerate() {
            validate_identifier(&revision.revision_id)?;
            validate_hash(&revision.content_hash)?;
            if revision_ids.contains_key(revision.revision_id.as_str())
                || revision.byte_length > MAXIMUM_SAVE_BYTES
                || revision.byte_length < 24
            {
                return Err(message(
                    "Project history contains an invalid version record. Snapshots were preserved.",
                ));
            }
            match (&revision.base_revision_id, &revision.base_content_hash) {
                (None, None) => {}
                (Some(base_revision_id), Some(base_content_hash))
                    if revision.kind == RevisionKind::Incoming =>
                {
                    validate_identifier(base_revision_id)?;
                    validate_hash(base_content_hash)?;
                    if revision_ids.get(base_revision_id.as_str()) != Some(&base_content_hash.as_str()) {
                        return Err(message("An incoming version has an invalid starting version link. Its base must be an earlier version in this project with the same content fingerprint."));
                    }
                }
                _ => return Err(message("An invalid starting version link was found in project history. Only incoming versions may have a complete base link.")),
            }
            match (&revision.control_revision_id, &revision.control_content_hash) {
                (None, None) => {}
                (Some(control_revision_id), Some(control_content_hash))
                    if manifest.schema_version == 2
                        && revision.kind == RevisionKind::Incoming
                        && revision.base_revision_id.is_some()
                        && revision.base_content_hash.is_some() =>
                {
                    validate_identifier(control_revision_id)?;
                    validate_hash(control_content_hash)?;
                    let control = ordinal.checked_sub(1)
                        .and_then(|previous| manifest.project.revisions.get(previous));
                    let valid_control = control.is_some_and(|previous| {
                        previous.kind == RevisionKind::Incoming
                            && &previous.revision_id == control_revision_id
                            && &previous.content_hash == control_content_hash
                            && previous.created_at == revision.created_at
                            && previous.base_revision_id.is_none()
                            && previous.base_content_hash.is_none()
                            && previous.control_revision_id.is_none()
                            && previous.control_content_hash.is_none()
                            && revision.base_revision_id.as_ref() != Some(control_revision_id)
                    });
                    if !valid_control {
                        return Err(message("An incoming version has an invalid untouched import link. Its control must be the separately retained snapshot published immediately before it."));
                    }
                }
                _ => return Err(message("An incomplete or unsupported untouched import link was found in project history.")),
            }
            revision_ids.insert(&revision.revision_id, &revision.content_hash);
        }
        Ok(Some(manifest))
    }

    fn publish_manifest(&self, manifest: &ProjectManifest) -> StoreResult<()> {
        let directory = self.project_directory(&manifest.project.project_id)?;
        let bytes = serde_json::to_vec_pretty(manifest)?;
        if bytes.len() > MAXIMUM_MANIFEST_BYTES {
            return Err(message("This project's history has reached the current metadata size limit. Its existing versions remain intact."));
        }
        let final_path = directory.join(format!("manifest-{:020}.json", manifest.generation));
        if final_path.exists() {
            return Err(message(
                "A history generation already exists. No previous history was overwritten.",
            ));
        }
        let pending_path = directory.join(format!(".pending-{}", new_identifier()));
        write_new_file(&pending_path, &bytes)?;
        if let Err(error) = fs::rename(&pending_path, &final_path) {
            let _ = fs::remove_file(&pending_path);
            return Err(error.into());
        }
        sync_directory(&directory)?;
        self.compact_manifest_generations(&directory);
        Ok(())
    }

    fn compact_manifest_generations(&self, directory: &Path) {
        let Ok(entries) = fs::read_dir(directory) else {
            return;
        };
        let mut generations = entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let file_name = entry.file_name().to_string_lossy().into_owned();
                let generation_text = file_name.strip_prefix("manifest-")?.strip_suffix(".json")?;
                if generation_text.len() != 20
                    || !generation_text
                        .bytes()
                        .all(|character| character.is_ascii_digit())
                    || !entry.file_type().ok()?.is_file()
                {
                    return None;
                }
                Some((generation_text.parse::<u64>().ok()?, entry.path()))
            })
            .collect::<Vec<_>>();
        generations.sort_by_key(|(generation, _)| *generation);
        let redundant_count = generations.len().saturating_sub(3);
        for (_, path) in generations.into_iter().take(redundant_count) {
            let _ = fs::remove_file(path);
        }
        let _ = sync_directory(directory);
    }

    fn store_object(&self, bytes: &[u8]) -> StoreResult<String> {
        validate_gil(bytes)?;
        let content_hash = hash_bytes(bytes);
        let final_path = self.object_path(&content_hash)?;
        if final_path.exists() {
            self.verify_object(&content_hash, bytes.len())?;
            return Ok(content_hash);
        }
        let pending_path = self
            .root
            .join("objects")
            .join(format!(".pending-{}", new_identifier()));
        write_new_file(&pending_path, bytes)?;
        if let Err(error) = fs::rename(&pending_path, &final_path) {
            let _ = fs::remove_file(&pending_path);
            return Err(error.into());
        }
        sync_directory(&self.root.join("objects"))?;
        Ok(content_hash)
    }

    fn object_path(&self, content_hash: &str) -> StoreResult<PathBuf> {
        validate_hash(content_hash)?;
        let path = self
            .root
            .join("objects")
            .join(format!("{content_hash}.gil"));
        reject_symlink(&path)?;
        Ok(path)
    }

    fn verify_object(&self, content_hash: &str, expected_length: usize) -> StoreResult<Vec<u8>> {
        let bytes = read_bounded(&self.object_path(content_hash)?, MAXIMUM_SAVE_BYTES)?;
        if bytes.len() != expected_length || hash_bytes(&bytes) != content_hash {
            return Err(message("A saved version failed its integrity check. It was not exported or used for merging."));
        }
        validate_gil(&bytes)?;
        Ok(bytes)
    }

    fn export_new_file(&self, bytes: &[u8], destination: &Path) -> StoreResult<()> {
        validate_gil(bytes)?;
        self.export_protected_file(bytes, destination, "gil")
    }

    fn export_protected_file(
        &self,
        bytes: &[u8],
        destination: &Path,
        extension: &str,
    ) -> StoreResult<()> {
        if !has_extension(destination, extension) {
            return Err(message(format!(
                "Choose a new filename with the .{extension} extension."
            )));
        }
        let file_name = destination
            .file_name()
            .ok_or_else(|| message("Choose a filename for the exported save."))?;
        let parent = destination
            .parent()
            .ok_or_else(|| message("Choose an existing destination folder."))?;
        let parent = fs::canonicalize(parent)?;
        let resolved_destination = parent.join(file_name);
        if parent.starts_with(&self.root) {
            return Err(message(
                "Export to a folder outside MiliSync's managed history.",
            ));
        }
        let workspace = self.get_workspace()?;
        for project in workspace.projects.into_iter().chain(workspace.archived_projects) {
            if paths_equal(&resolved_destination, Path::new(&project.source_path)) {
                return Err(message(
                    "MiliSync will not overwrite a monitored or archived source save. Choose a new filename.",
                ));
            }
        }
        write_new_file(&resolved_destination, bytes).map_err(|error| match error {
            StoreError::Io(cause) if cause.kind() == std::io::ErrorKind::AlreadyExists => message("That file already exists. Choose a new filename; MiliSync never overwrites an existing save."),
            other => other,
        })?;
        sync_directory(&parent)?;
        Ok(())
    }
}

pub fn validate_gil(bytes: &[u8]) -> StoreResult<()> {
    if bytes.len() < 24 || bytes.len() > MAXIMUM_SAVE_BYTES {
        return Err(message("Choose a GIL save between 24 bytes and 64 MiB."));
    }
    let word = |offset: usize| {
        u32::from_be_bytes(
            bytes[offset..offset + 4]
                .try_into()
                .expect("four-byte validated header word"),
        )
    };
    if word(0) as usize != bytes.len() - 4 || word(16) as usize != bytes.len() - 24 {
        return Err(message("The GIL save appears incomplete: its declared length does not match the file. Wait for the editor to finish exporting."));
    }
    if word(4) != 1 || word(8) != 0x0326 || word(12) != 2 || word(bytes.len() - 4) != 0x0679 {
        return Err(message("This is not a supported version-1 GIL save. GIA assets and other container versions are not supported."));
    }
    Ok(())
}

pub fn hash_bytes(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn read_stable_save(path: &Path) -> StoreResult<Vec<u8>> {
    read_stable_save_with_pause(path, || thread::sleep(STABILITY_INTERVAL))
}

fn read_stable_save_with_pause(path: &Path, pause: impl FnOnce()) -> StoreResult<Vec<u8>> {
    let bytes = read_stable_file_with_pause(path, MAXIMUM_SAVE_BYTES, pause)?;
    validate_gil(&bytes)?;
    Ok(bytes)
}

fn read_stable_file_with_pause(
    path: &Path,
    maximum_bytes: usize,
    pause: impl FnOnce(),
) -> StoreResult<Vec<u8>> {
    let first_metadata = fs::metadata(path)?;
    if !first_metadata.is_file() {
        return Err(message("Choose a regular exported file."));
    }
    let first_bytes = read_bounded(path, maximum_bytes)?;
    pause();
    let second_bytes = read_bounded(path, maximum_bytes)?;
    let second_metadata = fs::metadata(path)?;
    if first_bytes != second_bytes
        || first_metadata.len() != second_metadata.len()
        || first_metadata.modified()? != second_metadata.modified()?
    {
        return Err(message(
            "The editor is still writing this save. MiliSync will retry after the file settles.",
        ));
    }
    Ok(second_bytes)
}

fn read_bounded(path: &Path, limit: usize) -> StoreResult<Vec<u8>> {
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > limit as u64 {
        return Err(message(
            "The selected file is not a regular file or exceeds the supported size limit.",
        ));
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(message(
            "The file grew beyond the supported size limit while being read.",
        ));
    }
    Ok(bytes)
}

fn write_new_file(path: &Path, bytes: &[u8]) -> StoreResult<()> {
    let mut file = OpenOptions::new().create_new(true).write(true).open(path)?;
    let outcome = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if let Err(error) = outcome {
        let _ = fs::remove_file(path);
        return Err(error.into());
    }
    Ok(())
}

fn sync_directory(path: &Path) -> StoreResult<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn reject_symlink(path: &Path) -> StoreResult<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(message(
            "A managed history path has been replaced by a link. The operation was stopped.",
        )),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn validate_extension(path: &Path) -> StoreResult<()> {
    if has_extension(path, "gil") {
        Ok(())
    } else {
        Err(message("Select or export a file with the .gil extension."))
    }
}

fn has_extension(path: &Path, required_extension: &str) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case(required_extension))
}

fn validate_identifier(identifier: &str) -> StoreResult<()> {
    if identifier.len() == 32
        && identifier
            .bytes()
            .all(|character| character.is_ascii_digit() || (b'a'..=b'f').contains(&character))
    {
        Ok(())
    } else {
        Err(message("The project or version identifier is invalid."))
    }
}

fn validate_hash(content_hash: &str) -> StoreResult<()> {
    if content_hash.len() == 64
        && content_hash
            .bytes()
            .all(|character| character.is_ascii_digit() || (b'a'..=b'f').contains(&character))
    {
        Ok(())
    } else {
        Err(message(
            "A version contains an invalid content fingerprint.",
        ))
    }
}

fn validate_label(label: &str) -> StoreResult<()> {
    if label.trim().is_empty() || label.len() > 512 || label.contains('\0') {
        Err(message("Give this version a name between 1 and 512 bytes."))
    } else {
        Ok(())
    }
}

fn paths_equal(left: &Path, right: &Path) -> bool {
    #[cfg(windows)]
    {
        left.to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

fn next_generation(generation: u64) -> StoreResult<u64> {
    generation
        .checked_add(1)
        .ok_or_else(|| message("This project's history generation limit has been reached."))
}

fn new_identifier() -> String {
    Uuid::new_v4().simple().to_string()
}

fn timestamp() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn revision(
    bytes: &[u8],
    content_hash: String,
    kind: RevisionKind,
    label: &str,
    created_at: &str,
) -> RevisionSummary {
    RevisionSummary {
        revision_id: new_identifier(),
        content_hash,
        created_at: created_at.to_owned(),
        label: label.trim().to_owned(),
        kind,
        byte_length: bytes.len(),
        base_revision_id: None,
        base_content_hash: None,
        control_revision_id: None,
        control_content_hash: None,
    }
}

fn message(text: impl Into<String>) -> StoreError {
    StoreError::Message(text.into())
}

#[cfg(test)]
mod stability_tests {
    use super::*;

    fn save_bytes(value: u8) -> Vec<u8> {
        let mut bytes = Vec::new();
        for word in [22_u32, 1, 0x0326, 2, 2] {
            bytes.extend_from_slice(&word.to_be_bytes());
        }
        bytes.extend_from_slice(&[0x08, value]);
        bytes.extend_from_slice(&0x0679_u32.to_be_bytes());
        bytes
    }

    #[test]
    fn a_valid_same_length_rewrite_between_reads_is_rejected() {
        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join("Changing.gil");
        fs::write(&source, save_bytes(1)).unwrap();
        let result =
            read_stable_save_with_pause(&source, || fs::write(&source, save_bytes(2)).unwrap());
        assert!(result.unwrap_err().to_string().contains("still writing"));
    }

    #[test]
    fn source_disappearing_between_reads_returns_an_error() {
        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join("Replacing.gil");
        fs::write(&source, save_bytes(1)).unwrap();
        let result = read_stable_save_with_pause(&source, || fs::remove_file(&source).unwrap());
        assert!(result.is_err());
    }
}
