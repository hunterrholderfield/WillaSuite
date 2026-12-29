// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod settings;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(commands::Running::default())
        .invoke_handler(tauri::generate_handler![
            commands::snapshot,
            commands::launch_app,
            commands::open_files,
            commands::choose_files,
            commands::choose_app_location,
            commands::forget_app_location,
            commands::save_preferences,
            commands::clear_recents,
            commands::open_website,
            commands::open_downloads,
        ])
        .run(tauri::generate_context!())
        .expect("WillaSuite could not start");
}
