//! The Nori Fold palette, matching the web app and the icon.
use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::{App, Hsla, Window, WindowAppearance, rgb};

use crate::brand;

#[derive(Clone, Copy)]
pub struct Palette {
    pub bg: Hsla,
    pub panel: Hsla,
    pub fg: Hsla,
    pub muted: Hsla,
    pub line: Hsla,
    /// Nori ink in light mode, umeboshi orange in dark mode: primary actions.
    pub accent: Hsla,
    pub on_accent: Hsla,
    pub accent_soft: Hsla,
    /// Umeboshi: the highlighted tick and only the highlight.
    pub tick: Hsla,
    pub warn: Hsla,
    pub ok: Hsla,
}

fn hex(value: u32) -> Hsla {
    rgb(value).into()
}

impl Palette {
    pub fn light() -> Self {
        Self {
            bg: hex(brand::PAGE),
            panel: hex(brand::MINT),
            fg: hex(brand::INK),
            muted: hex(0x4f6a60),
            line: hex(brand::BORDER),
            accent: hex(brand::INK),
            on_accent: hex(brand::CREAM),
            accent_soft: hex(brand::INK).opacity(0.15),
            tick: hex(brand::ORANGE),
            warn: hex(0xb3261e),
            ok: hex(0x2e7d52),
        }
    }

    pub fn dark() -> Self {
        Self {
            bg: hex(0x0e2a24),
            panel: hex(brand::INK),
            fg: hex(brand::CREAM),
            muted: hex(0xa9c6bc),
            line: hex(0x2b5a50),
            accent: hex(brand::ORANGE),
            on_accent: hex(brand::INK),
            accent_soft: hex(brand::ORANGE).opacity(0.15),
            tick: hex(brand::ORANGE),
            warn: hex(0xff9a7a),
            ok: hex(0x7fd1ae),
        }
    }

    pub fn for_window(window: &Window) -> Self {
        if is_dark(window) {
            Self::dark()
        } else {
            Self::light()
        }
    }

    /// Hovered or checked tick: accent fill with a highlight ring and on-accent glyph.
    pub fn hover_tick(&self) -> (Hsla, Hsla, Hsla) {
        (self.accent, self.tick, self.on_accent)
    }

    pub fn priority(&self, priority: u8) -> Hsla {
        match priority {
            1 => hex(0xd9483b),
            2 => hex(0xe8912d),
            3 => hex(0x3b82d9),
            _ => self.muted,
        }
    }
}

fn is_dark(window: &Window) -> bool {
    matches!(
        window.appearance(),
        WindowAppearance::Dark | WindowAppearance::VibrantDark
    )
}

/// Makes the component library's inputs and buttons match, following the system appearance.
pub fn apply(window: &mut Window, cx: &mut App) {
    let p = Palette::for_window(window);
    let mode = if is_dark(window) {
        ThemeMode::Dark
    } else {
        ThemeMode::Light
    };
    Theme::change(mode, Some(window), cx);
    let theme = Theme::global_mut(cx);
    theme.background = p.bg;
    theme.foreground = p.fg;
    theme.muted_foreground = p.muted;
    theme.border = p.line;
    theme.input = p.line;
    theme.primary = p.accent;
    theme.primary_foreground = p.on_accent;
    theme.ring = p.accent;
    theme.button_primary = p.accent;
    theme.button_primary_foreground = p.on_accent;
    theme.button_primary_hover = p.accent.opacity(0.9);
    theme.button_primary_active = p.accent.opacity(0.8);
    theme.title_bar = p.panel;
    theme.title_bar_border = p.line;
    window.refresh();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn light_palette_uses_the_canonical_nori_fold_colours() {
        let p = Palette::light();
        assert_eq!(p.bg, hex(0xFAF8F1));
        assert_eq!(p.panel, hex(0xDAEDE1));
        assert_eq!(p.fg, hex(0x163F37));
        assert_eq!(p.muted, hex(0x4F6A60));
        assert_eq!(p.line, hex(0xDADACF));
        assert_eq!(p.accent, hex(0x163F37));
        assert_eq!(p.on_accent, hex(0xFFFDF0));
        assert_eq!(p.tick, hex(0xF36E47));
        assert_eq!(p.warn, hex(0xB3261E));
        assert_eq!(p.ok, hex(0x2E7D52));
    }

    #[test]
    fn dark_palette_matches_the_web_app() {
        let p = Palette::dark();
        assert_eq!(p.bg, hex(0x0E2A24));
        assert_eq!(p.panel, hex(0x163F37));
        assert_eq!(p.fg, hex(0xFFFDF0));
        assert_eq!(p.muted, hex(0xA9C6BC));
        assert_eq!(p.line, hex(0x2B5A50));
        assert_eq!(p.accent, hex(0xF36E47));
        assert_eq!(p.on_accent, hex(0x163F37));
        assert_eq!(p.tick, hex(0xF36E47));
        assert_eq!(p.warn, hex(0xFF9A7A));
        assert_eq!(p.ok, hex(0x7FD1AE));
    }

    #[test]
    fn neither_palette_keeps_the_old_plum_and_yuzu_accent() {
        for p in [Palette::light(), Palette::dark()] {
            assert_ne!(p.accent, hex(0x7a3a74));
            assert_ne!(p.accent, hex(0xd896cf));
            assert_ne!(p.tick, hex(0xf3b23c));
        }
    }

    fn srgb_luminance(hex: u32) -> f32 {
        let channels = [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
        let linear = channels.map(|value| {
            let s = value as f32 / 255.0;
            if s <= 0.04045 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            }
        });
        0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }

    fn contrast(a: u32, b: u32) -> f32 {
        let (high, low) = if srgb_luminance(a) > srgb_luminance(b) {
            (srgb_luminance(a), srgb_luminance(b))
        } else {
            (srgb_luminance(b), srgb_luminance(a))
        };
        (high + 0.05) / (low + 0.05)
    }

    #[test]
    fn hover_tick_keeps_readable_contrast_in_both_themes() {
        let light = Palette::light();
        let (bg, border, fg) = light.hover_tick();
        assert_eq!(
            (bg, border, fg),
            (hex(brand::INK), hex(brand::ORANGE), hex(brand::CREAM))
        );
        assert!(contrast(brand::INK, brand::CREAM) >= 7.0);

        let dark = Palette::dark();
        let (bg, border, fg) = dark.hover_tick();
        assert_eq!(
            (bg, border, fg),
            (hex(brand::ORANGE), hex(brand::ORANGE), hex(brand::INK))
        );
        assert!(contrast(brand::ORANGE, brand::INK) >= 3.0);
        // The previous light hover pair (cream on orange) was below 3:1.
        assert!(contrast(brand::ORANGE, brand::CREAM) < 3.0);
    }
}
