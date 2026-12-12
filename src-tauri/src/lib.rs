use base64::{engine::general_purpose::STANDARD, Engine};
use milisync_store::{ProjectSummary, RevisionKind, Store, WorkspaceState, MAXIMUM_SAVE_BYTES};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

mod updates;

type SharedStore = Arc<Mutex<Store>>;

#[tauri::command]
async fn get_workspace(state: State<'_, SharedStore>) -> Result<WorkspaceState, String> {
    with_store(&state, |store| store.get_workspace())
}

#[tauri::command]
async fn create_project(
    app: AppHandle,
    state: State<'_, SharedStore>,
) -> Result<Option<ProjectSummary>, String> {
    let selected_file = rfd::AsyncFileDialog::new()
        .set_title("Choose your exported Miliastra save")
        .add_filter("Miliastra save", &["gil"])
        .pick_file()
        .await;
    let Some(selected_file) = selected_file else {
        return Ok(None);
    };
    let project = with_store(&state, |store| store.create_project(selected_file.path()))?;
    publish_change(&app);
    Ok(Some(project))
}

#[tauri::command]
async fn capture_revision(
    app: AppHandle,
    state: State<'_, SharedStore>,
    project_id: String,
    label: String,
) -> Result<ProjectSummary, String> {
    let project = with_store(&state, |store| {
        store.capture_revision(&project_id, &label, RevisionKind::Checkpoint)
    })?;
    publish_change(&app);
    Ok(project)
}

#[tauri::command]
async fn import_revision(
    app: AppHandle,
    state: State<'_, SharedStore>,
    project_id: String,
) -> Result<Option<ProjectSummary>, String> {
    with_store(&state, |store| store.get_workspace()).and_then(|workspace| {
        workspace
            .projects
            .iter()
            .any(|project| project.project_id == project_id)
            .then_some(())
            .ok_or_else(|| "This project could not be found.".to_owned())
    })?;
    let selected_file = rfd::AsyncFileDialog::new()
        .set_title("Choose a change package or another creator's save")
        .add_filter(
            "MiliSync change package or Miliastra save",
            &["milisync", "gil"],
        )
        .pick_file()
        .await;
    let Some(selected_file) = selected_file else {
        return Ok(None);
    };
    let project = with_store(&state, |store| {
        store.import_revision(&project_id, selected_file.path())
    })?;
    publish_change(&app);
    Ok(Some(project))
}

#[tauri::command]
async fn read_revision(
    state: State<'_, SharedStore>,
    project_id: String,
    revision_id: String,
) -> Result<String, String> {
    let bytes = with_store(&state, |store| {
        store.read_revision(&project_id, &revision_id)
    })?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command]
async fn export_revision(
    state: State<'_, SharedStore>,
    project_id: String,
    revision_id: String,
) -> Result<Option<String>, String> {
    let workspace = with_store(&state, |store| store.get_workspace())?;
    let project = workspace
        .projects
        .iter()
        .find(|project| project.project_id == project_id)
        .ok_or_else(|| "This project could not be found.".to_owned())?;
    if !project
        .revisions
        .iter()
        .any(|revision| revision.revision_id == revision_id)
    {
        return Err("That version does not belong to this project.".to_owned());
    }
    let destination = rfd::AsyncFileDialog::new()
        .set_title("Export version to a new file")
        .set_file_name(format!("{}-restored.gil", project.name))
        .add_filter("Miliastra save", &["gil"])
        .save_file()
        .await;
    let Some(destination) = destination else {
        return Ok(None);
    };
    with_store(&state, |store| {
        store.export_revision(&project_id, &revision_id, destination.path())
    })?;
    Ok(Some(destination.path().to_string_lossy().into_owned()))
}

#[tauri::command]
async fn export_change_package(
    state: State<'_, SharedStore>,
    project_id: String,
    base_revision_id: String,
    revision_id: String,
    label: String,
    control_revision_id: Option<String>,
) -> Result<Option<String>, String> {
    let workspace = with_store(&state, |store| store.get_workspace())?;
    let project = workspace
        .projects
        .iter()
        .find(|project| project.project_id == project_id)
        .ok_or_else(|| "This project could not be found.".to_owned())?;
    for selected_revision_id in [&base_revision_id, &revision_id].into_iter().chain(control_revision_id.iter()) {
        if !project
            .revisions
            .iter()
            .any(|revision| &revision.revision_id == selected_revision_id)
        {
            return Err("Every selected version must belong to this project.".to_owned());
        }
    }
    let destination = rfd::AsyncFileDialog::new()
        .set_title(if control_revision_id.is_some() { "Export changes with untouched import" } else { "Export changes and their starting version" })
        .set_file_name(format!("{}-changes.milisync", project.name))
        .add_filter("MiliSync change package", &["milisync"])
        .save_file()
        .await;
    let Some(destination) = destination else {
        return Ok(None);
    };
    with_store(&state, |store| {
        if let Some(control_revision_id) = control_revision_id.as_deref() {
            store.export_independent_change_package(
                &project_id,
                &base_revision_id,
                control_revision_id,
                &revision_id,
                &label,
                destination.path(),
            )
        } else {
            store.export_change_package(
                &project_id,
                &base_revision_id,
                &revision_id,
                &label,
                destination.path(),
            )
        }
    })?;
    Ok(Some(destination.path().to_string_lossy().into_owned()))
}

#[tauri::command]
async fn export_merge(
    app: AppHandle,
    state: State<'_, SharedStore>,
    project_id: String,
    bytes_base64: String,
    label: String,
) -> Result<Option<String>, String> {
    if bytes_base64.len() > (MAXIMUM_SAVE_BYTES + 2) / 3 * 4 {
        return Err("The merged save exceeds the 64 MiB size limit.".to_owned());
    }
    let bytes = STANDARD
        .decode(bytes_base64)
        .map_err(|_| "The merged file could not be decoded.".to_owned())?;
    milisync_store::validate_gil(&bytes).map_err(|error| error.to_string())?;
    let workspace = with_store(&state, |store| store.get_workspace())?;
    let project = workspace
        .projects
        .iter()
        .find(|project| project.project_id == project_id)
        .ok_or_else(|| "This project could not be found.".to_owned())?;
    let destination = rfd::AsyncFileDialog::new()
        .set_title("Export reviewed merge to a new file")
        .set_file_name(format!("{}-merged.gil", project.name))
        .add_filter("Miliastra save", &["gil"])
        .save_file()
        .await;
    let Some(destination) = destination else {
        return Ok(None);
    };
    with_store(&state, |store| {
        store.export_merge(&project_id, &bytes, &label, destination.path())
    })?;
    publish_change(&app);
    Ok(Some(destination.path().to_string_lossy().into_owned()))
}

#[tauri::command]
async fn set_monitoring(
    app: AppHandle,
    state: State<'_, SharedStore>,
    project_id: String,
    monitoring: bool,
) -> Result<ProjectSummary, String> {
    let project = with_store(&state, |store| {
        store.set_monitoring(&project_id, monitoring)
    })?;
    publish_change(&app);
    Ok(project)
}

#[tauri::command]
async fn archive_project(
    app: AppHandle,
    state: State<'_, SharedStore>,
    project_id: String,
) -> Result<(), String> {
    with_store(&state, |store| store.archive_project(&project_id))?;
    publish_change(&app);
    Ok(())
}

#[tauri::command]
async fn restore_project(
    app: AppHandle,
    state: State<'_, SharedStore>,
    project_id: String,
) -> Result<ProjectSummary, String> {
    let project = with_store(&state, |store| store.restore_project(&project_id))?;
    publish_change(&app);
    Ok(project)
}

fn with_store<Value>(
    state: &SharedStore,
    operation: impl FnOnce(&mut Store) -> Result<Value, milisync_store::StoreError>,
) -> Result<Value, String> {
    let mut store = state.lock().map_err(|_| {
        "The local workspace is unavailable. Restart MiliSync to reopen it.".to_owned()
    })?;
    operation(&mut store).map_err(|error| error.to_string())
}

fn publish_change(app: &AppHandle) {
    if let Err(error) = app.emit("workspace-changed", ()) {
        eprintln!("Unable to notify the interface about a workspace change: {error}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let stopping = Arc::new(AtomicBool::new(false));
    let watcher_stopping = stopping.clone();
    let application = tauri::Builder::default()
        .setup(move |app| {
            app.manage(updates::UpdateSession::default());
            if updates::enabled() {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            let storage_path = app.path().app_data_dir()?.join("workspace");
            let store = Arc::new(Mutex::new(Store::open(storage_path)?));
            app.manage(store.clone());
            let app_handle = app.handle().clone();
            let watcher_stopping = watcher_stopping.clone();
            thread::Builder::new()
                .name("milisync-save-monitor".to_owned())
                .spawn(move || {
                    let mut previous_failure: Option<String> = None;
                    while !watcher_stopping.load(Ordering::Relaxed) {
                        match with_store(&store, |store| store.refresh_monitored()) {
                            Ok(changed) => {
                                if changed || previous_failure.take().is_some() {
                                    publish_change(&app_handle);
                                }
                            }
                            Err(error) => {
                                if previous_failure.as_ref() != Some(&error) {
                                    eprintln!("Local save monitoring needs attention: {error}");
                                    publish_change(&app_handle);
                                    previous_failure = Some(error);
                                }
                            }
                        }
                        for _ in 0..20 {
                            if watcher_stopping.load(Ordering::Relaxed) {
                                break;
                            }
                            thread::sleep(Duration::from_millis(100));
                        }
                    }
                })?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace,
            create_project,
            capture_revision,
            import_revision,
            read_revision,
            export_revision,
            export_change_package,
            export_merge,
            set_monitoring,
            archive_project,
            restore_project,
            updates::check_for_updates,
            updates::install_update,
        ])
        .build(tauri::generate_context!());
    let application = match application {
        Ok(application) => application,
        Err(error) => {
            rfd::MessageDialog::new()
                .set_title("MiliSync could not open its local workspace")
                .set_description(error.to_string())
                .set_level(rfd::MessageLevel::Error)
                .show();
            return;
        }
    };
    application.run(move |_app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            stopping.store(true, Ordering::Relaxed);
        }
    });
}
