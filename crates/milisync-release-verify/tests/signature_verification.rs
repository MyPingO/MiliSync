use base64::{engine::general_purpose::STANDARD, Engine};
use milisync_release_verify::verify_release_artifact;
use std::io::{self, Read};

const PUBLIC_KEY: &str = include_str!("fixtures/versioned-public-key.txt");
const SIGNATURE: &str = include_str!("fixtures/versioned-signature.txt");
const UNVERSIONED_PUBLIC_KEY: &str = include_str!("fixtures/unversioned-public-key.txt");
const UNVERSIONED_SIGNATURE: &str = include_str!("fixtures/unversioned-signature.txt");
const PAYLOAD: &[u8] = include_bytes!("fixtures/payload.txt");

#[test]
fn authenticates_public_upstream_artifact_and_signed_version() {
    assert_eq!(
        verify_release_artifact("2.0.0", PUBLIC_KEY, SIGNATURE, PAYLOAD),
        Ok(4)
    );
}

#[test]
fn rejects_modified_or_truncated_installer_bytes() {
    for modified in [
        b"Test".as_slice(),
        b"tes".as_slice(),
        b"test extra".as_slice(),
    ] {
        let error = verify_release_artifact("2.0.0", PUBLIC_KEY, SIGNATURE, modified).unwrap_err();
        assert!(error.contains("failed signature verification"), "{error}");
    }
    assert!(
        verify_release_artifact("2.0.0", PUBLIC_KEY, SIGNATURE, b"".as_slice())
            .unwrap_err()
            .contains("empty")
    );
}

#[test]
fn rejects_incorrect_pinned_key_even_when_signature_is_well_formed() {
    let error =
        verify_release_artifact("2.0.0", UNVERSIONED_PUBLIC_KEY, SIGNATURE, PAYLOAD).unwrap_err();
    assert!(error.contains("different key"), "{error}");
}

#[test]
fn rejects_announced_version_mismatch_and_authentic_unversioned_signature() {
    for (version, public_key, signature) in [
        ("2.0.1", PUBLIC_KEY, SIGNATURE),
        ("2.0.0", UNVERSIONED_PUBLIC_KEY, UNVERSIONED_SIGNATURE),
    ] {
        let error = verify_release_artifact(version, public_key, signature, PAYLOAD).unwrap_err();
        assert!(error.contains("authenticated signature"), "{error}");
    }
}

#[test]
fn authenticates_trusted_comment_before_trusting_its_version() {
    let decoded = String::from_utf8(STANDARD.decode(SIGNATURE.trim()).unwrap()).unwrap();
    let altered_signature = STANDARD.encode(decoded.replace("version:2.0.0", "version:2.0.1"));
    let error =
        verify_release_artifact("2.0.1", PUBLIC_KEY, &altered_signature, PAYLOAD).unwrap_err();
    assert!(error.contains("failed signature verification"), "{error}");
}

#[test]
fn rejects_invalid_versions_and_encoded_metadata() {
    for version in [
        "2.0",
        "2.00.0",
        "v2.0.0",
        "2.0.0-beta",
        "2.0.18446744073709551616",
    ] {
        assert!(
            verify_release_artifact(version, PUBLIC_KEY, SIGNATURE, PAYLOAD)
                .unwrap_err()
                .contains("three-part")
        );
    }
    for invalid in ["", "not base64", "dGVzdA", "dGVzdB=="] {
        assert!(verify_release_artifact("2.0.0", invalid, SIGNATURE, PAYLOAD).is_err());
        assert!(verify_release_artifact("2.0.0", PUBLIC_KEY, invalid, PAYLOAD).is_err());
    }
    let oversized_signature = "A".repeat(16 * 1024 + 1);
    assert!(
        verify_release_artifact("2.0.0", PUBLIC_KEY, &oversized_signature, PAYLOAD)
            .unwrap_err()
            .contains("supported size")
    );
}

struct InterruptedChunks {
    remaining: &'static [u8],
    interrupted: bool,
}

impl Read for InterruptedChunks {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        if !self.interrupted {
            self.interrupted = true;
            return Err(io::Error::from(io::ErrorKind::Interrupted));
        }
        let count = output.len().min(self.remaining.len()).min(1);
        output[..count].copy_from_slice(&self.remaining[..count]);
        self.remaining = &self.remaining[count..];
        Ok(count)
    }
}

#[test]
fn authenticates_incremental_reads_and_recovers_from_interrupted_reads() {
    let reader = InterruptedChunks {
        remaining: PAYLOAD,
        interrupted: false,
    };
    assert_eq!(
        verify_release_artifact("2.0.0", PUBLIC_KEY, SIGNATURE, reader),
        Ok(4)
    );
}

struct FailedRead;

impl Read for FailedRead {
    fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
        Err(io::Error::from(io::ErrorKind::PermissionDenied))
    }
}

#[test]
fn propagates_installer_read_failure_without_accepting_partial_input() {
    let error = verify_release_artifact("2.0.0", PUBLIC_KEY, SIGNATURE, FailedRead).unwrap_err();
    assert!(error.contains("Unable to read the installer"), "{error}");
}
