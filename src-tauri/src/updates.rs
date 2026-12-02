use super::SharedStore;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct UpdateSession {
    active: AtomicBool,
    pending: Mutex<Option<Update>>,
}

struct UpdateOperation<'a>(&'a AtomicBool);

impl Drop for UpdateOperation<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

impl UpdateSession {
    fn begin(&self) -> Result<UpdateOperation<'_>, String> {
        self.active
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .map_err(|_| "An update operation is already running.".to_owned())?;
        Ok(UpdateOperation(&self.active))
    }
}

pub fn enabled() -> bool {
    cfg!(target_os = "windows") && matches!(option_env!("MILISYNC_SIGNED_RELEASE"), Some("1"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInformation {
    version: String,
    notes: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    enabled: bool,
    current_version: String,
    available: Option<UpdateInformation>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    phase: &'static str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

fn approved_installer_url(version: &str) -> Option<String> {
    let version_parts: Vec<&str> = version.split('.').collect();
    if version_parts.len() != 3
        || version_parts.iter().any(|part| {
            part.is_empty()
                || !part.bytes().all(|character| character.is_ascii_digit())
                || (part.len() > 1 && part.starts_with('0'))
        })
    {
        return None;
    }

    Some(format!(
        "https://github.com/MyPingO/MiliSync/releases/download/v{version}/MiliSync_{version}_x64-setup.exe"
    ))
}

#[tauri::command]
pub async fn check_for_updates(
    app: AppHandle,
    session: State<'_, UpdateSession>,
) -> Result<UpdateCheck, String> {
    let current_version = app.package_info().version.to_string();
    if !enabled() {
        return Ok(UpdateCheck {
            enabled: false,
            current_version,
            available: None,
        });
    }

    let _operation = session.begin()?;
    *session
        .pending
        .lock()
        .map_err(|_| "Update state is unavailable.")? = None;
    let update = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;

    let available = if let Some(candidate) = update.as_ref() {
        let approved_url = approved_installer_url(&candidate.version)
            .ok_or_else(|| "The release version is not supported.".to_owned())?;
        if candidate.download_url.as_str() != approved_url.as_str() {
            return Err(
                "The update installer is not an approved MiliSync release asset.".to_owned(),
            );
        }

        Some(UpdateInformation {
            version: candidate.version.clone(),
            notes: candidate.body.clone().unwrap_or_default(),
        })
    } else {
        None
    };

    *session
        .pending
        .lock()
        .map_err(|_| "Update state is unavailable.")? = update;
    Ok(UpdateCheck {
        enabled: true,
        current_version,
        available,
    })
}

#[tauri::command]
pub async fn install_update(
    session: State<'_, UpdateSession>,
    store: State<'_, SharedStore>,
    expected_version: String,
    progress: Channel<UpdateProgress>,
) -> Result<(), String> {
    if !enabled() {
        return Err("This build does not support signed updates.".to_owned());
    }

    let _operation = session.begin()?;
    let mut update = session
        .pending
        .lock()
        .map_err(|_| "Update state is unavailable.")?
        .take()
        .ok_or_else(|| "Check for updates again before installing.".to_owned())?;

    if update.version != expected_version {
        return Err("The selected release changed. Check for updates again.".to_owned());
    }

    update.timeout = Some(Duration::from_secs(300));
    let mut downloaded_bytes = 0u64;
    let bytes = update
        .download(
            |chunk_length, total_bytes| {
                downloaded_bytes = downloaded_bytes.saturating_add(chunk_length as u64);
                let _ = progress.send(UpdateProgress {
                    phase: "downloading",
                    downloaded_bytes,
                    total_bytes,
                });
            },
            || {
                let _ = progress.send(UpdateProgress {
                    phase: "verifying",
                    downloaded_bytes: 0,
                    total_bytes: None,
                });
            },
        )
        .await
        .map_err(|error| error.to_string())?;

    // Do not interrupt an in-progress history write when handing off to the installer.
    let _workspace = store
        .lock()
        .map_err(|_| "The local workspace is unavailable.")?;
    let _ = progress.send(UpdateProgress {
        phase: "installing",
        downloaded_bytes: bytes.len() as u64,
        total_bytes: Some(bytes.len() as u64),
    });
    update
        .restart_after_install(true)
        .install(bytes)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::approved_installer_url;

    #[test]
    fn release_urls_are_bound_to_the_version() {
        assert_eq!(
            approved_installer_url("0.3.1").as_deref(),
            Some("https://github.com/MyPingO/MiliSync/releases/download/v0.3.1/MiliSync_0.3.1_x64-setup.exe")
        );
        for invalid_version in ["0.3", "0.03.1", "0.3.1-beta", "../0.3.1", "v0.3.1"] {
            assert!(approved_installer_url(invalid_version).is_none());
        }
    }
}
