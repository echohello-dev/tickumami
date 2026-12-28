//! The parts that live outside the window: global quick add, the tray or menu bar item, launch at login.
use auto_launch::{AutoLaunch, AutoLaunchBuilder};
use global_hotkey::hotkey::{Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, TrayIcon, TrayIconBuilder};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Command {
    Open,
    QuickAdd,
    Quit,
}

/// Holds the OS registrations; dropping it removes them.
pub struct Shell {
    _hotkeys: Option<GlobalHotKeyManager>,
    pub tray: Option<TrayIcon>,
    open: MenuItem,
    add: MenuItem,
    login: CheckMenuItem,
    quit: MenuItem,
    launcher: Option<AutoLaunch>,
}

fn icon() -> Option<Icon> {
    let image = image::load_from_memory(include_bytes!("../../public/icon-180.png")).ok()?;
    let image = image
        .resize(36, 36, image::imageops::FilterType::Lanczos3)
        .into_rgba8();
    let (width, height) = image.dimensions();
    Icon::from_rgba(image.into_raw(), width, height).ok()
}

fn launcher() -> Option<AutoLaunch> {
    let exe = std::env::current_exe().ok()?;
    let mut builder = AutoLaunchBuilder::new();
    builder
        .set_app_name("tickumami")
        .set_app_path(exe.to_str()?);
    #[cfg(target_os = "macos")]
    builder.set_use_launch_agent(true);
    builder.build().ok()
}

impl Shell {
    /// Must run on the main thread, after the event loop has started.
    pub fn new() -> Self {
        // Another app may already own the shortcut; everything else still works without it.
        let hotkeys = GlobalHotKeyManager::new().ok().filter(|manager| {
            #[cfg(target_os = "macos")]
            let primary = Modifiers::SUPER;
            #[cfg(not(target_os = "macos"))]
            let primary = Modifiers::CONTROL;
            manager
                .register(HotKey::new(Some(primary | Modifiers::SHIFT), Code::Space))
                .is_ok()
        });
        let launcher = launcher();
        let at_login = launcher
            .as_ref()
            .is_some_and(|l| l.is_enabled().unwrap_or(false));
        let open = MenuItem::new("Open tickumami", true, None);
        let add = MenuItem::new("Quick add", true, None);
        let login = CheckMenuItem::new("Launch at login", launcher.is_some(), at_login, None);
        let quit = MenuItem::new("Quit tickumami", true, None);
        let menu = Menu::new();
        let _ = menu.append_items(&[&open, &add, &login, &PredefinedMenuItem::separator(), &quit]);
        let tray = icon().and_then(|icon| {
            TrayIconBuilder::new()
                .with_icon(icon)
                .with_tooltip("tickumami")
                .with_menu(Box::new(menu))
                .build()
                .ok()
        });
        Self {
            _hotkeys: hotkeys,
            tray,
            open,
            add,
            login,
            quit,
            launcher,
        }
    }

    /// Drains pending shortcut presses and menu clicks.
    pub fn poll(&self) -> Vec<Command> {
        let mut commands = Vec::new();
        while let Ok(event) = GlobalHotKeyEvent::receiver().try_recv() {
            if event.state == HotKeyState::Pressed {
                commands.push(Command::QuickAdd);
            }
        }
        while let Ok(event) = MenuEvent::receiver().try_recv() {
            if event.id == *self.open.id() {
                commands.push(Command::Open);
            } else if event.id == *self.add.id() {
                commands.push(Command::QuickAdd);
            } else if event.id == *self.quit.id() {
                commands.push(Command::Quit);
            } else if event.id == *self.login.id()
                && let Some(launcher) = &self.launcher
            {
                // The menu has already flipped the tick.
                let result = if self.login.is_checked() {
                    launcher.enable()
                } else {
                    launcher.disable()
                };
                if let Err(error) = result {
                    eprintln!("launch at login: {error}");
                    self.login.set_checked(!self.login.is_checked());
                }
            }
        }
        commands
    }
}
