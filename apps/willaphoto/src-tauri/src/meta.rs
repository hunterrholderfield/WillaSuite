//! What a photo file says about itself: when, with what, and what people wrote about it.

use std::{
    fs::File,
    io::{BufReader, Read},
    path::{Path, PathBuf},
};

use exif::{In, Tag, Value};
use image::{metadata::Orientation, ImageDecoder, ImageReader};
use rawler::{decoders::RawDecodeParams, rawsource::RawSource};
use serde::{Deserialize, Serialize};

use crate::pixels::{guarded, is_raw};

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    pub width: u32,
    pub height: u32,
    /// Local time without a zone, like `2026-12-28T14:03:59`.
    pub taken: Option<String>,
    pub camera: String,
    pub lens: String,
    pub iso: Option<u32>,
    pub aperture: Option<f64>,
    /// In seconds.
    pub shutter: Option<f64>,
    /// In millimeters.
    pub focal: Option<f64>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub creator: String,
    pub copyright: String,
    pub title: String,
    pub caption: String,
    pub rating: u8,
    pub keywords: Vec<String>,
}

pub fn read(path: &Path) -> Result<Meta, String> {
    let mut meta = guarded(|| {
        if is_raw(path) {
            read_raw(path)
        } else {
            read_plain(path)
        }
    })?;
    if let Some(text) = sidecar(path) {
        merge_xmp(&mut meta, &text);
    }
    meta.rating = meta.rating.min(5);
    Ok(meta)
}

fn read_plain(path: &Path) -> Result<Meta, String> {
    let mut meta = Meta::default();
    let reader = ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| e.to_string())?;
    let mut decoder = reader.into_decoder().map_err(|e| e.to_string())?;
    let (w, h) = decoder.dimensions();
    let turned = decoder.orientation().is_ok_and(sideways);
    (meta.width, meta.height) = if turned { (h, w) } else { (w, h) };
    let mut file = BufReader::new(File::open(path).map_err(|e| e.to_string())?);
    let mut tiff_xmp = None;
    if let Ok(found) = exif::Reader::new().read_from_container(&mut file) {
        from_exif(&mut meta, &found);
        // TIFF files keep their XMP in a field of its own.
        if let Some(Value::Byte(b)) = found
            .get_field(Tag(exif::Context::Tiff, 700), In::PRIMARY)
            .map(|f| &f.value)
        {
            tiff_xmp = String::from_utf8(b.clone()).ok();
        }
    }
    let xmp = decoder
        .xmp_metadata()
        .ok()
        .flatten()
        .and_then(|x| String::from_utf8(x).ok())
        .or(tiff_xmp)
        .or_else(|| jpeg_xmp(path));
    if let Some(xmp) = xmp {
        merge_xmp(&mut meta, &xmp);
    }
    Ok(meta)
}

fn sideways(turn: Orientation) -> bool {
    use Orientation::*;
    matches!(turn, Rotate90 | Rotate270 | Rotate90FlipH | Rotate270FlipH)
}

fn from_exif(meta: &mut Meta, exif: &exif::Exif) {
    let text = |tag| {
        let field = exif.get_field(tag, In::PRIMARY)?;
        let Value::Ascii(parts) = &field.value else {
            return None;
        };
        let text = String::from_utf8_lossy(parts.first()?);
        let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
        (!text.is_empty()).then(|| text.to_string())
    };
    let number = |tag| match &exif.get_field(tag, In::PRIMARY)?.value {
        Value::Rational(v) => v.first().map(|r| r.to_f64()),
        other => other.get_uint(0).map(f64::from),
    };
    let degrees = |tag, side, negative: &str| {
        let Value::Rational(v) = &exif.get_field(tag, In::PRIMARY)?.value else {
            return None;
        };
        let part = |i: usize| v.get(i).map_or(0.0, |r| r.to_f64());
        let value = part(0) + part(1) / 60.0 + part(2) / 3600.0;
        let sign = if text(side).is_some_and(|s| s.eq_ignore_ascii_case(negative)) {
            -1.0
        } else {
            1.0
        };
        place(value * sign)
    };
    meta.taken = text(Tag::DateTimeOriginal)
        .or_else(|| text(Tag::DateTime))
        .and_then(|t| date(&t));
    meta.camera = camera(
        &text(Tag::Make).unwrap_or_default(),
        &text(Tag::Model).unwrap_or_default(),
    );
    meta.lens = text(Tag::LensModel).unwrap_or_default();
    meta.iso = number(Tag::PhotographicSensitivity).map(|v| v as u32);
    meta.aperture = positive(number(Tag::FNumber));
    meta.shutter = positive(number(Tag::ExposureTime));
    meta.focal = positive(number(Tag::FocalLength));
    meta.lat = degrees(Tag::GPSLatitude, Tag::GPSLatitudeRef, "S");
    meta.lon = degrees(Tag::GPSLongitude, Tag::GPSLongitudeRef, "W");
    meta.creator = text(Tag::Artist).unwrap_or_default();
    meta.copyright = text(Tag::Copyright).unwrap_or_default();
    meta.caption = text(Tag::ImageDescription).unwrap_or_default();
}

fn positive(v: Option<f64>) -> Option<f64> {
    v.filter(|v| v.is_finite() && *v > 0.0)
}

fn place(v: f64) -> Option<f64> {
    (v.is_finite() && v != 0.0 && v.abs() <= 180.0).then_some(v)
}

/// `2026:12:28 14:03:59` to `2026-12-28T14:03:59`.
fn date(text: &str) -> Option<String> {
    let b = text.as_bytes();
    let digits = |r: std::ops::Range<usize>| b.get(r)?.iter().all(u8::is_ascii_digit).then_some(());
    digits(0..4).and(digits(5..7)).and(digits(8..10))?;
    if text.starts_with("0000") || &text[5..7] == "00" {
        return None;
    }
    let time = match digits(11..13).and(digits(14..16)).and(digits(17..19)) {
        Some(()) => format!("{}:{}:{}", &text[11..13], &text[14..16], &text[17..19]),
        None => "00:00:00".into(),
    };
    Some(format!(
        "{}-{}-{}T{time}",
        &text[..4],
        &text[5..7],
        &text[8..10]
    ))
}

/// Joins maker and model without saying the maker twice.
fn camera(make: &str, model: &str) -> String {
    let (make, model) = (make.trim(), model.trim());
    let first = make.split_whitespace().next().unwrap_or_default();
    if first.is_empty() || model.to_lowercase().starts_with(&first.to_lowercase()) {
        model.into()
    } else if model.is_empty() {
        make.into()
    } else {
        // "NIKON CORPORATION" and the like.
        let name = if first.len() > 3 && first.chars().all(|c| !c.is_lowercase()) {
            let (a, rest) = first.split_at(1);
            format!("{a}{}", rest.to_lowercase())
        } else {
            first.into()
        };
        format!("{name} {model}")
    }
}

fn read_raw(path: &Path) -> Result<Meta, String> {
    let text = |e: rawler::RawlerError| e.to_string();
    let source = RawSource::new_lazy(path).map_err(|e| e.to_string())?;
    let decoder = rawler::get_decoder(&source).map_err(text)?;
    let params = RawDecodeParams::default();
    let found = decoder.raw_metadata(&source, &params).map_err(text)?;
    let raw = decoder.raw_image(&source, &params, true).map_err(text)?;
    let area = raw
        .crop_area
        .or(raw.active_area)
        .map_or((raw.width, raw.height), |r| (r.d.w, r.d.h));
    let turned = raw
        .orientation
        .and_then(|o| Orientation::from_exif(o.to_u16() as u8))
        .is_some_and(sideways);
    let (w, h) = if turned { (area.1, area.0) } else { area };
    let exif = found.exif;
    let number = |r: &rawler::formats::tiff::Rational| r.n as f64 / r.d.max(1) as f64;
    let gps = exif.gps.as_ref();
    let degrees = |v: Option<&[rawler::formats::tiff::Rational; 3]>, side: Option<&String>, neg| {
        let v = v?;
        let value = number(&v[0]) + number(&v[1]) / 60.0 + number(&v[2]) / 3600.0;
        place(if side.is_some_and(|s| s.starts_with(neg)) {
            -value
        } else {
            value
        })
    };
    let mut meta = Meta {
        width: w as u32,
        height: h as u32,
        taken: exif
            .date_time_original
            .as_ref()
            .or(exif.create_date.as_ref())
            .and_then(|t| date(t)),
        camera: camera(&found.make, &found.model),
        lens: exif
            .lens_model
            .clone()
            .or(found.lens.map(|l| l.lens_model))
            .unwrap_or_default()
            .trim()
            .into(),
        iso: exif
            .iso_speed_ratings
            .map(u32::from)
            .filter(|v| *v > 0 && *v < 65535)
            .or(exif.recommended_exposure_index)
            .or(exif.iso_speed),
        aperture: positive(exif.fnumber.as_ref().map(number)),
        shutter: positive(exif.exposure_time.as_ref().map(number)),
        focal: positive(exif.focal_length.as_ref().map(number)),
        lat: degrees(
            gps.and_then(|g| g.gps_latitude.as_ref()),
            gps.and_then(|g| g.gps_latitude_ref.as_ref()),
            'S',
        ),
        lon: degrees(
            gps.and_then(|g| g.gps_longitude.as_ref()),
            gps.and_then(|g| g.gps_longitude_ref.as_ref()),
            'W',
        ),
        creator: exif.artist.unwrap_or_default(),
        copyright: exif.copyright.unwrap_or_default(),
        rating: found.rating.unwrap_or(0).min(5) as u8,
        ..Meta::default()
    };
    if let Ok(Some(xmp)) = decoder.xpacket(&source, &params) {
        merge_xmp(&mut meta, &String::from_utf8_lossy(&xmp));
    }
    Ok(meta)
}

/// How the preview inside a RAW file has to be turned.
pub fn raw_turn(path: &Path) -> Orientation {
    let find = || {
        let source = RawSource::new_lazy(path).ok()?;
        let decoder = rawler::get_decoder(&source).ok()?;
        let raw = decoder
            .raw_image(&source, &RawDecodeParams::default(), true)
            .ok()?;
        Orientation::from_exif(raw.orientation?.to_u16() as u8)
    };
    find().unwrap_or(Orientation::NoTransforms)
}

/* ---------- XMP: ratings, titles and keywords, also from other apps ---------- */

const XMP_NS: &str = "http://ns.adobe.com/xap/1.0/";
const DC_NS: &str = "http://purl.org/dc/elements/1.1/";

/// Other photo apps keep their notes in `photo.xmp` or `photo.nef.xmp`.
fn sidecar(path: &Path) -> Option<String> {
    let mut full = path.as_os_str().to_owned();
    full.push(".xmp");
    [PathBuf::from(full), path.with_extension("xmp")]
        .iter()
        .find_map(|p| std::fs::read_to_string(p).ok())
}

/// Finds the XMP part of a JPEG, which sits near the start of the file.
fn jpeg_xmp(path: &Path) -> Option<String> {
    let mut head = Vec::new();
    File::open(path)
        .ok()?
        .take(512 * 1024)
        .read_to_end(&mut head)
        .ok()?;
    let mut at = 2;
    while head.get(at) == Some(&0xff) {
        let size = u16::from_be_bytes([*head.get(at + 2)?, *head.get(at + 3)?]) as usize;
        let body = head.get(at + 4..at + 2 + size)?;
        let name = b"http://ns.adobe.com/xap/1.0/\0";
        if head[at + 1] == 0xe1 && body.starts_with(name) {
            return String::from_utf8(body[name.len()..].to_vec()).ok();
        }
        if head[at + 1] == 0xda {
            return None;
        }
        at += 2 + size;
    }
    None
}

fn merge_xmp(meta: &mut Meta, text: &str) {
    let text = text.trim_matches(|c: char| c == '\0' || c == '\u{feff}' || c.is_whitespace());
    let Ok(doc) = roxmltree::Document::parse(text) else {
        return;
    };
    let list = |name: &str| -> Vec<String> {
        doc.descendants()
            .filter(|n| n.has_tag_name((DC_NS, name)))
            .flat_map(|n| n.descendants().filter(|c| c.tag_name().name() == "li"))
            .filter_map(|li| li.text())
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect()
    };
    let rating = doc.descendants().find_map(|n| {
        n.attribute((XMP_NS, "Rating")).or_else(|| {
            n.has_tag_name((XMP_NS, "Rating"))
                .then(|| n.text())
                .flatten()
        })
    });
    if let Some(stars) = rating.and_then(|r| r.trim().parse::<f32>().ok()) {
        meta.rating = stars.clamp(0.0, 5.0) as u8;
    }
    for word in list("subject") {
        if !meta.keywords.contains(&word) {
            meta.keywords.push(word);
        }
    }
    let first = |name| list(name).into_iter().next();
    if let Some(v) = first("title") {
        meta.title = v;
    }
    if let Some(v) = first("description") {
        meta.caption = v;
    }
    if let Some(v) = first("creator") {
        meta.creator = v;
    }
    if let Some(v) = first("rights") {
        meta.copyright = v;
    }
}

pub fn write_xmp(meta: &Meta) -> String {
    let esc = |s: &str| {
        s.chars()
            .filter(|c| !c.is_control() || *c == '\n')
            .collect::<String>()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    };
    let list = |name: &str, kind: &str, items: &[&str]| {
        let lang = if kind == "Alt" {
            " xml:lang=\"x-default\""
        } else {
            ""
        };
        let items: String = items
            .iter()
            .filter(|i| !i.is_empty())
            .map(|i| format!("<rdf:li{lang}>{}</rdf:li>", esc(i)))
            .collect();
        if items.is_empty() {
            items
        } else {
            format!("<dc:{name}><rdf:{kind}>{items}</rdf:{kind}></dc:{name}>")
        }
    };
    let words: Vec<&str> = meta.keywords.iter().map(String::as_str).collect();
    let body = [
        list("title", "Alt", &[&meta.title]),
        list("description", "Alt", &[&meta.caption]),
        list("creator", "Seq", &[&meta.creator]),
        list("rights", "Alt", &[&meta.copyright]),
        list("subject", "Bag", &words),
    ]
    .concat();
    format!(
        "<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\
         <x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\
         <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\
         <rdf:Description rdf:about=\"\" xmlns:xmp=\"{XMP_NS}\" xmlns:dc=\"{DC_NS}\" \
         xmp:Rating=\"{}\" xmp:CreatorTool=\"WillaPhoto\">{body}</rdf:Description>\
         </rdf:RDF></x:xmpmeta><?xpacket end=\"w\"?>",
        meta.rating
    )
}

/* ---------- EXIF for exported files ---------- */

enum Field {
    Text(String),
    Short(u16),
    Long(u32),
    Ratio(Vec<(u32, u32)>),
}

fn ratio(v: f64) -> (u32, u32) {
    if v > 0.0 && v < 0.3 {
        let per = (1.0 / v).round();
        if (1.0 / per - v).abs() / v < 0.01 {
            return (1, per as u32);
        }
    }
    ((v * 10000.0).round().min(4e9) as u32, 10000)
}

/// Appends one directory of fields. Long values follow the directory.
fn directory(out: &mut Vec<u8>, mut fields: Vec<(u16, Field)>) {
    fields.sort_by_key(|f| f.0);
    let mut data_at = out.len() + 2 + fields.len() * 12 + 4;
    let mut data = Vec::new();
    out.extend((fields.len() as u16).to_le_bytes());
    for (tag, field) in fields {
        let (kind, count, bytes): (u16, usize, Vec<u8>) = match field {
            Field::Text(s) => {
                let mut b = s.into_bytes();
                b.push(0);
                (2, b.len(), b)
            }
            Field::Short(v) => (3, 1, v.to_le_bytes().to_vec()),
            Field::Long(v) => (4, 1, v.to_le_bytes().to_vec()),
            Field::Ratio(v) => {
                let b = v
                    .iter()
                    .flat_map(|(n, d)| [n.to_le_bytes(), d.to_le_bytes()].concat())
                    .collect();
                (5, v.len(), b)
            }
        };
        out.extend(tag.to_le_bytes());
        out.extend(kind.to_le_bytes());
        out.extend((count as u32).to_le_bytes());
        if bytes.len() <= 4 {
            out.extend(&bytes);
            out.extend(std::iter::repeat_n(0, 4 - bytes.len()));
        } else {
            out.extend((data_at as u32).to_le_bytes());
            data_at += bytes.len() + bytes.len() % 2;
            data.extend(&bytes);
            data.extend(std::iter::repeat_n(0, bytes.len() % 2));
        }
    }
    out.extend([0; 4]);
    out.extend(data);
}

/// An EXIF block for a finished picture, which is always upright.
pub fn write_exif(meta: &Meta, (w, h): (u32, u32), srgb: bool) -> Vec<u8> {
    use Field::*;
    let stamp = meta.taken.as_ref().map(|t| {
        let t = t.replacen('-', ":", 2).replace('T', " ");
        t.chars().take(19).collect::<String>()
    });
    let mut inner = vec![
        (0xa001, Short(if srgb { 1 } else { 0xffff })),
        (0xa002, Long(w)),
        (0xa003, Long(h)),
    ];
    let mut add = |tag, v: Option<Field>| inner.extend(v.map(|v| (tag, v)));
    add(0x829a, meta.shutter.map(|v| Ratio(vec![ratio(v)])));
    add(0x829d, meta.aperture.map(|v| Ratio(vec![ratio(v)])));
    add(0x8827, meta.iso.map(|v| Short(v.min(65535) as u16)));
    add(0x9003, stamp.clone().map(Text));
    add(0x920a, meta.focal.map(|v| Ratio(vec![ratio(v)])));
    add(
        0xa434,
        (!meta.lens.is_empty()).then(|| Text(meta.lens.clone())),
    );
    let mut gps = Vec::new();
    if let (Some(lat), Some(lon)) = (meta.lat, meta.lon) {
        let parts = |v: f64| {
            let v = v.abs();
            let minutes = v.fract() * 60.0;
            Ratio(vec![
                (v.trunc() as u32, 1),
                (minutes.trunc() as u32, 1),
                ((minutes.fract() * 60.0 * 10000.0).round() as u32, 10000),
            ])
        };
        let side = |v: f64, pos: &str, neg: &str| Text(if v < 0.0 { neg } else { pos }.into());
        gps = vec![
            (1, side(lat, "N", "S")),
            (2, parts(lat)),
            (3, side(lon, "E", "W")),
            (4, parts(lon)),
        ];
    }
    let mut main = vec![
        (0x0112, Short(1)),
        (0x0131, Text("WillaPhoto".into())),
        (0x8769, Long(0)),
    ];
    for (tag, text) in [
        (0x010e, &meta.caption),
        (0x0110, &meta.camera),
        (0x013b, &meta.creator),
        (0x8298, &meta.copyright),
    ] {
        if !text.is_empty() {
            main.push((tag, Text(text.clone())));
        }
    }
    main.extend(stamp.map(|s| (0x0132, Text(s))));
    if !gps.is_empty() {
        main.push((0x8825, Long(0)));
    }
    // The first directory has to know where the others start, so it is laid out twice.
    let build = |exif_at: u32, gps_at: u32, main: Vec<(u16, Field)>| {
        let mut out = b"II*\0\x08\0\0\0".to_vec();
        let main = main
            .into_iter()
            .map(|(tag, f)| match tag {
                0x8769 => (tag, Long(exif_at)),
                0x8825 => (tag, Long(gps_at)),
                _ => (tag, f),
            })
            .collect();
        directory(&mut out, main);
        out
    };
    let copy = main
        .iter()
        .map(|(t, f)| {
            let f = match f {
                Text(s) => Text(s.clone()),
                Short(v) => Short(*v),
                Long(v) => Long(*v),
                Ratio(v) => Ratio(v.clone()),
            };
            (*t, f)
        })
        .collect();
    let exif_at = build(0, 0, copy).len();
    let mut tail = vec![0; exif_at];
    directory(&mut tail, inner);
    let gps_at = tail.len();
    if !gps.is_empty() {
        directory(&mut tail, gps);
    }
    let mut out = build(exif_at as u32, gps_at as u32, main);
    out.extend(&tail[exif_at..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Meta {
        Meta {
            width: 60,
            height: 40,
            taken: Some("2026-12-28T14:03:59".into()),
            camera: "Nikon Z 6".into(),
            lens: "NIKKOR Z 50mm f/1.8 S".into(),
            iso: Some(400),
            aperture: Some(1.8),
            shutter: Some(1.0 / 250.0),
            focal: Some(50.0),
            lat: Some(-33.8568),
            lon: Some(151.2153),
            creator: "Zoë".into(),
            copyright: "(c) Zoë".into(),
            title: "Dogs & <rugs>".into(),
            caption: "Willa \"shakes\"".into(),
            rating: 4,
            keywords: vec!["dog".into(), "golden retriever".into()],
        }
    }

    #[test]
    fn exported_exif_reads_back() {
        let meta = sample();
        let block = write_exif(&meta, (60, 40), true);
        let found = exif::Reader::new().read_raw(block).unwrap();
        let mut back = Meta::default();
        from_exif(&mut back, &found);
        assert_eq!(back.taken, meta.taken);
        assert_eq!(back.camera, meta.camera);
        assert_eq!(back.lens, meta.lens);
        assert_eq!(back.iso, meta.iso);
        assert_eq!(back.aperture, meta.aperture);
        assert_eq!(back.shutter, meta.shutter);
        assert_eq!(back.creator, meta.creator);
        assert!((back.lat.unwrap() - meta.lat.unwrap()).abs() < 1e-5);
        assert!((back.lon.unwrap() - meta.lon.unwrap()).abs() < 1e-5);
    }

    #[test]
    fn exported_xmp_reads_back() {
        let meta = sample();
        let mut back = Meta::default();
        merge_xmp(&mut back, &write_xmp(&meta));
        assert_eq!(back.title, meta.title);
        assert_eq!(back.caption, meta.caption);
        assert_eq!(back.rating, 4);
        assert_eq!(back.keywords, meta.keywords);
    }

    #[test]
    fn reads_notes_of_other_apps_beside_the_photo() {
        let dir = tempfile::tempdir().unwrap();
        let photo = dir.path().join("a.png");
        image::RgbImage::new(6, 4).save(&photo).unwrap();
        let xmp = r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
            <rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
            <xmp:Rating>3</xmp:Rating><dc:subject><rdf:Bag><rdf:li>beach</rdf:li></rdf:Bag></dc:subject>
            </rdf:Description></rdf:RDF></x:xmpmeta>"#;
        std::fs::write(dir.path().join("a.png.xmp"), xmp).unwrap();
        let meta = read(&photo).unwrap();
        assert_eq!((meta.width, meta.height), (6, 4));
        assert_eq!((meta.rating, meta.keywords), (3, vec!["beach".to_string()]));
    }

    #[test]
    fn camera_names_and_dates_are_tidy() {
        assert_eq!(camera("NIKON CORPORATION", "NIKON Z 6"), "NIKON Z 6");
        assert_eq!(camera("SONY", "ILCE-7M4"), "Sony ILCE-7M4");
        assert_eq!(camera("", "Pixel"), "Pixel");
        assert_eq!(date("0000:00:00 00:00:00"), None);
        assert_eq!(date("    "), None);
        assert_eq!(date("2026:01:02").as_deref(), Some("2026-01-02T00:00:00"));
        assert_eq!(date("日本語日本語日本語"), None);
    }
}
