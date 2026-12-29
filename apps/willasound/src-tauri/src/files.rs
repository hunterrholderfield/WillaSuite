//! Reading and writing sessions and sounds.
//!
//! The interface can only touch files that the person chose in a dialog, or that the app
//! was asked to open. Everything else is refused, whatever the interface asks for.

use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use percent_encoding::percent_decode_str;
use serde::Deserialize;
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, State, Window,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const APP_ID: &str = "willasound";

#[derive(Default)]
pub struct Files {
    allowed: Mutex<HashSet<PathBuf>>,
    waiting: Mutex<Vec<PathBuf>>,
}

impl Files {
    fn allow(&self, path: &Path) {
        self.allowed.lock().unwrap().insert(path.to_path_buf());
    }

    fn check(&self, path: &Path) -> Result<(), String> {
        if self.allowed.lock().unwrap().contains(path) {
            Ok(())
        } else {
            Err("WillaSound has not been given access to that file.".into())
        }
    }

    /// Keeps files until the interface asks for them.
    pub fn queue(&self, paths: Vec<PathBuf>) {
        for path in &paths {
            self.allow(path);
        }
        self.waiting.lock().unwrap().extend(paths);
    }
}

/// The files among an app's command line arguments.
pub fn from_args(args: impl Iterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.filter(|arg| !arg.starts_with('-'))
        .map(|arg| cwd.join(arg))
        .filter(|path| path.is_file())
        .collect()
}

#[derive(Deserialize)]
pub struct Filter {
    name: String,
    extensions: Vec<String>,
}

impl Filter {
    fn extensions(&self) -> Vec<&str> {
        self.extensions.iter().map(String::as_str).collect()
    }
}

fn text(path: &Path) -> Result<String, String> {
    path.to_str()
        .map(String::from)
        .ok_or_else(|| "The name of that file has characters WillaSound cannot read.".into())
}

#[tauri::command(async)]
pub fn pick_open(
    app: AppHandle,
    window: Window,
    files: State<Files>,
    filter: Filter,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(&filter.name, &filter.extensions())
        .blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    files.allow(&path);
    text(&path).map(Some)
}

/// Like `pick_open`, for several files at once. Empty when cancelled.
#[tauri::command(async)]
pub fn pick_open_many(
    app: AppHandle,
    window: Window,
    files: State<Files>,
    filter: Filter,
) -> Result<Vec<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(&filter.name, &filter.extensions())
        .blocking_pick_files();
    picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .map(|path| {
            files.allow(&path);
            text(&path)
        })
        .collect()
}

#[tauri::command(async)]
pub fn pick_save(
    app: AppHandle,
    window: Window,
    files: State<Files>,
    name: String,
    filter: Filter,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .add_filter(&filter.name, &filter.extensions())
        .blocking_save_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let path = with_extension(path, &filter.extensions);
    files.allow(&path);
    text(&path).map(Some)
}

/// Linux dialogs do not add the extension when the person leaves it out.
fn with_extension(path: PathBuf, extensions: &[String]) -> PathBuf {
    let Some(first) = extensions.first() else {
        return path;
    };
    let has = path
        .extension()
        .is_some_and(|e| extensions.iter().any(|x| e.eq_ignore_ascii_case(x)));
    if has {
        return path;
    }
    let mut name = path.into_os_string();
    name.push(".");
    name.push(first);
    let full = PathBuf::from(name);
    // The dialog asked about replacing the name without the extension, so do not
    // replace a file it never mentioned.
    if full.exists() {
        let stem = full.with_extension("");
        return (2..)
            .map(|n| PathBuf::from(format!("{} {n}.{first}", stem.display())))
            .find(|p| !p.exists())
            .unwrap_or(full);
    }
    full
}

#[tauri::command(async)]
pub fn read_file(files: State<Files>, path: PathBuf, recent: bool) -> Result<Response, String> {
    files.check(&path)?;
    let bytes = fs::read(&path).map_err(|e| format!("That file could not be opened: {e}"))?;
    if recent {
        remember(&path);
    }
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
pub fn write_file(files: State<Files>, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Nothing to save.".into());
    };
    let path = request
        .headers()
        .get("path")
        .and_then(|value| percent_decode_str(value.to_str().ok()?).decode_utf8().ok())
        .map(|value| PathBuf::from(value.as_ref()))
        .ok_or("The file has no name.")?;
    files.check(&path)?;
    replace(&path, bytes).map_err(|e| format!("The file could not be saved: {e}"))?;
    if path.extension().is_some_and(|e| e == APP_ID) {
        remember(&path);
    }
    Ok(())
}

fn remember(path: &Path) {
    // A missing entry on the hub's list is no reason to report a failed save.
    let _ = suite_core::recents::record(APP_ID, path);
}

/// Writes next to the file first, so that a full disk or a crash leaves the old one intact.
fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    // Follow links, so that the real file is replaced and not the link.
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut draft = path.clone().into_os_string();
    draft.push(format!(".{}.tmp", std::process::id()));
    let draft = PathBuf::from(draft);
    let written = fs::write(&draft, bytes).and_then(|()| {
        if let Ok(old) = fs::metadata(&path) {
            fs::set_permissions(&draft, old.permissions())?;
        }
        fs::rename(&draft, &path)
    });
    if written.is_err() {
        let _ = fs::remove_file(&draft);
    }
    written
}

/// Files the app was asked to open and has not opened yet.
#[tauri::command]
pub fn take_files(files: State<Files>) -> Vec<String> {
    std::mem::take(&mut *files.waiting.lock().unwrap())
        .iter()
        .filter_map(|p| text(p).ok())
        .collect()
}

#[tauri::command(async)]
pub fn confirm_discard(app: AppHandle, window: Window, text: String) -> bool {
    app.dialog()
        .message(text)
        .title("WillaSound")
        .parent(&window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Don't save".into(),
            "Go back".into(),
        ))
        .blocking_show()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_that_were_handed_over_can_be_used() {
        let files = Files::default();
        assert!(files.check(Path::new("/etc/passwd")).is_err());
        files.queue(vec!["/a/b.wav".into()]);
        assert!(files.check(Path::new("/a/b.wav")).is_ok());
        assert!(files.check(Path::new("/a/../a/b.wav")).is_err());
    }

    #[test]
    fn arguments_skip_options_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a b.wav"), "").unwrap();
        let args = ["--flag", "a b.wav", "missing.wav"].map(String::from);
        assert_eq!(
            from_args(args.into_iter(), dir.path()),
            [dir.path().join("a b.wav")]
        );
    }

    #[test]
    fn saving_replaces_the_file_and_leaves_no_draft() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logo.willasound");
        replace(&path, b"one").unwrap();
        replace(&path, b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn adds_a_missing_extension_without_replacing_another_file() {
        let dir = tempfile::tempdir().unwrap();
        let svg = ["svg".to_string()];
        let base = dir.path().join("logo.v2");
        assert_eq!(
            with_extension(base.clone(), &svg),
            dir.path().join("logo.v2.svg")
        );
        fs::write(dir.path().join("logo.v2.svg"), "").unwrap();
        assert_eq!(with_extension(base, &svg), dir.path().join("logo.v2 2.svg"));
        let upper = dir.path().join("x.SVG");
        assert_eq!(with_extension(upper.clone(), &svg), upper);
    }
}
