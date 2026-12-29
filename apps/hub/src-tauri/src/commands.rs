use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use suite_core::{
    catalog::{self, App},
    launch, locate, recents,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::settings::{self, Settings, Theme};

const RECENT_LIMIT: usize = 12;

/// How many copies of each app the hub started that are still open.
#[derive(Default)]
pub struct Running(Mutex<HashMap<String, usize>>);

impl Running {
    fn change(&self, id: &str, by: isize) {
        let mut counts = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let count = counts.entry(id.to_owned()).or_default();
        *count = count.saturating_add_signed(by);
    }

    fn has(&self, id: &str) -> bool {
        let counts = self.0.lock().unwrap_or_else(|e| e.into_inner());
        counts.get(id).is_some_and(|n| *n > 0)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    id: String,
    /// Where the app is, or null when it is not on this computer.
    path: Option<PathBuf>,
    running: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    apps: Vec<AppStatus>,
    recents: Vec<recents::Recent>,
    settings: Settings,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Exited {
    id: String,
    /// The app closed with an error right after it started.
    failed: bool,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    /// Ids of the apps that got files.
    launched: Vec<String>,
    /// Names of the files that could not be opened, each with the reason.
    skipped: Vec<Skipped>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Skipped {
    name: String,
    reason: String,
}

fn find(app: &App, settings: &Settings, places: &locate::Places) -> Option<PathBuf> {
    settings
        .locations
        .get(&app.id)
        .filter(|path| locate::is_launchable(path))
        .cloned()
        .or_else(|| places.find(app))
}

fn known(id: &str) -> Result<&'static App, String> {
    catalog::app(id).ok_or_else(|| format!("There is no Willa app called {id}."))
}

#[tauri::command(async)]
pub fn snapshot(app: AppHandle, running: State<Running>) -> Snapshot {
    let settings = settings::load(&app);
    let places = locate::Places::detect();
    Snapshot {
        apps: catalog::apps()
            .iter()
            .map(|a| AppStatus {
                id: a.id.clone(),
                path: find(a, &settings, &places),
                running: running.has(&a.id),
            })
            .collect(),
        recents: recents::folder()
            .map(|folder| recents::list(&folder, RECENT_LIMIT))
            .unwrap_or_default(),
        settings,
    }
}

fn start(handle: &AppHandle, app: &'static App, files: &[PathBuf]) -> Result<(), String> {
    let settings = settings::load(handle);
    let target = find(app, &settings, &locate::Places::detect())
        .ok_or_else(|| format!("{} is not installed on this computer.", app.name))?;
    let mut child =
        launch::launch(&target, files).map_err(|e| format!("{} did not start: {e}", app.name))?;

    handle.state::<Running>().change(&app.id, 1);
    let watcher = handle.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let failed = !child.wait().is_ok_and(|status| status.success())
            && started.elapsed() < Duration::from_secs(10);
        watcher.state::<Running>().change(&app.id, -1);
        let id = app.id.clone();
        let _ = watcher.emit("app-exited", Exited { id, failed });
    });

    if settings.minimize_after_launch {
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.minimize();
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn launch_app(app: AppHandle, id: String, files: Vec<PathBuf>) -> Result<(), String> {
    let target = known(&id)?;
    if let Some(gone) = files.iter().find(|f| !(f.is_absolute() && f.is_file())) {
        return Err(format!("{} is no longer there.", file_name(gone)));
    }
    start(&app, target, &files)
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned()
}

/// Groups files by the app that opens them.
fn sort_files(paths: Vec<PathBuf>) -> (BTreeMap<&'static str, Vec<PathBuf>>, Vec<Skipped>) {
    let mut groups: BTreeMap<&str, Vec<PathBuf>> = BTreeMap::new();
    let mut skipped = Vec::new();
    for path in paths {
        let mut skip = |reason: &str| {
            skipped.push(Skipped {
                name: file_name(&path),
                reason: reason.into(),
            })
        };
        if !path.is_absolute() || !path.is_file() {
            skip("it is not a file");
        } else if let Some(app) = catalog::app_for_file(&path) {
            groups.entry(&app.id).or_default().push(path);
        } else {
            skip("no Willa app opens this kind of file yet");
        }
    }
    (groups, skipped)
}

#[tauri::command(async)]
pub fn open_files(app: AppHandle, paths: Vec<PathBuf>) -> Opened {
    let (groups, skipped) = sort_files(paths);
    let mut opened = Opened {
        skipped,
        ..Default::default()
    };
    for (id, files) in groups {
        let result = known(id).and_then(|target| start(&app, target, &files));
        match result {
            Ok(()) => opened.launched.push(id.into()),
            Err(reason) => opened.skipped.extend(files.iter().map(|file| Skipped {
                name: file_name(file),
                reason: reason.trim_end_matches('.').into(),
            })),
        }
    }
    opened
}

#[tauri::command(async)]
pub fn choose_files(app: AppHandle) -> Option<Opened> {
    let extensions: Vec<&str> = catalog::apps()
        .iter()
        .flat_map(|a| a.opens.iter().map(String::as_str))
        .collect();
    let picked = app
        .dialog()
        .file()
        .set_title("Open files")
        .add_filter("Files Willa apps open", &extensions)
        .blocking_pick_files()?;
    let paths = picked
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .collect();
    Some(open_files(app, paths))
}

/// Asks the user where an app is. Returns false when they cancel.
#[tauri::command(async)]
pub fn choose_app_location(app: AppHandle, id: String) -> Result<bool, String> {
    let target = known(&id)?;
    let dialog = app
        .dialog()
        .file()
        .set_title(format!("Find {}", target.name));
    let dialog = if cfg!(windows) {
        dialog.add_filter("Apps", &["exe"])
    } else if cfg!(target_os = "macos") {
        dialog
            .add_filter("Apps", &["app"])
            .set_directory("/Applications")
    } else {
        dialog
    };
    let Some(path) = dialog.blocking_pick_file() else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    if !locate::is_launchable(&path) {
        return Err(format!("{} is not an app.", file_name(&path)));
    }
    settings::update(&app, |s| {
        s.locations.insert(id, path);
    })?;
    Ok(true)
}

#[tauri::command(async)]
pub fn forget_app_location(app: AppHandle, id: String) -> Result<(), String> {
    settings::update(&app, |s| {
        s.locations.remove(&id);
    })
}

#[tauri::command(async)]
pub fn save_preferences(
    app: AppHandle,
    theme: Theme,
    minimize_after_launch: bool,
) -> Result<(), String> {
    settings::update(&app, |s| {
        s.theme = theme;
        s.minimize_after_launch = minimize_after_launch;
    })
}

#[tauri::command(async)]
pub fn clear_recents() -> Result<(), String> {
    match recents::folder() {
        Some(folder) => recents::clear(&folder)
            .map_err(|e| format!("The recent files list could not be cleared: {e}")),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn open_website(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url("https://anomaliz.ing", None::<&str>)
        .map_err(|e| e.to_string())
}

/// Opens the page with the newest installers.
#[tauri::command(async)]
pub fn open_downloads(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url(
            concat!(env!("CARGO_PKG_REPOSITORY"), "/releases/latest"),
            None::<&str>,
        )
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_files_by_app_and_explains_the_rest() {
        let dir = std::env::temp_dir().join(format!("willasuite-sort-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = |name: &str| {
            let path = dir.join(name);
            std::fs::write(&path, "").unwrap();
            path
        };
        let (a, b, svg, txt) = (file("a.png"), file("b.JPG"), file("c.svg"), file("d.txt"));
        let (groups, skipped) =
            sort_files(vec![a.clone(), svg.clone(), b.clone(), txt, dir.clone()]);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(groups["willashop"], [a, b]);
        assert_eq!(groups["willadraw"], [svg]);
        let names: Vec<_> = skipped.iter().map(|s| s.name.clone()).collect();
        assert_eq!(names, ["d.txt".to_owned(), file_name(&dir)]);
    }

    #[test]
    fn counts_running_copies() {
        let running = Running::default();
        assert!(!running.has("willashop"));
        running.change("willashop", 1);
        running.change("willashop", 1);
        running.change("willashop", -1);
        assert!(running.has("willashop"));
        running.change("willashop", -1);
        running.change("willashop", -1);
        assert!(!running.has("willashop"));
    }
}
