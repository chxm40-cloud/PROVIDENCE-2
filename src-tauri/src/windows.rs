//! Window management for the two UI modes.
//!
//! * **windowed** — one decorated, resizable `main` window.
//! * **overlay**  — an always-on-top `sidebar` docked left-center, plus a `panel` window
//!   (~90% of the work area) that opens next to it and auto-hides when focus moves to
//!   another application.
//!
//! The frontend picks its layout from the window label.

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};

use crate::db::Db;
use crate::error::AppResult;
use crate::settings::{self, WindowMode};

pub const MAIN: &str = "main";
pub const SIDEBAR: &str = "sidebar";
pub const PANEL: &str = "panel";

pub const EVT_OVERLAY: &str = "providence://overlay";

/// Logical sizes (scaled by the monitor's DPI factor).
const SIDEBAR_W: f64 = 60.0;
const SIDEBAR_H: f64 = 480.0;
const EDGE: f64 = 8.0;
const GAP: f64 = 8.0;
/// How long the panel waits after losing focus before hiding. Clicking the sidebar
/// moves focus there first, which we must not treat as "clicked away".
const BLUR_GRACE: Duration = Duration::from_millis(160);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayState {
    pub section: String,
    pub visible: bool,
}

pub struct Overlay(pub Mutex<OverlayState>);

impl Default for Overlay {
    fn default() -> Self {
        Self(Mutex::new(OverlayState { section: "home".into(), visible: false }))
    }
}

struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    scale: f64,
}

/// Work area (screen minus taskbar) of the primary monitor, in physical pixels.
fn work_area(app: &AppHandle) -> Rect {
    if let Ok(Some(m)) = app.primary_monitor() {
        let wa = m.work_area();
        return Rect {
            x: wa.position.x as f64,
            y: wa.position.y as f64,
            w: wa.size.width as f64,
            h: wa.size.height as f64,
            scale: m.scale_factor(),
        };
    }
    Rect { x: 0.0, y: 0.0, w: 1920.0, h: 1040.0, scale: 1.0 }
}

fn sidebar_geometry(app: &AppHandle) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let wa = work_area(app);
    let w = SIDEBAR_W * wa.scale;
    let h = (SIDEBAR_H * wa.scale).min(wa.h - 2.0 * EDGE * wa.scale);
    let x = wa.x + EDGE * wa.scale;
    let y = wa.y + (wa.h - h) / 2.0;
    (PhysicalPosition::new(x as i32, y as i32), PhysicalSize::new(w as u32, h as u32))
}

fn panel_geometry(app: &AppHandle, scale_frac: f64) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let wa = work_area(app);
    let left = wa.x + (EDGE + SIDEBAR_W + GAP) * wa.scale;
    let avail_w = wa.x + wa.w - left - EDGE * wa.scale;
    let w = (wa.w * scale_frac).min(avail_w);
    let h = wa.h * scale_frac;
    let y = wa.y + (wa.h - h) / 2.0;
    (PhysicalPosition::new(left as i32, y as i32), PhysicalSize::new(w as u32, h as u32))
}

fn ensure_main(app: &AppHandle) -> AppResult<WebviewWindow> {
    if let Some(w) = app.get_webview_window(MAIN) {
        return Ok(w);
    }
    let w = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        // Let the page handle drag and drop itself (reordering, file drops); Tauri's own
        // handler takes the drag over on Windows and shows a "not allowed" cursor.
        .disable_drag_drop_handler()
        .title("PROVIDENCE")
        .inner_size(1360.0, 860.0)
        .min_inner_size(960.0, 600.0)
        .center()
        .visible(false)
        .build()?;
    crate::app_icon::stamp(&w);
    Ok(w)
}

fn ensure_sidebar(app: &AppHandle) -> AppResult<WebviewWindow> {
    if let Some(w) = app.get_webview_window(SIDEBAR) {
        return Ok(w);
    }
    let (pos, size) = sidebar_geometry(app);
    let w = WebviewWindowBuilder::new(app, SIDEBAR, WebviewUrl::App("index.html".into()))
        // Let the page handle drag and drop itself (reordering, file drops); Tauri's own
        // handler takes the drag over on Windows and shows a "not allowed" cursor.
        .disable_drag_drop_handler()
        .title("PROVIDENCE")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    w.set_size(size)?;
    crate::app_icon::stamp(&w);
    w.set_position(pos)?;
    Ok(w)
}

fn ensure_panel(app: &AppHandle) -> AppResult<WebviewWindow> {
    if let Some(w) = app.get_webview_window(PANEL) {
        return Ok(w);
    }
    let w = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html".into()))
        // Let the page handle drag and drop itself (reordering, file drops); Tauri's own
        // handler takes the drag over on Windows and shows a "not allowed" cursor.
        .disable_drag_drop_handler()
        .title("PROVIDENCE")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    crate::app_icon::stamp(&w);
    Ok(w)
}

/// Counter for "Open in new window" labels (`extra-1`, `extra-2`, …).
static EXTRA: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// Ids that go into the window URL: plain letters, digits, `-` and `_` only.
fn url_safe(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Opens another full window on a section, and optionally a page. Closing it just
/// closes it; the main window and tray keep running.
pub fn open_extra(app: &AppHandle, section: &str, page: Option<&str>) -> AppResult<()> {
    let mut url = String::from("index.html");
    if url_safe(section) {
        url.push_str("?section=");
        url.push_str(section);
        if let Some(p) = page.filter(|p| url_safe(p)) {
            url.push_str("&page=");
            url.push_str(p);
        }
    }
    let n = EXTRA.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    let w = WebviewWindowBuilder::new(app, format!("extra-{n}"), WebviewUrl::App(url.into()))
        .disable_drag_drop_handler()
        .title("PROVIDENCE")
        .inner_size(1200.0, 800.0)
        .min_inner_size(640.0, 420.0)
        .build()?;
    crate::app_icon::stamp(&w);
    let _ = w.set_focus();
    Ok(())
}

fn destroy(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.destroy();
    }
}

/// Create the windows for `mode`, then remove the windows of the other mode.
pub fn apply_mode(app: &AppHandle, mode: WindowMode) -> AppResult<()> {
    match mode {
        WindowMode::Windowed => {
            let main = ensure_main(app)?;
            main.show()?;
            main.set_focus()?;
            destroy(app, PANEL);
            destroy(app, SIDEBAR);
            set_overlay(app, None, false);
        }
        WindowMode::Overlay => {
            let sidebar = ensure_sidebar(app)?;
            ensure_panel(app)?;
            sidebar.show()?;
            destroy(app, MAIN);
        }
    }
    Ok(())
}

/// Show whatever belongs to the current mode (tray "Show", second launch).
pub fn show_current(app: &AppHandle) -> AppResult<()> {
    let mode = settings::load(app.state::<Db>().inner())?.window_mode;
    apply_mode(app, mode)
}

fn set_overlay(app: &AppHandle, section: Option<&str>, visible: bool) {
    let state = {
        let ov = app.state::<Overlay>();
        let mut s = ov.0.lock().unwrap();
        if let Some(sec) = section {
            s.section = sec.to_string();
        }
        s.visible = visible;
        s.clone()
    };
    let _ = app.emit(EVT_OVERLAY, state);
}

pub fn overlay_state(app: &AppHandle) -> OverlayState {
    app.state::<Overlay>().0.lock().unwrap().clone()
}

/// Sidebar click: open the panel on `section`, or hide it if that section is already open.
pub fn overlay_navigate(app: &AppHandle, section: &str) -> AppResult<()> {
    let current = overlay_state(app);
    let panel = ensure_panel(app)?;
    if current.visible && current.section == section && panel.is_visible().unwrap_or(false) {
        panel.hide()?;
        set_overlay(app, None, false);
        return Ok(());
    }
    let scale = settings::load(app.state::<Db>().inner())?.panel_scale;
    let (pos, size) = panel_geometry(app, scale);
    panel.set_size(size)?;
    panel.set_position(pos)?;
    set_overlay(app, Some(section), true);
    panel.show()?;
    panel.set_focus()?;
    Ok(())
}

pub fn overlay_hide(app: &AppHandle) -> AppResult<()> {
    if let Some(p) = app.get_webview_window(PANEL) {
        p.hide()?;
    }
    set_overlay(app, None, false);
    Ok(())
}

/// Re-apply panel geometry after the size setting changes.
pub fn refresh_panel_geometry(app: &AppHandle, scale: f64) -> AppResult<()> {
    if let Some(p) = app.get_webview_window(PANEL) {
        let (pos, size) = panel_geometry(app, scale);
        p.set_size(size)?;
        p.set_position(pos)?;
    }
    Ok(())
}

fn is_focused(app: &AppHandle, label: &str) -> bool {
    app.get_webview_window(label)
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false)
}

/// Global window event hook (registered in `lib.rs`).
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle().clone();
    match (window.label(), event) {
        // Closing never quits; it hides to the tray. "Quit" lives in the tray menu.
        (MAIN, WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.hide();
        }
        (SIDEBAR, WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.hide();
            let _ = overlay_hide(&app);
        }
        (PANEL, WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = overlay_hide(&app);
        }
        // Auto-hide the panel when the user clicks into another application.
        (PANEL, WindowEvent::Focused(false)) => {
            std::thread::spawn(move || {
                std::thread::sleep(BLUR_GRACE);
                let pinned = settings::load(app.state::<Db>().inner())
                    .map(|s| s.panel_pinned)
                    .unwrap_or(false);
                if pinned || crate::share::dialog_open() || is_focused(&app, PANEL) || is_focused(&app, SIDEBAR) {
                    return;
                }
                let _ = overlay_hide(&app);
            });
        }
        _ => {}
    }
}
