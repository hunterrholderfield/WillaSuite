//! Finding photos in folders, and copying them off cameras and cards.

use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use rayon::prelude::*;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

use crate::{
    library::{Found, Id, Library},
    meta, pixels,
};

pub fn millis(time: SystemTime) -> i64 {
    time.duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

pub fn now() -> i64 {
    millis(SystemTime::now())
}

/// Shown at the bottom of the window while it lasts.
#[derive(Clone, Serialize)]
struct Progress<'a> {
    id: u64,
    label: &'a str,
    done: usize,
    total: usize,
    finished: bool,
    /// Files that could not be used, by name.
    failed: &'a [String],
    /// How many photos were added.
    added: usize,
}

/// Long work happens one piece at a time, in the order it was asked for.
#[derive(Default)]
pub struct Work {
    turn: Mutex<()>,
    stop: AtomicBool,
    next: AtomicU64,
}

impl Work {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

pub enum Task {
    /// Look at every folder of the library again. Quiet unless something is new.
    Refresh,
    Folder(PathBuf),
    Files(Vec<PathBuf>),
    Copy {
        from: PathBuf,
        to: PathBuf,
        by_date: bool,
    },
}

pub fn start(app: &AppHandle, task: Task) {
    let app = app.clone();
    std::thread::spawn(move || {
        let work = app.state::<Work>();
        let _turn = work.turn.lock().unwrap_or_else(|e| e.into_inner());
        work.stop.store(false, Ordering::Relaxed);
        let job = Job {
            app: &app,
            library: &app.state::<Library>(),
            stop: &work.stop,
            id: work.next.fetch_add(1, Ordering::Relaxed),
        };
        if let Err(text) = job.run(task) {
            let _ = app.emit("trouble", text);
        }
    });
}

struct Job<'a> {
    app: &'a AppHandle,
    library: &'a Library,
    stop: &'a AtomicBool,
    id: u64,
}

impl Job<'_> {
    fn run(&self, task: Task) -> Result<(), String> {
        match task {
            Task::Refresh => {
                for root in self.library.roots()? {
                    self.folder(Path::new(&root), true)?;
                }
                self.loose_files()
            }
            Task::Folder(path) => {
                self.library.stop_ignoring(&path)?;
                self.library.add_root(
                    path.to_str()
                        .ok_or("That folder has a name WillaPhoto cannot read.")?,
                )?;
                let _ = self.app.emit("roots", self.library.roots()?);
                self.folder(&path, false)
            }
            Task::Files(paths) => {
                for path in &paths {
                    self.library.stop_ignoring(path)?;
                }
                let paths: Vec<_> = paths.into_iter().filter(|p| pixels::is_photo(p)).collect();
                self.add(&paths, false)
            }
            Task::Copy { from, to, by_date } => self.copy(&from, &to, by_date),
        }
    }

    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    fn report(
        &self,
        label: &str,
        (done, total): (usize, usize),
        finished: bool,
        failed: &[String],
        added: usize,
    ) {
        let _ = self.app.emit(
            "work",
            Progress {
                id: self.id,
                label,
                done,
                total,
                finished,
                failed,
                added,
            },
        );
    }

    /// Brings the library up to date with a folder.
    fn folder(&self, root: &Path, quiet: bool) -> Result<(), String> {
        let known = self.library.known()?;
        let gone = |under: &HashSet<String>| -> Vec<Id> {
            known
                .iter()
                .filter(|(p, k)| {
                    !k.missing && Path::new(p).starts_with(root) && !under.contains(*p)
                })
                .map(|(_, k)| k.id)
                .collect()
        };
        if !root.is_dir() {
            return self.missing(&gone(&HashSet::new()), true);
        }
        let ignored = self.library.ignored()?;
        let mut seen = HashSet::new();
        let (mut fresh, mut back) = (Vec::new(), Vec::new());
        for path in photos_in(root) {
            if self.stopped() {
                return Ok(());
            }
            let Some(text) = path.to_str().map(String::from) else {
                continue;
            };
            if ignored.contains(&text) {
                continue;
            }
            match (known.get(&text), fs::metadata(&path)) {
                (Some(k), Ok(m))
                    if k.size == m.len() as i64 && k.modified == m.modified().map_or(0, millis) =>
                {
                    if k.missing {
                        back.push(k.id);
                    }
                }
                _ => fresh.push(path),
            }
            seen.insert(text);
        }
        self.missing(&back, false)?;
        self.missing(&gone(&seen), true)?;
        if fresh.is_empty() && quiet {
            return Ok(());
        }
        self.add(&fresh, quiet)
    }

    /// Photos that were added one by one, outside of any folder of the library.
    fn loose_files(&self) -> Result<(), String> {
        let roots = self.library.roots()?;
        let (mut gone, mut back) = (Vec::new(), Vec::new());
        for (path, k) in self.library.known()? {
            let path = Path::new(&path);
            if roots.iter().any(|r| path.starts_with(r)) {
                continue;
            }
            match (path.is_file(), k.missing) {
                (false, false) => gone.push(k.id),
                (true, true) => back.push(k.id),
                _ => {}
            }
        }
        self.missing(&gone, true)?;
        self.missing(&back, false)
    }

    fn missing(&self, ids: &[Id], missing: bool) -> Result<(), String> {
        if ids.is_empty() {
            return Ok(());
        }
        self.library.set_missing(ids, missing)?;
        let _ = self.app.emit("missing", (ids, missing));
        Ok(())
    }

    fn add(&self, paths: &[PathBuf], quiet: bool) -> Result<(), String> {
        let label = "Adding photos";
        let (mut done, mut added) = (0, 0);
        let mut failed = Vec::new();
        if !quiet {
            self.report(label, (0, paths.len()), false, &failed, 0);
        }
        for batch in paths.chunks(48) {
            if self.stopped() {
                break;
            }
            let read: Vec<_> = batch.par_iter().map(|p| (p, look_at(p))).collect();
            let mut found = Vec::new();
            for (path, result) in read {
                match result {
                    Ok(f) => found.push(f),
                    Err(_) => failed.push(name_of(path)),
                }
            }
            let photos = self.library.add(&found, now())?;
            added += found.len();
            done += batch.len();
            let _ = self.app.emit("photos", photos);
            self.report(label, (done, paths.len()), false, &[], added);
        }
        // A folder full of files that cannot be read should not complain at every start.
        let failed = if quiet { Vec::new() } else { failed };
        self.report(label, (done, paths.len()), true, &failed, added);
        Ok(())
    }

    fn copy(&self, from: &Path, to: &Path, by_date: bool) -> Result<(), String> {
        let label = "Copying photos";
        let files: Vec<_> = photos_in(from).collect();
        let (mut copied, mut failed) = (Vec::new(), Vec::new());
        for (i, file) in files.iter().enumerate() {
            if self.stopped() {
                break;
            }
            self.report(label, (i, files.len()), false, &[], copied.len());
            let folder = match by_date {
                true => to.join(day_folder(file)),
                false => to.to_path_buf(),
            };
            match copy_safely(file, &folder) {
                Ok(Some(new)) => copied.push(new),
                Ok(None) => {}
                Err(e) => failed.push(format!("{}: {e}", name_of(file))),
            }
        }
        self.report(
            label,
            (files.len(), files.len()),
            true,
            &failed,
            copied.len(),
        );
        self.library.stop_ignoring(to)?;
        if let Some(to) = to.to_str() {
            let inside = self
                .library
                .roots()?
                .iter()
                .any(|r| Path::new(to).starts_with(r));
            if !inside {
                self.library.add_root(to)?;
                let _ = self.app.emit("roots", self.library.roots()?);
            }
        }
        self.add(&copied, false)
    }
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn look_at(path: &Path) -> Result<Found, String> {
    let m = fs::metadata(path).map_err(|e| e.to_string())?;
    let text = path.to_str().ok_or("unreadable name")?;
    Ok(Found {
        path: text.into(),
        size: m.len() as i64,
        modified: m.modified().map_or(0, millis),
        raw: pixels::is_raw(path),
        meta: meta::read(path)?,
    })
}

/// Every photo in a folder and the folders inside it, skipping hidden ones and the
/// insides of other photo apps' libraries.
pub fn photos_in(root: &Path) -> impl Iterator<Item = PathBuf> {
    let skip = |name: &str| {
        name.starts_with('.')
            || name.starts_with('$')
            || name == "@eaDir"
            || name == "System Volume Information"
            || [".photoslibrary", ".lrdata", ".cocatalog"]
                .iter()
                .any(|end| name.ends_with(end))
    };
    WalkDir::new(root)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(move |e| e.depth() == 0 || !skip(&e.file_name().to_string_lossy()))
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file() && pixels::is_photo(e.path()))
        .map(|e| e.into_path())
}

/// `2026/2026-12-28`, from when the photo was taken.
fn day_folder(path: &Path) -> PathBuf {
    let taken = meta::read(path).ok().and_then(|m| m.taken);
    match taken {
        Some(t) => Path::new(&t[..4]).join(&t[..10]),
        None => "No date".into(),
    }
}

/// Copies a file without ever replacing another. Returns nothing if it is there already.
fn copy_safely(file: &Path, folder: &Path) -> io::Result<Option<PathBuf>> {
    fs::create_dir_all(folder)?;
    let size = fs::metadata(file)?.len();
    let name = file.file_name().unwrap_or_default();
    let mut target = folder.join(name);
    let mut n = 2;
    while target.exists() {
        if fs::metadata(&target)?.len() == size && same(file, &target)? {
            return Ok(None);
        }
        target = numbered(&folder.join(name), n);
        n += 1;
    }
    let mut draft = target.clone().into_os_string();
    draft.push(".part");
    let draft = PathBuf::from(draft);
    let done = fs::copy(file, &draft).and_then(|copied| {
        if copied != size {
            return Err(io::Error::other("the copy is incomplete"));
        }
        let times = fs::metadata(file)?.modified()?;
        let _ = fs::File::options()
            .write(true)
            .open(&draft)
            .and_then(|f| f.set_modified(times));
        fs::rename(&draft, &target)
    });
    if let Err(e) = done {
        let _ = fs::remove_file(&draft);
        return Err(e);
    }
    Ok(Some(target))
}

fn same(a: &Path, b: &Path) -> io::Result<bool> {
    use io::Read;
    let (mut a, mut b) = (fs::File::open(a)?, fs::File::open(b)?);
    let (mut x, mut y) = (vec![0; 1 << 16], vec![0; 1 << 16]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 {
            return Ok(true);
        }
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
    }
}

/// `photo.jpg` to `photo 2.jpg`.
pub fn numbered(path: &Path, n: usize) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let name = match path.extension() {
        Some(ext) => format!("{stem} {n}.{}", ext.to_string_lossy()),
        None => format!("{stem} {n}"),
    };
    path.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_photos_but_not_hidden_or_foreign_ones() {
        let dir = tempfile::tempdir().unwrap();
        for p in [
            "b/2.NEF",
            "a.JPG",
            "notes.txt",
            ".hidden/3.jpg",
            "Old.photoslibrary/4.jpg",
        ] {
            let p = dir.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, "").unwrap();
        }
        let found: Vec<_> = photos_in(dir.path()).map(|p| name_of(&p)).collect();
        assert_eq!(found, ["a.JPG", "2.NEF"]);
    }

    #[test]
    fn copying_never_replaces_and_skips_what_is_there() {
        let dir = tempfile::tempdir().unwrap();
        let (card, disk) = (dir.path().join("card"), dir.path().join("disk"));
        fs::create_dir_all(&card).unwrap();
        fs::write(card.join("1.jpg"), "one").unwrap();
        let first = copy_safely(&card.join("1.jpg"), &disk).unwrap();
        assert_eq!(first, Some(disk.join("1.jpg")));
        assert_eq!(copy_safely(&card.join("1.jpg"), &disk).unwrap(), None);
        // The camera started counting from 1 again.
        fs::write(card.join("1.jpg"), "two").unwrap();
        let second = copy_safely(&card.join("1.jpg"), &disk).unwrap();
        assert_eq!(second, Some(disk.join("1 2.jpg")));
        assert_eq!(fs::read(disk.join("1.jpg")).unwrap(), b"one");
        assert_eq!(fs::read_dir(&disk).unwrap().count(), 2);
    }
}
