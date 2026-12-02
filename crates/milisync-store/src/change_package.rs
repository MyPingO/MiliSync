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
    if bytes.len() < 12 || bytes.len() > MAXIMUM_CHANGE_PACKAGE_BYTES {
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
    validate_text(&manifest.project_name, "project name")?;
    validate_text(&manifest.label, "label")?;
    let created_at = DateTime::parse_from_rfc3339(&manifest.created_at).map_err(|_| {
        message(
            "The package creation date must be a valid UTC timestamp with millisecond precision.",
        )
    })?;
    if manifest.created_at.len() != 24
        || created_at.timestamp_subsec_nanos() >= 1_000_000_000
        || created_at.to_rfc3339_opts(SecondsFormat::Millis, true) != manifest.created_at
    {
        return Err(message(
            "The package creation date must be a valid UTC timestamp with millisecond precision.",
        ));
    }
    for descriptor in [&manifest.base, &manifest.revision] {
        validate_hash(&descriptor.content_hash)?;
        if !(24..=MAXIMUM_SAVE_BYTES).contains(&descriptor.byte_length) {
            return Err(message(
                "Each package file must be a GIL save between 24 bytes and 64 MiB.",
            ));
        }
    }
    Ok(())
}

fn validate_text(value: &str, description: &str) -> StoreResult<()> {
    if value.trim().is_empty() || value.len() > 512 || value.contains('\0') {
        return Err(message(format!("The package {description} must contain between 1 and 512 UTF-8 bytes without null characters.")));
    }
    Ok(())
}
