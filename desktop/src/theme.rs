//! The tickumami palette, matching the web app and the icon.
use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::{App, Hsla, Window, WindowAppearance, rgb};

#[derive(Clone, Copy)]
pub struct Palette {
    pub bg: Hsla,
    pub panel: Hsla,
    pub fg: Hsla,
    pub muted: Hsla,
    pub line: Hsla,
    /// Plum: selection and primary actions.
    pub accent: Hsla,
    pub on_accent: Hsla,
    pub accent_soft: Hsla,
    /// Yuzu: the tick, and only the tick.
    pub tick: Hsla,
    pub warn: Hsla,
    pub ok: Hsla,
}

fn hex(value: u32) -> Hsla {
    rgb(value).into()
}

impl Palette {
    pub fn for_window(window: &Window) -> Self {
        if is_dark(window) {
            Self {
                bg: hex(0x1b181d),
                panel: hex(0x231f26),
                fg: hex(0xece8ee),
                muted: hex(0x9c93a0),
                line: hex(0x37313b),
                accent: hex(0xd896cf),
                on_accent: hex(0x251022),
                accent_soft: hex(0x3d2a3f),
                tick: hex(0xf3b23c),
                warn: hex(0xff8a80),
                ok: hex(0x7ccf9b),
            }
        } else {
            Self {
                bg: hex(0xfbf9fb),
                panel: hex(0xf3eef3),
                fg: hex(0x231f24),
                muted: hex(0x746c76),
                line: hex(0xe2dbe3),
                accent: hex(0x7a3a74),
                on_accent: hex(0xffffff),
                accent_soft: hex(0xe9dbe8),
                tick: hex(0xf3b23c),
                warn: hex(0xb3261e),
                ok: hex(0x2e7d52),
            }
        }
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
