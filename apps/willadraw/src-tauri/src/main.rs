// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;

use files::Files;
use tauri::{Emitter, Manager};

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let paths = files::from_args(args.into_iter().skip(1), cwd.as_ref());
            if !paths.is_empty() {
                app.state::<Files>().queue(paths);
                let _ = app.emit("files-waiting", ());
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(Files::default())
        .setup(|app| {
            let cwd = std::env::current_dir().unwrap_or_default();
            // Not every path is valid text, so this avoids `args`, which would panic.
            let args = std::env::args_os()
                .skip(1)
                .filter_map(|a| a.into_string().ok());
            app.state::<Files>().queue(files::from_args(args, &cwd));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            files::pick_open,
            files::pick_save,
            files::read_file,
            files::write_file,
            files::take_files,
            files::confirm_discard,
            list_fonts,
        ])
        .build(tauri::generate_context!())
        .expect("WillaDraw could not start");

    app.run(|_app, _event| {
        // Finder hands over files as an event instead of as arguments.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let paths = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
            _app.state::<Files>().queue(paths);
            let _ = _app.emit("files-waiting", ());
        }
    });
}

/// The names of the installed font families.
#[tauri::command(async)]
fn list_fonts() -> Vec<String> {
    let mut fonts = fontdb::Database::new();
    fonts.load_system_fonts();
    let mut names: Vec<String> = fonts
        .faces()
        .filter_map(|face| face.families.first().map(|(name, _)| name.clone()))
        // Names that start with a dot are private to the system.
        .filter(|name| !name.starts_with('.'))
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    names.dedup();
    names
}
