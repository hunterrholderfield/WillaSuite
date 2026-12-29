//! The fonts installed on this computer.
//!
//! The PDF export puts text in from the font files themselves. The interface asks for a font the
//! way CSS does and gets a number for it, so it never names a file.

use std::{fs, process::Command, sync::OnceLock};

use fontdb::{Database, FaceInfo, Family, Query, Source, Style, Weight};
use serde::Serialize;
use tauri::{ipc::Response, State};

#[derive(Default)]
pub struct Fonts(OnceLock<Database>);

#[derive(Serialize)]
pub struct Found {
    id: usize,
    /// Picks one font out of a collection file.
    postscript: String,
    weight: u16,
    italic: bool,
}

impl Fonts {
    fn all(&self) -> &Database {
        self.0.get_or_init(|| {
            let mut fonts = Database::new();
            fonts.load_system_fonts();
            // Last, because on Linux loading sets these too, and often not to what is shown.
            set_generic(&mut fonts);
            fonts
        })
    }
}

/// What the webviews show for the generic families when nobody changed their settings.
fn set_generic(fonts: &mut Database) {
    let [sans, serif, mono] = if cfg!(target_os = "macos") {
        ["Helvetica", "Times", "Courier"].map(String::from)
    } else if cfg!(windows) {
        ["Arial", "Times New Roman", "Consolas"].map(String::from)
    } else {
        [
            ("sans-serif", "DejaVu Sans"),
            ("serif", "DejaVu Serif"),
            ("monospace", "DejaVu Sans Mono"),
        ]
        .map(|(name, usual)| matched(name).unwrap_or_else(|| usual.into()))
    };
    fonts.set_sans_serif_family(sans);
    fonts.set_serif_family(serif);
    fonts.set_monospace_family(mono);
}

/// The family that fontconfig, which WebKit asks on Linux, picks for a generic name.
fn matched(name: &str) -> Option<String> {
    let out = Command::new("fc-match")
        .args(["-f", "%{family[0]}", name])
        .output()
        .ok()?;
    let family = String::from_utf8(out.stdout).ok()?;
    (out.status.success() && !family.is_empty()).then_some(family)
}

fn families(fonts: &Database) -> Vec<String> {
    let mut names: Vec<String> = fonts
        .faces()
        .filter_map(|face| face.families.first().map(|(name, _)| name.clone()))
        // Names that start with a dot are private to the system.
        .filter(|name| !name.starts_with('.'))
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    names.dedup();
    names
}

/// The face CSS picks for a family, or nothing when the family is not installed.
fn find(fonts: &Database, family: &str, weight: u16, italic: bool) -> Option<Found> {
    let wanted = match family {
        "sans-serif" => fonts.family_name(&Family::SansSerif),
        "serif" => fonts.family_name(&Family::Serif),
        "monospace" => fonts.family_name(&Family::Monospace),
        name => name,
    }
    .to_lowercase();
    // CSS ignores the case of family names, and fontdb does not.
    let name = fonts
        .faces()
        .flat_map(|face| &face.families)
        .map(|(name, _)| name)
        .find(|name| name.to_lowercase() == wanted)?;
    let picked = fonts.query(&Query {
        families: &[Family::Name(name)],
        weight: Weight(weight),
        style: if italic { Style::Italic } else { Style::Normal },
        ..Query::default()
    })?;
    let (id, face) = fonts
        .faces()
        .enumerate()
        .find(|(_, face)| face.id == picked)?;
    Some(Found {
        id,
        postscript: face.post_script_name.clone(),
        weight: face.weight.0,
        italic: face.style != Style::Normal,
    })
}

fn read(face: &FaceInfo) -> Result<Vec<u8>, String> {
    match &face.source {
        Source::File(path) | Source::SharedFile(path, _) => {
            fs::read(path).map_err(|e| format!("That font could not be read: {e}"))
        }
        Source::Binary(data) => Ok(data.as_ref().as_ref().to_vec()),
    }
}

/// The names of the installed font families.
#[tauri::command(async)]
pub fn list_fonts(fonts: State<Fonts>) -> Vec<String> {
    families(fonts.all())
}

#[tauri::command(async)]
pub fn find_font(fonts: State<Fonts>, family: String, weight: u16, italic: bool) -> Option<Found> {
    find(fonts.all(), &family, weight, italic)
}

/// The bytes of a font that `find_font` gave a number for.
#[tauri::command(async)]
pub fn read_font(fonts: State<Fonts>, id: usize) -> Result<Response, String> {
    let face = fonts
        .all()
        .faces()
        .nth(id)
        .ok_or("There is no such font.")?;
    read(face).map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The fonts of WillaPages, so that the tests do not depend on the computer.
    fn sample() -> Database {
        let mut fonts = Database::new();
        fonts.load_fonts_dir(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../willapages/public/fonts"
        ));
        fonts
    }

    #[test]
    fn finds_the_face_css_would_pick() {
        let fonts = sample();
        let name = |family, weight, italic| {
            find(&fonts, family, weight, italic).map(|found| found.postscript)
        };
        assert_eq!(name("Jost", 400, false).unwrap(), "Jost-Regular");
        assert_eq!(name("jost", 700, true).unwrap(), "Jost-BoldItalic");
        assert_eq!(name("Jost", 500, false).unwrap(), "Jost-Regular");
        // The right slant matters more than the right weight.
        assert_eq!(name("Jost", 600, true).unwrap(), "Jost-BoldItalic");
        assert_eq!(name("Not Installed", 400, false), None);
    }

    #[test]
    fn says_what_the_face_is_and_not_what_was_asked() {
        let found = find(&sample(), "Oswald", 900, true).unwrap();
        assert_eq!((found.weight, found.italic), (700, false));
    }

    #[test]
    fn generic_names_stand_for_a_family() {
        let mut fonts = sample();
        assert!(find(&fonts, "serif", 400, false).is_none());
        fonts.set_serif_family("Zilla Slab");
        let found = find(&fonts, "serif", 400, false).unwrap();
        assert_eq!(found.postscript, "ZillaSlab-Regular");
    }

    #[test]
    fn numbers_lead_to_the_right_file() {
        let fonts = sample();
        let found = find(&fonts, "Caveat", 700, false).unwrap();
        let face = fonts.faces().nth(found.id).unwrap();
        assert_eq!(face.post_script_name, found.postscript);
        let mut alone = Database::new();
        alone.load_font_data(read(face).unwrap());
        assert_eq!(
            alone.faces().next().unwrap().post_script_name,
            found.postscript
        );
    }

    #[test]
    fn lists_each_family_once() {
        let names = families(&sample());
        assert_eq!(names.iter().filter(|name| *name == "Inter").count(), 1);
        assert!(names.is_sorted_by_key(|name| name.to_lowercase()));
    }
}
