//! User files (cover images, attachments, documents) stored under `<app data>/assets/`.

use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};

fn sanitize_ext(name: &str) -> String {
    let ext = name.rsplit('.').next().unwrap_or("bin").to_ascii_lowercase();
    if ext.len() <= 8 && ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        ext
    } else {
        "bin".into()
    }
}

/// Undo `encodeURIComponent` (headers only carry ASCII). Invalid escapes are kept as typed.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| b.get(i + 1..i + 3))
            .flatten()
            .filter(|h| h.iter().all(u8::is_ascii_hexdigit))
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The user's file name, made safe for Windows and Linux. The extension is kept.
pub(crate) fn safe_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_end_matches(['.', ' ']);
    let (stem, ext) = match clean.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{}", e.chars().take(16).collect::<String>())),
        _ => (clean, String::new()),
    };
    // Room for the app data folder in Windows' 260-character paths.
    let stem: String = stem.chars().take(80).collect();
    let stem = stem.trim();
    let device = stem.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.len() == 4 && (device.starts_with("COM") || device.starts_with("LPT")) && device.ends_with(|c: char| c.is_ascii_digit()));
    if stem.is_empty() || reserved {
        format!("_{stem}{ext}")
    } else {
        format!("{stem}{ext}")
    }
}

fn assets_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_data_dir()?.join("assets"))
}

/// Body: raw file bytes. Header `x-name`: original file name (URI-encoded) and `x-id`: a
/// unique id chosen by the frontend. Returns the absolute path on disk: `<id>.<ext>`, or
/// with `x-keep-name: 1` `<id>/<file name>`, so other programs show the name the user knows.
#[tauri::command]
pub fn asset_save(app: AppHandle, request: Request<'_>) -> AppResult<String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Invalid("expected raw bytes".into()));
    };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_string);
    let name = percent_decode(&header("x-name").unwrap_or_else(|| "file.bin".into()));
    let id = header("x-id").unwrap_or_default();
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(AppError::Invalid("invalid asset id".into()));
    }
    let dir = assets_dir(&app)?;
    let path = if header("x-keep-name").is_some() {
        dir.join(&id).join(safe_name(&name))
    } else {
        dir.join(format!("{id}.{}", sanitize_ext(&name)))
    };
    std::fs::create_dir_all(path.parent().unwrap_or(&dir))?;
    std::fs::write(&path, bytes)?;
    Ok(path.to_string_lossy().into_owned())
}

/// `path` if it is an existing file inside the assets folder. Paths come from the
/// database, which Claude and a sync server can also write.
fn stored_file(dir: &Path, path: &str) -> AppResult<PathBuf> {
    let missing = || AppError::Invalid("This file is not on this PC.".into());
    let real = std::fs::canonicalize(path).map_err(|_| missing())?;
    let root = std::fs::canonicalize(dir).map_err(|_| missing())?;
    if !real.starts_with(&root) || !real.is_file() {
        return Err(missing());
    }
    // The path as stored: a canonical one has a `\\?\` prefix on Windows that some programs reject.
    Ok(PathBuf::from(path))
}

/// Files that run when opened. They are shown in their folder instead.
fn runs_when_opened(path: &Path) -> bool {
    const RUNS: &[&str] = &[
        "exe", "com", "scr", "pif", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "msi", "msp", "msix", "appx",
        "reg", "lnk", "url", "cpl", "jar", "sh", "desktop", "appref-ms", "settingcontent-ms", "msc", "chm", "application",
    ];
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| RUNS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Open a stored file in its own program, or (`reveal`) show it in the file manager.
#[tauri::command]
pub fn asset_open(app: AppHandle, path: String, reveal: bool) -> AppResult<()> {
    let file = stored_file(&assets_dir(&app)?, &path)?;
    let done = if reveal || runs_when_opened(&file) {
        app.opener().reveal_item_in_dir(&file)
    } else {
        app.opener().open_path(file.to_string_lossy(), None::<&str>)
    };
    done.map_err(|e| AppError::Invalid(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_safe_and_readable() {
        assert_eq!(percent_decode("Pr%C3%BCf%20100%25.pdf"), "Prüf 100%.pdf");
        assert_eq!(percent_decode("50%.pdf"), "50%.pdf");
        assert_eq!(safe_name("Manual v1.2.pdf"), "Manual v1.2.pdf");
        assert_eq!(safe_name("../../etc/passwd"), ".._.._etc_passwd");
        assert_eq!(safe_name("a:b?.docx"), "a_b_.docx");
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_name(".."), "_");
        assert!(safe_name(&format!("{}.pdf", "x".repeat(300))).ends_with("x.pdf"));
        assert_eq!(sanitize_ext("part.SLDPRT"), "sldprt");
    }

    #[test]
    fn only_opens_files_in_the_assets_folder() {
        let base = std::env::temp_dir().join(format!("providence-assets-{}", std::process::id()));
        let dir = base.join("assets");
        std::fs::create_dir_all(dir.join("id")).unwrap();
        std::fs::write(dir.join("id/a.pdf"), b"x").unwrap();
        std::fs::write(base.join("secret.txt"), b"x").unwrap();
        let p = |s: &str| dir.join(s).to_string_lossy().into_owned();
        assert!(stored_file(&dir, &p("id/a.pdf")).is_ok());
        assert!(stored_file(&dir, &p("id/gone.pdf")).is_err());
        assert!(stored_file(&dir, &p("../secret.txt")).is_err());
        assert!(stored_file(&dir, &p("id")).is_err());
        assert!(runs_when_opened(Path::new("a/Setup.EXE")));
        assert!(!runs_when_opened(Path::new("a/b.pdf")));
        let _ = std::fs::remove_dir_all(&base);
    }
}
