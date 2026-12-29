use std::{
    fs,
    path::{Path, PathBuf},
};

use crate::catalog::App;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Windows,
    Mac,
    Linux,
}

impl Os {
    pub fn current() -> Self {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::Mac
        } else {
            Os::Linux
        }
    }
}

/// The places on this computer where Willa apps can be.
#[derive(Debug, Clone)]
pub struct Places {
    pub os: Os,
    /// The folder that holds the hub: its executable, its `.app` or its AppImage.
    /// In a development checkout this is Cargo's shared `target` folder, where
    /// every app's executable ends up.
    pub beside_hub: Vec<PathBuf>,
    /// Folders the platform's installers use.
    pub install_dirs: Vec<PathBuf>,
}

impl Places {
    pub fn detect() -> Self {
        let os = Os::current();
        let env = |key: &str| std::env::var_os(key).map(PathBuf::from);
        let home = dirs::home_dir();

        let mut beside_hub = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            beside_hub.extend(exe.parent().map(Path::to_path_buf));
            // WillaSuite.app/Contents/MacOS/willasuite
            let bundle = exe
                .ancestors()
                .find(|p| p.extension().is_some_and(|e| e == "app"));
            beside_hub.extend(bundle.and_then(Path::parent).map(Path::to_path_buf));
        }
        // An AppImage runs from a temporary mount. $APPIMAGE is the real file.
        beside_hub.extend(env("APPIMAGE").and_then(|p| p.parent().map(Path::to_path_buf)));

        let install_dirs = match os {
            Os::Windows => ["LOCALAPPDATA", "ProgramFiles"]
                .into_iter()
                .filter_map(env)
                .collect(),
            Os::Mac => [
                Some(PathBuf::from("/Applications")),
                home.map(|h| h.join("Applications")),
            ]
            .into_iter()
            .flatten()
            .collect(),
            Os::Linux => {
                let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
                    .map(|p| std::env::split_paths(&p).collect())
                    .unwrap_or_default();
                dirs.push("/usr/bin".into());
                dirs.extend(
                    home.iter()
                        .flat_map(|h| [h.join(".local/bin"), h.join("Applications")]),
                );
                dirs
            }
        };
        Places {
            os,
            beside_hub,
            install_dirs,
        }
    }

    /// Finds an installed app. Copies next to the hub win over installed ones.
    pub fn find(&self, app: &App) -> Option<PathBuf> {
        self.beside_hub
            .iter()
            .chain(&self.install_dirs)
            .find_map(|dir| self.find_in(dir, app))
    }

    fn find_in(&self, dir: &Path, app: &App) -> Option<PathBuf> {
        let exact = match self.os {
            // The installer makes a folder named after the product.
            Os::Windows => {
                let exe = format!("{}.exe", app.id);
                vec![dir.join(&exe), dir.join(&app.name).join(&exe)]
            }
            Os::Mac => vec![dir.join(format!("{}.app", app.name)), dir.join(&app.id)],
            Os::Linux => vec![dir.join(&app.id)],
        };
        if let Some(found) = exact.into_iter().find(|p| is_launchable(p)) {
            return Some(found);
        }
        // AppImages carry a version: WillaShop_0.1.0_amd64.AppImage
        if self.os != Os::Linux {
            return None;
        }
        let mut images: Vec<PathBuf> = fs::read_dir(dir)
            .ok()?
            .flatten()
            .map(|entry| entry.path())
            .filter(|p| p.extension().is_some_and(|e| e == "AppImage"))
            .filter(|p| {
                let stem = p.file_stem().unwrap_or_default().to_string_lossy();
                stem.split(['_', '-']).next() == Some(app.name.as_str())
            })
            .filter(|p| is_launchable(p))
            .collect();
        // Several versions: the one downloaded last.
        images.sort_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok());
        images.pop()
    }
}

/// Whether this path is something the computer can start: an executable file, or on
/// a Mac an `.app` folder.
pub fn is_launchable(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if meta.is_dir() {
        return path.extension().is_some_and(|e| e == "app")
            && path.join("Contents/MacOS").is_dir();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        path.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::catalog;
    use std::os::unix::fs::PermissionsExt;

    fn executable(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "").unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn places(os: Os, beside: &Path, installed: &Path) -> Places {
        Places {
            os,
            beside_hub: vec![beside.into()],
            install_dirs: vec![installed.into()],
        }
    }

    #[test]
    fn prefers_the_copy_beside_the_hub() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let shop = catalog::app("willashop").unwrap();
        let places = places(Os::Linux, a.path(), b.path());
        assert_eq!(places.find(shop), None);
        executable(&b.path().join("willashop"));
        assert_eq!(places.find(shop), Some(b.path().join("willashop")));
        executable(&a.path().join("willashop"));
        assert_eq!(places.find(shop), Some(a.path().join("willashop")));
    }

    #[test]
    fn ignores_files_that_cannot_run() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("willashop"), "").unwrap();
        let places = places(Os::Linux, dir.path(), dir.path());
        assert_eq!(places.find(catalog::app("willashop").unwrap()), None);
    }

    #[test]
    fn finds_versioned_appimages_of_the_right_app() {
        let dir = tempfile::tempdir().unwrap();
        executable(&dir.path().join("WillaDraw_0.1.0_amd64.AppImage"));
        let places = places(Os::Linux, dir.path(), dir.path());
        assert_eq!(places.find(catalog::app("willashop").unwrap()), None);
        assert!(places.find(catalog::app("willadraw").unwrap()).is_some());
    }

    #[test]
    fn finds_mac_bundles() {
        let dir = tempfile::tempdir().unwrap();
        let bundle = dir.path().join("WillaShop.app");
        fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        let places = places(Os::Mac, dir.path(), dir.path());
        assert_eq!(
            places.find(catalog::app("willashop").unwrap()),
            Some(bundle)
        );
    }

    #[test]
    fn finds_windows_installs_in_their_product_folder() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("WillaShop").join("willashop.exe");
        executable(&exe);
        let places = places(Os::Windows, dir.path(), dir.path());
        assert_eq!(places.find(catalog::app("willashop").unwrap()), Some(exe));
    }
}
