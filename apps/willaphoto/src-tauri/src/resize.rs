//! Making pictures smaller, in linear light so that fine bright detail keeps its brightness.

use rayon::prelude::*;

#[derive(Clone, Copy)]
pub enum Filter {
    /// Smooth, never overshoots. For previews.
    Triangle,
    /// Crisper. For exported files.
    CatmullRom,
}

impl Filter {
    fn support(self) -> f32 {
        match self {
            Filter::Triangle => 1.0,
            Filter::CatmullRom => 2.0,
        }
    }

    fn at(self, x: f32) -> f32 {
        let x = x.abs();
        match self {
            Filter::Triangle => (1.0 - x).max(0.0),
            Filter::CatmullRom if x < 1.0 => 1.5 * x * x * x - 2.5 * x * x + 1.0,
            Filter::CatmullRom if x < 2.0 => -0.5 * x * x * x + 2.5 * x * x - 4.0 * x + 2.0,
            Filter::CatmullRom => 0.0,
        }
    }
}

/// For each output position, the first input position and the weights from there on.
fn weights(from: usize, to: usize, filter: Filter) -> Vec<(usize, Vec<f32>)> {
    let ratio = from as f32 / to as f32;
    let scale = ratio.max(1.0);
    let reach = filter.support() * scale;
    (0..to)
        .map(|i| {
            let center = (i as f32 + 0.5) * ratio - 0.5;
            let first = (center - reach).ceil().max(0.0) as usize;
            let last = ((center + reach).floor() as usize).min(from - 1);
            let mut w: Vec<f32> = (first..=last)
                .map(|j| filter.at((j as f32 - center) / scale))
                .collect();
            let sum: f32 = w.iter().sum();
            w.iter_mut().for_each(|v| *v /= sum);
            (first, w)
        })
        .collect()
}

/// Resizes an RGB picture. `row` fills a buffer with one linear row of the original.
pub fn resize(
    (w, h): (usize, usize),
    (to_w, to_h): (usize, usize),
    filter: Filter,
    row: impl Fn(usize, &mut [f32]) + Sync,
) -> Vec<f32> {
    let across = weights(w, to_w, filter);
    let mut narrow = vec![0f32; to_w * 3 * h];
    narrow.par_chunks_mut(to_w * 3).enumerate().for_each_init(
        || vec![0f32; w * 3],
        |line, (y, out)| {
            row(y, line);
            for (out, (first, weights)) in out.as_chunks_mut::<3>().0.iter_mut().zip(&across) {
                let mut sum = [0f32; 3];
                for (px, k) in line[first * 3..].as_chunks::<3>().0.iter().zip(weights) {
                    for c in 0..3 {
                        sum[c] += px[c] * k;
                    }
                }
                out.copy_from_slice(&sum);
            }
        },
    );
    let down = weights(h, to_h, filter);
    let mut out = vec![0f32; to_w * 3 * to_h];
    out.par_chunks_mut(to_w * 3)
        .zip(&down)
        .for_each(|(out, (first, weights))| {
            for (line, k) in narrow[first * to_w * 3..]
                .chunks_exact(to_w * 3)
                .zip(weights)
            {
                for (o, v) in out.iter_mut().zip(line) {
                    *o += v * k;
                }
            }
        });
    out
}

/// The size that fits a long edge, never larger than the original.
pub fn fit((w, h): (usize, usize), edge: usize) -> (usize, usize) {
    let long = w.max(h);
    if edge == 0 || long <= edge {
        return (w, h);
    }
    let side = |v: usize| ((v * edge) as f64 / long as f64).round().max(1.0) as usize;
    (side(w), side(h))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_flat_color_and_the_average() {
        for filter in [Filter::Triangle, Filter::CatmullRom] {
            let out = resize((101, 67), (20, 13), filter, |_, row| row.fill(0.25));
            assert!(out.iter().all(|v| (v - 0.25).abs() < 1e-4));
        }
        let ramp = |_: usize, row: &mut [f32]| {
            for (x, px) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                px.fill(x as f32 / 99.0);
            }
        };
        let out = resize((100, 10), (10, 1), Filter::Triangle, ramp);
        let mean = out.iter().sum::<f32>() / out.len() as f32;
        assert!((mean - 0.5).abs() < 0.01);
    }

    #[test]
    fn fits_the_long_edge() {
        assert_eq!(fit((6000, 4000), 1500), (1500, 1000));
        assert_eq!(fit((4000, 6000), 1500), (1000, 1500));
        assert_eq!(fit((800, 600), 1500), (800, 600));
        assert_eq!(fit((800, 600), 0), (800, 600));
    }
}
