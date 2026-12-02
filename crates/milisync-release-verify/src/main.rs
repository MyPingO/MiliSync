use milisync_release_verify::verify_release_artifact;
use std::fs::{read_to_string, File};
use std::path::PathBuf;
use std::process::ExitCode;

fn verify_from_arguments() -> Result<(), String> {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    if arguments.len() != 3 {
        return Err("Usage: milisync-release-verify VERSION INSTALLER PUBLIC_KEY".to_owned());
    }
    let version = arguments[0]
        .to_str()
        .ok_or_else(|| "The release version must be UTF-8.".to_owned())?;
    let installer_path = PathBuf::from(&arguments[1]);
    let public_key_path = PathBuf::from(&arguments[2]);
    let mut signature_path = installer_path.as_os_str().to_os_string();
    signature_path.push(".sig");
    let public_key = read_to_string(public_key_path)
        .map_err(|error| format!("Unable to read the pinned public key: {error}"))?;
    let signature = read_to_string(PathBuf::from(signature_path))
        .map_err(|error| format!("Unable to read the installer signature: {error}"))?;
    let installer = File::open(installer_path)
        .map_err(|error| format!("Unable to open the installer: {error}"))?;
    if !installer
        .metadata()
        .map_err(|error| format!("Unable to inspect the installer: {error}"))?
        .is_file()
    {
        return Err("The installer must be a regular file.".to_owned());
    }
    let verified_bytes = verify_release_artifact(version, &public_key, &signature, installer)?;
    println!("Verified signed release {version} ({verified_bytes} bytes).");
    Ok(())
}

fn main() -> ExitCode {
    match verify_from_arguments() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Release verification failed: {error}");
            ExitCode::FAILURE
        }
    }
}
