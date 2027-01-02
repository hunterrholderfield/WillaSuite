//! What the interface can ask for. It names photos by number. Folders count only after
//! the person picked them in a dialog.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::Deserialize;
use serde_json::{Map, Value};
use suite_core::{catalog, launch, locate::Places, recents};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Emitter, State, Window,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::{
    export::{tidy, Exports, Order},
    library::{Album, Everything, Id, Library, Photo},
    pixels::{is_photo, Cache},
    scan::{self, Task, Work},
    thumbs::Thumbs,
};

type Res<T> = Result<T, String>;

const APP_ID: &str = "willaphoto";
/// Written only by this side, so the interface cannot give itself access to a folder.
const PICKED: &str = "pickedFolders";

#[derive(Default)]
pub struct Access {
    picked: Mutex<HashSet<PathBuf>>,
    /// Files this app exported, which it may hand to other Willa apps.
    made: Mutex<HashSet<PathBuf>>,
    /// Photos the app was asked to open and has not shown yet.
    opened: Mutex<Vec<String>>,
}

/// Adds files and folders that came from outside the window.
pub fn open(app: &AppHandle, paths: Vec<PathBuf>) {
    use tauri::Manager;
    let (folders, files): (Vec<_>, Vec<_>) = paths
        .into_iter()
        .filter(|p| p.is_dir() || (p.is_file() && is_photo(p)))
        .partition(|p| p.is_dir());
    for folder in folders {
        scan::start(app, Task::Folder(folder));
    }
    if files.is_empty() {
        return;
    }
    for file in &files {
        remember(file);
    }
    let names = files.iter().filter_map(|f| f.to_str().map(String::from));
    app.state::<Access>().opened.lock().unwrap().extend(names);
    scan::start(app, Task::Files(files));
    let _ = app.emit("opened", ());
}

fn remember(path: &Path) {
    // A missing entry on the hub's list is no reason to report a problem.
    let _ = recents::record(APP_ID, path);
}

#[tauri::command(async)]
pub fn load(library: State<Library>, thumbs: State<Thumbs>) -> Res<Everything> {
    let mut all = library.everything()?;
    // Cache folders get cleaned. Those small pictures have to be made again.
    for photo in &mut all.photos {
        if photo.thumb != 0 && !thumbs.has_edited(photo.id) {
            photo.thumb = 0;
        }
    }
    all.settings.remove(PICKED);
    Ok(all)
}

/// Paths of photos to show as soon as they are in the library.
#[tauri::command]
pub fn take_opened(access: State<Access>) -> Vec<String> {
    std::mem::take(&mut *access.opened.lock().unwrap())
}

fn ask_folder(app: &AppHandle, window: &Window, title: &str) -> Option<PathBuf> {
    app.dialog()
        .file()
        .set_parent(window)
        .set_title(title)
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
}

/// Returns whether a folder was picked. Its photos arrive as events.
#[tauri::command(async)]
pub fn add_folder(app: AppHandle, window: Window) -> bool {
    let Some(path) = ask_folder(&app, &window, "Choose a folder with photos") else {
        return false;
    };
    scan::start(&app, Task::Folder(path));
    true
}

#[tauri::command]
pub fn refresh(app: AppHandle) {
    scan::start(&app, Task::Refresh);
}

#[tauri::command]
pub fn stop_work(work: State<Work>) {
    work.stop();
}

fn picked_before(library: &Library) -> Vec<PathBuf> {
    library
        .everything()
        .ok()
        .and_then(|mut all| all.settings.remove(PICKED))
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

#[tauri::command(async)]
pub fn pick_folder(
    app: AppHandle,
    window: Window,
    access: State<Access>,
    library: State<Library>,
    title: String,
) -> Res<Option<String>> {
    let Some(path) = ask_folder(&app, &window, &title) else {
        return Ok(None);
    };
    let text = path
        .to_str()
        .ok_or("That folder has a name WillaPhoto cannot read.")?
        .to_string();
    let mut before = picked_before(&library);
    before.retain(|p| *p != path);
    before.push(path.clone());
    let keep = before.len().saturating_sub(20);
    let before = serde_json::to_value(&before[keep..]).unwrap_or_default();
    library.save_setting(PICKED, &before)?;
    access.picked.lock().unwrap().insert(path);
    Ok(Some(text))
}

impl Access {
    fn folder(&self, library: &Library, path: &str) -> Res<PathBuf> {
        let path = PathBuf::from(path);
        let known = self.picked.lock().unwrap().contains(&path);
        if known || picked_before(library).contains(&path) {
            Ok(path)
        } else {
            Err("Please choose that folder again.".into())
        }
    }
}

#[tauri::command(async)]
pub fn count_photos(access: State<Access>, library: State<Library>, folder: String) -> Res<usize> {
    let folder = access.folder(&library, &folder)?;
    Ok(scan::photos_in(&folder).count())
}

#[tauri::command(async)]
pub fn copy_in(
    app: AppHandle,
    access: State<Access>,
    library: State<Library>,
    from: String,
    to: String,
    by_date: bool,
) -> Res<()> {
    let from = access.folder(&library, &from)?;
    let to = access.folder(&library, &to)?;
    if to.starts_with(&from) {
        return Err("Choose a place outside the folder you copy from.".into());
    }
    scan::start(&app, Task::Copy { from, to, by_date });
    Ok(())
}

/// Stops following a folder. The interface removes its photos.
#[tauri::command(async)]
pub fn forget_folder(library: State<Library>, path: String) -> Res<Vec<String>> {
    library.remove_root(&path)?;
    library.roots()
}

/// Asks where a missing folder went.
#[tauri::command(async)]
pub fn find_folder(
    app: AppHandle,
    window: Window,
    library: State<Library>,
    path: String,
) -> Res<Option<usize>> {
    let Some(new) = ask_folder(&app, &window, "Choose where the folder is now") else {
        return Ok(None);
    };
    library.move_folder(Path::new(&path), &new).map(Some)
}

#[derive(Deserialize)]
pub struct Change {
    id: Id,
    patch: Map<String, Value>,
}

#[tauri::command(async)]
pub fn update(library: State<Library>, changes: Vec<Change>) -> Res<()> {
    let changes: Vec<_> = changes.into_iter().map(|c| (c.id, c.patch)).collect();
    library.update(&changes)
}

#[tauri::command(async)]
pub fn duplicate(library: State<Library>, id: Id) -> Res<Photo> {
    library.duplicate(id, scan::now())
}

/// Takes photos out of the library, and with `trash` also moves the files to the
/// system's trash. Returns the photos that are gone.
#[tauri::command(async)]
pub fn remove(
    library: State<Library>,
    thumbs: State<Thumbs>,
    ids: Vec<Id>,
    trash: bool,
) -> Res<Vec<Id>> {
    let photos: Vec<Photo> = ids.iter().filter_map(|id| library.get(*id).ok()).collect();
    let mut gone = Vec::new();
    for photo in &photos {
        // An extra version shares its file with the first one.
        if trash && photo.version == 0 {
            let path = Path::new(&photo.path);
            if path.exists() {
                if let Err(e) = trash::delete(path) {
                    library.remove(&gone)?;
                    thumbs.forget(&gone);
                    return Err(format!(
                        "{} could not be moved to the trash: {e}",
                        photo.path
                    ));
                }
            }
        }
        gone.push(photo.id);
    }
    if !trash {
        let paths: Vec<_> = photos
            .iter()
            .filter(|p| p.version == 0)
            .map(|p| p.path.clone())
            .collect();
        library.ignore(&paths)?;
    }
    library.remove(&gone)?;
    thumbs.forget(&gone);
    Ok(gone)
}

#[tauri::command(async)]
pub fn save_album(library: State<Library>, album: Album) -> Res<Id> {
    library.save_album(&album)
}

#[tauri::command(async)]
pub fn delete_album(library: State<Library>, id: Id) -> Res<()> {
    library.delete_album(id)
}

#[tauri::command(async)]
pub fn save_setting(library: State<Library>, key: String, value: Value) -> Res<()> {
    if key == PICKED {
        return Err("That setting is not for changing.".into());
    }
    library.save_setting(&key, &value)
}

/// The photo itself, as `Picture::pack` describes. An edge of 0 means full size.
#[tauri::command(async)]
pub fn pixels(library: State<Library>, cache: State<Cache>, id: Id, edge: usize) -> Res<Response> {
    let path = library.path(id)?;
    if !path.exists() {
        return Err("The file of this photo is missing. Is its disk plugged in?".into());
    }
    let picture = cache.get(&path)?;
    let small = (edge > 0).then(|| picture.smaller(edge)).flatten();
    let packed = small.as_ref().unwrap_or(&picture).pack();
    Ok(Response::new(packed))
}

fn header<T: std::str::FromStr>(request: &Request<'_>, name: &str) -> Res<T> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .ok_or_else(|| format!("{name} is missing"))
}

fn body<'a>(request: &'a Request<'_>) -> Res<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err("Nothing to save.".into()),
    }
}

#[tauri::command(async)]
pub fn save_thumb(library: State<Library>, thumbs: State<Thumbs>, request: Request<'_>) -> Res<()> {
    let id: Id = header(&request, "photo")?;
    let revision: i64 = header(&request, "revision")?;
    thumbs
        .save(id, body(&request)?)
        .map_err(|e| e.to_string())?;
    library.set_thumb(id, revision)
}

#[tauri::command(async)]
pub fn show_in_folder(app: AppHandle, library: State<Library>, id: Id) -> Res<()> {
    app.opener()
        .reveal_item_in_dir(library.path(id)?)
        .map_err(|e| e.to_string())
}

/// Without a folder, the file goes next to the original.
#[tauri::command(async)]
pub fn export_begin(
    access: State<Access>,
    library: State<Library>,
    exports: State<Exports>,
    id: Id,
    folder: Option<String>,
    subfolder: Option<String>,
    order: Order,
) -> Res<u64> {
    let photo = library.get(id)?;
    let mut target = match folder {
        Some(folder) => access.folder(&library, &folder)?,
        None => Path::new(&photo.path)
            .parent()
            .ok_or("That photo has no folder.")?
            .into(),
    };
    if let Some(sub) = subfolder.filter(|s| !s.trim().is_empty()) {
        target.push(tidy(&sub));
    }
    exports.begin(order, target, photo.meta)
}

#[tauri::command(async)]
pub fn export_piece(exports: State<Exports>, request: Request<'_>) -> Res<()> {
    let n = |name| header::<usize>(&request, name);
    let place = [n("x")?, n("y")?, n("w")?, n("h")?];
    exports.piece(header(&request, "job")?, place, body(&request)?)
}

#[tauri::command(async)]
pub fn export_finish(
    access: State<Access>,
    library: State<Library>,
    exports: State<Exports>,
    job: u64,
) -> Res<String> {
    let path = exports.finish(job)?;
    let text = path.to_string_lossy().into_owned();
    // Exports often land in a folder of the library, where they would show up as new photos.
    library.ignore(std::slice::from_ref(&text))?;
    access.made.lock().unwrap().insert(path);
    Ok(text)
}

#[tauri::command]
pub fn export_cancel(exports: State<Exports>, job: u64) {
    exports.cancel(job);
}

/// Opens an exported file in another Willa app and adds it to the library, so that the
/// result shows up beside the original.
#[tauri::command(async)]
pub fn open_in(app: AppHandle, access: State<Access>, id: String, path: String) -> Res<()> {
    let path = PathBuf::from(path);
    if !access.made.lock().unwrap().contains(&path) {
        return Err("WillaPhoto did not make that file.".into());
    }
    let other = catalog::app(&id).ok_or("There is no such app.")?;
    scan::start(&app, Task::Files(vec![path.clone()]));
    let target = Places::detect().find(other).ok_or_else(|| {
        format!(
            "{} is not installed. You can add it with the WillaSuite installer.",
            other.name
        )
    })?;
    launch::launch(&target, &[path])
        .map(drop)
        .map_err(|e| format!("{} could not start: {e}", other.name))
}

/// Puts a photo on the hub's list of recent files.
#[tauri::command(async)]
pub fn note_recent(library: State<Library>, id: Id) -> Res<()> {
    remember(&library.path(id)?);
    Ok(())
}
