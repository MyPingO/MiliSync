use crate::{hash_bytes, message, validate_gil, validate_hash, StoreResult, MAXIMUM_SAVE_BYTES};
use chrono::{DateTime, SecondsFormat};
use serde::{Deserialize, Serialize};

pub const MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES: usize = 16 * 1024;
pub const MAXIMUM_CHANGE_PACKAGE_BYTES: usize =
    12 + MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES + 2 * MAXIMUM_SAVE_BYTES;
const PACKAGE_MAGIC: &[u8; 8] = b"MILISYNC";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangePackageFileDescriptor {
    pub content_hash: String,
    pub byte_length: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangePackageManifest {
    pub format: String,
    pub version: u32,
    pub project_name: String,
    pub label: String,
    pub created_at: String,
    pub base: ChangePackageFileDescriptor,
    pub revision: ChangePackageFileDescriptor,
}

#[derive(Debug)]
pub struct ParsedChangePackage {
    pub manifest: ChangePackageManifest,
    pub base_bytes: Vec<u8>,
    pub revision_bytes: Vec<u8>,
}

pub fn write_change_package(
    project_name: &str,
    label: &str,
    created_at: &str,
    base_bytes: &[u8],
    revision_bytes: &[u8],
) -> StoreResult<Vec<u8>> {
    validate_gil(base_bytes)?;
    validate_gil(revision_bytes)?;
    let manifest = ChangePackageManifest {
        format: "milisync-change-package".to_owned(),
        version: 1,
        project_name: project_name.to_owned(),
        label: label.to_owned(),
        created_at: created_at.to_owned(),
        base: ChangePackageFileDescriptor {
            content_hash: hash_bytes(base_bytes),
            byte_length: base_bytes.len(),
        },
        revision: ChangePackageFileDescriptor {
            content_hash: hash_bytes(revision_bytes),
            byte_length: revision_bytes.len(),
        },
    };
    validate_manifest(&manifest)?;
    let manifest_bytes = serde_json::to_vec(&manifest).map_err(|error| {
        message(format!(
            "The change package manifest could not be encoded: {error}"
        ))
    })?;
    if manifest_bytes.len() > MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES {
        return Err(message("The package manifest exceeds 16 KiB."));
    }
    let mut package_bytes =
        Vec::with_capacity(12 + manifest_bytes.len() + base_bytes.len() + revision_bytes.len());
    package_bytes.extend_from_slice(PACKAGE_MAGIC);
    package_bytes.extend_from_slice(&(manifest_bytes.len() as u32).to_le_bytes());
    package_bytes.extend_from_slice(&manifest_bytes);
    package_bytes.extend_from_slice(base_bytes);
    package_bytes.extend_from_slice(revision_bytes);
    Ok(package_bytes)
}

pub fn read_change_package(bytes: &[u8]) -> StoreResult<ParsedChangePackage> {
    let manifest_length = package_manifest_length(bytes, MAXIMUM_CHANGE_PACKAGE_BYTES)?;
    let manifest: ChangePackageManifest = serde_json::from_slice(&bytes[12..12 + manifest_length])
        .map_err(|error| {
            message(format!(
                "The package manifest is not valid UTF-8 JSON with the supported schema: {error}"
            ))
        })?;
    validate_manifest(&manifest)?;
    let base_offset = 12 + manifest_length;
    let revision_offset = base_offset + manifest.base.byte_length;
    if revision_offset + manifest.revision.byte_length != bytes.len() {
        return Err(message("The package length does not match its manifest; truncated or trailing data is not accepted."));
    }
    let base_bytes = &bytes[base_offset..revision_offset];
    let revision_bytes = &bytes[revision_offset..];
    for (description, save_bytes, descriptor) in [
        ("base", base_bytes, &manifest.base),
        ("revision", revision_bytes, &manifest.revision),
    ] {
        if hash_bytes(save_bytes) != descriptor.content_hash {
            return Err(message(format!(
                "The package {description} failed its SHA-256 integrity check."
            )));
        }
        validate_gil(save_bytes)?;
    }
    Ok(ParsedChangePackage {
        manifest,
        base_bytes: base_bytes.to_vec(),
        revision_bytes: revision_bytes.to_vec(),
    })
}

fn validate_manifest(manifest: &ChangePackageManifest) -> StoreResult<()> {
    if manifest.format != "milisync-change-package" || manifest.version != 1 {
        return Err(message(
            "This change package uses an unsupported format or version.",
        ));
    }
    validate_metadata(&manifest.project_name, &manifest.label, &manifest.created_at)?;
    validate_descriptor(&manifest.base)?;
    validate_descriptor(&manifest.revision)?;
    Ok(())
}

fn validate_text(value: &str, description: &str) -> StoreResult<()> {
    if value.trim().is_empty() || value.len() > 512 || value.contains('\0') {
        return Err(message(format!("The package {description} must contain between 1 and 512 UTF-8 bytes without null characters.")));
    }
    Ok(())
}

fn package_manifest_length(bytes: &[u8], maximum_bytes: usize) -> StoreResult<usize> {
    if bytes.len() < 12 || bytes.len() > maximum_bytes {
        return Err(message(
            "The change package is incomplete or exceeds the supported size limit.",
        ));
    }
    if &bytes[..8] != PACKAGE_MAGIC {
        return Err(message("This is not a MiliSync change package."));
    }
    let manifest_length = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
    if manifest_length == 0
        || manifest_length > MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES
        || 12 + manifest_length > bytes.len()
    {
        return Err(message(
            "The package manifest length is invalid or exceeds 16 KiB.",
        ));
    }
    Ok(manifest_length)
}

fn validate_metadata(project_name: &str, label: &str, created_at_text: &str) -> StoreResult<()> {
    validate_text(project_name, "project name")?;
    validate_text(label, "label")?;
    let created_at = DateTime::parse_from_rfc3339(created_at_text).map_err(|_| {
        message(
            "The package creation date must be a valid UTC timestamp with millisecond precision.",
        )
    })?;
    if created_at_text.len() != 24
        || created_at.timestamp_subsec_nanos() >= 1_000_000_000
        || created_at.to_rfc3339_opts(SecondsFormat::Millis, true) != created_at_text
    {
        return Err(message(
            "The package creation date must be a valid UTC timestamp with millisecond precision.",
        ));
    }
    Ok(())
}

fn validate_descriptor(descriptor: &ChangePackageFileDescriptor) -> StoreResult<()> {
    validate_hash(&descriptor.content_hash)?;
    if !(24..=MAXIMUM_SAVE_BYTES).contains(&descriptor.byte_length) {
        return Err(message("Each package file must be a GIL save between 24 bytes and 64 MiB."));
    }
    Ok(())
}

pub const MAXIMUM_INDEPENDENT_CHANGE_PACKAGE_BYTES: usize =
    12 + MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES + MAXIMUM_SAVE_BYTES;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IndependentChangePackageManifest {
    pub format: String,
    pub version: u32,
    pub project_name: String,
    pub label: String,
    pub created_at: String,
    pub base: ChangePackageFileDescriptor,
    pub control: ChangePackageFileDescriptor,
    pub revision: ChangePackageFileDescriptor,
}

#[derive(Debug)]
pub struct ParsedIndependentChangePackage {
    pub manifest: IndependentChangePackageManifest,
    pub base_bytes: Vec<u8>,
    pub control_bytes: Vec<u8>,
    pub revision_bytes: Vec<u8>,
}

fn validate_independent_lengths(lengths: [usize; 3]) -> StoreResult<()> {
    if lengths.iter().any(|length| !(24..=MAXIMUM_SAVE_BYTES).contains(length))
        || lengths.iter().sum::<usize>() > MAXIMUM_SAVE_BYTES
    {
        return Err(message("The three independent-import saves must total at most 64 MiB, with each save at least 24 bytes."));
    }
    Ok(())
}

fn validate_independent_manifest(manifest: &IndependentChangePackageManifest) -> StoreResult<()> {
    if manifest.format != "milisync-change-package" || manifest.version != 2 {
        return Err(message("This independent-import package uses an unsupported format or version."));
    }
    validate_metadata(&manifest.project_name, &manifest.label, &manifest.created_at)?;
    for descriptor in [&manifest.base, &manifest.control, &manifest.revision] {
        validate_descriptor(descriptor)?;
    }
    validate_independent_lengths([manifest.base.byte_length, manifest.control.byte_length, manifest.revision.byte_length])
}

fn describe_save(bytes: &[u8]) -> ChangePackageFileDescriptor {
    ChangePackageFileDescriptor {
        content_hash: hash_bytes(bytes),
        byte_length: bytes.len(),
    }
}

pub fn write_independent_change_package(
    project_name: &str,
    label: &str,
    created_at: &str,
    base_bytes: &[u8],
    control_bytes: &[u8],
    revision_bytes: &[u8],
) -> StoreResult<Vec<u8>> {
    validate_metadata(project_name, label, created_at)?;
    validate_independent_lengths([base_bytes.len(), control_bytes.len(), revision_bytes.len()])?;
    for bytes in [base_bytes, control_bytes, revision_bytes] {
        validate_gil(bytes)?;
    }
    let manifest = IndependentChangePackageManifest {
        format: "milisync-change-package".to_owned(),
        version: 2,
        project_name: project_name.to_owned(),
        label: label.to_owned(),
        created_at: created_at.to_owned(),
        base: describe_save(base_bytes),
        control: describe_save(control_bytes),
        revision: describe_save(revision_bytes),
    };
    validate_independent_manifest(&manifest)?;
    let manifest_bytes = serde_json::to_vec(&manifest).map_err(|error| {
        message(format!("The change package manifest could not be encoded: {error}"))
    })?;
    if manifest_bytes.len() > MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES {
        return Err(message("The package manifest exceeds 16 KiB."));
    }
    let mut package_bytes = Vec::with_capacity(
        12 + manifest_bytes.len() + base_bytes.len() + control_bytes.len() + revision_bytes.len(),
    );
    package_bytes.extend_from_slice(PACKAGE_MAGIC);
    package_bytes.extend_from_slice(&(manifest_bytes.len() as u32).to_le_bytes());
    package_bytes.extend_from_slice(&manifest_bytes);
    for bytes in [base_bytes, control_bytes, revision_bytes] {
        package_bytes.extend_from_slice(bytes);
    }
    Ok(package_bytes)
}

pub fn read_independent_change_package(bytes: &[u8]) -> StoreResult<ParsedIndependentChangePackage> {
    let manifest_length = package_manifest_length(bytes, MAXIMUM_INDEPENDENT_CHANGE_PACKAGE_BYTES)?;
    let manifest: IndependentChangePackageManifest = serde_json::from_slice(&bytes[12..12 + manifest_length])
        .map_err(|error| message(format!("The package manifest is not valid UTF-8 JSON with the supported schema: {error}")))?;
    validate_independent_manifest(&manifest)?;
    let base_offset = 12 + manifest_length;
    let control_offset = base_offset + manifest.base.byte_length;
    let revision_offset = control_offset + manifest.control.byte_length;
    if revision_offset + manifest.revision.byte_length != bytes.len() {
        return Err(message("The package length does not match its manifest; truncated or trailing data is not accepted."));
    }
    let base_bytes = &bytes[base_offset..control_offset];
    let control_bytes = &bytes[control_offset..revision_offset];
    let revision_bytes = &bytes[revision_offset..];
    for (description, save_bytes, descriptor) in [
        ("base", base_bytes, &manifest.base),
        ("control", control_bytes, &manifest.control),
        ("revision", revision_bytes, &manifest.revision),
    ] {
        if hash_bytes(save_bytes) != descriptor.content_hash {
            return Err(message(format!("The package {description} failed its SHA-256 integrity check.")));
        }
        validate_gil(save_bytes)?;
    }
    Ok(ParsedIndependentChangePackage {
        manifest,
        base_bytes: base_bytes.to_vec(),
        control_bytes: control_bytes.to_vec(),
        revision_bytes: revision_bytes.to_vec(),
    })
}

#[derive(Deserialize)]
struct PackageVersion {
    version: u32,
}

// Routing only: every selected reader must validate the complete strict schema and all payloads.
pub(crate) fn read_package_version(bytes: &[u8]) -> StoreResult<u32> {
    let manifest_length = package_manifest_length(bytes, MAXIMUM_CHANGE_PACKAGE_BYTES)?;
    let probe: PackageVersion = serde_json::from_slice(&bytes[12..12 + manifest_length])
        .map_err(|error| message(format!("The package manifest is not valid UTF-8 JSON: {error}")))?;
    match probe.version {
        1 | 2 => Ok(probe.version),
        _ => Err(message("This change package uses an unsupported format or version.")),
    }
}
