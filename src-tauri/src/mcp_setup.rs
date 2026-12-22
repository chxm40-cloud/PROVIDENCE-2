//! Registers PROVIDENCE as a local MCP server in the Claude desktop app's config
//! (`claude_desktop_config.json`, key `mcpServers.providence`).
//!
//! On Windows, the newest Claude desktop builds keep their data (and the config their own
//! "Edit config" opens) in `%LOCALAPPDATA%\Claude-Data\claude_<package id>`; other recent
//! builds use `%LOCALAPPDATA%\Claude`. Older builds used `%APPDATA%\Claude`, and the MSIX package used its
//! virtualised AppData under `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude`.
//! When Claude moves its data it leaves a `.user-data-left.*` marker in the old folder; such
//! folders are stale and skipped. We write every live one that exists, keep a one-time
//! backup of the original, and leave other servers untouched.

use rusqlite::OptionalExtension;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::State;

use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::mcp::SERVER_NAME;

const FILE: &str = "claude_desktop_config.json";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigFile {
    pub path: String,
    pub exists: bool,
    /// Claude moved its data away from here; this file is not read.
    pub stale: bool,
    pub installed: bool,
    /// The command registered there, if any (may point to an older install).
    pub command: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub exe: String,
    pub configs: Vec<ConfigFile>,
    /// Last time Claude called the server (ISO), and the client's name.
    pub last_seen: Option<String>,
    pub client: Option<String>,
    /// The snippet to paste by hand if automatic setup is not possible.
    pub snippet: String,
}

fn claude_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(windows)]
    {
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            // Newest builds: %LOCALAPPDATA%\Claude-Data\claude_<package id> (what Claude's
            // own "Edit config" opens).
            if let Ok(rd) = std::fs::read_dir(PathBuf::from(&l).join("Claude-Data")) {
                for e in rd.flatten() {
                    if e.file_name().to_string_lossy().starts_with("claude_") && e.path().is_dir() {
                        dirs.push(e.path());
                    }
                }
            }
            dirs.push(PathBuf::from(l).join("Claude"));
        }
        if let Some(a) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(a).join("Claude"));
        }
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            if let Ok(rd) = std::fs::read_dir(PathBuf::from(l).join("Packages")) {
                for e in rd.flatten() {
                    if e.file_name().to_string_lossy().starts_with("Claude_") {
                        dirs.push(e.path().join("LocalCache").join("Roaming").join("Claude"));
                    }
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    if let Some(h) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(h).join("Library/Application Support/Claude"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    if let Some(h) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(h).join(".config/Claude"));
    }
    dirs
}

/// Claude leaves `.user-data-left.<package>` behind when it moves its data elsewhere.
fn is_stale(dir: &Path) -> bool {
    std::fs::read_dir(dir)
        .map(|rd| rd.flatten().any(|e| e.file_name().to_string_lossy().starts_with(".user-data-left")))
        .unwrap_or(false)
}

/// Live Claude data folders: present, and not abandoned.
fn live_dirs() -> Vec<PathBuf> {
    claude_dirs().into_iter().filter(|d| d.exists() && !is_stale(d)).collect()
}

fn exe() -> AppResult<String> {
    Ok(std::env::current_exe()?.to_string_lossy().into_owned())
}

fn entry(exe: &str) -> Value {
    json!({ "command": exe, "args": ["--mcp"] })
}

fn read(path: &Path) -> AppResult<Value> {
    match std::fs::read_to_string(path) {
        Ok(t) if t.trim().is_empty() => Ok(json!({})),
        Ok(t) => serde_json::from_str(&t)
            .map_err(|e| AppError::Invalid(format!("{} is not valid JSON ({e}); fix or remove it first", path.display()))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(e.into()),
    }
}

fn write(path: &Path, v: &Value) -> AppResult<()> {
    let backup = path.with_file_name("claude_desktop_config.before-providence.json");
    if path.exists() && !backup.exists() {
        std::fs::copy(path, &backup)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(v).unwrap_or_default())?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

pub fn status(db: &Db) -> AppResult<McpStatus> {
    let exe = exe()?;
    let configs = claude_dirs()
        .into_iter()
        .map(|d| {
            let path = d.join(FILE);
            let cfg = read(&path).unwrap_or(json!({}));
            let command = cfg.pointer(&format!("/mcpServers/{SERVER_NAME}/command")).and_then(Value::as_str).map(str::to_string);
            let stale = is_stale(&d);
            ConfigFile {
                exists: d.exists(),
                stale,
                installed: !stale && command.as_deref() == Some(exe.as_str()),
                command,
                path: path.to_string_lossy().into_owned(),
            }
        })
        .collect();
    let conn = db.0.lock().unwrap();
    let get = |k: &str| conn.query_row("SELECT value FROM settings WHERE key = ?1", [k], |r| r.get::<_, String>(0)).optional();
    let last_seen = get("mcp.lastSeen")?;
    let client = get("mcp.client")?;
    let snippet = serde_json::to_string_pretty(&json!({ "mcpServers": { SERVER_NAME: entry(&exe) } })).unwrap_or_default();
    Ok(McpStatus { exe, configs, last_seen, client, snippet })
}

/// Add (or update) our entry in every Claude desktop config found. If Claude's folder
/// does not exist anywhere yet, create the classic one.
pub fn install(db: &Db) -> AppResult<McpStatus> {
    let exe = exe()?;
    let dirs = claude_dirs();
    let mut targets = live_dirs();
    if targets.is_empty() {
        let first = dirs.first().cloned().ok_or_else(|| AppError::Invalid("no Claude config location on this OS".into()))?;
        std::fs::create_dir_all(&first)?;
        targets.push(first);
    }
    for d in targets {
        let path = d.join(FILE);
        let mut cfg = read(&path)?;
        if !cfg.is_object() {
            cfg = json!({});
        }
        if !cfg["mcpServers"].is_object() {
            cfg["mcpServers"] = json!({});
        }
        cfg["mcpServers"][SERVER_NAME] = entry(&exe);
        write(&path, &cfg)?;
    }
    status(db)
}

pub fn uninstall(db: &Db) -> AppResult<McpStatus> {
    for d in claude_dirs() {
        let path = d.join(FILE);
        if !path.exists() {
            continue;
        }
        let mut cfg = read(&path)?;
        if let Some(servers) = cfg.get_mut("mcpServers").and_then(Value::as_object_mut) {
            if servers.remove(SERVER_NAME).is_some() {
                write(&path, &cfg)?;
            }
        }
    }
    status(db)
}

#[tauri::command]
pub fn mcp_status(db: State<'_, Db>) -> AppResult<McpStatus> {
    status(&db)
}

#[tauri::command]
pub fn mcp_install(db: State<'_, Db>) -> AppResult<McpStatus> {
    install(&db)
}

#[tauri::command]
pub fn mcp_uninstall(db: State<'_, Db>) -> AppResult<McpStatus> {
    uninstall(&db)
}

// ── Claude desktop extension (.mcpb) ─────────────────────────────────────────
//
// Managed Claude desktop installs may ignore claude_desktop_config.json but still allow
// extensions. An MCP Bundle is a zip with manifest.json and the server; double-clicking
// it opens Claude's install dialog. We bundle a copy of this executable, which runs the
// server with `--mcp` against the same database (%APPDATA%\com.providence.app).

fn manifest() -> Value {
    let tools: Vec<Value> = crate::mcp::tools::definitions()
        .into_iter()
        .map(|t| json!({ "name": t["name"], "description": t["description"] }))
        .collect();
    json!({
        "manifest_version": "0.3",
        "name": SERVER_NAME,
        "display_name": "PROVIDENCE",
        "version": env!("CARGO_PKG_VERSION"),
        "description": "Your local PROVIDENCE projects: read projects and pages, and file tasks found in mail, Teams and Business Central into the PROVIDENCE Inbox.",
        "author": { "name": "PROVIDENCE" },
        "icon": "icon.png",
        "server": {
            "type": "binary",
            "entry_point": "server/providence.exe",
            "mcp_config": { "command": "${__dirname}/server/providence.exe", "args": ["--mcp"], "env": {} }
        },
        "tools": tools,
        "prompts_generated": true,
        "compatibility": { "platforms": ["win32"] }
    })
}

/// Where the bundle goes: Downloads if it exists (easy to find), else the temp folder.
fn extension_path() -> PathBuf {
    let downloads = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|h| PathBuf::from(h).join("Downloads"))
        .filter(|d| d.is_dir());
    downloads.unwrap_or_else(std::env::temp_dir).join("providence.mcpb")
}

/// Build `providence.mcpb` and return its path.
pub fn build_extension() -> AppResult<PathBuf> {
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    let exe = std::env::current_exe()?;
    let out = extension_path();
    let file = std::fs::File::create(&out)?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let err = |e: zip::result::ZipError| AppError::Invalid(format!("could not build extension: {e}"));
    zip.start_file("manifest.json", opts).map_err(err)?;
    zip.write_all(serde_json::to_string_pretty(&manifest()).unwrap_or_default().as_bytes())?;
    zip.start_file("icon.png", opts).map_err(err)?;
    zip.write_all(include_bytes!("../icons/128x128@2x.png"))?;
    zip.start_file("server/providence.exe", opts).map_err(err)?;
    zip.write_all(&std::fs::read(&exe)?)?;
    zip.finish().map_err(err)?;
    Ok(out)
}

/// Build the extension and show it in Explorer. We don't "open" it: Windows may
/// associate .mcpb with another app (e.g. VS Code). The user drags it onto Claude.
#[tauri::command]
pub async fn mcp_install_extension(app: tauri::AppHandle) -> AppResult<String> {
    use tauri_plugin_opener::OpenerExt;
    let path = tauri::async_runtime::spawn_blocking(build_extension)
        .await
        .map_err(|e| AppError::Invalid(e.to_string()))??;
    let _ = app.opener().reveal_item_in_dir(&path);
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_bundle_has_manifest_and_server() {
        let path = build_extension().unwrap();
        let mut z = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let names: Vec<String> = (0..z.len()).map(|i| z.by_index(i).unwrap().name().to_string()).collect();
        assert!(names.contains(&"manifest.json".to_string()));
        assert!(names.contains(&"server/providence.exe".to_string()));
        let m: Value = serde_json::from_reader(z.by_name("manifest.json").unwrap()).unwrap();
        assert_eq!(m["server"]["mcp_config"]["args"][0], "--mcp");
        assert!(m["tools"].as_array().unwrap().len() >= 10);
    }
}
