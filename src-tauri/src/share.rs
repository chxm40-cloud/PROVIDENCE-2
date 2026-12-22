//! Sharing a page outside PROVIDENCE: a PDF saved or published to a folder the user picked
//! (for example one that OneDrive syncs with SharePoint), and a copy for OneNote.
//!
//! The PDF is the calling window printed by WebView2: the frontend lays the document out in
//! that window's print styles first (`src/features/share/pack.tsx`).
//!
//! Folders are device-local settings and only ever come from the folder dialog, never from
//! page data, which Claude and a sync server can also write.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::assets::safe_name;
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::settings;

/// A file dialog has the focus: the overlay panel must not hide as if the user left.
static DIALOG_OPEN: AtomicBool = AtomicBool::new(false);

pub fn dialog_open() -> bool {
    DIALOG_OPEN.load(Ordering::Relaxed)
}

fn with_dialog<T>(window: &WebviewWindow, f: impl FnOnce() -> T) -> T {
    DIALOG_OPEN.store(true, Ordering::Relaxed);
    let out = f();
    let _ = window.set_focus();
    DIALOG_OPEN.store(false, Ordering::Relaxed);
    out
}

fn invalid(msg: impl Into<String>) -> AppError {
    AppError::Invalid(msg.into())
}

fn pdf_name(name: &str) -> String {
    let stem = name.strip_suffix(".pdf").unwrap_or(name);
    safe_name(&format!("{stem}.pdf"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareFolder {
    path: String,
    /// False when the folder is gone, e.g. it is no longer synced.
    exists: bool,
}

/// The folder this page is published to on this PC.
#[tauri::command]
pub fn share_folder(db: State<'_, Db>, page_id: String) -> AppResult<Option<ShareFolder>> {
    Ok(settings::share_target(&db, &page_id)?.map(|t| ShareFolder { exists: Path::new(&t.folder).is_dir(), path: t.folder }))
}

/// Let the user pick the page's folder. `None` when they cancel.
#[tauri::command]
pub async fn share_pick_folder(app: AppHandle, window: WebviewWindow, db: State<'_, Db>, page_id: String) -> AppResult<Option<ShareFolder>> {
    let current = settings::share_target(&db, &page_id)?;
    let start = match &current {
        Some(t) => Some(t.folder.clone()),
        None => settings::last_share_folder(&db)?,
    };
    let mut dialog = app.dialog().file().set_parent(&window).set_title("Publish to this folder");
    if let Some(dir) = start.filter(|d| Path::new(d).is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    let Some(picked) = with_dialog(&window, || dialog.blocking_pick_folder()) else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| invalid(e.to_string()))?.to_string_lossy().into_owned();
    if current.map(|t| t.folder).as_deref() != Some(path.as_str()) {
        settings::set_share_target(&db, &page_id, &settings::ShareTarget { folder: path.clone(), file: None })?;
    }
    Ok(Some(ShareFolder { path, exists: true }))
}

/// Returned instead of overwriting a file this page didn't publish.
const EXISTS: &str = "share-exists";

/// Print the window and write the PDF as `name` into the page's folder. A file that was
/// there before is only replaced with `overwrite`, or when this page published it.
#[tauri::command]
pub async fn share_publish(window: WebviewWindow, db: State<'_, Db>, page_id: String, name: String, overwrite: bool) -> AppResult<String> {
    let target = settings::share_target(&db, &page_id)?.ok_or_else(|| invalid("Pick a folder first."))?;
    let folder = PathBuf::from(&target.folder);
    if !folder.is_dir() {
        return Err(invalid("The folder is not there any more. Pick it again."));
    }
    let name = pdf_name(&name);
    let file = folder.join(&name);
    if file.exists() && !overwrite && target.file.as_deref() != Some(name.as_str()) {
        return Err(invalid(EXISTS));
    }
    write_in_place(&file, &print_pdf(&window)?)?;
    settings::set_share_target(&db, &page_id, &settings::ShareTarget { folder: target.folder, file: Some(name) })?;
    Ok(file.to_string_lossy().into_owned())
}

/// Print the window and save the PDF where the user says. `None` when they cancel.
#[tauri::command]
pub async fn share_save_pdf(app: AppHandle, window: WebviewWindow, name: String) -> AppResult<Option<String>> {
    let pdf = print_pdf(&window)?;
    let dialog = app.dialog().file().set_parent(&window).add_filter("PDF", &["pdf"]).set_file_name(pdf_name(&name));
    let Some(picked) = with_dialog(&window, || dialog.blocking_save_file()) else {
        return Ok(None);
    };
    let file = picked.into_path().map_err(|e| invalid(e.to_string()))?;
    write_in_place(&file, &pdf)?;
    Ok(Some(file.to_string_lossy().into_owned()))
}

/// Show the file this page published in its folder.
#[tauri::command]
pub fn share_reveal(app: AppHandle, db: State<'_, Db>, page_id: String) -> AppResult<()> {
    let target = settings::share_target(&db, &page_id)?.ok_or_else(|| invalid("Pick a folder first."))?;
    let folder = PathBuf::from(&target.folder);
    let file = target.file.map(|f| folder.join(f)).filter(|f| f.is_file());
    let done = match &file {
        Some(f) => app.opener().reveal_item_in_dir(f),
        None => app.opener().open_path(target.folder.as_str(), None::<&str>),
    };
    done.map_err(|e| invalid(e.to_string()))
}

/// Replace a file's contents without replacing the file itself. A synced folder then sees an
/// edit, not a deleted and a new file, which could cost the old versions and break links.
fn write_in_place(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let write = || -> std::io::Result<()> {
        let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)?;
        f.write_all(bytes)?;
        f.set_len(bytes.len() as u64)?;
        f.sync_all()
    };
    write().map_err(|e| {
        // 32 and 33: another program has the file open or locked.
        if cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33)) {
            invalid("The PDF is open in another program. Close it there and try again.")
        } else {
            invalid(format!("Couldn't write {}: {e}", path.display()))
        }
    })
}

fn print_pdf(window: &WebviewWindow) -> AppResult<Vec<u8>> {
    let tmp = std::env::temp_dir().join(format!("providence-share-{}-{}.pdf", std::process::id(), window.label()));
    let _ = std::fs::remove_file(&tmp);
    let done = print_to(window, &tmp).and_then(|()| Ok(std::fs::read(&tmp)?));
    let _ = std::fs::remove_file(&tmp);
    let bytes = done?;
    if !bytes.starts_with(b"%PDF") {
        return Err(invalid("The PDF came out empty. Try again."));
    }
    Ok(bytes)
}

#[cfg(windows)]
fn print_to(window: &WebviewWindow, path: &Path) -> AppResult<()> {
    use std::sync::mpsc;
    use std::time::Duration;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, HSTRING};

    // Inches: A4 with the margins of the `@page` rule in pack.tsx.
    const PAGE: (f64, f64) = (8.27, 11.69);
    const MARGIN_SIDE: f64 = 16.0 / 25.4;
    const MARGIN_END: f64 = 18.0 / 25.4;

    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let file = HSTRING::from(path.as_os_str());
    window.with_webview(move |webview| {
        let finished = tx.clone();
        let start = || -> windows_core::Result<()> {
            unsafe {
                let settings = webview.environment().cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
                settings.SetPageWidth(PAGE.0)?;
                settings.SetPageHeight(PAGE.1)?;
                settings.SetMarginLeft(MARGIN_SIDE)?;
                settings.SetMarginRight(MARGIN_SIDE)?;
                settings.SetMarginTop(MARGIN_END)?;
                settings.SetMarginBottom(MARGIN_END)?;
                settings.SetShouldPrintBackgrounds(true)?;
                settings.SetShouldPrintHeaderAndFooter(false)?;
                let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                    let _ = finished.send(match result {
                        Ok(()) if ok => Ok(()),
                        Ok(()) => Err("printing was refused".into()),
                        Err(e) => Err(e.message()),
                    });
                    Ok(())
                }));
                webview.controller().CoreWebView2()?.cast::<ICoreWebView2_7>()?.PrintToPdf(&file, &settings, &handler)
            }
        };
        if let Err(e) = start() {
            let _ = tx.send(Err(e.message()));
        }
    })?;
    match rx.recv_timeout(Duration::from_secs(120)) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) => Err(invalid(format!("Couldn't make the PDF: {e}"))),
        Err(_) => Err(invalid("Making the PDF took too long. Try again with fewer parts.")),
    }
}

#[cfg(not(windows))]
fn print_to(_window: &WebviewWindow, _path: &Path) -> AppResult<()> {
    Err(invalid("Saving a PDF directly needs the Windows app."))
}

/// Put formatted text on the clipboard. Desktop Office programs read pasted pictures from
/// files, browsers only from the text itself: with `picture_files` the embedded pictures
/// are written to a temporary folder and linked from there.
#[tauri::command]
pub async fn share_clipboard(html: String, text: String, picture_files: bool) -> AppResult<()> {
    let html = if picture_files { pictures_to_files(&html, &std::env::temp_dir().join("providence-clipboard"))? } else { html };
    set_clipboard(html, text)
}

#[cfg(windows)]
fn set_clipboard(html: String, text: String) -> AppResult<()> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.set_html(html, Some(text)))
        .map_err(|e| invalid(format!("Couldn't copy: {e}")))
}

#[cfg(not(windows))]
fn set_clipboard(_html: String, _text: String) -> AppResult<()> {
    Err(invalid("Copying with pictures needs the Windows app."))
}

/// Replace `src="data:image/…;base64,…"` with links to files in `dir`, which is emptied of
/// the previous copy's pictures first.
fn pictures_to_files(html: &str, dir: &Path) -> AppResult<String> {
    std::fs::create_dir_all(dir)?;
    for old in std::fs::read_dir(dir)?.flatten() {
        if old.file_name().to_string_lossy().starts_with("picture-") {
            let _ = std::fs::remove_file(old.path());
        }
    }
    // A new name per copy: a program may keep the last picture it read from a path.
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    const START: &str = "src=\"data:image/";
    let mut out = String::with_capacity(html.len() / 4);
    let mut rest = html;
    let mut n = 0;
    while let Some(at) = rest.find(START) {
        let (before, from) = rest.split_at(at);
        out.push_str(before);
        let body = &from[START.len()..];
        let Some(end) = body.find('"') else {
            rest = from;
            break;
        };
        let decoded = body[..end]
            .split_once(";base64,")
            .and_then(|(kind, data)| Some((kind, base64::engine::general_purpose::STANDARD.decode(data).ok()?)));
        match decoded {
            Some((kind, bytes)) => {
                n += 1;
                let ext = match kind {
                    "jpeg" => "jpg",
                    "gif" => "gif",
                    _ => "png",
                };
                let file = dir.join(format!("picture-{stamp}-{n}.{ext}"));
                std::fs::write(&file, bytes)?;
                out.push_str(&format!("src=\"{}\"", file_url(&file)));
            }
            None => out.push_str(&from[..START.len() + end + 1]),
        }
        rest = &body[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

fn file_url(path: &Path) -> String {
    let mut url = String::from("file:///");
    for b in path.to_string_lossy().replace('\\', "/").trim_start_matches('/').bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b':' | b'-' | b'_' | b'.' | b'~' => url.push(b as char),
            _ => url.push_str(&format!("%{b:02X}")),
        }
    }
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("providence-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn names_end_in_pdf_and_stay_in_the_folder() {
        assert_eq!(pdf_name("Test rig v1.2"), "Test rig v1.2.pdf");
        assert_eq!(pdf_name("Test rig.pdf"), "Test rig.pdf");
        assert_eq!(pdf_name("../a/b"), ".._a_b.pdf");
    }

    #[test]
    fn writes_over_the_same_file() {
        let dir = temp("in-place");
        let f = dir.join("a.pdf");
        write_in_place(&f, b"%PDF a long first version").unwrap();
        let link = dir.join("link.pdf");
        std::fs::hard_link(&f, &link).unwrap();
        write_in_place(&f, b"%PDF short").unwrap();
        // A second name for the same file sees the new contents, so the file was kept.
        assert_eq!(std::fs::read(&link).unwrap(), b"%PDF short");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn pictures_become_files() {
        let dir = temp("pictures");
        std::fs::write(dir.join("picture-old.png"), b"x").unwrap();
        std::fs::write(dir.join("other.txt"), b"x").unwrap();
        let html = r#"<p>é</p><img src="data:image/png;base64,aGk=" width="2"><img src="data:image/jpeg;base64,aG8="><img src="https://a/b.png"><img src="data:image/png;base64,***">"#;
        let out = pictures_to_files(html, &dir).unwrap();
        assert!(out.starts_with("<p>é</p><img src=\"file:///"));
        assert!(out.contains("-1.png\" width=\"2\">") && out.contains("-2.jpg\">"));
        assert!(out.contains("https://a/b.png") && out.ends_with(r#"<img src="data:image/png;base64,***">"#));
        let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|f| f.path()).collect();
        files.sort();
        assert_eq!(files.len(), 3);
        assert!(files.iter().any(|f| std::fs::read(f).unwrap() == b"hi"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn file_links_are_encoded() {
        assert_eq!(file_url(Path::new(r"C:\Users\A é\p.png")), "file:///C:/Users/A%20%C3%A9/p.png");
    }
}
