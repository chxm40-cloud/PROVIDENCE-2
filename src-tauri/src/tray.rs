//! System tray: show/hide, switch window mode, quit.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::db::Db;
use crate::settings::{self, WindowMode};
use crate::windows;

pub fn init(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show PROVIDENCE", true, None::<&str>)?;
    let windowed = MenuItem::with_id(app, "mode-windowed", "Windowed mode", true, None::<&str>)?;
    let overlay = MenuItem::with_id(app, "mode-overlay", "Overlay mode", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &sep1, &windowed, &overlay, &sep2, &quit])?;

    TrayIconBuilder::with_id("providence")
        .tooltip("PROVIDENCE")
        .icon(app.default_window_icon().cloned().expect("bundle icon"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                let _ = windows::show_current(app);
            }
            "mode-windowed" => switch_mode(app, WindowMode::Windowed),
            "mode-overlay" => switch_mode(app, WindowMode::Overlay),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = windows::show_current(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn switch_mode(app: &AppHandle, mode: WindowMode) {
    let value = if mode == WindowMode::Overlay { "overlay" } else { "windowed" };
    if let Ok(s) = settings::set(app.state::<Db>().inner(), "windowMode", value) {
        let _ = windows::apply_mode(app, mode);
        let _ = app.emit(crate::commands::EVT_SETTINGS, s);
    }
}
