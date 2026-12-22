//! Window and tray icon in the colours of the current theme.
//!
//! The bundled icon is a gold eye on a dark tile. At runtime each pixel is re-mixed
//! between the theme's background and accent colour, so anti-aliased edges stay smooth.
//! Only running windows and the tray change: the .exe, shortcuts and a pinned taskbar
//! icon keep the built-in gold one, because Windows reads those from the file.

use std::sync::Mutex;

use tauri::image::Image;
use tauri::{AppHandle, Manager, WebviewWindow};

const SOURCE: &[u8] = include_bytes!("../icons/128x128@2x.png");
/// Colours of the bundled icon: tile and eye.
const SRC_BG: [f32; 3] = [18.0, 18.0, 18.0];
const SRC_FG: [f32; 3] = [212.0, 167.0, 44.0];

#[derive(Default)]
pub struct AppIcon(Mutex<Option<Image<'static>>>);

/// (tile, eye) colours per theme: the theme's background and accent.
fn palette(theme: &str) -> Option<([u8; 3], [u8; 3])> {
    Some(match theme {
        "dark-gold" => return None, // the bundled icon as is
        "dark-gray" => ([0x0f, 0x0f, 0x10], [0xb4, 0xb4, 0xbb]),
        "dark-blue" => ([0x0b, 0x0d, 0x12], [0x4f, 0x86, 0xf7]),
        "light-gray" => ([0xf6, 0xf6, 0xf5], [0x4a, 0x4a, 0x47]),
        "light-blue" => ([0xf5, 0xf7, 0xfa], [0x25, 0x63, 0xeb]),
        _ => return None,
    })
}

/// Re-mix every pixel from the source (bg → fg) onto the target colours; alpha is kept.
fn recolor(rgba: &mut [u8], bg: [u8; 3], fg: [u8; 3]) {
    let d: Vec<f32> = (0..3).map(|i| SRC_FG[i] - SRC_BG[i]).collect();
    let dd: f32 = d.iter().map(|x| x * x).sum();
    for px in rgba.chunks_exact_mut(4) {
        let t = (0..3).map(|i| (px[i] as f32 - SRC_BG[i]) * d[i]).sum::<f32>() / dd;
        let t = t.clamp(0.0, 1.0);
        for i in 0..3 {
            px[i] = (bg[i] as f32 + t * (fg[i] as f32 - bg[i] as f32)).round() as u8;
        }
    }
}

fn build(theme: &str) -> Option<Image<'static>> {
    let src = Image::from_bytes(SOURCE).ok()?;
    let (w, h) = (src.width(), src.height());
    let mut rgba = src.rgba().to_vec();
    if let Some((bg, fg)) = palette(theme) {
        recolor(&mut rgba, bg, fg);
    }
    Some(Image::new_owned(rgba, w, h))
}

/// Switch every open window and the tray to the icon for `theme`.
pub fn apply(app: &AppHandle, theme: &str) {
    let Some(img) = build(theme) else { return };
    if let Some(state) = app.try_state::<AppIcon>() {
        *state.0.lock().unwrap() = Some(img.clone());
    }
    for w in app.webview_windows().values() {
        let _ = w.set_icon(img.clone());
    }
    if let Some(tray) = app.tray_by_id("providence") {
        let _ = tray.set_icon(Some(img));
    }
}

/// Give a newly created window the current theme's icon.
pub fn stamp(w: &WebviewWindow) {
    let Some(state) = w.app_handle().try_state::<AppIcon>() else { return };
    let img = state.0.lock().unwrap().clone();
    if let Some(img) = img {
        let _ = w.set_icon(img);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_theme_builds() {
        for t in ["dark-gold", "dark-gray", "dark-blue", "light-gray", "light-blue"] {
            let img = build(t).expect(t);
            assert_eq!((img.width(), img.height()), (256, 256));
        }
    }

    #[test]
    fn recolor_maps_endpoints() {
        let mut px = vec![18, 18, 18, 255, 212, 167, 44, 255, 0, 0, 0, 0];
        recolor(&mut px, [1, 2, 3], [200, 100, 50]);
        assert_eq!(&px[0..4], &[1, 2, 3, 255]);
        assert_eq!(&px[4..8], &[200, 100, 50, 255]);
        assert_eq!(px[11], 0, "alpha kept");
    }
}
