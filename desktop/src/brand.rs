//! Nori Fold: the desktop identity from the original brand workshop.
//! The geometry and colours mirror the canonical `brand/nori-fold.*` assets.
use std::borrow::Cow;
use std::sync::Arc;

use gpui_kit::{AssetSource, Result, SharedString};

/// Asset path used by GPUI images for the simplified Nori Fold small mark.
pub const MARK_PATH: &str = "brand/nori-fold-mark.svg";

/// Nori Fold palette tokens from the brand workshop.
pub const INK: u32 = 0x163F37;
pub const ORANGE: u32 = 0xF36E47;
pub const CREAM: u32 = 0xFFFDF0;
pub const MINT: u32 = 0xDAEDE1;
pub const PAGE: u32 = 0xFAF8F1;
pub const BORDER: u32 = 0xDADACF;

pub const MARK_SVG: &str = include_str!("../assets/nori-fold-mark.svg");

pub const MARK_128: &[u8] = include_bytes!("../assets/nori-fold-mark-128.png");
pub const MARK_256: &[u8] = include_bytes!("../assets/nori-fold-mark-256.png");
#[cfg(test)]
pub const MARK_16: &[u8] = include_bytes!("../assets/nori-fold-mark-16.png");
#[cfg(test)]
pub const MARK_32: &[u8] = include_bytes!("../assets/nori-fold-mark-32.png");
#[cfg(test)]
pub const MARK_48: &[u8] = include_bytes!("../assets/nori-fold-mark-48.png");
#[cfg(test)]
pub const MARK_64: &[u8] = include_bytes!("../assets/nori-fold-mark-64.png");
#[cfg(test)]
pub const MARK_512: &[u8] = include_bytes!("../assets/nori-fold-mark-512.png");
#[cfg(test)]
pub const MARK_1024: &[u8] = include_bytes!("../assets/nori-fold-mark-1024.png");

/// The app's asset source: the canonical mark first, then the bundled GPUI icons.
pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        if path == MARK_PATH {
            return Ok(Some(Cow::Borrowed(MARK_SVG.as_bytes())));
        }
        gpui_kit::assets::Assets.load(path)
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut paths = gpui_kit::assets::Assets.list(path)?;
        if MARK_PATH.starts_with(path) {
            paths.push(MARK_PATH.into());
        }
        Ok(paths)
    }
}

fn decode(bytes: &[u8]) -> Option<image::RgbaImage> {
    image::load_from_memory(bytes)
        .ok()
        .map(|image| image.into_rgba8())
}

/// The Nori Fold icon for platforms that accept a window icon in `WindowOptions`.
pub fn window_icon() -> Option<Arc<image::RgbaImage>> {
    decode(MARK_128).map(Arc::new)
}

/// The Nori Fold menu bar or tray icon, rendered at the requested square size.
pub fn tray_icon(size: u32) -> Option<image::RgbaImage> {
    let image = decode(MARK_256)?;
    if (image.width(), image.height()) == (size, size) {
        return Some(image);
    }
    Some(image::imageops::resize(
        &image,
        size,
        size,
        image::imageops::FilterType::Lanczos3,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mark_uses_the_workshop_nori_fold_geometry() {
        assert!(MARK_SVG.contains("rx=\"15\" fill=\"#163F37\""));
        assert!(MARK_SVG.contains(
            "fill=\"#FFFDF0\" d=\"M7 42L24 12Q32 1 40 12L57 42Q62 55 49 55H15Q2 55 7 42\""
        ));
        assert!(
            MARK_SVG
                .contains("x=\"15\" y=\"28\" width=\"34\" height=\"29\" rx=\"5\" fill=\"#163F37\"")
        );
        assert!(MARK_SVG.contains("transform=\"translate(32 42)\" d=\"M-10 0l7 7 13 -14\""));
        assert!(MARK_SVG.contains(
            "fill=\"none\" stroke=\"#FFFFFF\" stroke-width=\"6\" stroke-linecap=\"round\""
        ));
        assert!(!MARK_SVG.contains("#5b2a57"));
        assert!(!MARK_SVG.contains("#f3b23c"));
    }

    #[test]
    fn palette_matches_the_canonical_nori_fold_tokens() {
        assert_eq!(
            (INK, ORANGE, CREAM, MINT, PAGE, BORDER),
            (0x163F37, 0xF36E47, 0xFFFDF0, 0xDAEDE1, 0xFAF8F1, 0xDADACF)
        );
    }

    #[test]
    fn asset_source_serves_the_mark_and_keeps_bundled_icons() {
        let assets = Assets;
        let loaded = assets.load(MARK_PATH).unwrap().unwrap();
        assert_eq!(loaded.as_ref(), MARK_SVG.as_bytes());
        assert!(assets.load("icons/search.svg").unwrap().is_some());
        assert!(
            assets
                .list("brand/")
                .unwrap()
                .iter()
                .any(|path| path.as_ref() == MARK_PATH)
        );
        assert!(!assets.list("icons/").unwrap().is_empty());
    }

    #[test]
    fn raster_marks_keep_the_workshop_colours() {
        for (bytes, size) in [
            (MARK_16, 16),
            (MARK_32, 32),
            (MARK_48, 48),
            (MARK_64, 64),
            (MARK_128, 128),
            (MARK_256, 256),
            (MARK_512, 512),
            (MARK_1024, 1024),
        ] {
            let image = decode(bytes).unwrap();
            assert_eq!((image.width(), image.height()), (size, size));
        }
        let image = decode(MARK_64).unwrap();
        assert_eq!(image.get_pixel(0, 0).0[3], 0);
        assert_eq!(image.get_pixel(32, 10).0, [0xFF, 0xFD, 0xF0, 0xFF]);
        assert_eq!(image.get_pixel(32, 54).0, [0x16, 0x3F, 0x37, 0xFF]);
        assert_eq!(image.get_pixel(35, 42).0, [0xFF, 0xFF, 0xFF, 0xFF]);
        let large = decode(MARK_1024).unwrap();
        assert_eq!(large.get_pixel(0, 0).0[3], 0);
        assert_eq!(large.get_pixel(512, 160).0, [0xFF, 0xFD, 0xF0, 0xFF]);
        assert_eq!(large.get_pixel(512, 864).0, [0x16, 0x3F, 0x37, 0xFF]);
    }

    #[test]
    fn raster_marks_keep_a_legible_white_tick_at_small_sizes() {
        for (bytes, minimum) in [(MARK_16, 3), (MARK_48, 20), (MARK_64, 40)] {
            let image = decode(bytes).unwrap();
            let white = image
                .pixels()
                .filter(|pixel| {
                    let [r, g, b, a] = pixel.0;
                    r >= 242 && g >= 242 && b >= 242 && a >= 200
                })
                .count();
            assert!(
                white >= minimum,
                "expected at least {minimum} white tick pixels, found {white}"
            );
        }
        let image = decode(MARK_16).unwrap();
        assert!(
            image
                .pixels()
                .any(|pixel| pixel.0 == [0xFF, 0xFF, 0xFF, 0xFF])
        );
    }

    #[test]
    fn window_and_tray_icons_use_the_mark() {
        let window = window_icon().unwrap();
        assert_eq!((window.width(), window.height()), (128, 128));
        let tray = tray_icon(36).unwrap();
        assert_eq!((tray.width(), tray.height()), (36, 36));
        assert_eq!(tray.as_raw().len(), 36 * 36 * 4);
        assert!(tray.pixels().any(|pixel| pixel.0[3] > 0));
    }
}
