//! Machine status for the Home page: host, uptime and a running SolidWorks instance.

use serde::Serialize;
use std::sync::Mutex;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SolidWorks {
    pub running: bool,
    pub pid: Option<u32>,
    /// Seconds since the process started.
    pub running_for: Option<u64>,
    /// Main window title, e.g. "SOLIDWORKS Premium 2024 SP3 - [Housing.SLDPRT *]".
    pub window_title: Option<String>,
    /// Active document parsed from the title, e.g. "Housing.SLDPRT".
    pub document: Option<String>,
    pub unsaved: bool,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub host: Option<String>,
    pub os: Option<String>,
    pub uptime_secs: u64,
    pub solidworks: SolidWorks,
}

pub struct SystemProbe(Mutex<System>);

impl Default for SystemProbe {
    fn default() -> Self {
        Self(Mutex::new(System::new().expect("sysinfo")))
    }
}

/// "SOLIDWORKS Premium 2024 - [Housing.SLDPRT *]" → ("Housing.SLDPRT", unsaved = true)
pub fn parse_title(title: &str) -> (Option<String>, bool) {
    let Some(start) = title.rfind('[') else { return (None, false) };
    let Some(end) = title[start..].find(']') else { return (None, false) };
    let inner = title[start + 1..start + end].trim();
    let unsaved = inner.ends_with('*');
    let doc = inner.trim_end_matches('*').trim();
    if doc.is_empty() {
        (None, unsaved)
    } else {
        (Some(doc.to_string()), unsaved)
    }
}

impl SystemProbe {
    pub fn status(&self) -> SystemStatus {
        let mut sys = self.0.lock().unwrap();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
        );
        let mut sw = SolidWorks::default();
        if let Some(p) = sys
            .processes()
            .values()
            .find(|p| p.name().to_string_lossy().eq_ignore_ascii_case("SLDWORKS.exe"))
        {
            sw.running = true;
            sw.pid = Some(p.pid().as_u32());
            sw.running_for = Some(p.run_time());
            sw.window_title = window_title(p.pid().as_u32());
            if let Some(t) = &sw.window_title {
                let (doc, unsaved) = parse_title(t);
                sw.document = doc;
                sw.unsaved = unsaved;
            }
        }
        SystemStatus {
            host: System::host_name().ok(),
            os: System::long_os_version().ok(),
            uptime_secs: System::uptime().unwrap_or(0),
            solidworks: sw,
        }
    }
}

/// Title of the largest visible top-level window owned by `pid` (Windows only).
#[cfg(windows)]
fn window_title(pid: u32) -> Option<String> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    };

    struct Search {
        pid: u32,
        best: Option<String>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let s = &mut *(lparam as *mut Search);
        let mut owner = 0u32;
        GetWindowThreadProcessId(hwnd, &mut owner);
        if owner != s.pid || IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return 1;
        }
        let mut buf = vec![0u16; len as usize + 1];
        let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        let title = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
        // The main frame's title contains "SOLIDWORKS"; prefer it over tool windows.
        if title.to_ascii_uppercase().contains("SOLIDWORKS") || s.best.is_none() {
            s.best = Some(title);
        }
        1
    }

    let mut s = Search { pid, best: None };
    unsafe { EnumWindows(Some(visit), &mut s as *mut Search as LPARAM) };
    s.best
}

#[cfg(not(windows))]
fn window_title(_pid: u32) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_solidworks_titles() {
        assert_eq!(
            parse_title("SOLIDWORKS Premium 2024 SP3.0 - [Housing.SLDPRT *]"),
            (Some("Housing.SLDPRT".into()), true)
        );
        assert_eq!(parse_title("SOLIDWORKS Premium 2024 - [Assy 01.SLDASM]"), (Some("Assy 01.SLDASM".into()), false));
        assert_eq!(parse_title("SOLIDWORKS Premium 2024"), (None, false));
    }

    #[test]
    fn status_runs() {
        let s = SystemProbe::default().status();
        assert!(!s.solidworks.running);
    }
}
