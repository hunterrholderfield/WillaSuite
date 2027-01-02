//! Writing finished photos. The interface renders them and hands over the pixels in
//! pieces, this side resizes, adds the notes and writes the file.

use std::{
    collections::HashMap,
    fs,
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

use image::{codecs::png::PngEncoder, ExtendedColorType, ImageEncoder};
use moxcms::ColorProfile;
use rayon::prelude::*;
use serde::Deserialize;
use tiff::{
    encoder::{colortype, compression::DeflateLevel, Compression, TiffEncoder, TiffKindStandard},
    tags::Tag,
};

use crate::{
    meta::{write_exif, write_xmp, Meta},
    pixels::{to_linear, to_srgb},
    resize::{resize, Filter},
    scan::numbered,
};

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Jpeg,
    Png,
    Tiff,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Notes {
    All,
    /// Everything except where the photo was taken.
    NoPlace,
    None,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
    /// Size of the pixels that will arrive.
    pub width: usize,
    pub height: usize,
    /// Size of the file.
    pub to_width: usize,
    pub to_height: usize,
    pub format: Format,
    pub quality: u8,
    /// 16 bits per color. Not for JPEG.
    pub deep: bool,
    /// Display P3 instead of sRGB.
    pub wide: bool,
    /// Sharpening after resizing, 0 to 1.
    pub sharpen: f32,
    pub notes: Notes,
    /// Without the ending.
    pub name: String,
}

enum Pixels {
    Eight(Vec<u8>),
    Sixteen(Vec<u16>),
}

struct Job {
    order: Order,
    folder: PathBuf,
    meta: Meta,
    pixels: Pixels,
}

#[derive(Default)]
pub struct Exports {
    jobs: Mutex<HashMap<u64, Job>>,
    next: AtomicU64,
}

impl Exports {
    pub fn begin(&self, order: Order, folder: PathBuf, meta: Meta) -> Result<u64, String> {
        let count = order
            .width
            .checked_mul(order.height)
            .and_then(|n| n.checked_mul(3))
            .filter(|n| *n > 0 && *n < 3_000_000_000)
            .ok_or("That photo is too large to export.")?;
        let pixels = if order.deep && order.format != Format::Jpeg {
            Pixels::Sixteen(vec![0; count])
        } else {
            Pixels::Eight(vec![0; count])
        };
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let job = Job {
            order,
            folder,
            meta,
            pixels,
        };
        self.jobs.lock().unwrap().insert(id, job);
        Ok(id)
    }

    /// Takes one piece, four values per pixel.
    pub fn piece(&self, id: u64, [x, y, w, h]: [usize; 4], data: &[u8]) -> Result<(), String> {
        let mut jobs = self.jobs.lock().unwrap();
        let job = jobs.get_mut(&id).ok_or("That export was stopped.")?;
        let (width, height) = (job.order.width, job.order.height);
        let depth = match job.pixels {
            Pixels::Eight(_) => 1,
            Pixels::Sixteen(_) => 2,
        };
        let inside = x.checked_add(w).is_some_and(|r| r <= width)
            && y.checked_add(h).is_some_and(|b| b <= height);
        if !inside || w == 0 || data.len() != w * h * 4 * depth {
            return Err("A piece of the photo does not fit.".into());
        }
        for (row, line) in data.chunks_exact(w * 4 * depth).enumerate() {
            let at = ((y + row) * width + x) * 3;
            match &mut job.pixels {
                Pixels::Eight(px) => {
                    for (o, p) in px[at..at + w * 3]
                        .as_chunks_mut::<3>()
                        .0
                        .iter_mut()
                        .zip(line.as_chunks::<4>().0)
                    {
                        o.copy_from_slice(&p[..3]);
                    }
                }
                Pixels::Sixteen(px) => {
                    for (o, p) in px[at..at + w * 3]
                        .as_chunks_mut::<3>()
                        .0
                        .iter_mut()
                        .zip(line.as_chunks::<8>().0)
                    {
                        for c in 0..3 {
                            o[c] = u16::from_le_bytes([p[c * 2], p[c * 2 + 1]]);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    pub fn cancel(&self, id: u64) {
        self.jobs.lock().unwrap().remove(&id);
    }

    pub fn finish(&self, id: u64) -> Result<PathBuf, String> {
        let job = self
            .jobs
            .lock()
            .unwrap()
            .remove(&id)
            .ok_or("That export was stopped.")?;
        job.write()
    }
}

impl Job {
    fn write(mut self) -> Result<PathBuf, String> {
        let o = &self.order;
        let (from, to) = ((o.width, o.height), (o.to_width.max(1), o.to_height.max(1)));
        if from != to || o.sharpen > 0.0 {
            self.pixels = finish_pixels(&self.pixels, from, to, o.sharpen);
        }
        match o.notes {
            Notes::All => {}
            Notes::NoPlace => (self.meta.lat, self.meta.lon) = (None, None),
            Notes::None => self.meta = Meta::default(),
        }
        let data = self
            .encode((to.0 as u32, to.1 as u32))
            .map_err(|e| format!("The file could not be made: {e}"))?;
        let ending = match self.order.format {
            Format::Jpeg => "jpg",
            Format::Png => "png",
            Format::Tiff => "tif",
        };
        fs::create_dir_all(&self.folder)
            .and_then(|()| write_new(&self.folder, &tidy(&self.order.name), ending, &data))
            .map_err(|e| format!("The file could not be saved: {e}"))
    }

    fn encode(&self, (w, h): (u32, u32)) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
        let o = &self.order;
        let profile = if o.wide {
            ColorProfile::new_display_p3()
        } else {
            ColorProfile::new_srgb()
        };
        let icc = profile.encode().map_err(|e| e.to_string())?;
        let notes = (o.notes != Notes::None).then(|| {
            (
                write_exif(&self.meta, (w, h), !o.wide),
                write_xmp(&self.meta),
            )
        });
        let mut out = Vec::new();
        match (o.format, &self.pixels) {
            (Format::Jpeg, Pixels::Eight(px)) => {
                if w > 65535 || h > 65535 {
                    return Err("JPEG files end at 65535 pixels".into());
                }
                let mut enc = jpeg_encoder::Encoder::new(&mut out, o.quality.clamp(1, 100));
                if o.quality >= 90 {
                    enc.set_sampling_factor(jpeg_encoder::SamplingFactor::R_4_4_4);
                }
                enc.set_optimized_huffman_tables(true);
                if let Some((exif, xmp)) = notes {
                    enc.add_exif_metadata(&exif)?;
                    let mut body = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
                    body.extend(xmp.as_bytes());
                    if body.len() < 65000 {
                        enc.add_app_segment(1, body)?;
                    }
                }
                enc.add_icc_profile(&icc)?;
                enc.encode(px, w as u16, h as u16, jpeg_encoder::ColorType::Rgb)?;
            }
            (Format::Jpeg, Pixels::Sixteen(_)) => return Err("JPEG has 8 bits".into()),
            (Format::Png, px) => {
                let mut enc = PngEncoder::new(&mut out);
                enc.set_icc_profile(icc)?;
                if let Some((exif, _)) = notes {
                    enc.set_exif_metadata(exif)?;
                }
                match px {
                    Pixels::Eight(px) => enc.write_image(px, w, h, ExtendedColorType::Rgb8)?,
                    Pixels::Sixteen(px) => {
                        let bytes: Vec<u8> = px.iter().flat_map(|v| v.to_ne_bytes()).collect();
                        enc.write_image(&bytes, w, h, ExtendedColorType::Rgb16)?
                    }
                }
            }
            (Format::Tiff, px) => {
                let mut file = TiffEncoder::new(std::io::Cursor::new(&mut out))?
                    .with_compression(Compression::Deflate(DeflateLevel::Balanced));
                let xmp = notes.map(|(_, xmp)| xmp);
                match px {
                    Pixels::Eight(px) => {
                        let mut img = file.new_image::<colortype::RGB8>(w, h)?;
                        tiff_notes(img.encoder(), &icc, xmp.as_deref(), &self.meta)?;
                        img.write_data(px)?;
                    }
                    Pixels::Sixteen(px) => {
                        let mut img = file.new_image::<colortype::RGB16>(w, h)?;
                        tiff_notes(img.encoder(), &icc, xmp.as_deref(), &self.meta)?;
                        img.write_data(px)?;
                    }
                }
            }
        }
        Ok(out)
    }
}

fn tiff_notes<W: Write + std::io::Seek>(
    dir: &mut tiff::encoder::DirectoryEncoder<'_, W, TiffKindStandard>,
    icc: &[u8],
    xmp: Option<&str>,
    meta: &Meta,
) -> tiff::TiffResult<()> {
    dir.write_tag(Tag::IccProfile, icc)?;
    if let Some(xmp) = xmp {
        dir.write_tag(Tag::Unknown(700), xmp.as_bytes())?;
        for (tag, text) in [
            (Tag::Model, &meta.camera),
            (Tag::Artist, &meta.creator),
            (Tag::Copyright, &meta.copyright),
        ] {
            if !text.is_empty() && text.is_ascii() {
                dir.write_tag(tag, text.as_str())?;
            }
        }
    }
    Ok(())
}

/// Resizes in linear light and sharpens the result a little.
fn finish_pixels(px: &Pixels, from: (usize, usize), to: (usize, usize), sharpen: f32) -> Pixels {
    let (w, h) = to;
    let mut out = match px {
        Pixels::Eight(px) => {
            let table: [f32; 256] = std::array::from_fn(|i| to_linear(i as f32 / 255.0));
            resize(from, to, Filter::CatmullRom, |y, row| {
                let line = &px[y * from.0 * 3..][..row.len()];
                row.iter_mut()
                    .zip(line)
                    .for_each(|(o, v)| *o = table[*v as usize]);
            })
        }
        Pixels::Sixteen(px) => resize(from, to, Filter::CatmullRom, |y, row| {
            let line = &px[y * from.0 * 3..][..row.len()];
            row.iter_mut()
                .zip(line)
                .for_each(|(o, v)| *o = to_linear(*v as f32 / 65535.0));
        }),
    };
    out.par_iter_mut()
        .for_each(|v| *v = to_srgb(v.clamp(0.0, 1.0)));
    if sharpen > 0.0 && w > 2 && h > 2 {
        let soft = out.clone();
        out.par_chunks_mut(w * 3).enumerate().for_each(|(y, row)| {
            let lines = [y.saturating_sub(1), y, (y + 1).min(h - 1)];
            for x in 0..w {
                let cols = [x.saturating_sub(1), x, (x + 1).min(w - 1)];
                let gray = |x: usize, y: usize| {
                    let p = &soft[(y * w + x) * 3..][..3];
                    0.25 * p[0] + 0.65 * p[1] + 0.1 * p[2]
                };
                let mut blur = 0.0;
                for (j, ky) in lines.iter().zip([1.0, 2.0, 1.0]) {
                    for (i, kx) in cols.iter().zip([1.0, 2.0, 1.0]) {
                        blur += gray(*i, *j) * kx * ky / 16.0;
                    }
                }
                let add = ((gray(x, y) - blur) * sharpen * 1.5).clamp(-0.08, 0.08);
                for v in &mut row[x * 3..x * 3 + 3] {
                    *v = (*v + add).clamp(0.0, 1.0);
                }
            }
        });
    }
    match px {
        Pixels::Eight(_) => {
            Pixels::Eight(out.par_iter().map(|v| (v * 255.0 + 0.5) as u8).collect())
        }
        Pixels::Sixteen(_) => {
            Pixels::Sixteen(out.par_iter().map(|v| (v * 65535.0 + 0.5) as u16).collect())
        }
    }
}

/// A name every system accepts.
pub fn tidy(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .take(150)
        .collect();
    let name = name.trim().trim_matches('.').trim();
    let first = name.split('.').next().unwrap_or_default().to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&first.as_str())
        || (first.len() == 4
            && (first.starts_with("COM") || first.starts_with("LPT"))
            && first.ends_with(|c: char| c.is_ascii_digit()));
    match name {
        "" => "photo".into(),
        name if reserved => format!("{name} photo"),
        name => name.into(),
    }
}

/// Writes a file under the first free name. Nothing is ever replaced.
fn write_new(folder: &Path, name: &str, ending: &str, data: &[u8]) -> std::io::Result<PathBuf> {
    let first = folder.join(format!("{name}.{ending}"));
    for n in 1.. {
        let path = if n == 1 {
            first.clone()
        } else {
            numbered(&first, n)
        };
        let file = match fs::File::create_new(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        let mut file = BufWriter::new(file);
        if let Err(e) = file.write_all(data).and_then(|()| file.flush()) {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(e);
        }
        return Ok(path);
    }
    unreachable!("there is always a free number")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn order(format: Format, deep: bool) -> Order {
        Order {
            width: 40,
            height: 20,
            to_width: 20,
            to_height: 10,
            format,
            quality: 92,
            deep,
            wide: false,
            sharpen: 0.3,
            notes: Notes::NoPlace,
            name: "my: photo?".into(),
        }
    }

    fn export(dir: &Path, order: Order) -> PathBuf {
        let exports = Exports::default();
        let meta = Meta {
            camera: "Pixel".into(),
            rating: 5,
            lat: Some(10.0),
            lon: Some(10.0),
            title: "Willa".into(),
            ..Meta::default()
        };
        let deep = order.deep && order.format != Format::Jpeg;
        let id = exports.begin(order, dir.into(), meta).unwrap();
        for x in [0, 20] {
            let tile: Vec<u8> = if deep {
                (0..20 * 20)
                    .flat_map(|_| [51400u16, 25700, 12850, 65535])
                    .flat_map(u16::to_le_bytes)
                    .collect()
            } else {
                [200u8, 100, 50, 255].repeat(20 * 20)
            };
            exports.piece(id, [x, 0, 20, 20], &tile).unwrap();
        }
        assert!(exports.piece(id, [30, 0, 20, 20], &[0; 1600]).is_err());
        exports.finish(id).unwrap()
    }

    #[test]
    fn every_format_opens_again_with_the_same_color_and_notes() {
        let dir = tempfile::tempdir().unwrap();
        for (format, deep) in [
            (Format::Jpeg, false),
            (Format::Png, false),
            (Format::Png, true),
            (Format::Tiff, false),
            (Format::Tiff, true),
        ] {
            let path = export(dir.path(), order(format, deep));
            let img = image::open(&path).unwrap();
            assert_eq!((img.width(), img.height()), (20, 10));
            assert_eq!(img.color().bytes_per_pixel(), if deep { 6 } else { 3 });
            let px = img.into_rgb8().get_pixel(10, 5).0;
            for (a, b) in px.iter().zip([200u8, 100, 50]) {
                assert!(a.abs_diff(b) <= 2, "{format:?} {px:?}");
            }
            let meta = crate::meta::read(&path).unwrap();
            assert_eq!(meta.camera, "Pixel", "{format:?}");
            assert_eq!(meta.lat, None);
            if format != Format::Png {
                assert_eq!(
                    (meta.rating, meta.title.as_str()),
                    (5, "Willa"),
                    "{format:?}"
                );
            }
        }
        // The second PNG and TIFF did not replace the first ones.
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 5);
    }

    #[test]
    fn names_work_on_every_system() {
        assert_eq!(tidy("a/b: c?"), "a-b- c-");
        assert_eq!(tidy(" .. "), "photo");
        assert_eq!(tidy("con"), "con photo");
        assert_eq!(tidy("Zoë 1"), "Zoë 1");
    }
}
