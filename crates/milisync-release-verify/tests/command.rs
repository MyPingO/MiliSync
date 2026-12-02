use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

struct TemporaryFixture(PathBuf);

impl Drop for TemporaryFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn command_verifies_sidecar_and_fails_without_modifying_its_inputs() {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let directory = TemporaryFixture(std::env::temp_dir().join(format!(
        "milisync verification {} {unique}",
        std::process::id()
    )));
    fs::create_dir(&directory.0).unwrap();
    let installer = directory.0.join("test installer.exe");
    let signature = directory.0.join("test installer.exe.sig");
    let public_key = directory.0.join("public key.txt");
    fs::write(&installer, include_bytes!("fixtures/payload.txt")).unwrap();
    fs::write(
        &signature,
        include_bytes!("fixtures/versioned-signature.txt"),
    )
    .unwrap();
    fs::write(
        &public_key,
        include_bytes!("fixtures/versioned-public-key.txt"),
    )
    .unwrap();
    let command = |version: &str| {
        Command::new(env!("CARGO_BIN_EXE_milisync-release-verify"))
            .arg(version)
            .arg(&installer)
            .arg(&public_key)
            .output()
            .unwrap()
    };
    let verified = command("2.0.0");
    assert!(
        verified.status.success(),
        "{}",
        String::from_utf8_lossy(&verified.stderr)
    );
    assert!(String::from_utf8_lossy(&verified.stdout)
        .contains("Verified signed release 2.0.0 (4 bytes)"));
    assert!(!command("2.0.1").status.success());
    fs::write(&installer, b"Test").unwrap();
    assert!(!command("2.0.0").status.success());
    assert_eq!(fs::read(&installer).unwrap(), b"Test");
    assert_eq!(
        fs::read(&signature).unwrap(),
        include_bytes!("fixtures/versioned-signature.txt")
    );
    assert_eq!(
        fs::read(&public_key).unwrap(),
        include_bytes!("fixtures/versioned-public-key.txt")
    );
}
