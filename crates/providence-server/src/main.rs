//! `providence-server`: the headless PROVIDENCE server.
//!
//! ```text
//! providence-server [--data DIR] [--bind ADDR]   run the server (default 0.0.0.0:7741)
//! providence-server token [--data DIR]           print the access token
//! providence-server token --new [--data DIR]     replace it with a new one
//! providence-server service [--data DIR] [--bind ADDR]
//!                                                 (Windows) run under the service manager
//! ```
//!
//! Data lives in `--data`, `$PROVIDENCE_DATA_DIR`, or `/var/lib/providence` (Linux) /
//! `%ProgramData%\Providence` (Windows) when that exists, else the same folder the desktop
//! app uses. The token comes from `$PROVIDENCE_TOKEN`, else `<data>/server-token` (created
//! on first start). As a Windows service, messages also go to `<data>/server.log`.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::time::Duration;

use providence_core::db::Db;
use providence_server::gateway::{Gateway, DEFAULT_DAYS};
use providence_server::{log, new_token, router, AppState};

const DEFAULT_BIND: &str = "0.0.0.0:7741";
const USAGE: &str = "usage: providence-server [--data DIR] [--bind ADDR] | token [--new] [--data DIR] | service [--data DIR] [--bind ADDR]";

struct Args {
    command: Option<String>,
    data: Option<PathBuf>,
    bind: String,
    new: bool,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args { command: None, data: None, bind: DEFAULT_BIND.into(), new: false };
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        match a.as_str() {
            "--data" => args.data = Some(it.next().ok_or("--data needs a folder")?.into()),
            "--bind" => args.bind = it.next().ok_or("--bind needs an address like 0.0.0.0:7741")?,
            "--new" => args.new = true,
            "-h" | "--help" => return Err(USAGE.into()),
            "--version" => {
                println!("providence-server {}", env!("CARGO_PKG_VERSION"));
                std::process::exit(0);
            }
            c if args.command.is_none() && !c.starts_with('-') => args.command = Some(c.into()),
            other => return Err(format!("unknown argument {other}\n{USAGE}")),
        }
    }
    Ok(args)
}

fn data_dir(arg: Option<PathBuf>) -> PathBuf {
    if let Some(d) = arg {
        return d;
    }
    if std::env::var_os("PROVIDENCE_DATA_DIR").is_none() {
        if Path::new("/var/lib/providence").is_dir() {
            return "/var/lib/providence".into();
        }
        #[cfg(windows)]
        if let Some(pd) = std::env::var_os("ProgramData") {
            let d = PathBuf::from(pd).join("Providence");
            if d.is_dir() {
                return d;
            }
        }
    }
    providence_core::mcp::data_dir()
}

/// The token from the environment, or the token file (created when missing or `replace`).
fn token(dir: &Path, replace: bool) -> std::io::Result<String> {
    if let Ok(t) = std::env::var("PROVIDENCE_TOKEN") {
        if !t.trim().is_empty() {
            return Ok(t.trim().to_string());
        }
    }
    let file = dir.join("server-token");
    if !replace {
        if let Ok(t) = std::fs::read_to_string(&file) {
            if !t.trim().is_empty() {
                return Ok(t.trim().to_string());
            }
        }
    }
    std::fs::create_dir_all(dir)?;
    let t = new_token();
    std::fs::write(&file, &t)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(t)
}

/// One snapshot per weekday in `<data>/backups` (providence-mon.db …), so the last seven
/// days are always there. Taken at start and then every 24 hours.
async fn backups(state: std::sync::Arc<AppState>, dir: PathBuf) {
    const DAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    let mut tick = tokio::time::interval(Duration::from_secs(24 * 60 * 60));
    loop {
        tick.tick().await;
        let (state, dir) = (state.clone(), dir.clone());
        let res = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
            let weekday: i64 = {
                let conn = state.db.0.lock().unwrap();
                conn.query_row("SELECT CAST(strftime('%w', 'now') AS INTEGER)", [], |r| r.get(0)).map_err(|e| e.to_string())?
            };
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let to = dir.join(format!("providence-{}.db", DAYS[weekday.rem_euclid(7) as usize]));
            state.db.backup_to(&to).map_err(|e| e.to_string())?;
            Ok(to)
        })
        .await;
        match res {
            Ok(Ok(to)) => log(format!("backup written to {}", to.display())),
            Ok(Err(e)) => log(format!("backup failed: {e}")),
            Err(e) => log(format!("backup failed: {e}")),
        }
    }
}

/// Days of tag history to keep: `$PROVIDENCE_HISTORY_DAYS`, default 90.
fn history_days() -> u32 {
    std::env::var("PROVIDENCE_HISTORY_DAYS").ok().and_then(|d| d.trim().parse().ok()).unwrap_or(DEFAULT_DAYS)
}

/// Run the server until `stop` completes.
async fn serve(dir: PathBuf, bind: String, stop: impl Future<Output = ()> + Send + 'static) -> Result<(), String> {
    let db = Db::open(&dir).map_err(|e| format!("could not open the database in {}: {e}", dir.display()))?;
    let token = token(&dir, false).map_err(|e| format!("could not read or write the token in {}: {e}", dir.display()))?;
    let gateway = Gateway::open(&dir, history_days()).map_err(|e| format!("could not open the history in {}: {e}", dir.display()))?;
    let state = std::sync::Arc::new(AppState { db, token, gateway: Some(gateway.clone()) });
    gateway.start(state.clone());
    let listener = tokio::net::TcpListener::bind(&bind).await.map_err(|e| format!("could not listen on {bind}: {e}"))?;
    log(format!(
        "providence-server {} listening on {} (data: {}; token: `providence-server token`)",
        env!("CARGO_PKG_VERSION"),
        bind,
        dir.display()
    ));
    tokio::spawn(backups(state.clone(), dir.join("backups")));
    axum::serve(listener, router(state))
        .with_graceful_shutdown(async move {
            stop.await;
            log("stopping");
        })
        .await
        .map_err(|e| format!("server error: {e}"))
}

/// Ctrl+C, or SIGTERM from systemd.
async fn console_stop() {
    let ctrl_c = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal handler");
        tokio::select! { _ = ctrl_c => {}, _ = term.recv() => {} }
    }
    #[cfg(not(unix))]
    let _ = ctrl_c.await;
}

fn main() {
    let args = parse_args().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(2)
    });
    let dir = data_dir(args.data);

    match args.command.as_deref() {
        Some("token") => match token(&dir, args.new) {
            Ok(t) => println!("{t}"),
            Err(e) => {
                eprintln!("could not read or write the token in {}: {e}", dir.display());
                std::process::exit(1)
            }
        },
        #[cfg(windows)]
        Some("service") => {
            let _ = std::fs::create_dir_all(&dir);
            let _ = providence_server::LOG_FILE.set(dir.join("server.log"));
            if let Err(e) = winsvc::run(dir, args.bind) {
                log(format!("could not start as a Windows service ({e}). Install it with install.ps1, or run providence-server without `service`."));
                std::process::exit(1);
            }
        }
        Some(c) => {
            eprintln!("unknown command {c}\n{USAGE}");
            std::process::exit(2);
        }
        None => {
            let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
            if let Err(e) = rt.block_on(serve(dir, args.bind, console_stop())) {
                eprintln!("{e}");
                std::process::exit(1);
            }
        }
    }
}

/// Windows service glue: the service manager starts `providence-server service …`, this
/// reports Running, serves, and stops cleanly on Stop or shutdown.
#[cfg(windows)]
mod winsvc {
    use std::ffi::OsString;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::time::Duration;

    use windows_service::service::{ServiceControl, ServiceControlAccept, ServiceExitCode, ServiceState, ServiceStatus, ServiceType};
    use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
    use windows_service::{define_windows_service, service_dispatcher};

    pub const NAME: &str = "ProvidenceServer";
    static CONFIG: Mutex<Option<(PathBuf, String)>> = Mutex::new(None);

    define_windows_service!(ffi_service_main, service_main);

    pub fn run(dir: PathBuf, bind: String) -> windows_service::Result<()> {
        *CONFIG.lock().unwrap() = Some((dir, bind));
        service_dispatcher::start(NAME, ffi_service_main)
    }

    fn status(state: ServiceState, accept: ServiceControlAccept, code: u32) -> ServiceStatus {
        ServiceStatus {
            service_type: ServiceType::OWN_PROCESS,
            current_state: state,
            controls_accepted: accept,
            exit_code: ServiceExitCode::Win32(code),
            checkpoint: 0,
            wait_hint: Duration::from_secs(10),
            process_id: None,
        }
    }

    fn service_main(_args: Vec<OsString>) {
        let (dir, bind) = CONFIG.lock().unwrap().take().expect("service config");
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let tx = Mutex::new(Some(tx));
        let handler = move |c| match c {
            ServiceControl::Stop | ServiceControl::Shutdown => {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
                ServiceControlHandlerResult::NoError
            }
            ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
            _ => ServiceControlHandlerResult::NotImplemented,
        };
        let handle = match service_control_handler::register(NAME, handler) {
            Ok(h) => h,
            Err(e) => return super::log(format!("service registration failed: {e}")),
        };
        let _ = handle.set_service_status(status(ServiceState::Running, ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN, 0));
        let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
        let res = rt.block_on(super::serve(dir, bind, async move {
            let _ = rx.await;
        }));
        let code = match res {
            Ok(()) => 0,
            Err(e) => {
                super::log(e);
                1
            }
        };
        let _ = handle.set_service_status(status(ServiceState::Stopped, ServiceControlAccept::empty(), code));
    }
}
