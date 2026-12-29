use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: Theme,
    pub minimize_after_launch: bool,
    /// Where the user said an app is, by app id. Used before searching.
    pub locations: BTreeMap<String, PathBuf>,
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    file(app)
        .map(|path| suite_core::read_json(&path))
        .unwrap_or_default()
}

/// Changes the saved settings. One change at a time, so none is lost.
pub fn update(app: &AppHandle, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _guard: MutexGuard<()> = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut settings = load(app);
    change(&mut settings);
    suite_core::write_json(&file(app)?, &settings)
        .map_err(|e| format!("Your settings could not be saved: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_settings_files_still_load() {
        let settings: Settings = serde_json::from_str(r#"{"theme":"dark","unknown":1}"#).unwrap();
        assert_eq!(settings.theme, Theme::Dark);
        assert!(!settings.minimize_after_launch);
    }
}
