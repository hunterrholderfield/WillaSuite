// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod record;

use files::Files;
use record::Recorder;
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
        .manage(Recorder::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                window.state::<Recorder>().stop();
            }
        })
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
            files::pick_open_many,
            files::pick_save,
            files::read_file,
            files::write_file,
            files::take_files,
            files::confirm_discard,
            record::list_inputs,
            record::start_recording,
            record::stop_recording,
        ])
        .build(tauri::generate_context!())
        .expect("WillaSound could not start");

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
