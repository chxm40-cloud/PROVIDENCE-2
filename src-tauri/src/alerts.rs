//! Late-work alerts: the rules run in the frontend (src/features/alerts); Rust only
//! shows the result outside the window, as a Windows notification and in the tray
//! tooltip, so the user sees it while PROVIDENCE sits in the tray.

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

/// Windows caps tray tooltips at 127 characters.
fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max - 1).collect();
        out.push('…');
        out
    }
}

#[tauri::command]
pub fn alerts_report(app: AppHandle, tooltip: String, title: Option<String>, body: Option<String>) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("providence") {
        let _ = tray.set_tooltip(Some(clip(&tooltip, 127)));
    }
    if let Some(title) = title {
        app.notification()
            .builder()
            .title(clip(&title, 120))
            .body(body.unwrap_or_default())
            .show()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::clip;

    #[test]
    fn clips_long_text() {
        assert_eq!(clip("short", 10), "short");
        let c = clip(&"x".repeat(200), 127);
        assert_eq!(c.chars().count(), 127);
        assert!(c.ends_with('…'));
    }
}
