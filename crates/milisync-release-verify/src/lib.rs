use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::io::Read;

const MAXIMUM_ENCODED_SIGNATURE_BYTES: usize = 16 * 1024;

fn decode_tauri_value(encoded: &str, label: &str) -> Result<String, String> {
    let encoded = encoded.trim();
    if encoded.is_empty() || encoded.len() > MAXIMUM_ENCODED_SIGNATURE_BYTES {
        return Err(format!(
            "The {label} is empty or exceeds the supported size."
        ));
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| format!("The {label} is not canonical Tauri base64."))?;
    if STANDARD.encode(&bytes) != encoded {
        return Err(format!("The {label} is not canonical Tauri base64."));
    }
    String::from_utf8(bytes).map_err(|_| format!("The decoded {label} is not UTF-8."))
}

fn validate_version(version: &str) -> Result<(), String> {
    let parts: Vec<_> = version.split('.').collect();
    if parts.len() != 3
        || parts.iter().any(|part| {
            part.is_empty()
                || !part.bytes().all(|character| character.is_ascii_digit())
                || (part.len() > 1 && part.starts_with('0'))
                || part.parse::<u64>().is_err()
        })
    {
        return Err("A stable three-part release version is required.".to_owned());
    }
    Ok(())
}

pub fn verify_release_artifact(
    expected_version: &str,
    encoded_public_key: &str,
    encoded_signature: &str,
    mut installer: impl Read,
) -> Result<u64, String> {
    validate_version(expected_version)?;
    let public_key = PublicKey::decode(&decode_tauri_value(encoded_public_key, "public key")?)
        .map_err(|error| format!("Unable to decode the pinned public key: {error}"))?;
    let signature = Signature::decode(&decode_tauri_value(encoded_signature, "signature")?)
        .map_err(|error| format!("Unable to decode the installer signature: {error}"))?;
    let mut verifier = public_key.verify_stream(&signature).map_err(|error| {
        format!("The signature cannot be verified with the pinned key: {error}")
    })?;
    let mut buffer = [0u8; 64 * 1024];
    let mut verified_bytes = 0u64;
    loop {
        let bytes_read = match installer.read(&mut buffer) {
            Ok(bytes_read) => bytes_read,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(format!("Unable to read the installer: {error}")),
        };
        if bytes_read == 0 {
            break;
        }
        verifier.update(&buffer[..bytes_read]);
        verified_bytes = verified_bytes
            .checked_add(bytes_read as u64)
            .ok_or_else(|| "The installer byte count overflowed.".to_owned())?;
    }
    if verified_bytes == 0 {
        return Err("The installer is empty.".to_owned());
    }
    verifier.finalize().map_err(|error| {
        format!("The installer or its trusted comment failed signature verification: {error}")
    })?;

    let mut signed_versions = signature
        .trusted_comment()
        .split('\t')
        .filter_map(|field| field.strip_prefix("version:"));
    if signed_versions.next() != Some(expected_version) || signed_versions.next().is_some() {
        return Err(
            "The authenticated signature does not carry exactly the expected release version."
                .to_owned(),
        );
    }
    Ok(verified_bytes)
}
