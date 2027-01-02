// Stops a console window from opening next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod export;
mod library;
mod meta;
mod pixels;
mod resize;
mod scan;
mod thumbs;

use std::path::PathBuf;

use commands::Access;
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let cwd = PathBuf::from(cwd);
            let paths = args.into_iter().skip(1).map(|a| cwd.join(a)).collect();
            commands::open(app, paths);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("thumb", thumbs::serve)
        .manage(Access::default())
        .manage(scan::Work::default())
        .manage(export::Exports::default())
        .manage(pixels::Cache::default())
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(event) = event {
                match event {
                    DragDropEvent::Enter { .. } => drop(window.emit("dropping", true)),
                    DragDropEvent::Leave => drop(window.emit("dropping", false)),
                    DragDropEvent::Drop { paths, .. } => {
                        let _ = window.emit("dropping", false);
                        commands::open(window.app_handle(), paths.clone());
                    }
                    _ => {}
                }
            }
        })
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let library = library::Library::open(&data.join("library.db"))?;
            app.manage(library);
            app.manage(thumbs::Thumbs::new(
                app.path().app_cache_dir()?.join("thumbs"),
            )?);
            let cwd = std::env::current_dir().unwrap_or_default();
            let paths = std::env::args_os().skip(1).map(|a| cwd.join(a)).collect();
            commands::open(app.handle(), paths);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load,
            commands::take_opened,
            commands::add_folder,
            commands::refresh,
            commands::stop_work,
            commands::pick_folder,
            commands::count_photos,
            commands::copy_in,
            commands::forget_folder,
            commands::find_folder,
            commands::update,
            commands::duplicate,
            commands::remove,
            commands::save_album,
            commands::delete_album,
            commands::save_setting,
            commands::pixels,
            commands::save_thumb,
            commands::show_in_folder,
            commands::export_begin,
            commands::export_piece,
            commands::export_finish,
            commands::export_cancel,
            commands::open_in,
            commands::note_recent,
        ])
        .build(tauri::generate_context!())
        .expect("WillaPhoto could not start");

    app.run(|_app, _event| {
        // Finder hands over files as an event instead of as arguments.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let paths = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
            commands::open(_app, paths);
        }
    });
}
