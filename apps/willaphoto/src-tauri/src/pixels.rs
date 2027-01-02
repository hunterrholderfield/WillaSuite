//! Turning photo files into pixels.
//!
//! Everyday files with sRGB colors stay as they are, 8 bits per color. Everything else
//! (camera RAW, wide color, 16 bits) becomes linear Rec. 2020 in half floats, where
//! values above 1 are highlights that can still be brought back.

use std::{
    fs::File,
    io::{BufReader, Cursor},
    panic::{catch_unwind, AssertUnwindSafe},
    path::Path,
    sync::{Arc, Mutex},
};

use half::f16;
use image::{metadata::Orientation, DynamicImage, ImageDecoder, ImageReader};
use moxcms::{ColorProfile, DataColorSpace, Layout, ToneReprCurve, TransformOptions};
use rawler::{
    decoders::RawDecodeParams,
    imgop::{
        color::{camera_to_output, d65_white_balance, OutputSpace},
        render::{render, DemosaicQuality, ProcessingStep as Step, RenderOptions},
    },
    rawsource::RawSource,
    RawImage,
};
use rayon::prelude::*;

use crate::resize::{fit, resize, Filter};

pub const PLAIN: &[&str] = &["jpg", "jpeg", "png", "tif", "tiff", "webp", "bmp", "gif"];
/// The RAW files the decoder knows, without the ones from video cameras.
pub const RAW: &[&str] = &[
    "3fr", "arw", "cr2", "cr3", "crw", "dcr", "dng", "erf", "fff", "gpr", "iiq", "kdc", "mef",
    "mos", "mrw", "nef", "nrw", "orf", "pef", "raf", "raw", "rw2", "rwl", "srw", "x3f",
];

const SRGB_TO_2020: [[f32; 3]; 3] = [
    [0.627_404, 0.329_283, 0.043_313],
    [0.069_097, 0.919_540, 0.011_362],
    [0.016_391, 0.088_013, 0.895_595],
];
const REC2020_TO_SRGB: [[f32; 3]; 3] = [
    [1.660_491, -0.587_641, -0.072_850],
    [-0.124_550, 1.132_9, -0.008_349],
    [-0.018_151, -0.100_579, 1.118_73],
];
const XYZ_TO_2020: [[f32; 3]; 3] = [
    [1.716_651, -0.355_671, -0.253_366],
    [-0.666_684, 1.616_481, 0.015_769],
    [0.017_640, -0.042_771, 0.942_103],
];
pub const LUMA_2020: [f32; 3] = [0.262_700, 0.677_998, 0.059_302];

type Matrix = [[f32; 3]; 3];
type Error = String;

fn apply(m: &Matrix, v: [f32; 3]) -> [f32; 3] {
    m.map(|row| row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
}

fn multiply(a: &Matrix, b: &Matrix) -> Matrix {
    std::array::from_fn(|i| std::array::from_fn(|j| (0..3).map(|k| a[i][k] * b[k][j]).sum()))
}

pub fn to_linear(v: f32) -> f32 {
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

pub fn to_srgb(v: f32) -> f32 {
    if v <= 0.003_130_8 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    }
}

pub enum Data {
    /// sRGB, four bytes per pixel, the last one unused.
    Srgb(Vec<u8>),
    /// Linear Rec. 2020, three values per pixel.
    Linear(Vec<f16>),
}

pub struct Picture {
    pub width: usize,
    pub height: usize,
    pub data: Data,
    pub raw: bool,
    /// The size of the whole photo, when this is a smaller copy.
    pub full: (usize, usize),
    /// Color temperature the camera chose, 0 when unknown.
    pub kelvin: f32,
    /// Brightness that makes a RAW file look like the camera's own picture, in stops.
    pub baseline: f32,
    /// The brightest value the file can hold.
    pub headroom: f32,
}

impl Picture {
    fn linear_row(&self, y: usize, out: &mut [f32]) {
        match &self.data {
            Data::Srgb(px) => {
                let table = srgb_table();
                let row = &px[y * self.width * 4..][..self.width * 4];
                for (o, p) in out
                    .as_chunks_mut::<3>()
                    .0
                    .iter_mut()
                    .zip(row.as_chunks::<4>().0)
                {
                    for c in 0..3 {
                        o[c] = table[p[c] as usize];
                    }
                }
            }
            Data::Linear(px) => {
                let row = &px[y * self.width * 3..][..self.width * 3];
                for (o, p) in out.iter_mut().zip(row) {
                    *o = p.to_f32();
                }
            }
        }
    }

    fn shrink(&self, edge: usize) -> Option<Vec<f32>> {
        let size = (self.width, self.height);
        let to = fit(size, edge);
        (to != size).then(|| resize(size, to, Filter::Triangle, |y, row| self.linear_row(y, row)))
    }

    /// A copy that fits a long edge.
    pub fn smaller(&self, edge: usize) -> Option<Picture> {
        let small = self.shrink(edge)?;
        let (width, height) = fit((self.width, self.height), edge);
        let data = match self.data {
            Data::Srgb(_) => Data::Srgb(
                small
                    .par_chunks_exact(3)
                    .flat_map_iter(|p| [byte(p[0]), byte(p[1]), byte(p[2]), 255])
                    .collect(),
            ),
            Data::Linear(_) => Data::Linear(small.par_iter().map(|v| f16::from_f32(*v)).collect()),
        };
        Some(Picture {
            width,
            height,
            data,
            ..*self
        })
    }

    /// How the photo travels to the interface: a header of eight numbers, then the pixels.
    pub fn pack(&self) -> Vec<u8> {
        let (kind, bytes): (u32, &[u8]) = match &self.data {
            Data::Srgb(px) => (0, px),
            // SAFETY: f16 is two plain bytes, and every byte pattern is a valid u8.
            Data::Linear(px) => (if self.raw { 2 } else { 1 }, unsafe {
                std::slice::from_raw_parts(px.as_ptr().cast(), px.len() * 2)
            }),
        };
        let mut out = Vec::with_capacity(32 + bytes.len());
        for n in [
            kind,
            self.width as u32,
            self.height as u32,
            self.full.0 as u32,
            self.full.1 as u32,
        ] {
            out.extend(n.to_le_bytes());
        }
        for n in [self.kelvin, self.baseline, self.headroom] {
            out.extend(n.to_le_bytes());
        }
        out.extend_from_slice(bytes);
        out
    }

    /// 8-bit sRGB pixels that fit a long edge, for the grid.
    fn to_thumb(&self, edge: usize) -> (Vec<u8>, usize, usize) {
        let (w, h) = fit((self.width, self.height), edge);
        let small = self.shrink(edge).unwrap_or_else(|| {
            let mut all = vec![0f32; self.width * self.height * 3];
            all.par_chunks_mut(self.width * 3)
                .enumerate()
                .for_each(|(y, row)| self.linear_row(y, row));
            all
        });
        let wide = matches!(self.data, Data::Linear(_));
        let gain = self.baseline.exp2();
        let px = small
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| {
                let mut p = [p[0], p[1], p[2]];
                if wide {
                    p = apply(&REC2020_TO_SRGB, p.map(|v| v * gain));
                }
                p.map(byte)
            })
            .collect();
        (px, w, h)
    }
}

fn byte(linear: f32) -> u8 {
    (to_srgb(linear.clamp(0.0, 1.0)) * 255.0 + 0.5) as u8
}

fn srgb_table() -> &'static [f32; 256] {
    static TABLE: std::sync::OnceLock<[f32; 256]> = std::sync::OnceLock::new();
    TABLE.get_or_init(|| std::array::from_fn(|i| to_linear(i as f32 / 255.0)))
}

pub fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_lowercase()
}

pub fn is_raw(path: &Path) -> bool {
    RAW.contains(&extension(path).as_str())
}

pub fn is_photo(path: &Path) -> bool {
    let ext = extension(path);
    PLAIN.contains(&ext.as_str()) || RAW.contains(&ext.as_str())
}

/// Damaged files can make a decoder panic. That must not take the app down.
pub fn guarded<T>(work: impl FnOnce() -> Result<T, Error>) -> Result<T, Error> {
    catch_unwind(AssertUnwindSafe(work))
        .unwrap_or_else(|_| Err("This file is damaged or of a kind WillaPhoto cannot read.".into()))
}

pub fn decode(path: &Path) -> Result<Picture, Error> {
    guarded(|| {
        if is_raw(path) {
            decode_raw(path)
        } else {
            let file = File::open(path).map_err(|e| e.to_string())?;
            decode_plain(BufReader::new(file))
        }
    })
}

/* ---------- JPEG, PNG, TIFF and friends ---------- */

fn decode_plain(read: impl std::io::BufRead + std::io::Seek) -> Result<Picture, Error> {
    let text = |e: image::ImageError| e.to_string();
    let mut reader = ImageReader::new(read)
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    reader.no_limits();
    let mut decoder = reader.into_decoder().map_err(text)?;
    let profile = decoder
        .icc_profile()
        .ok()
        .flatten()
        .and_then(|icc| ColorProfile::new_from_slice(&icc).ok())
        .filter(|p| p.color_space == DataColorSpace::Rgb)
        .filter(|p| !looks_like_srgb(p));
    let turn = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder).map_err(text)?;
    img.apply_orientation(turn);
    let (width, height) = (img.width() as usize, img.height() as usize);
    let deep = !matches!(
        img,
        DynamicImage::ImageLuma8(_)
            | DynamicImage::ImageLumaA8(_)
            | DynamicImage::ImageRgb8(_)
            | DynamicImage::ImageRgba8(_)
    );
    let data = if deep || profile.is_some() {
        Data::Linear(wide(img, profile)?)
    } else {
        let has_alpha = img.color().has_alpha();
        let mut px = img.into_rgba8().into_raw();
        if has_alpha {
            px.par_chunks_exact_mut(4).for_each(|p| {
                let a = p[3] as u32;
                for c in &mut p[..3] {
                    *c = ((*c as u32 * a + 255 * (255 - a) + 127) / 255) as u8;
                }
            });
        }
        Data::Srgb(px)
    };
    Ok(Picture {
        width,
        height,
        data,
        raw: false,
        full: (width, height),
        kelvin: 0.0,
        baseline: 0.0,
        headroom: 1.0,
    })
}

/// Many cameras embed a profile that only says sRGB in other words.
fn looks_like_srgb(profile: &ColorProfile) -> bool {
    let options = TransformOptions::default();
    let srgb = ColorProfile::new_srgb();
    let Ok(change) = profile.create_transform_8bit(Layout::Rgb, &srgb, Layout::Rgb, options) else {
        return true;
    };
    let steps = [0u8, 64, 128, 200, 255];
    let mut src = Vec::new();
    for r in steps {
        for g in steps {
            for b in steps {
                src.extend([r, g, b]);
            }
        }
    }
    let mut dst = vec![0; src.len()];
    change.transform(&src, &mut dst).is_ok()
        && src.iter().zip(&dst).all(|(a, b)| a.abs_diff(*b) <= 3)
}

fn wide(img: DynamicImage, profile: Option<ColorProfile>) -> Result<Vec<f16>, Error> {
    let has_alpha = img.color().has_alpha();
    let mut px = if has_alpha {
        let rgba = img.into_rgba32f().into_raw();
        rgba.as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2]].map(|c| c * p[3] + 1.0 - p[3]))
            .collect()
    } else {
        img.into_rgb32f().into_raw()
    };
    match profile {
        Some(profile) => {
            let mut linear = ColorProfile::new_bt2020();
            let flat = Some(ToneReprCurve::Lut(Vec::new()));
            linear.red_trc = flat.clone();
            linear.green_trc = flat.clone();
            linear.blue_trc = flat;
            let change = profile
                .create_transform_f32(
                    Layout::Rgb,
                    &linear,
                    Layout::Rgb,
                    TransformOptions::default(),
                )
                .map_err(|e| e.to_string())?;
            px.par_chunks_mut(3 * 4096).try_for_each(|chunk| {
                let src = chunk.to_vec();
                change.transform(&src, chunk).map_err(|e| e.to_string())
            })?;
        }
        None => px.par_chunks_exact_mut(3).for_each(|p| {
            let rgb = [p[0], p[1], p[2]].map(to_linear);
            p.copy_from_slice(&apply(&SRGB_TO_2020, rgb));
        }),
    }
    Ok(px.par_iter().map(|v| f16::from_f32(*v)).collect())
}

/* ---------- camera RAW ---------- */

fn raw_error(e: rawler::RawlerError) -> Error {
    format!("This RAW file could not be read: {e}")
}

fn decode_raw(path: &Path) -> Result<Picture, Error> {
    let source = RawSource::new(path).map_err(|e| e.to_string())?;
    let decoder = rawler::get_decoder(&source).map_err(raw_error)?;
    let params = RawDecodeParams::default();
    let raw = decoder
        .raw_image(&source, &params, false)
        .map_err(raw_error)?;
    let turn = raw_orientation(&raw);
    let kelvin = as_shot_kelvin(&raw).unwrap_or(0.0);
    let (mut rgb, width, height, headroom) = develop(raw)?;
    let (width, height) = rotate(&mut rgb, width, height, turn);
    let preview = embedded(path).ok().map(|img| img.into_rgb8());
    let baseline = baseline(&rgb, preview.as_ref().map(|p| p.as_raw().as_slice()));
    Ok(Picture {
        width,
        height,
        data: Data::Linear(rgb),
        raw: true,
        full: (width, height),
        kelvin,
        baseline,
        headroom,
    })
}

fn raw_orientation(raw: &RawImage) -> Orientation {
    raw.orientation
        .and_then(|o| Orientation::from_exif(o.to_u16() as u8))
        .unwrap_or(Orientation::NoTransforms)
}

/// Demosaiced linear Rec. 2020, its size and its brightest possible value.
fn develop(mut raw: RawImage) -> Result<(Vec<f16>, usize, usize, f32), Error> {
    let mut steps = vec![
        Step::OpcodeList1,
        Step::Rescale,
        Step::OpcodeList2,
        Step::Demosaic,
        Step::OpcodeList3,
        Step::FujiRotate,
        Step::CropActiveArea,
        Step::WhiteBalance,
        Step::CropDefault,
        Step::CropUser,
        Step::DefaultScale,
    ];
    let known = |wb: &[f32]| wb.iter().all(|c| c.is_finite() && *c > 0.0);
    if !known(&raw.wb_coeffs[..3]) {
        if let Some([r, g, b]) = raw
            .best_calibration_slot()
            .and_then(|slot| d65_white_balance::<3>(&slot))
        {
            raw.wb_coeffs = [r, g, b, f32::NAN];
        }
    }
    let three = raw.color_planes() == 3 && known(&raw.wb_coeffs[..3]);
    let options = |steps: &[Step]| RenderOptions {
        steps: steps.iter().copied().collect(),
        color_space: OutputSpace::ProPhotoRgb,
        demosaic: DemosaicQuality::Quality,
        ..Default::default()
    };
    let to_2020 = multiply(&XYZ_TO_2020, &OutputSpace::ProPhotoRgb.rgb_to_xyz());
    if !three {
        steps.push(Step::Calibrate);
        let out = render(raw, &options(&steps)).map_err(raw_error)?;
        let (w, h) = (out.width, out.height);
        let rgb = match out.channels {
            1 => out
                .data
                .iter()
                .flat_map(|v| [f16::from_f32(*v); 3])
                .collect(),
            _ => pixels(&out.data, out.channels, |p| {
                apply(&to_2020, [p[0], p[1], p[2]])
            }),
        };
        return Ok((rgb, w, h, 1.0));
    }

    let low = raw.wb_coeffs[..3]
        .iter()
        .copied()
        .fold(f32::INFINITY, f32::min);
    let wb: [f32; 3] = std::array::from_fn(|i| raw.wb_coeffs[i] / low);
    let top = wb.iter().copied().fold(1.0, f32::max);
    let slots = raw
        .as_shot_camera_profile_index()
        .map(|i| raw.calibration_slots(i))
        .unwrap_or_default();
    let (to_prophoto, _) = camera_to_output::<3>(
        &slots,
        raw.analog_balance.as_deref(),
        &wb,
        OutputSpace::ProPhotoRgb,
    );
    let matrix = multiply(&to_2020, &to_prophoto);

    // The decoder cuts balanced values off at white, which would throw away highlights
    // that red and blue still hold. A higher white level leaves room for them.
    let white = raw.whitelevel.0.first().copied().unwrap_or(1) as f32;
    let black = raw.blacklevel.levels.first().map_or(0.0, |v| v.as_f32());
    let room = top.ceil() as u32;
    raw.whitelevel.0.iter_mut().for_each(|w| *w *= room);
    let gain = (white * room as f32 - black) / (white - black).max(1e-6);

    let out = render(raw, &options(&steps)).map_err(raw_error)?;
    let rgb = pixels(&out.data, 3, |p| {
        let balanced = std::array::from_fn(|i| (p[i] * gain).clamp(0.0, wb[i]));
        apply(&matrix, rebuild(balanced, wb))
    });
    Ok((rgb, out.width, out.height, top))
}

fn pixels(data: &[f32], channels: usize, f: impl Fn(&[f32]) -> [f32; 3] + Sync) -> Vec<f16> {
    let mut out = vec![f16::ZERO; data.len() / channels * 3];
    out.par_chunks_mut(3 * 4096)
        .zip(data.par_chunks(channels * 4096))
        .for_each(|(out, src)| {
            for (o, p) in out
                .as_chunks_mut::<3>()
                .0
                .iter_mut()
                .zip(src.chunks_exact(channels))
            {
                // Half floats end at 65504, and nothing below black is useful.
                let rgb = f(p).map(|v| f16::from_f32(v.clamp(-1.0, 100.0)));
                o.copy_from_slice(&rgb);
            }
        });
    out
}

/// Guesses colors the sensor could not hold from the ones it could. Without this, burnt
/// out skies turn pink, because green fills up before red and blue.
fn rebuild(v: [f32; 3], limit: [f32; 3]) -> [f32; 3] {
    let full: [f32; 3] = std::array::from_fn(|i| {
        let t = ((v[i] / limit[i] - 0.9) / 0.09).clamp(0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    });
    if full.iter().all(|f| *f == 0.0) {
        return v;
    }
    let top = v[0].max(v[1]).max(v[2]);
    let (mut sum, mut weight) = (0.0, 0.0);
    for i in 0..3 {
        sum += v[i] * (1.0 - full[i]);
        weight += 1.0 - full[i];
    }
    // With little left to go on, the best guess is white.
    let sure = (weight / 1.0).min(1.0);
    let guess = if weight > 0.0 { sum / weight } else { top } * sure + top * (1.0 - sure);
    std::array::from_fn(|i| v[i] + (guess.max(v[i]) - v[i]) * full[i])
}

fn rotate(rgb: &mut Vec<f16>, w: usize, h: usize, turn: Orientation) -> (usize, usize) {
    use Orientation::*;
    if turn == NoTransforms {
        return (w, h);
    }
    let swap = matches!(turn, Rotate90 | Rotate270 | Rotate90FlipH | Rotate270FlipH);
    let (nw, nh) = if swap { (h, w) } else { (w, h) };
    let mut out = vec![f16::ZERO; rgb.len()];
    out.par_chunks_mut(nw * 3).enumerate().for_each(|(y, row)| {
        for (x, o) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
            let (sx, sy) = match turn {
                NoTransforms => (x, y),
                FlipHorizontal => (w - 1 - x, y),
                Rotate180 => (w - 1 - x, h - 1 - y),
                FlipVertical => (x, h - 1 - y),
                Rotate90FlipH => (y, x),
                Rotate90 => (y, h - 1 - x),
                Rotate270FlipH => (w - 1 - y, h - 1 - x),
                Rotate270 => (w - 1 - y, x),
            };
            let i = (sy * w + sx) * 3;
            o.copy_from_slice(&rgb[i..i + 3]);
        }
    });
    *rgb = out;
    (nw, nh)
}

/// The stops between the RAW data and the picture the camera made of it. Without such a
/// picture, a guess that leaves bright parts alone.
fn baseline(rgb: &[f16], preview: Option<&[u8]>) -> f32 {
    let sorted = |mut v: Vec<f32>| {
        v.sort_unstable_by(f32::total_cmp);
        move |part: f32| v[((v.len() - 1) as f32 * part) as usize]
    };
    if rgb.is_empty() || preview.is_some_and(|p| p.len() < 3) {
        return 0.0;
    }
    let step = (rgb.len() / 3 / 50_000).max(1);
    let ours = sorted(
        rgb.as_chunks::<3>()
            .0
            .iter()
            .step_by(step)
            .map(|p| (0..3).map(|i| p[i].to_f32() * LUMA_2020[i]).sum())
            .collect(),
    );
    let middle = ours(0.5).max(1e-5);
    let Some(px) = preview else {
        let room = (0.9 / ours(0.97).max(1e-5)).log2();
        return (0.12 / middle).log2().min(room).clamp(0.0, 3.0);
    };
    let table = srgb_table();
    let step = (px.len() / 3 / 50_000).max(1);
    let theirs = sorted(
        px.as_chunks::<3>()
            .0
            .iter()
            .step_by(step)
            .map(|p| {
                let [r, g, b] = p.map(|v| table[v as usize]);
                0.2126 * r + 0.7152 * g + 0.0722 * b
            })
            .collect(),
    );
    (theirs(0.5).max(1e-5) / middle).log2().clamp(-1.0, 3.5)
}

/// The color temperature of the light, from what the camera measured as neutral.
fn as_shot_kelvin(raw: &RawImage) -> Option<f32> {
    let wb = &raw.wb_coeffs[..3];
    if !wb.iter().all(|c| c.is_finite() && *c > 0.0) {
        return None;
    }
    let (_, m) = raw.best_color_matrix()?;
    if m.len() != 9 {
        return None;
    }
    let m: Matrix = std::array::from_fn(|i| std::array::from_fn(|j| m[i * 3 + j]));
    let xyz = apply(&invert(&m)?, std::array::from_fn(|i| 1.0 / wb[i]));
    let sum: f32 = xyz.iter().sum();
    let (x, y) = (xyz[0] / sum, xyz[1] / sum);
    let n = (x - 0.3320) / (0.1858 - y);
    let kelvin = 449.0 * n.powi(3) + 3525.0 * n.powi(2) + 6823.3 * n + 5520.33;
    (1500.0..25000.0).contains(&kelvin).then_some(kelvin)
}

fn invert(m: &Matrix) -> Option<Matrix> {
    let minor = |a: usize, b: usize, c: usize, d: usize| m[a][c] * m[b][d] - m[a][d] * m[b][c];
    let det =
        m[0][0] * minor(1, 2, 1, 2) - m[0][1] * minor(1, 2, 0, 2) + m[0][2] * minor(1, 2, 0, 1);
    if det.abs() < 1e-9 {
        return None;
    }
    let inv = [
        [minor(1, 2, 1, 2), -minor(0, 2, 1, 2), minor(0, 1, 1, 2)],
        [-minor(1, 2, 0, 2), minor(0, 2, 0, 2), -minor(0, 1, 0, 2)],
        [minor(1, 2, 0, 1), -minor(0, 2, 0, 1), minor(0, 1, 0, 1)],
    ];
    Some(inv.map(|row| row.map(|v| v / det)))
}

/// The finished picture most cameras store inside a RAW file, not turned upright.
fn embedded(path: &Path) -> Result<DynamicImage, Error> {
    let source = RawSource::new(path).map_err(|e| e.to_string())?;
    let decoder = rawler::get_decoder(&source).map_err(raw_error)?;
    let params = RawDecodeParams::default();
    let find = [
        decoder.preview_image(&source, &params),
        decoder.full_image(&source, &params),
        decoder.thumbnail_image(&source, &params),
    ];
    find.into_iter()
        .filter_map(|found| found.ok().flatten())
        .max_by_key(|img| img.width().min(2000))
        .filter(|img| img.width().max(img.height()) >= 150)
        .ok_or_else(|| "no preview".into())
}

/* ---------- small pictures for the grid ---------- */

pub const THUMB_EDGE: usize = 640;

pub fn thumb(path: &Path) -> Result<Vec<u8>, Error> {
    guarded(|| {
        let picture = if is_raw(path) {
            match embedded(path) {
                Ok(mut img) => {
                    img.apply_orientation(crate::meta::raw_turn(path));
                    plain_picture(img)
                }
                Err(_) => decode_raw(path)?,
            }
        } else {
            decode(path)?
        };
        let (px, w, h) = picture.to_thumb(THUMB_EDGE);
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(Cursor::new(&mut out), 84)
            .encode(&px, w as u16, h as u16, jpeg_encoder::ColorType::Rgb)
            .map_err(|e| e.to_string())?;
        Ok(out)
    })
}

fn plain_picture(img: DynamicImage) -> Picture {
    let (width, height) = (img.width() as usize, img.height() as usize);
    Picture {
        width,
        height,
        data: Data::Srgb(img.into_rgba8().into_raw()),
        raw: false,
        full: (width, height),
        kelvin: 0.0,
        baseline: 0.0,
        headroom: 1.0,
    }
}

/* ---------- recently used photos ---------- */

/// Keeps the last few decoded photos, so that zooming in or going back is quick.
#[derive(Default)]
pub struct Cache(Mutex<Vec<(String, Arc<Picture>)>>);

impl Cache {
    const KEEP: usize = 3;

    pub fn get(&self, path: &Path) -> Result<Arc<Picture>, Error> {
        let changed = std::fs::metadata(path)
            .and_then(|m| m.modified())
            .map_err(|e| e.to_string())?;
        let key = format!("{}|{changed:?}", path.display());
        if let Some(found) = self.find(&key) {
            return Ok(found);
        }
        let picture = Arc::new(decode(path)?);
        let mut all = self.0.lock().unwrap();
        all.retain(|(k, _)| *k != key);
        all.push((key, picture.clone()));
        if all.len() > Self::KEEP {
            all.remove(0);
        }
        Ok(picture)
    }

    fn find(&self, key: &str) -> Option<Arc<Picture>> {
        let mut all = self.0.lock().unwrap();
        let i = all.iter().position(|(k, _)| k == key)?;
        let hit = all.remove(i);
        all.push(hit);
        all.last().map(|(_, p)| p.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(img: &DynamicImage) -> Cursor<Vec<u8>> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.set_position(0);
        out
    }

    #[test]
    fn plain_files_keep_their_exact_values() {
        let img =
            image::RgbImage::from_fn(4, 2, |x, y| image::Rgb([x as u8 * 60, y as u8 * 90, 7]));
        let p = decode_plain(png(&img.clone().into())).unwrap();
        let Data::Srgb(px) = &p.data else {
            panic!("8-bit sRGB should stay 8-bit")
        };
        let back: Vec<u8> = px
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        assert_eq!(back, img.into_raw());
    }

    #[test]
    fn deep_files_become_linear() {
        let img = image::ImageBuffer::from_pixel(2, 2, image::Rgb([65535u16, 32768, 0]));
        let p = decode_plain(png(&DynamicImage::ImageRgb16(img))).unwrap();
        let Data::Linear(px) = &p.data else {
            panic!("16-bit should become linear")
        };
        let rgb = apply(&REC2020_TO_SRGB, [0, 1, 2].map(|i| px[i].to_f32()));
        assert!((rgb[0] - 1.0).abs() < 0.002 && (rgb[1] - to_linear(0.5)).abs() < 0.002);
    }

    #[test]
    fn blown_highlights_turn_white_not_pink() {
        let limit = [2.0, 1.0, 1.6];
        let white = rebuild([2.0, 1.0, 1.6], limit);
        assert!(white.iter().all(|v| (v - 2.0).abs() < 1e-5));
        let sky = rebuild([1.2, 1.0, 1.4], limit);
        assert!(
            (sky[1] - 1.3).abs() < 0.01,
            "green is guessed from red and blue"
        );
        let normal = [0.3, 0.5, 0.2];
        assert_eq!(rebuild(normal, limit), normal);
    }

    #[test]
    fn turning_matches_the_image_library() {
        let (w, h) = (3usize, 2usize);
        let rgb: Vec<f16> = (0..w * h * 3).map(|i| f16::from_f32(i as f32)).collect();
        let img = image::RgbImage::from_raw(3, 2, (0..18).collect()).unwrap();
        for turn in (1..=8).filter_map(Orientation::from_exif) {
            let mut ours = rgb.clone();
            let size = rotate(&mut ours, w, h, turn);
            let mut theirs = DynamicImage::ImageRgb8(img.clone());
            theirs.apply_orientation(turn);
            assert_eq!(size, (theirs.width() as usize, theirs.height() as usize));
            let ours: Vec<u8> = ours.iter().map(|v| v.to_f32() as u8).collect();
            assert_eq!(ours, theirs.into_rgb8().into_raw(), "{turn:?}");
        }
    }

    #[test]
    fn damaged_files_are_an_error() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a.jpg", "a.nef", "a.cr3", "a.dng"] {
            let path = dir.path().join(name);
            std::fs::write(&path, b"II*\0not a photo at all").unwrap();
            assert!(decode(&path).is_err());
            assert!(thumb(&path).is_err());
        }
    }

    /// Decodes every photo in a folder and leaves pictures beside them to look at:
    /// `WILLAPHOTO_SAMPLES=/some/folder cargo test samples -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn samples() {
        let folder = std::env::var("WILLAPHOTO_SAMPLES").unwrap();
        for path in crate::scan::photos_in(Path::new(&folder)) {
            let start = std::time::Instant::now();
            let p = decode(&path).unwrap();
            println!(
                "{} {}x{} {:.0} K, {:+.2} stops, up to {:.2}, {:?}",
                path.display(),
                p.width,
                p.height,
                p.kelvin,
                p.baseline,
                p.headroom,
                start.elapsed()
            );
            println!("  {:?}", crate::meta::read(&path).unwrap());
            let start = std::time::Instant::now();
            std::fs::write(path.with_extension("thumb"), thumb(&path).unwrap()).unwrap();
            println!("  thumb {:?}", start.elapsed());
            let (px, w, h) = p.to_thumb(1200);
            image::RgbImage::from_raw(w as u32, h as u32, px)
                .unwrap()
                .save(path.with_extension("developed.bmp"))
                .unwrap();
        }
    }
}
