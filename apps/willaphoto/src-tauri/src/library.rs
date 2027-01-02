//! The library: one SQLite file with what is known about each photo. The photos
//! themselves stay where they are.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Mutex,
};

use rusqlite::{params, types::Value as Sql, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::meta::Meta;

pub type Id = i64;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
    pub id: Id,
    pub path: String,
    /// More than 0 for an extra version of the same file.
    pub version: i64,
    pub size: i64,
    /// Milliseconds since 1970, like every other time here.
    pub modified: i64,
    pub added: i64,
    pub raw: bool,
    #[serde(flatten)]
    pub meta: Meta,
    /// 1 picked, -1 rejected.
    pub flag: i64,
    pub label: i64,
    pub edits: Option<Value>,
    pub edited: i64,
    /// Which edit the small picture shows, 0 for the original.
    pub thumb: i64,
    pub missing: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Album {
    pub id: Id,
    pub name: String,
    /// A saved search. Without one, people fill the album by hand.
    pub rule: Option<Value>,
    pub photos: Vec<Id>,
}

#[derive(Serialize)]
pub struct Everything {
    pub photos: Vec<Photo>,
    pub albums: Vec<Album>,
    pub roots: Vec<String>,
    pub settings: HashMap<String, Value>,
}

pub struct Library(Mutex<Connection>);

type Res<T> = rusqlite::Result<T>;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL, modified INTEGER NOT NULL, added INTEGER NOT NULL, raw INTEGER NOT NULL,
  width INTEGER NOT NULL, height INTEGER NOT NULL, taken TEXT,
  camera TEXT NOT NULL, lens TEXT NOT NULL,
  iso INTEGER, aperture REAL, shutter REAL, focal REAL, lat REAL, lon REAL,
  creator TEXT NOT NULL, copyright TEXT NOT NULL, title TEXT NOT NULL, caption TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 0, keywords TEXT NOT NULL DEFAULT '[]',
  flag INTEGER NOT NULL DEFAULT 0, label INTEGER NOT NULL DEFAULT 0,
  edits TEXT, edited INTEGER NOT NULL DEFAULT 0, thumb INTEGER NOT NULL DEFAULT 0,
  missing INTEGER NOT NULL DEFAULT 0,
  UNIQUE (path, version)
);
CREATE TABLE IF NOT EXISTS albums (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, rule TEXT, photos TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS ignored (path TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
";

/// What the interface may change, and the column each goes to.
const EDITABLE: &[&str] = &[
    "rating",
    "flag",
    "label",
    "title",
    "caption",
    "creator",
    "copyright",
    "keywords",
    "edits",
    "edited",
    "taken",
];

fn json<T: serde::de::DeserializeOwned>(text: Option<String>) -> Option<T> {
    serde_json::from_str(&text?).ok()
}

fn photo(row: &Row) -> Res<Photo> {
    Ok(Photo {
        id: row.get("id")?,
        path: row.get("path")?,
        version: row.get("version")?,
        size: row.get("size")?,
        modified: row.get("modified")?,
        added: row.get("added")?,
        raw: row.get("raw")?,
        meta: Meta {
            width: row.get("width")?,
            height: row.get("height")?,
            taken: row.get("taken")?,
            camera: row.get("camera")?,
            lens: row.get("lens")?,
            iso: row.get("iso")?,
            aperture: row.get("aperture")?,
            shutter: row.get("shutter")?,
            focal: row.get("focal")?,
            lat: row.get("lat")?,
            lon: row.get("lon")?,
            creator: row.get("creator")?,
            copyright: row.get("copyright")?,
            title: row.get("title")?,
            caption: row.get("caption")?,
            rating: row.get("rating")?,
            keywords: json(row.get("keywords")?).unwrap_or_default(),
        },
        flag: row.get("flag")?,
        label: row.get("label")?,
        edits: json(row.get("edits")?),
        edited: row.get("edited")?,
        thumb: row.get("thumb")?,
        missing: row.get("missing")?,
    })
}

/// A file found on disk, ready to be added.
pub struct Found {
    pub path: String,
    pub size: i64,
    pub modified: i64,
    pub raw: bool,
    pub meta: Meta,
}

/// What the library already knows about a file, to tell whether it changed.
pub struct Known {
    pub id: Id,
    pub size: i64,
    pub modified: i64,
    pub missing: bool,
}

impl Library {
    pub fn open(path: &Path) -> Res<Self> {
        let db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.execute_batch(SCHEMA)?;
        Ok(Library(Mutex::new(db)))
    }

    fn with<T>(&self, work: impl FnOnce(&mut Connection) -> Res<T>) -> Result<T, String> {
        let mut db = self.0.lock().unwrap_or_else(|e| e.into_inner());
        work(&mut db).map_err(|e| format!("The library could not be changed: {e}"))
    }

    pub fn everything(&self) -> Result<Everything, String> {
        self.with(|db| {
            let photos = db
                .prepare("SELECT * FROM photos ORDER BY id")?
                .query_map([], photo)?
                .collect::<Res<_>>()?;
            let albums = db
                .prepare("SELECT id, name, rule, photos FROM albums ORDER BY name COLLATE NOCASE")?
                .query_map([], |r| {
                    Ok(Album {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        rule: json(r.get(2)?),
                        photos: json(r.get(3)?).unwrap_or_default(),
                    })
                })?
                .collect::<Res<_>>()?;
            let settings = db
                .prepare("SELECT key, value FROM settings")?
                .query_map([], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))?
                .collect::<Res<Vec<(String, String)>>>()?
                .into_iter()
                .filter_map(|(k, v)| Some((k, serde_json::from_str(&v).ok()?)))
                .collect();
            Ok(Everything {
                photos,
                albums,
                roots: roots(db)?,
                settings,
            })
        })
    }

    pub fn roots(&self) -> Result<Vec<String>, String> {
        self.with(|db| roots(db))
    }

    pub fn add_root(&self, path: &str) -> Result<(), String> {
        self.with(|db| {
            db.execute("INSERT OR IGNORE INTO roots VALUES (?)", [path])?;
            Ok(())
        })
    }

    /// Stops looking in a folder. Its photos have to be removed separately.
    pub fn remove_root(&self, path: &str) -> Result<(), String> {
        self.with(|db| {
            db.execute("DELETE FROM roots WHERE path = ?", [path])?;
            Ok(())
        })
    }

    pub fn known(&self) -> Result<HashMap<String, Known>, String> {
        self.with(|db| {
            db.prepare("SELECT path, id, size, modified, missing FROM photos WHERE version = 0")?
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        Known {
                            id: r.get(1)?,
                            size: r.get(2)?,
                            modified: r.get(3)?,
                            missing: r.get(4)?,
                        },
                    ))
                })?
                .collect()
        })
    }

    /// Adds files, or refreshes the facts about files that changed on disk. What people
    /// wrote, rated and edited is kept.
    pub fn add(&self, found: &[Found], now: i64) -> Result<Vec<Photo>, String> {
        self.with(|db| {
            let tx = db.transaction()?;
            let mut paths = Vec::new();
            for f in found {
                let m = &f.meta;
                tx.prepare_cached(
                    "INSERT INTO photos (path, size, modified, added, raw, width, height, taken,
                       camera, lens, iso, aperture, shutter, focal, lat, lon,
                       creator, copyright, title, caption, rating, keywords)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22)
                     ON CONFLICT (path, version) DO UPDATE SET
                       size = ?2, modified = ?3, width = ?6, height = ?7, missing = 0",
                )?
                .execute(params![
                    f.path,
                    f.size,
                    f.modified,
                    now,
                    f.raw,
                    m.width,
                    m.height,
                    m.taken,
                    m.camera,
                    m.lens,
                    m.iso,
                    m.aperture,
                    m.shutter,
                    m.focal,
                    m.lat,
                    m.lon,
                    m.creator,
                    m.copyright,
                    m.title,
                    m.caption,
                    m.rating,
                    serde_json::to_string(&m.keywords).unwrap_or_default(),
                ])?;
                paths.push(&f.path);
            }
            let mut out = Vec::new();
            for path in paths {
                out.extend(
                    tx.prepare_cached("SELECT * FROM photos WHERE path = ?")?
                        .query_map([path], photo)?
                        .collect::<Res<Vec<_>>>()?,
                );
            }
            tx.commit()?;
            Ok(out)
        })
    }

    /// Files people took out of the library, which a new look at the folder skips.
    pub fn ignored(&self) -> Result<HashSet<String>, String> {
        self.with(|db| {
            db.prepare("SELECT path FROM ignored")?
                .query_map([], |r| r.get(0))?
                .collect()
        })
    }

    pub fn ignore(&self, paths: &[String]) -> Result<(), String> {
        self.with(|db| {
            let tx = db.transaction()?;
            for path in paths {
                tx.execute("INSERT OR IGNORE INTO ignored VALUES (?)", [path])?;
            }
            tx.commit()
        })
    }

    /// Asking for a folder or file by hand brings back what was taken out before.
    pub fn stop_ignoring(&self, under: &Path) -> Result<(), String> {
        let back: Vec<String> = self
            .ignored()?
            .into_iter()
            .filter(|p| Path::new(p).starts_with(under))
            .collect();
        self.with(|db| {
            for path in &back {
                db.execute("DELETE FROM ignored WHERE path = ?", [path])?;
            }
            Ok(())
        })
    }

    pub fn set_missing(&self, ids: &[Id], missing: bool) -> Result<(), String> {
        self.with(|db| {
            let tx = db.transaction()?;
            for id in ids {
                // Every version of a file goes missing together.
                tx.prepare_cached(
                    "UPDATE photos SET missing = ?1 WHERE path = (SELECT path FROM photos WHERE id = ?2)",
                )?
                .execute(params![missing, id])?;
            }
            tx.commit()
        })
    }

    pub fn update(&self, changes: &[(Id, Map<String, Value>)]) -> Result<(), String> {
        self.with(|db| {
            let tx = db.transaction()?;
            for (id, patch) in changes {
                for (key, value) in patch {
                    let Some(column) = EDITABLE.iter().find(|c| *c == key) else {
                        continue;
                    };
                    let value = match value {
                        Value::Null => Sql::Null,
                        Value::String(s) => Sql::Text(s.clone()),
                        Value::Number(n) => match n.as_i64() {
                            Some(n) => Sql::Integer(n),
                            None => Sql::Real(n.as_f64().unwrap_or_default()),
                        },
                        other => Sql::Text(other.to_string()),
                    };
                    tx.prepare_cached(&format!("UPDATE photos SET {column} = ? WHERE id = ?"))?
                        .execute(params![value, id])?;
                }
            }
            tx.commit()
        })
    }

    pub fn set_thumb(&self, id: Id, revision: i64) -> Result<(), String> {
        self.with(|db| {
            db.execute("UPDATE photos SET thumb = ? WHERE id = ?", [revision, id])?;
            Ok(())
        })
    }

    pub fn get(&self, id: Id) -> Result<Photo, String> {
        self.with(|db| {
            db.prepare_cached("SELECT * FROM photos WHERE id = ?")?
                .query_row([id], photo)
                .optional()
        })?
        .ok_or_else(|| "That photo is no longer in the library.".into())
    }

    pub fn path(&self, id: Id) -> Result<PathBuf, String> {
        self.get(id).map(|p| p.path.into())
    }

    /// Adds another version of a photo that can be edited on its own.
    pub fn duplicate(&self, id: Id, now: i64) -> Result<Photo, String> {
        let new = self.with(|db| {
            db.execute(
                "INSERT INTO photos (path, version, size, modified, added, raw, width, height, taken,
                   camera, lens, iso, aperture, shutter, focal, lat, lon, creator, copyright,
                   title, caption, rating, keywords, flag, label, edits, edited, missing)
                 SELECT path, (SELECT MAX(version) + 1 FROM photos p WHERE p.path = photos.path),
                   size, modified, ?1, raw, width, height, taken,
                   camera, lens, iso, aperture, shutter, focal, lat, lon, creator, copyright,
                   title, caption, rating, keywords, flag, label, edits, edited, missing
                 FROM photos WHERE id = ?2",
                [now, id],
            )?;
            Ok(db.last_insert_rowid())
        })?;
        self.get(new)
    }

    /// Takes photos out of the library and out of every album.
    pub fn remove(&self, ids: &[Id]) -> Result<(), String> {
        self.with(|db| {
            let tx = db.transaction()?;
            for id in ids {
                tx.prepare_cached("DELETE FROM photos WHERE id = ?")?
                    .execute([id])?;
            }
            let albums: Vec<(Id, String)> = tx
                .prepare("SELECT id, photos FROM albums")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Res<_>>()?;
            for (album, photos) in albums {
                let all: Vec<Id> = json(Some(photos)).unwrap_or_default();
                let left: Vec<Id> = all.iter().filter(|p| !ids.contains(p)).copied().collect();
                if left.len() != all.len() {
                    tx.execute(
                        "UPDATE albums SET photos = ? WHERE id = ?",
                        params![serde_json::to_string(&left).unwrap_or_default(), album],
                    )?;
                }
            }
            tx.commit()
        })
    }

    /// Saves an album. An id of 0 makes a new one. Returns its id.
    pub fn save_album(&self, album: &Album) -> Result<Id, String> {
        let rule = album.rule.as_ref().map(Value::to_string);
        let photos = serde_json::to_string(&album.photos).unwrap_or_default();
        self.with(|db| {
            if album.id == 0 {
                db.execute(
                    "INSERT INTO albums (name, rule, photos) VALUES (?, ?, ?)",
                    params![album.name, rule, photos],
                )?;
                return Ok(db.last_insert_rowid());
            }
            db.execute(
                "INSERT INTO albums (id, name, rule, photos) VALUES (?4, ?1, ?2, ?3)
                 ON CONFLICT (id) DO UPDATE SET name = ?1, rule = ?2, photos = ?3",
                params![album.name, rule, photos, album.id],
            )?;
            Ok(album.id)
        })
    }

    pub fn delete_album(&self, id: Id) -> Result<(), String> {
        self.with(|db| {
            db.execute("DELETE FROM albums WHERE id = ?", [id])?;
            Ok(())
        })
    }

    pub fn save_setting(&self, key: &str, value: &Value) -> Result<(), String> {
        self.with(|db| {
            db.execute(
                "INSERT INTO settings VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
                params![key, value.to_string()],
            )?;
            Ok(())
        })
    }

    /// Points the library to a folder that was moved or renamed. Returns how many photos
    /// were found at the new place.
    pub fn move_folder(&self, from: &Path, to: &Path) -> Result<usize, String> {
        self.with(|db| {
            let tx = db.transaction()?;
            let all: Vec<(Id, String)> = tx
                .prepare("SELECT id, path FROM photos")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Res<_>>()?;
            let mut moved = 0;
            for (id, path) in all {
                let Ok(rest) = Path::new(&path).strip_prefix(from) else {
                    continue;
                };
                let new = to.join(rest);
                if let (true, Some(new)) = (new.is_file(), new.to_str()) {
                    // A photo that was added again at its new place keeps both entries.
                    moved += tx.execute(
                        "UPDATE OR IGNORE photos SET path = ?, missing = 0 WHERE id = ?",
                        params![new, id],
                    )?;
                }
            }
            if let (true, Some(from), Some(to)) = (moved > 0, from.to_str(), to.to_str()) {
                tx.execute(
                    "UPDATE OR REPLACE roots SET path = ? WHERE path = ?",
                    [to, from],
                )?;
            }
            tx.commit()?;
            Ok(moved)
        })
    }
}

fn roots(db: &Connection) -> Res<Vec<String>> {
    db.prepare("SELECT path FROM roots ORDER BY path COLLATE NOCASE")?
        .query_map([], |r| r.get(0))?
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn library() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let library = Library::open(&dir.path().join("library.db")).unwrap();
        (dir, library)
    }

    fn found(path: &str) -> Found {
        Found {
            path: path.into(),
            size: 10,
            modified: 5,
            raw: false,
            meta: Meta {
                width: 3,
                height: 2,
                keywords: vec!["a".into()],
                ..Meta::default()
            },
        }
    }

    fn patch(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn adding_again_keeps_ratings_and_edits() {
        let (_dir, lib) = library();
        let id = lib.add(&[found("/p/a.jpg")], 1).unwrap()[0].id;
        let change = patch(
            json!({"rating": 4, "keywords": ["x", "y"], "edits": {"ev": 1.5}, "path": "/etc/passwd"}),
        );
        lib.update(&[(id, change)]).unwrap();
        let mut newer = found("/p/a.jpg");
        newer.modified = 9;
        let back = &lib.add(&[newer], 2).unwrap()[0];
        assert_eq!(
            (back.id, back.meta.rating, back.modified, back.added),
            (id, 4, 9, 1)
        );
        assert_eq!(back.meta.keywords, ["x", "y"]);
        assert_eq!(back.edits, Some(json!({"ev": 1.5})));
        assert_eq!(back.path, "/p/a.jpg", "the interface cannot change paths");
    }

    #[test]
    fn versions_and_albums_follow_removal() {
        let (_dir, lib) = library();
        let a = lib.add(&[found("/p/a.jpg")], 1).unwrap()[0].id;
        let b = lib.duplicate(a, 2).unwrap();
        assert_eq!((b.version, b.path.as_str()), (1, "/p/a.jpg"));
        let album = Album {
            id: 0,
            name: "Best".into(),
            rule: None,
            photos: vec![a, b.id],
        };
        lib.save_album(&album).unwrap();
        lib.remove(&[a]).unwrap();
        let all = lib.everything().unwrap();
        assert_eq!(all.photos.len(), 1);
        assert_eq!(all.albums[0].photos, [b.id]);
    }

    #[test]
    fn finds_photos_of_a_moved_folder() {
        let (dir, lib) = library();
        let (old, new) = (dir.path().join("old"), dir.path().join("new"));
        std::fs::create_dir_all(new.join("trip")).unwrap();
        std::fs::write(new.join("trip/a.jpg"), "").unwrap();
        let path = |p: PathBuf| p.to_str().unwrap().to_string();
        lib.add(
            &[
                found(&path(old.join("trip/a.jpg"))),
                found(&path(old.join("b.jpg"))),
            ],
            1,
        )
        .unwrap();
        lib.add_root(&path(old.clone())).unwrap();
        assert_eq!(lib.move_folder(&old, &new).unwrap(), 1);
        let all = lib.everything().unwrap();
        assert_eq!(all.photos[0].path, path(new.join("trip/a.jpg")));
        assert_eq!(all.roots, [path(new)]);
    }
}
