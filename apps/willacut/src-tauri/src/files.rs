//! Reading media in pieces and writing exports in pieces, because videos can be larger than memory.

use std::{
    collections::HashMap,
    ffi::OsString,
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
};

use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, State,
};
use tauri_plugin_fs::FsExt;

/// The interface may read files of these types anywhere, because a project names its media by
/// path. Any other file has to be picked, dropped or opened by the person first.
const MEDIA: &[&str] = &[
    "mp4", "m4v", "mov", "webm", "mkv", "ts", "mts", "m2ts", "3gp", "3g2", "mp3", "wav", "ogg", "oga",
    "opus", "m4a", "flac", "aac", "png", "jpg", "jpeg", "webp", "gif", "avif", "bmp",
];
const MAX_READ: u64 = 64 << 20;

fn is_media(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    path.is_absolute() && MEDIA.contains(&ext.to_ascii_lowercase().as_str())
}

fn may_read(app: &AppHandle, path: &Path) -> Result<(), String> {
    if is_media(path) || app.fs_scope().is_allowed(path) {
        Ok(())
    } else {
        Err("This file was not opened here.".into())
    }
}

fn read_piece(path: &Path, start: u64, length: u64) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.take(length.min(MAX_READ)).read_to_end(&mut bytes)?;
    Ok(bytes)
}

#[tauri::command(async)]
pub fn media_size(app: AppHandle, path: PathBuf) -> Result<u64, String> {
    may_read(&app, &path)?;
    let info = fs::metadata(&path).map_err(|e| e.to_string())?;
    if info.is_file() {
        Ok(info.len())
    } else {
        Err("This is not a file.".into())
    }
}

#[tauri::command(async)]
pub fn media_read(
    app: AppHandle,
    path: PathBuf,
    start: u64,
    length: u64,
) -> Result<Response, String> {
    may_read(&app, &path)?;
    read_piece(&path, start, length)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

/// A file being written. It goes to a temporary file beside the target, so that a failed or
/// cancelled export never damages a file that was already there.
struct Sink {
    file: File,
    temporary: PathBuf,
    target: PathBuf,
}

impl Sink {
    fn open(target: PathBuf) -> std::io::Result<Self> {
        let mut name = OsString::from(".");
        name.push(target.file_name().unwrap_or_default());
        name.push(format!(".{}.part", std::process::id()));
        let temporary = target.with_file_name(name);
        Ok(Self {
            file: File::create(&temporary)?,
            temporary,
            target,
        })
    }

    fn write(&mut self, position: u64, bytes: &[u8]) -> std::io::Result<()> {
        self.file.seek(SeekFrom::Start(position))?;
        self.file.write_all(bytes)
    }

    fn close(self) -> std::io::Result<()> {
        self.file.sync_all()?;
        drop(self.file);
        fs::rename(&self.temporary, &self.target).inspect_err(|_| {
            let _ = fs::remove_file(&self.temporary);
        })
    }

    fn abort(self) -> std::io::Result<()> {
        drop(self.file);
        fs::remove_file(&self.temporary)
    }
}

#[derive(Default)]
pub struct Sinks {
    next: AtomicU32,
    open: Mutex<HashMap<u32, Sink>>,
}

const GONE: &str = "This file is no longer being written.";

#[tauri::command(async)]
pub fn sink_open(app: AppHandle, sinks: State<Sinks>, path: PathBuf) -> Result<u32, String> {
    if !app.fs_scope().is_allowed(&path) {
        return Err("Choose where to save this file first.".into());
    }
    let sink = Sink::open(path).map_err(|e| e.to_string())?;
    let id = sinks.next.fetch_add(1, Ordering::Relaxed);
    sinks.open.lock().unwrap().insert(id, sink);
    Ok(id)
}

#[tauri::command(async)]
pub fn sink_write(sinks: State<Sinks>, request: Request) -> Result<(), String> {
    let header = |name: &str| -> Option<u64> {
        let value = request.headers().get(name)?;
        value.to_str().ok()?.parse().ok()
    };
    let (Some(id), Some(position)) = (header("x-sink"), header("x-position")) else {
        return Err("The position to write to is missing.".into());
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected bytes.".into());
    };
    let mut open = sinks.open.lock().unwrap();
    let sink = open.get_mut(&(id as u32)).ok_or(GONE)?;
    sink.write(position, bytes).map_err(|e| e.to_string())
}

fn take(sinks: &Sinks, id: u32) -> Result<Sink, String> {
    let sink = sinks.open.lock().unwrap().remove(&id);
    sink.ok_or_else(|| GONE.into())
}

#[tauri::command(async)]
pub fn sink_close(sinks: State<Sinks>, id: u32) -> Result<(), String> {
    take(&sinks, id)?.close().map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn sink_abort(sinks: State<Sinks>, id: u32) -> Result<(), String> {
    take(&sinks, id)?.abort().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("willacut-{name}-{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn only_absolute_media_paths_are_open_to_projects() {
        let root = std::env::temp_dir();
        assert!(is_media(&root.join("Shot 1.MOV")));
        assert!(!is_media(&root.join("id_rsa")));
        assert!(!is_media(&root.join("notes.txt")));
        assert!(!is_media(Path::new("shot.mov")));
    }

    #[test]
    fn reads_stop_at_the_end_of_the_file() {
        let path = folder("read").join("a.mp4");
        fs::write(&path, b"0123456789").unwrap();
        assert_eq!(read_piece(&path, 2, 3).unwrap(), b"234");
        assert_eq!(read_piece(&path, 8, 100).unwrap(), b"89");
        assert_eq!(read_piece(&path, 50, 1).unwrap(), b"");
    }

    #[test]
    fn a_finished_sink_replaces_the_file_and_an_aborted_one_does_not() {
        let dir = folder("sink");
        let target = dir.join("out.mp4");
        fs::write(&target, b"old").unwrap();

        let mut sink = Sink::open(target.clone()).unwrap();
        sink.write(0, b"half").unwrap();
        sink.abort().unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"old");

        let mut sink = Sink::open(target.clone()).unwrap();
        sink.write(4, b"body").unwrap();
        sink.write(0, b"head").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"old");
        sink.close().unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"headbody");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }
}
