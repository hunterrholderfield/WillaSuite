// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_fs::FsExt;

const APP_ID: &str = "willacut";

/// Files the app was asked to open and the interface has not picked up yet.
#[derive(Default)]
struct Opened(Mutex<Vec<PathBuf>>);

/// The files among the arguments, as absolute paths. Flags and missing files are left out.
fn files_in(args: impl Iterator<Item = OsString>, cwd: &Path) -> Vec<PathBuf> {
    args.skip(1)
        .map(|arg| cwd.join(arg))
        .filter(|path| path.is_file())
        .collect()
}

/// Lets the interface read and save these files, and queues them.
fn hand_over(app: &AppHandle, files: Vec<PathBuf>) {
    let scope = app.fs_scope();
    let allowed = files
        .into_iter()
        .filter(|file| scope.allow_file(file).is_ok());
    app.state::<Opened>().0.lock().unwrap().extend(allowed);
    let _ = app.emit("files-opened", ());
}

#[tauri::command]
fn take_opened_files(opened: State<Opened>) -> Vec<PathBuf> {
    std::mem::take(&mut *opened.0.lock().unwrap())
}

/// Adds a file to the hub's recent list, if it is one the person chose in this app.
#[tauri::command]
fn record_recent(app: AppHandle, path: PathBuf) -> Result<(), String> {
    if !app.fs_scope().is_allowed(&path) {
        return Err("This file was not opened here.".into());
    }
    suite_core::recents::record(APP_ID, &path).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let files = files_in(args.into_iter().map(OsString::from), Path::new(&cwd));
            hand_over(app, files);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(Opened::default())
        .manage(files::Sinks::default())
        .invoke_handler(tauri::generate_handler![
            take_opened_files,
            record_recent,
            files::media_size,
            files::media_read,
            files::sink_open,
            files::sink_write,
            files::sink_close,
            files::sink_abort,
        ])
        .setup(|app| {
            let cwd = std::env::current_dir().unwrap_or_default();
            hand_over(app.handle(), files_in(std::env::args_os(), &cwd));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("WillaCut could not start")
        .run(|_app, _event| {
            // Files opened from the Finder arrive as an event instead of as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let files = urls.iter().filter_map(|url| url.to_file_path().ok());
                hand_over(_app, files.collect());
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_files_that_exist() {
        let cwd = Path::new(env!("CARGO_MANIFEST_DIR"));
        let args = ["app", "--flag", "Cargo.toml", "gone.willacut", "src"];
        assert_eq!(
            files_in(args.iter().map(OsString::from), cwd),
            [cwd.join("Cargo.toml")]
        );
    }
}
