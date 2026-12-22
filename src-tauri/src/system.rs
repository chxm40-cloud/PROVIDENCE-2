//! Machine status for the Home page: host, uptime, running SolidWorks and CODESYS
//! instances, and whether Claude has their local MCP servers running.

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
    /// Claude has the SolidWorks MCP server running.
    pub mcp: bool,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Codesys {
    pub running: bool,
    /// Seconds since the process started.
    pub running_for: Option<u64>,
    pub window_title: Option<String>,
    /// Open project parsed from the title, e.g. "Tank.project".
    pub project: Option<String>,
    pub unsaved: bool,
    /// Claude has the CODESYS MCP server running.
    pub mcp: bool,
    /// The IDE runs the MCP listener, so Claude can edit the open project.
    pub listener: bool,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub host: Option<String>,
    pub os: Option<String>,
    pub uptime_secs: u64,
    pub solidworks: SolidWorks,
    pub codesys: Codesys,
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

/// "Tank.project* - CODESYS" → ("Tank.project", unsaved = true)
pub fn parse_codesys_title(title: &str) -> (Option<String>, bool) {
    let Some((name, _)) = title.rsplit_once(" - CODESYS") else { return (None, false) };
    let unsaved = name.trim_end().ends_with('*');
    let name = name.trim_end().trim_end_matches('*').trim();
    ((!name.is_empty()).then(|| name.to_string()), unsaved)
}

/// Is this process the MCP server `marker` ("solidworks_mcp")? Claude starts it through
/// Python or as its own program; an editor with the server's folder open doesn't count.
fn is_mcp_server(name: &str, cmd: &[String], marker: &str) -> bool {
    let norm = |s: &str| s.to_ascii_lowercase().replace('-', "_");
    let name = norm(name);
    if name.starts_with(marker) {
        return true;
    }
    let runner = ["python", "py.exe", "uv"].iter().any(|r| name.starts_with(r));
    runner && cmd.iter().any(|a| norm(a).contains(marker))
}

/// The CODESYS MCP listener writes its process id here when it starts inside the IDE.
/// The file can outlive the IDE, so the id has to be that of a running CODESYS.
fn listener_pid() -> Option<u32> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let text = std::fs::read_to_string(std::path::Path::new(&home).join(".codesys-mcp").join("listener.json")).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.get("pid")?.as_u64()?.try_into().ok()
}

impl SystemProbe {
    pub fn status(&self) -> SystemStatus {
        let mut sys = self.0.lock().unwrap();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet).with_cmd(UpdateKind::OnlyIfNotSet),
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
            sw.window_title = window_title(p.pid().as_u32(), "SOLIDWORKS");
            if let Some(t) = &sw.window_title {
                let (doc, unsaved) = parse_title(t);
                sw.document = doc;
                sw.unsaved = unsaved;
            }
        }
        let mut cds = Codesys::default();
        // Several versions can run side by side: prefer the one Claude can edit in.
        let listener = listener_pid();
        if let Some(p) = sys
            .processes()
            .values()
            .filter(|p| p.name().to_string_lossy().eq_ignore_ascii_case("CODESYS.exe"))
            .max_by_key(|p| (Some(p.pid().as_u32()) == listener, p.start_time()))
        {
            cds.running = true;
            cds.listener = Some(p.pid().as_u32()) == listener;
            cds.running_for = Some(p.run_time());
            cds.window_title = window_title(p.pid().as_u32(), "CODESYS");
            if let Some(t) = &cds.window_title {
                (cds.project, cds.unsaved) = parse_codesys_title(t);
            }
        }
        for p in sys.processes().values() {
            let name = p.name().to_string_lossy();
            let cmd: Vec<String> = p.cmd().iter().map(|a| a.to_string_lossy().into_owned()).collect();
            sw.mcp |= is_mcp_server(&name, &cmd, "solidworks_mcp");
            cds.mcp |= is_mcp_server(&name, &cmd, "codesys_mcp");
        }
        SystemStatus {
            host: System::host_name().ok(),
            os: System::long_os_version().ok(),
            uptime_secs: System::uptime().unwrap_or(0),
            solidworks: sw,
            codesys: cds,
        }
    }
}

/// Title of a visible top-level window owned by `pid`, preferably one that contains `main`
/// (upper case), which the program's main window does (Windows only).
#[cfg(windows)]
fn window_title(pid: u32, main: &'static str) -> Option<String> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    };

    struct Search {
        pid: u32,
        main: &'static str,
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
        // Prefer the main frame over tool windows.
        if title.to_ascii_uppercase().contains(s.main) || s.best.is_none() {
            s.best = Some(title);
        }
        1
    }

    let mut s = Search { pid, main, best: None };
    unsafe { EnumWindows(Some(visit), &mut s as *mut Search as LPARAM) };
    s.best
}

#[cfg(not(windows))]
fn window_title(_pid: u32, _main: &'static str) -> Option<String> {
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
    fn parses_codesys_titles() {
        assert_eq!(parse_codesys_title("Tank.project* - CODESYS"), (Some("Tank.project".into()), true));
        assert_eq!(parse_codesys_title("Tank - v2.project - CODESYS V3.5"), (Some("Tank - v2.project".into()), false));
        assert_eq!(parse_codesys_title("CODESYS"), (None, false));
    }

    #[test]
    fn recognises_mcp_servers() {
        let cmd = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(is_mcp_server("python.exe", &cmd(&["python.exe", "-m", "codesys_mcp"]), "codesys_mcp"));
        assert!(is_mcp_server("python.exe", &cmd(&["python.exe", r"C:\tools\solidworks-mcp\run_server.py"]), "solidworks_mcp"));
        assert!(is_mcp_server("solidworks-mcp.exe", &[], "solidworks_mcp"));
        assert!(!is_mcp_server("python.exe", &cmd(&["python.exe", "-m", "codesys_mcp"]), "solidworks_mcp"));
        assert!(!is_mcp_server("Code.exe", &cmd(&["Code.exe", r"C:\tools\solidworks-mcp"]), "solidworks_mcp"));
    }

    #[test]
    fn status_runs() {
        let s = SystemProbe::default().status();
        // A developer's PC may have it open; the build machine doesn't.
        assert_eq!(s.solidworks.running, s.solidworks.pid.is_some());
        eprintln!("{:?}\n{:?}", s.solidworks, s.codesys);
    }
}
