//! The small pictures of the grid, made once and kept in the cache folder.

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use tauri::{http, Manager, UriSchemeContext, UriSchemeResponder, Wry};

use crate::{
    library::{Id, Library},
    pixels,
};

type Task = Box<dyn FnOnce() + Send>;

pub struct Thumbs {
    folder: PathBuf,
    /// The newest request goes first, because that is what people are looking at.
    waiting: Arc<Mutex<Vec<Task>>>,
    pool: rayon::ThreadPool,
}

impl Thumbs {
    pub fn new(folder: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(&folder)?;
        let cores = std::thread::available_parallelism().map_or(4, |n| n.get());
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(cores.saturating_sub(1).clamp(1, 8))
            .build()?;
        Ok(Thumbs {
            folder,
            waiting: Arc::default(),
            pool,
        })
    }

    fn soon(&self, task: Task) {
        self.waiting.lock().unwrap().push(task);
        let waiting = self.waiting.clone();
        self.pool.spawn(move || {
            let task = waiting.lock().unwrap().pop();
            if let Some(task) = task {
                task();
            }
        });
    }

    fn edited(&self, id: Id) -> PathBuf {
        self.folder.join(format!("{id}-edited.jpg"))
    }

    pub fn has_edited(&self, id: Id) -> bool {
        self.edited(id).exists()
    }

    /// Keeps the small picture of an edited photo.
    pub fn save(&self, id: Id, jpeg: &[u8]) -> io::Result<()> {
        write(&self.edited(id), jpeg)
    }

    pub fn forget(&self, ids: &[Id]) {
        for id in ids {
            let _ = fs::remove_file(self.edited(*id));
            let _ = fs::remove_file(self.folder.join(format!("{id}.jpg")));
        }
    }

    fn get(&self, library: &Library, id: Id, edited: bool) -> Result<Vec<u8>, String> {
        if edited {
            if let Ok(found) = fs::read(self.edited(id)) {
                return Ok(found);
            }
        }
        let path = library.path(id)?;
        let kept = self.folder.join(format!("{id}.jpg"));
        if let Some(found) = fresh(&kept, &path) {
            return Ok(found);
        }
        let jpeg = pixels::thumb(&path)?;
        // Without room in the cache folder it still works, only slower.
        let _ = write(&kept, &jpeg);
        Ok(jpeg)
    }
}

/// The kept picture, unless the photo changed after it was made. An unplugged disk does
/// not make it old.
fn fresh(kept: &Path, photo: &Path) -> Option<Vec<u8>> {
    let made = fs::metadata(kept).ok()?.modified().ok()?;
    let changed = fs::metadata(photo).and_then(|m| m.modified());
    if changed.is_ok_and(|c| c > made) {
        return None;
    }
    fs::read(kept).ok()
}

fn write(path: &Path, data: &[u8]) -> io::Result<()> {
    let draft = path.with_extension("part");
    fs::write(&draft, data)?;
    fs::rename(&draft, path)
}

/// Answers `thumb://localhost/<id>/<revision>`. Revision 0 is the untouched photo.
pub fn serve(
    context: UriSchemeContext<'_, Wry>,
    request: http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    let mut parts = request.uri().path().trim_start_matches('/').split('/');
    let id = parts.next().and_then(|p| p.parse::<Id>().ok());
    let edited = parts.next().is_some_and(|p| p != "0");
    let thumbs = app.state::<Thumbs>();
    let app2 = app.clone();
    thumbs.soon(Box::new(move || {
        let found = id.ok_or_else(String::new).and_then(|id| {
            app2.state::<Thumbs>()
                .get(&app2.state::<Library>(), id, edited)
        });
        let reply = match found {
            Ok(jpeg) => http::Response::builder()
                .header("Content-Type", "image/jpeg")
                .header("Cache-Control", "max-age=86400")
                .body(jpeg),
            Err(_) => http::Response::builder().status(404).body(Vec::new()),
        };
        if let Ok(reply) = reply {
            responder.respond(reply);
        }
    }));
}
