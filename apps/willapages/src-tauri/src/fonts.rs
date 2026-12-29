//! The fonts installed on this computer.
//!
//! WillaPages sets text from the font files themselves, so that the screen and the PDF match.

use std::{fs, sync::OnceLock};

use fontdb::{Database, Source, Style};
use serde::Serialize;
use tauri::{ipc::Response, State};

#[derive(Default)]
pub struct Fonts(OnceLock<Vec<Installed>>);

struct Installed {
    source: Source,
    about: Font,
}

#[derive(Clone, Serialize)]
pub struct Font {
    id: usize,
    family: String,
    weight: u16,
    italic: bool,
    /// Picks one font out of a collection file.
    postscript: String,
}

impl Fonts {
    fn all(&self) -> &[Installed] {
        self.0.get_or_init(|| {
            let mut found = Database::new();
            found.load_system_fonts();
            found
                .faces()
                .filter_map(|face| {
                    let (family, _) = face.families.first()?;
                    // Names that start with a dot are private to the system.
                    (!family.starts_with('.')).then(|| (face, family.clone()))
                })
                .enumerate()
                .map(|(id, (face, family))| Installed {
                    source: face.source.clone(),
                    about: Font {
                        id,
                        family,
                        weight: face.weight.0,
                        italic: face.style != Style::Normal,
                        postscript: face.post_script_name.clone(),
                    },
                })
                .collect()
        })
    }
}

#[tauri::command(async)]
pub fn list_fonts(fonts: State<Fonts>) -> Vec<Font> {
    fonts.all().iter().map(|font| font.about.clone()).collect()
}

/// The bytes of a font from the list. The interface names it by number, never by path.
#[tauri::command(async)]
pub fn read_font(fonts: State<Fonts>, id: usize) -> Result<Response, String> {
    let font = fonts.all().get(id).ok_or("There is no such font.")?;
    let bytes = match &font.source {
        Source::File(path) | Source::SharedFile(path, _) => {
            fs::read(path).map_err(|e| format!("That font could not be read: {e}"))?
        }
        Source::Binary(data) => data.as_ref().as_ref().to_vec(),
    };
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_stay_with_their_fonts() {
        let fonts = Fonts::default();
        for (at, font) in fonts.all().iter().enumerate() {
            assert_eq!(font.about.id, at);
            assert!(!font.about.family.is_empty());
        }
    }
}
