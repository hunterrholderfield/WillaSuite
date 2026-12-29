use std::{path::Path, sync::OnceLock};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Building,
    Planned,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct App {
    /// Also the name of the app's executable.
    pub id: String,
    pub name: String,
    pub stage: Stage,
    /// File extensions, lower case and without the dot.
    pub opens: Vec<String>,
}

/// The same list the interface reads from `@willasuite/catalog`.
pub fn apps() -> &'static [App] {
    static APPS: OnceLock<Vec<App>> = OnceLock::new();
    APPS.get_or_init(|| {
        serde_json::from_str(include_str!("../../../packages/catalog/apps.json"))
            .expect("packages/catalog/apps.json does not match the App type")
    })
}

pub fn app(id: &str) -> Option<&'static App> {
    apps().iter().find(|app| app.id == id)
}

/// The app that opens this kind of file.
pub fn app_for_file(path: &Path) -> Option<&'static App> {
    let extension = path.extension()?.to_str()?.to_lowercase();
    apps().iter().find(|app| app.opens.contains(&extension))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn ids_and_extensions_are_unique() {
        let ids: HashSet<_> = apps().iter().map(|a| &a.id).collect();
        assert_eq!(ids.len(), apps().len());
        let all: Vec<_> = apps().iter().flat_map(|a| &a.opens).collect();
        assert_eq!(all.iter().collect::<HashSet<_>>().len(), all.len());
    }

    #[test]
    fn matches_files_to_apps_whatever_the_case() {
        let id = |p: &str| app_for_file(Path::new(p)).map(|a| a.id.as_str());
        assert_eq!(id("/a/Photo.JPG"), Some("willashop"));
        assert_eq!(id("logo.svg"), Some("willadraw"));
        assert_eq!(id("notes.txt"), None);
        assert_eq!(id("no-extension"), None);
    }
}
