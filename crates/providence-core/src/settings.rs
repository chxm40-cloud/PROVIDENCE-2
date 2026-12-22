//! Typed app settings stored in the `settings` table.

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Db;
use crate::error::{AppError, AppResult};

pub const THEMES: &[&str] = &["light-gray", "light-blue", "dark-gray", "dark-gold", "dark-blue"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowMode {
    Windowed,
    Overlay,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub theme: String,
    pub window_mode: WindowMode,
    /// Overlay panel size as a fraction of the monitor work area (0.6 – 0.98).
    pub panel_scale: f64,
    /// Keep the overlay panel open when focus moves to another application.
    pub panel_pinned: bool,
    /// Business features (production tracking, BC). Off for the personal edition.
    pub business_features: bool,
    /// Start PROVIDENCE when the user signs in to Windows.
    pub start_on_login: bool,
    /// Business Central companies to look numbers up in, one per line, in the order to
    /// try them. The first is the usual one. Empty: Claude picks from list_companies.
    pub bc_companies: String,
    /// The user's own profile (name, photo, cover, about …), shown where a page says who
    /// made it. The frontend owns its shape; empty object until filled in.
    pub profile: Value,
}

/// Room for a small photo (a data URL of a downscaled picture) plus the text fields.
const PROFILE_MAX: usize = 400_000;

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "dark-gold".into(),
            window_mode: WindowMode::Windowed,
            panel_scale: 0.9,
            panel_pinned: false,
            business_features: true,
            start_on_login: false,
            bc_companies: String::new(),
            profile: Value::Object(Default::default()),
        }
    }
}

fn get_raw(db: &Db, key: &str) -> AppResult<Option<String>> {
    let conn = db.0.lock().unwrap();
    Ok(conn
        .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
        .optional()?)
}

fn put_raw(db: &Db, key: &str, value: &str) -> AppResult<()> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![key, value],
    )?;
    Ok(())
}

pub fn load(db: &Db) -> AppResult<Settings> {
    let mut s = Settings::default();
    if let Some(v) = get_raw(db, "theme")? {
        if THEMES.contains(&v.as_str()) {
            s.theme = v;
        }
    }
    if let Some(v) = get_raw(db, "windowMode")? {
        s.window_mode = if v == "overlay" { WindowMode::Overlay } else { WindowMode::Windowed };
    }
    if let Some(v) = get_raw(db, "panelScale")? {
        if let Ok(f) = v.parse::<f64>() {
            s.panel_scale = f.clamp(0.6, 0.98);
        }
    }
    if let Some(v) = get_raw(db, "panelPinned")? {
        s.panel_pinned = v == "true";
    }
    if let Some(v) = get_raw(db, "businessFeatures")? {
        s.business_features = v != "false";
    }
    if let Some(v) = get_raw(db, "startOnLogin")? {
        s.start_on_login = v == "true";
    }
    if let Some(v) = get_raw(db, "bcCompanies")? {
        s.bc_companies = v;
    }
    if let Some(v) = get_raw(db, "profile")? {
        if let Ok(p @ Value::Object(_)) = serde_json::from_str(&v) {
            s.profile = p;
        }
    }
    Ok(s)
}

/// Validate and store one setting. Returns the full, updated settings.
pub fn set(db: &Db, key: &str, value: &str) -> AppResult<Settings> {
    let ok = match key {
        "theme" => THEMES.contains(&value),
        "windowMode" => matches!(value, "windowed" | "overlay"),
        "panelScale" => value.parse::<f64>().map(|f| (0.6..=0.98).contains(&f)).unwrap_or(false),
        "panelPinned" | "businessFeatures" | "startOnLogin" => matches!(value, "true" | "false"),
        "bcCompanies" => value.len() <= 2000 && value.lines().count() <= 20,
        "profile" => value.len() <= PROFILE_MAX && matches!(serde_json::from_str(value), Ok(Value::Object(_))),
        _ => false,
    };
    let cleaned;
    let value = if key == "bcCompanies" {
        cleaned = clean_companies(value).join("\n");
        cleaned.as_str()
    } else {
        value
    };
    if !ok {
        let shown: String = value.chars().take(80).collect();
        return Err(AppError::Invalid(format!("invalid setting {key}={shown}")));
    }
    put_raw(db, key, value)?;
    load(db)
}

fn clean_companies(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for l in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if !out.iter().any(|o| o == l) {
            out.push(l.to_string());
        }
    }
    out
}

/// The configured Business Central companies, in the order to try them.
pub fn bc_companies(db: &Db) -> Vec<String> {
    load(db).map(|s| clean_companies(&s.bc_companies)).unwrap_or_default()
}

/// Where a page is published on this PC. Not part of `Settings`: it can't be set through
/// `set`, only by the folder dialog.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShareTarget {
    pub folder: String,
    /// The file this page published there; absent until the first time.
    pub file: Option<String>,
}

const LAST_SHARE_FOLDER: &str = "share.lastFolder";
fn share_key(page_id: &str) -> String {
    format!("share.target.{page_id}")
}

pub fn share_target(db: &Db, page_id: &str) -> AppResult<Option<ShareTarget>> {
    Ok(get_raw(db, &share_key(page_id))?.and_then(|v| serde_json::from_str(&v).ok()))
}

/// The folder picked last for any page: where the folder dialog starts.
pub fn last_share_folder(db: &Db) -> AppResult<Option<String>> {
    get_raw(db, LAST_SHARE_FOLDER)
}

pub fn set_share_target(db: &Db, page_id: &str, target: &ShareTarget) -> AppResult<()> {
    let json = serde_json::to_string(target).map_err(|e| AppError::Invalid(e.to_string()))?;
    put_raw(db, &share_key(page_id), &json)?;
    put_raw(db, LAST_SHARE_FOLDER, &target.folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_roundtrip() {
        let db = Db::in_memory().unwrap();
        let s = load(&db).unwrap();
        assert_eq!(s.theme, "dark-gold");
        assert_eq!(s.window_mode, WindowMode::Windowed);

        let s = set(&db, "theme", "light-blue").unwrap();
        assert_eq!(s.theme, "light-blue");
        let s = set(&db, "windowMode", "overlay").unwrap();
        assert_eq!(s.window_mode, WindowMode::Overlay);
        let s = set(&db, "panelScale", "0.85").unwrap();
        assert!((s.panel_scale - 0.85).abs() < 1e-9);
        assert!(s.business_features && !s.start_on_login);
        let s = set(&db, "businessFeatures", "false").unwrap();
        assert!(!s.business_features);
        let s = set(&db, "theme", "dark-blue").unwrap();
        assert_eq!(s.theme, "dark-blue");
    }

    #[test]
    fn share_targets_are_per_page() {
        let db = Db::in_memory().unwrap();
        assert_eq!(share_target(&db, "p1").unwrap(), None);
        let t = ShareTarget { folder: "C:/Synced/Rig".into(), file: None };
        set_share_target(&db, "p1", &t).unwrap();
        assert_eq!(share_target(&db, "p1").unwrap(), Some(t));
        assert_eq!(share_target(&db, "p2").unwrap(), None);
        assert_eq!(last_share_folder(&db).unwrap().as_deref(), Some("C:/Synced/Rig"));
        assert!(set(&db, "share.target.p1", "x").is_err());
    }

    #[test]
    fn rejects_invalid() {
        let db = Db::in_memory().unwrap();
        assert!(set(&db, "theme", "neon").is_err());
        assert!(set(&db, "panelScale", "2").is_err());
        assert!(set(&db, "unknown", "x").is_err());
    }

    #[test]
    fn profile_is_a_small_object() {
        let db = Db::in_memory().unwrap();
        assert_eq!(load(&db).unwrap().profile, serde_json::json!({}));
        let s = set(&db, "profile", r#"{"name":"Ada","about":"y=e^x"}"#).unwrap();
        assert_eq!(s.profile["name"], "Ada");
        assert!(set(&db, "profile", "[1]").is_err());
        assert!(set(&db, "profile", "not json").is_err());
        assert!(set(&db, "profile", &format!(r#"{{"avatar":"{}"}}"#, "x".repeat(PROFILE_MAX))).is_err());
        assert_eq!(load(&db).unwrap().profile["name"], "Ada");
    }

    #[test]
    fn bc_companies_are_cleaned() {
        let db = Db::in_memory().unwrap();
        assert!(bc_companies(&db).is_empty());
        let s = set(&db, "bcCompanies", " Acme Ltd \n\nAcme Ltd\nAcme Holding\n").unwrap();
        assert_eq!(s.bc_companies, "Acme Ltd\nAcme Holding");
        assert_eq!(bc_companies(&db), vec!["Acme Ltd", "Acme Holding"]);
    }
}
