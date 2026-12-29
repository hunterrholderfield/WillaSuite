// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_fs::FsExt;
use tauri_plugin_opener::OpenerExt;

/// Files handed over on the command line that the interface has not opened yet.
#[derive(Default)]
struct Waiting(Mutex<Vec<PathBuf>>);

/// Picks the files out of command line arguments. The first argument is the app itself.
fn files_in(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .skip(1)
        .map(|arg| cwd.join(arg))
        .filter(|path| path.is_file())
        .collect()
}

/// Queues files and lets the interface read exactly those files.
fn queue(app: &AppHandle, files: Vec<PathBuf>) {
    let scope = app.fs_scope();
    let files: Vec<_> = files
        .into_iter()
        .filter(|file| scope.allow_file(file).is_ok())
        .collect();
    let waiting = app.state::<Waiting>();
    waiting
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .extend(files);
}

#[tauri::command]
fn take_files(waiting: State<Waiting>) -> Vec<PathBuf> {
    std::mem::take(&mut *waiting.0.lock().unwrap_or_else(|e| e.into_inner()))
}

#[tauri::command(async)]
fn record_recent(path: PathBuf) -> Result<(), String> {
    suite_core::recents::record("willashop", &path).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn open_website(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url("https://anomaliz.ing", None::<&str>)
        .map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            queue(app, files_in(args, Path::new(&cwd)));
            let _ = app.emit("files-waiting", ());
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Waiting::default())
        .setup(|app| {
            let cwd = std::env::current_dir().unwrap_or_default();
            queue(app.handle(), files_in(std::env::args(), &cwd));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_files,
            record_recent,
            open_website
        ])
        .run(tauri::generate_context!())
        .expect("WillaShop could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_real_files_and_skips_the_app_itself() {
        let dir = std::env::temp_dir().join(format!("willashop-args-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let photo = dir.join("photo.png");
        std::fs::write(&photo, "").unwrap();
        let args = ["photo.png", "photo.png", "--flag", "missing.png"].map(String::from);
        let found = files_in(args, &dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, [photo]);
    }
}
