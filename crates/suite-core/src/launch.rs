use std::{
    io,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
};

/// Starts an app and passes it files to open as plain arguments.
///
/// The returned child ends when the app does, so the caller can tell whether the app
/// is still running. The app keeps going if the hub closes.
pub fn launch(target: &Path, files: &[PathBuf]) -> io::Result<Child> {
    let mut command = command_for(target, files);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    // Inside an AppImage these point at the hub's own libraries, which would break
    // the app being started.
    if std::env::var_os("APPIMAGE").is_some() {
        for key in [
            "APPDIR",
            "APPIMAGE",
            "ARGV0",
            "GDK_PIXBUF_MODULE_FILE",
            "GIO_EXTRA_MODULES",
            "GSETTINGS_SCHEMA_DIR",
            "GTK_DATA_PREFIX",
            "GTK_EXE_PREFIX",
            "GTK_IM_MODULE_FILE",
            "GTK_PATH",
            "LD_LIBRARY_PATH",
        ] {
            command.env_remove(key);
        }
    }
    command.spawn()
}

fn command_for(target: &Path, files: &[PathBuf]) -> Command {
    if target.extension().is_some_and(|e| e == "app") {
        // `open -W` lasts as long as the app does. An app that is already running is
        // brought forward, but ignores arguments, so files get a fresh instance.
        let mut command = Command::new("open");
        command.arg("-W");
        if !files.is_empty() {
            command.arg("-n");
        }
        command.arg("-a").arg(target);
        if !files.is_empty() {
            command.arg("--args").args(files);
        }
        return command;
    }
    let mut command = Command::new(target);
    command.args(files);
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(command: &Command) -> Vec<String> {
        command
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn mac_bundles_go_through_open() {
        let app = Path::new("/Applications/WillaShop.app");
        assert_eq!(
            args(&command_for(app, &[])),
            ["-W", "-a", "/Applications/WillaShop.app"]
        );
        assert_eq!(
            args(&command_for(app, &["/a b.png".into()])),
            [
                "-W",
                "-n",
                "-a",
                "/Applications/WillaShop.app",
                "--args",
                "/a b.png"
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn passes_files_to_the_app_untouched() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("fake-app");
        std::fs::write(&app, "#!/bin/sh\nprintf '%s' \"$1\" > \"$0.out\"\n").unwrap();
        std::fs::set_permissions(&app, std::fs::Permissions::from_mode(0o755)).unwrap();
        let file = PathBuf::from("/tmp/my photo; $(x).png");
        assert!(launch(&app, std::slice::from_ref(&file))
            .unwrap()
            .wait()
            .unwrap()
            .success());
        let got = std::fs::read_to_string(dir.path().join("fake-app.out")).unwrap();
        assert_eq!(Path::new(&got), file);
    }
}
