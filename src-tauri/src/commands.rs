//! Commands exposed to the frontend via `invoke()`.
//!
//! Commands that create or destroy windows are `async`: on Windows, building a window
//! from a synchronous command can deadlock the event loop.

use tauri::{AppHandle, Emitter, State};

use crate::db::Db;
use crate::error::AppResult;
use crate::settings::{self, Settings, WindowMode};
use crate::windows::{self, OverlayState};

pub const EVT_SETTINGS: &str = "providence://settings";

/// Register or remove PROVIDENCE as a login item. A failure is logged, not fatal:
/// the setting is kept and applied again on the next start.
pub fn apply_autostart(app: &AppHandle, on: bool) {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    let res = if on { launcher.enable() } else { launcher.disable() };
    if let Err(e) = res {
        eprintln!("PROVIDENCE: autostart {}: {e}", if on { "enable" } else { "disable" });
    }
}

#[tauri::command]
pub fn get_settings(db: State<'_, Db>) -> AppResult<Settings> {
    settings::load(&db)
}

#[tauri::command]
pub async fn set_setting(
    app: AppHandle,
    db: State<'_, Db>,
    key: String,
    value: String,
) -> AppResult<Settings> {
    let s = settings::set(&db, &key, &value)?;
    match key.as_str() {
        "windowMode" => windows::apply_mode(&app, s.window_mode)?,
        "panelScale" => windows::refresh_panel_geometry(&app, s.panel_scale)?,
        "startOnLogin" => apply_autostart(&app, s.start_on_login),
        "theme" => crate::app_icon::apply(&app, &s.theme),
        _ => {}
    }
    app.emit(EVT_SETTINGS, &s)?;
    Ok(s)
}

#[tauri::command]
pub async fn set_window_mode(app: AppHandle, db: State<'_, Db>, mode: WindowMode) -> AppResult<Settings> {
    let value = if mode == WindowMode::Overlay { "overlay" } else { "windowed" };
    set_setting(app, db, "windowMode".into(), value.into()).await
}

#[tauri::command]
pub fn get_overlay_state(app: AppHandle) -> OverlayState {
    windows::overlay_state(&app)
}

#[tauri::command]
pub async fn overlay_navigate(app: AppHandle, section: String) -> AppResult<()> {
    windows::overlay_navigate(&app, &section)
}

#[tauri::command]
pub async fn open_window(app: AppHandle, section: String, page: Option<String>) -> AppResult<()> {
    windows::open_extra(&app, &section, page.as_deref())
}

#[tauri::command]
pub async fn overlay_hide(app: AppHandle) -> AppResult<()> {
    windows::overlay_hide(&app)
}

// ── Records (databases, properties, views, pages) ────────────────────────────

use crate::records::{self, Record, RecordInput};

#[tauri::command]
pub fn records_list(db: State<'_, Db>, table: String, parent_id: Option<String>) -> AppResult<Vec<Record>> {
    records::list(&db, &table, parent_id.as_deref())
}

#[tauri::command]
pub fn record_upsert(db: State<'_, Db>, table: String, record: RecordInput) -> AppResult<Record> {
    records::upsert(&db, &table, record)
}

#[tauri::command]
pub fn record_patch(db: State<'_, Db>, table: String, id: String, set: serde_json::Map<String, serde_json::Value>) -> AppResult<Record> {
    records::patch(&db, &table, &id, set)
}

#[tauri::command]
pub fn record_delete(db: State<'_, Db>, table: String, id: String) -> AppResult<()> {
    records::delete(&db, &table, &id)
}

// ── Lua script blocks ────────────────────────────────────────────────────────

use crate::lua::{LuaEngines, TickResult};
use std::collections::HashMap;

/// One tick of a script block. Runs off the main thread (async command).
#[tauri::command]
pub async fn lua_tick(
    engines: State<'_, LuaEngines>,
    id: String,
    source: String,
    inputs: HashMap<String, f64>,
    dt: f64,
) -> Result<TickResult, ()> {
    Ok(engines.tick(&id, &source, &inputs, dt))
}

#[tauri::command]
pub fn lua_reset(engines: State<'_, LuaEngines>, id: String) {
    engines.reset(&id);
}

// ── System status (Home) ─────────────────────────────────────────────────────

#[tauri::command]
pub async fn system_status(probe: State<'_, crate::system::SystemProbe>) -> Result<crate::system::SystemStatus, ()> {
    Ok(probe.status())
}

/// Polled by the frontend to notice writes from the MCP server.
#[tauri::command]
pub fn data_version(db: State<'_, Db>) -> AppResult<i64> {
    // Both only ever grow, so their sum changes whenever either does.
    Ok(db.data_version()? + crate::sync::generation())
}
