//! Recent files across the suite.
//!
//! Each app writes only its own list, `<data folder>/WillaSuite/recents/<app id>.json`,
//! so apps never overwrite each other. The hub merges the lists.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::{catalog, read_json, write_json};

const KEEP_PER_APP: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: PathBuf,
    /// Milliseconds since 1970.
    pub opened_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub app_id: String,
    pub path: PathBuf,
    pub opened_at: u64,
}

pub fn folder() -> Option<PathBuf> {
    dirs::data_dir().map(|dir| dir.join("WillaSuite").join("recents"))
}

/// Call this from an app whenever it opens or saves a file.
pub fn record(app_id: &str, file: &Path) -> io::Result<()> {
    let folder = folder().ok_or(io::ErrorKind::NotFound)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    record_in(&folder, app_id, file, now.as_millis() as u64)
}

fn record_in(folder: &Path, app_id: &str, file: &Path, opened_at: u64) -> io::Result<()> {
    let list = folder.join(format!("{app_id}.json"));
    let path = std::path::absolute(file)?;
    let mut entries: Vec<Entry> = read_json(&list);
    entries.retain(|entry| entry.path != path);
    entries.insert(0, Entry { path, opened_at });
    entries.truncate(KEEP_PER_APP);
    write_json(&list, &entries)
}

/// The newest files of all apps, without files that have since been moved or deleted.
pub fn list(folder: &Path, limit: usize) -> Vec<Recent> {
    let mut all: Vec<Recent> = catalog::apps()
        .iter()
        .flat_map(|app| {
            let entries: Vec<Entry> = read_json(&folder.join(format!("{}.json", app.id)));
            entries.into_iter().map(|entry| Recent {
                app_id: app.id.clone(),
                path: entry.path,
                opened_at: entry.opened_at,
            })
        })
        .collect();
    all.sort_by_key(|recent| std::cmp::Reverse(recent.opened_at));
    all.into_iter()
        .filter(|recent| recent.path.is_file())
        .take(limit)
        .collect()
}

/// Empties the list. The files themselves are not touched.
pub fn clear(folder: &Path) -> io::Result<()> {
    for app in catalog::apps() {
        match fs::remove_file(folder.join(format!("{}.json", app.id))) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_apps_newest_first_and_skips_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let lists = dir.path().join("recents");
        let file = |name: &str| {
            let path = dir.path().join(name);
            fs::write(&path, "").unwrap();
            path
        };
        let (a, b, gone) = (file("a.png"), file("b.svg"), file("gone.png"));
        record_in(&lists, "willashop", &a, 1).unwrap();
        record_in(&lists, "willadraw", &b, 2).unwrap();
        record_in(&lists, "willashop", &gone, 3).unwrap();
        record_in(&lists, "willashop", &a, 4).unwrap();
        fs::remove_file(gone).unwrap();

        let paths =
            |limit| -> Vec<PathBuf> { list(&lists, limit).into_iter().map(|r| r.path).collect() };
        assert_eq!(paths(10), [a.clone(), b]);
        assert_eq!(paths(1), std::slice::from_ref(&a));

        clear(&lists).unwrap();
        clear(&lists).unwrap();
        assert!(paths(10).is_empty());
        assert!(a.exists());
    }

    #[test]
    fn a_damaged_list_reads_as_empty() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("willashop.json"), "{oops").unwrap();
        assert!(list(dir.path(), 10).is_empty());
    }
}
