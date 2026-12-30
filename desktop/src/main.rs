//! tickumami for macOS and Windows: a native window over a tickumami server.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod api;
mod board;
mod brand;
mod model;
mod search;
mod shell;
mod theme;
mod ui;

use std::time::Duration;

use gpui_kit::component::TitleBar;
use gpui_kit::*;

actions!(
    tickumami,
    [
        NewTask,
        FocusSearch,
        SearchNext,
        SearchPrev,
        ToggleBoard,
        ShowToday,
        ShowInbox,
        ShowUpcoming,
        Refresh,
        Quit,
        CloseDetail
    ]
);

/// The platform's main shortcut key.
#[cfg(target_os = "macos")]
macro_rules! primary {
    () => {
        "cmd"
    };
}
#[cfg(not(target_os = "macos"))]
macro_rules! primary {
    () => {
        "ctrl"
    };
}

fn open_main(cx: &mut App) -> Task<Option<(AnyWindowHandle, Entity<ui::Main>)>> {
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
            None,
            size(px(1120.), px(760.)),
            cx,
        ))),
        window_min_size: Some(size(px(720.), px(480.))),
        icon: brand::window_icon(),
        app_id: Some("dev.echohello.tickumami".into()),
        ..TitleBar::window_options()
    };
    let opening = gpui_kit::open_window(options, cx, |window, cx| {
        cx.new(|cx| ui::Main::new(window, cx))
    });
    cx.spawn(async move |_| {
        opening
            .await
            .inspect_err(|e| eprintln!("could not open the window: {e}"))
            .ok()
    })
}

fn main() {
    gpui_kit::application()
        .with_assets(brand::Assets)
        .with_quit_mode(QuitMode::Explicit)
        .run(|cx: &mut App| {
            gpui_kit::init(cx);
            cx.bind_keys([
                KeyBinding::new(concat!(primary!(), "-n"), NewTask, None),
                KeyBinding::new(concat!(primary!(), "-k"), FocusSearch, None),
                KeyBinding::new("/", FocusSearch, Some("!Input")),
                KeyBinding::new(concat!(primary!(), "-b"), ToggleBoard, None),
                KeyBinding::new(concat!(primary!(), "-1"), ShowToday, None),
                KeyBinding::new(concat!(primary!(), "-2"), ShowInbox, None),
                KeyBinding::new(concat!(primary!(), "-3"), ShowUpcoming, None),
                KeyBinding::new(concat!(primary!(), "-r"), Refresh, None),
                KeyBinding::new(concat!(primary!(), "-q"), Quit, None),
                KeyBinding::new("down", SearchNext, Some("SearchBar > Input")),
                KeyBinding::new("up", SearchPrev, Some("SearchBar > Input")),
                KeyBinding::new("down", SearchNext, Some("SearchBar")),
                KeyBinding::new("up", SearchPrev, Some("SearchBar")),
                KeyBinding::new("escape", CloseDetail, Some("SearchBar > Input")),
                KeyBinding::new("escape", CloseDetail, None),
            ]);
            cx.on_action(|_: &Quit, cx| cx.quit());

            let shell = shell::Shell::new();
            // Without a tray there would be no way back to a closed window, so closing it quits.
            if shell.tray.is_none() {
                cx.set_quit_mode(QuitMode::LastWindowClosed);
            }
            let first = open_main(cx);
            cx.activate(true);
            cx.spawn(async move |cx| {
                let mut main = first.await;
                loop {
                    cx.background_executor()
                        .timer(Duration::from_millis(120))
                        .await;
                    for command in shell.poll() {
                        if command == shell::Command::Quit {
                            cx.update(|cx| cx.quit());
                            continue;
                        }
                        // Bring the window forward, opening a new one if it was closed.
                        let alive = main.as_ref().is_some_and(|(handle, _)| {
                            handle
                                .update(cx, |_, window, _| window.activate_window())
                                .is_ok()
                        });
                        if !alive {
                            main = cx.update(open_main).await;
                        }
                        cx.update(|cx| cx.activate(true));
                        if command == shell::Command::QuickAdd
                            && let Some((handle, view)) = &main
                        {
                            let _ = handle.update(cx, |_, window, cx| {
                                view.update(cx, |main, cx| main.focus_quick_add(window, cx))
                            });
                        }
                    }
                }
            })
            .detach();
        });
}
