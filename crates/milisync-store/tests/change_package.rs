use milisync_store::change_package::{
    read_change_package, write_change_package, MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES,
};
use milisync_store::{hash_bytes, MAXIMUM_SAVE_BYTES};
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/change-package-v1.json")).unwrap()
}

fn decode_hex(value: &str) -> Vec<u8> {
    value
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
        .collect()
}

fn package_bytes() -> Vec<u8> {
    decode_hex(fixture()["packageHex"].as_str().unwrap())
}

fn replace_manifest(package: &[u8], change: impl FnOnce(&mut Value)) -> Vec<u8> {
    let original_length = u32::from_le_bytes(package[8..12].try_into().unwrap()) as usize;
    let mut manifest = serde_json::from_slice(&package[12..12 + original_length]).unwrap();
    change(&mut manifest);
    let manifest_bytes = serde_json::to_vec(&manifest).unwrap();
    let mut result = package[..8].to_vec();
    result.extend_from_slice(&(manifest_bytes.len() as u32).to_le_bytes());
    result.extend_from_slice(&manifest_bytes);
    result.extend_from_slice(&package[12 + original_length..]);
    result
}

#[test]
fn rust_roundtrip_matches_the_shared_typescript_fixture_byte_for_byte() {
    let fixture = fixture();
    let expected = package_bytes();
    let base = decode_hex(fixture["baseHex"].as_str().unwrap());
    let revision = decode_hex(fixture["revisionHex"].as_str().unwrap());
    let encoded = write_change_package(
        fixture["projectName"].as_str().unwrap(),
        fixture["label"].as_str().unwrap(),
        fixture["createdAt"].as_str().unwrap(),
        &base,
        &revision,
    )
    .unwrap();
    assert_eq!(encoded, expected);
    assert_eq!(hash_bytes(&encoded), fixture["sha256"].as_str().unwrap());
    let parsed = read_change_package(&expected).unwrap();
    assert_eq!(parsed.base_bytes, base);
    assert_eq!(parsed.revision_bytes, revision);
    assert_eq!(parsed.manifest.base.content_hash, hash_bytes(&base));
    assert_eq!(parsed.manifest.label, "Synthetic revision");
}

#[test]
fn invalid_magic_manifest_lengths_and_incomplete_framing_are_rejected() {
    assert!(read_change_package(&[0; 11]).is_err());
    let mut wrong_magic = package_bytes();
    wrong_magic[0] = 0;
    assert!(read_change_package(&wrong_magic).is_err());
    for manifest_length in [
        0_u32,
        MAXIMUM_CHANGE_PACKAGE_MANIFEST_BYTES as u32 + 1,
        u32::MAX,
    ] {
        let mut bytes = package_bytes();
        bytes[8..12].copy_from_slice(&manifest_length.to_le_bytes());
        assert!(read_change_package(&bytes).is_err());
    }
    assert!(read_change_package(&package_bytes()[..30]).is_err());
    let mut truncated = package_bytes();
    truncated.pop();
    assert!(read_change_package(&truncated).is_err());
    let mut trailing = package_bytes();
    trailing.push(0);
    assert!(read_change_package(&trailing).is_err());
}

#[test]
fn unsupported_schema_and_oversized_or_invalid_descriptors_are_rejected() {
    let original = package_bytes();
    for altered in [
        replace_manifest(&original, |manifest| manifest["version"] = json!(2)),
        replace_manifest(&original, |manifest| manifest["format"] = json!("other")),
        replace_manifest(&original, |manifest| {
            manifest["sourcePath"] = json!("private.gil")
        }),
        replace_manifest(&original, |manifest| {
            manifest.as_object_mut().unwrap().remove("base");
        }),
        replace_manifest(&original, |manifest| {
            manifest["base"]["extra"] = json!(true)
        }),
        replace_manifest(&original, |manifest| {
            manifest["base"]["contentHash"] = json!("A".repeat(64))
        }),
    ] {
        assert!(read_change_package(&altered).is_err());
    }
    for byte_length in [
        json!(0),
        json!(-1),
        json!(25.5),
        json!(MAXIMUM_SAVE_BYTES + 1),
        json!(u64::MAX),
    ] {
        let altered = replace_manifest(&original, |manifest| {
            manifest["revision"]["byteLength"] = byte_length
        });
        assert!(read_change_package(&altered).is_err());
    }
}

#[test]
fn duplicate_keys_including_escaped_equivalents_are_rejected() {
    let original = package_bytes();
    let original_length = u32::from_le_bytes(original[8..12].try_into().unwrap()) as usize;
    let original_manifest = std::str::from_utf8(&original[12..12 + original_length]).unwrap();
    for (key, replacement) in [
        ("\"version\":1", "\"version\":2,\"version\":1"),
        ("\"version\":1", "\"\\u0076ersion\":2,\"version\":1"),
        ("\"byteLength\":26", "\"byteLength\":0,\"byteLength\":26"),
    ] {
        let manifest = original_manifest.replace(key, replacement);
        let mut altered = original[..8].to_vec();
        altered.extend_from_slice(&(manifest.len() as u32).to_le_bytes());
        altered.extend_from_slice(manifest.as_bytes());
        altered.extend_from_slice(&original[12 + original_length..]);
        assert!(read_change_package(&altered).is_err());
    }
}

#[test]
fn tampering_with_either_embedded_save_is_rejected() {
    for revision in [false, true] {
        let mut bytes = package_bytes();
        let manifest_length = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        let offset = 12 + manifest_length + if revision { 26 } else { 0 };
        bytes[offset + 21] ^= 1;
        assert!(read_change_package(&bytes)
            .unwrap_err()
            .to_string()
            .contains("integrity"));
    }
}

#[test]
fn matching_hash_does_not_bypass_gil_container_validation() {
    let fixture = fixture();
    let mut wrong_container = decode_hex(fixture["revisionHex"].as_str().unwrap());
    wrong_container[15] = 3;
    let mut altered = replace_manifest(&package_bytes(), |manifest| {
        manifest["revision"]["contentHash"] = json!(hash_bytes(&wrong_container));
    });
    let revision_offset = altered.len() - wrong_container.len();
    altered[revision_offset..].copy_from_slice(&wrong_container);
    assert!(read_change_package(&altered).is_err());
    assert!(write_change_package(
        "Project",
        "Revision",
        "2026-01-02T03:04:05.006Z",
        &wrong_container,
        &wrong_container
    )
    .is_err());
}

#[test]
fn labels_unicode_and_creation_dates_are_validated() {
    let original = package_bytes();
    for label in [
        "".to_owned(),
        "   ".to_owned(),
        "\0".to_owned(),
        "é".repeat(257),
    ] {
        let altered = replace_manifest(&original, |manifest| manifest["label"] = json!(label));
        assert!(read_change_package(&altered).is_err());
    }
    let bounded = replace_manifest(&original, |manifest| {
        manifest["label"] = json!("é".repeat(256))
    });
    assert!(read_change_package(&bounded).is_ok());
    for created_at in [
        "invalid",
        "2026-02-30T03:04:05.006Z",
        "2026-01-02T03:04:05Z",
        "2026-01-02T03:04:05.006+00:00",
        "2026-01-02T03:04:60.006Z",
    ] {
        let altered = replace_manifest(&original, |manifest| {
            manifest["createdAt"] = json!(created_at)
        });
        assert!(read_change_package(&altered).is_err());
    }
    let mut invalid_utf8 = package_bytes();
    invalid_utf8[12] = 0xff;
    assert!(read_change_package(&invalid_utf8).is_err());
}
