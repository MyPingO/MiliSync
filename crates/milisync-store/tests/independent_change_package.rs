use milisync_store::change_package::{
    read_change_package, read_independent_change_package, write_independent_change_package,
    MAXIMUM_INDEPENDENT_CHANGE_PACKAGE_BYTES,
};
use milisync_store::{hash_bytes, MAXIMUM_SAVE_BYTES};
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/change-package-v2.json")).unwrap()
}

fn decode_hex(value: &str) -> Vec<u8> {
    value.as_bytes().chunks_exact(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
        .collect()
}

fn package_bytes() -> Vec<u8> {
    decode_hex(fixture()["packageHex"].as_str().unwrap())
}

fn replace_manifest(package: &[u8], change: impl FnOnce(&mut Value)) -> Vec<u8> {
    let original_length = u32::from_le_bytes(package[8..12].try_into().unwrap()) as usize;
    let mut manifest: Value = serde_json::from_slice(&package[12..12 + original_length]).unwrap();
    change(&mut manifest);
    let replacement = serde_json::to_vec(&manifest).unwrap();
    let mut output = package[..8].to_vec();
    output.extend_from_slice(&(replacement.len() as u32).to_le_bytes());
    output.extend_from_slice(&replacement);
    output.extend_from_slice(&package[12 + original_length..]);
    output
}

#[test]
fn version_two_matches_the_independently_generated_interoperability_fixture() {
    let fixture = fixture();
    let base = decode_hex(fixture["baseHex"].as_str().unwrap());
    let control = decode_hex(fixture["controlHex"].as_str().unwrap());
    let revision = decode_hex(fixture["revisionHex"].as_str().unwrap());
    let encoded = write_independent_change_package(
        fixture["projectName"].as_str().unwrap(),
        fixture["label"].as_str().unwrap(),
        fixture["createdAt"].as_str().unwrap(),
        &base, &control, &revision,
    ).unwrap();
    assert_eq!(encoded, package_bytes());
    assert_eq!(hash_bytes(&encoded), fixture["sha256"].as_str().unwrap());
    let parsed = read_independent_change_package(&encoded).unwrap();
    assert_eq!(parsed.base_bytes, base);
    assert_eq!(parsed.control_bytes, control);
    assert_eq!(parsed.revision_bytes, revision);
    assert!(read_change_package(&encoded).is_err());
    let legacy: Value = serde_json::from_str(include_str!("fixtures/change-package-v1.json")).unwrap();
    let legacy_bytes = decode_hex(legacy["packageHex"].as_str().unwrap());
    assert!(read_change_package(&legacy_bytes).is_ok());
    assert!(read_independent_change_package(&legacy_bytes).is_err());
}

#[test]
fn every_save_is_checked_and_invalid_gil_is_rejected_even_with_matching_hash() {
    let original = package_bytes();
    let manifest_length = u32::from_le_bytes(original[8..12].try_into().unwrap()) as usize;
    for (ordinal, name) in ["base", "control", "revision"].iter().enumerate() {
        let mut altered = original.clone();
        altered[12 + manifest_length + ordinal * 26 + 21] ^= 1;
        assert!(read_independent_change_package(&altered).unwrap_err().to_string().contains(&format!("package {name} failed")));
    }
    let mut invalid = decode_hex(fixture()["controlHex"].as_str().unwrap());
    invalid[15] = 3;
    let mut altered = replace_manifest(&original, |manifest| {
        manifest["control"]["contentHash"] = json!(hash_bytes(&invalid));
    });
    let changed_length = u32::from_le_bytes(altered[8..12].try_into().unwrap()) as usize;
    altered[12 + changed_length + 26..12 + changed_length + 52].copy_from_slice(&invalid);
    assert!(read_independent_change_package(&altered).is_err());
}

#[test]
fn strict_manifest_rejects_malformed_control_duplicate_keys_and_unsupported_versions() {
    let original = package_bytes();
    for altered in [
        replace_manifest(&original, |manifest| { manifest.as_object_mut().unwrap().remove("control"); }),
        replace_manifest(&original, |manifest| manifest["control"] = json!(null)),
        replace_manifest(&original, |manifest| manifest["control"]["unknown"] = json!(1)),
        replace_manifest(&original, |manifest| manifest["version"] = json!(1)),
        replace_manifest(&original, |manifest| manifest["version"] = json!(3)),
        replace_manifest(&original, |manifest| manifest["control"]["contentHash"] = json!("A".repeat(64))),
        replace_manifest(&original, |manifest| manifest["control"]["byteLength"] = json!(MAXIMUM_SAVE_BYTES)),
        replace_manifest(&original, |manifest| manifest["control"]["byteLength"] = json!(-1)),
        replace_manifest(&original, |manifest| manifest["createdAt"] = json!("2026-02-30T03:04:05.006Z")),
        replace_manifest(&original, |manifest| manifest["label"] = json!("")),
    ] {
        assert!(read_independent_change_package(&altered).is_err());
    }
    let manifest_length = u32::from_le_bytes(original[8..12].try_into().unwrap()) as usize;
    let original_manifest = std::str::from_utf8(&original[12..12 + manifest_length]).unwrap();
    for (key, replacement) in [
        ("\"control\":", "\"control\":{},\"control\":"),
        ("\"version\":2", "\"version\":1,\"version\":2"),
        ("\"byteLength\":26", "\"\\u0062yteLength\":24,\"byteLength\":26"),
    ] {
        let changed = original_manifest.replace(key, replacement);
        let mut altered = original[..8].to_vec();
        altered.extend_from_slice(&(changed.len() as u32).to_le_bytes());
        altered.extend_from_slice(changed.as_bytes());
        altered.extend_from_slice(&original[12 + manifest_length..]);
        assert!(read_independent_change_package(&altered).is_err());
    }
}

#[test]
fn framing_and_combined_size_are_bounded() {
    let original = package_bytes();
    assert!(read_independent_change_package(&original[..original.len()-1]).is_err());
    let mut extended = original.clone();
    extended.push(0);
    assert!(read_independent_change_package(&extended).is_err());
    let mut invalid_magic = original.clone();
    invalid_magic[0] = 0;
    assert!(read_independent_change_package(&invalid_magic).is_err());
    let mut invalid_length = original;
    invalid_length[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(read_independent_change_package(&invalid_length).is_err());
    assert!(read_independent_change_package(&vec![0; MAXIMUM_INDEPENDENT_CHANGE_PACKAGE_BYTES + 1]).is_err());
    let base = decode_hex(fixture()["baseHex"].as_str().unwrap());
    assert!(write_independent_change_package(
        "Project", "Changes", "2026-01-02T03:04:05.006Z",
        &base, &vec![0; MAXIMUM_SAVE_BYTES], &base,
    ).is_err());
}
