//! Desktop side of server sync: keeps this copy of the database in step with a
//! `providence-server` (see docs/SERVER.md). The server address and token live in
//! `sync_state` (local to this machine, never synced). A background thread syncs every
//! 30 seconds while a server is set up and enabled, and right away after "Sync now".

use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::sync::{self, Applied, Batch, Remote, Report, SyncRow};

const INTERVAL: Duration = Duration::from_secs(30);
const KEY_URL: &str = "server.url";
const KEY_TOKEN: &str = "server.token";
const KEY_ENABLED: &str = "server.enabled";
/// Cursor name for `sync_with`. One server per copy for now.
const REMOTE: &str = "server";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub url: String,
    pub enabled: bool,
    pub has_token: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub running: bool,
    /// Unix seconds of the last successful round.
    pub last_ok: Option<u64>,
    pub last_report: Option<Report>,
    /// Error of the last round, cleared by a successful one.
    pub last_error: Option<String>,
}

#[derive(Default)]
pub struct SyncClient {
    status: Mutex<SyncStatus>,
    /// Held for the length of a round, so the timer and "Sync now" never overlap.
    round: Mutex<()>,
    wake: Mutex<Option<Sender<()>>>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// `http://host:7741/` → `http://host:7741`; a bare `host:7741` gets `http://`.
fn normalize(url: &str) -> String {
    let url = url.trim().trim_end_matches('/');
    if url.is_empty() || url.contains("://") {
        url.to_string()
    } else {
        format!("http://{url}")
    }
}

fn config(db: &Db) -> AppResult<(String, String, bool)> {
    Ok((
        sync::state_get(db, KEY_URL)?.unwrap_or_default(),
        sync::state_get(db, KEY_TOKEN)?.unwrap_or_default(),
        sync::state_get(db, KEY_ENABLED)?.as_deref() == Some("true"),
    ))
}

/// The server's address (normalized) and token, when one is set up.
pub(crate) fn server(db: &Db) -> AppResult<Option<(String, String)>> {
    let (url, token, _) = config(db)?;
    Ok((!url.trim().is_empty()).then(|| (normalize(&url), token.trim().to_string())))
}

struct Http {
    agent: ureq::Agent,
    url: String,
    token: String,
}

impl Http {
    fn new(url: &str, token: &str) -> Self {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .http_status_as_error(false)
            .build()
            .into();
        Self { agent, url: normalize(url), token: token.trim().to_string() }
    }

    fn read<T: for<'de> Deserialize<'de>>(&self, res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> AppResult<T> {
        let mut res = res.map_err(|e| AppError::Invalid(format!("could not reach the server at {}: {e}", self.url)))?;
        let status = res.status();
        if status == 401 {
            return Err(AppError::Invalid("the server refused the access token".into()));
        }
        if !status.is_success() {
            let body: Value = res.body_mut().read_json().unwrap_or(Value::Null);
            let msg = body["error"].as_str().map(str::to_string).unwrap_or_else(|| status.to_string());
            return Err(AppError::Invalid(format!("server error: {msg}")));
        }
        res.body_mut().read_json().map_err(|e| AppError::Invalid(format!("unexpected answer from the server: {e}")))
    }

    fn health(&self) -> AppResult<Value> {
        self.read(self.agent.get(format!("{}/api/health", self.url)).call())
    }
}

impl Remote for Http {
    fn pull(&mut self, since: i64) -> AppResult<Batch> {
        let req = self
            .agent
            .get(format!("{}/api/sync/pull", self.url))
            .query("since", since.to_string())
            .header("Authorization", format!("Bearer {}", self.token));
        self.read(req.call())
    }

    fn push(&mut self, rows: Vec<SyncRow>) -> AppResult<Applied> {
        let req = self
            .agent
            .post(format!("{}/api/sync/push", self.url))
            .header("Authorization", format!("Bearer {}", self.token));
        self.read(req.send_json(json!({ "rows": rows })))
    }
}

impl SyncClient {
    /// Start the background thread. Call once, after the database is managed.
    pub fn start(app: &AppHandle) {
        let (tx, rx) = channel::<()>();
        *app.state::<SyncClient>().wake.lock().unwrap() = Some(tx);
        let app = app.clone();
        std::thread::spawn(move || loop {
            let _ = app.state::<SyncClient>().round(&app.state::<Db>(), false);
            match rx.recv_timeout(INTERVAL) {
                Ok(()) | Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
        });
    }

    fn status(&self) -> SyncStatus {
        self.status.lock().unwrap().clone()
    }

    /// One sync round. `force` runs it even when sync is switched off (a manual sync).
    fn round(&self, db: &Db, force: bool) -> SyncStatus {
        let _guard = self.round.lock().unwrap();
        let (url, token, enabled) = match config(db) {
            Ok(c) => c,
            Err(e) => {
                self.status.lock().unwrap().last_error = Some(e.to_string());
                return self.status();
            }
        };
        if url.is_empty() || !(enabled || force) {
            return self.status();
        }
        self.status.lock().unwrap().running = true;
        let res = sync::sync_with(db, REMOTE, &mut Http::new(&url, &token));
        let mut st = self.status.lock().unwrap();
        st.running = false;
        match res {
            Ok(report) => {
                st.last_ok = Some(now());
                st.last_report = Some(report);
                st.last_error = None;
            }
            Err(e) => st.last_error = Some(e.to_string()),
        }
        st.clone()
    }
}

#[tauri::command]
pub fn server_config(db: State<'_, Db>) -> AppResult<ServerConfig> {
    let (url, token, enabled) = config(&db)?;
    Ok(ServerConfig { url, enabled, has_token: !token.is_empty() })
}

/// Save the server address, token (left as is when `None`) and the on/off switch.
/// A different address starts over: the next sync sends this copy's data in full and
/// fetches everything from the new server.
#[tauri::command]
pub fn server_config_set(
    db: State<'_, Db>,
    client: State<'_, SyncClient>,
    url: String,
    token: Option<String>,
    enabled: bool,
) -> AppResult<ServerConfig> {
    let url = normalize(&url);
    let (old_url, _, _) = config(&db)?;
    if url != old_url {
        sync::state_set(&db, &format!("remote:{REMOTE}:pushed"), "0")?;
        sync::state_set(&db, &format!("remote:{REMOTE}:pulled"), "0")?;
        *client.status.lock().unwrap() = SyncStatus::default();
    }
    sync::state_set(&db, KEY_URL, &url)?;
    if let Some(t) = token {
        sync::state_set(&db, KEY_TOKEN, t.trim())?;
    }
    sync::state_set(&db, KEY_ENABLED, if enabled { "true" } else { "false" })?;
    if enabled {
        if let Some(tx) = client.wake.lock().unwrap().as_ref() {
            let _ = tx.send(());
        }
    }
    server_config(db)
}

/// Check an address and token without saving them. Uses the saved token when `token`
/// is `None`. Returns the server's health answer.
#[tauri::command]
pub async fn server_test(app: AppHandle, url: String, token: Option<String>) -> AppResult<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = match token {
            Some(t) => t,
            None => config(&app.state::<Db>())?.1,
        };
        let mut http = Http::new(&url, &token);
        let health = http.health()?;
        // The health check needs no token: try a real call too.
        http.pull(i64::MAX)?;
        Ok(health)
    })
    .await
    .map_err(|e| AppError::Invalid(e.to_string()))?
}

#[tauri::command]
pub async fn sync_now(app: AppHandle) -> AppResult<SyncStatus> {
    tauri::async_runtime::spawn_blocking(move || app.state::<SyncClient>().round(&app.state::<Db>(), true))
        .await
        .map_err(|e| AppError::Invalid(e.to_string()))
}

#[tauri::command]
pub fn sync_status(client: State<'_, SyncClient>) -> SyncStatus {
    client.status()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Against a running server: `PROVIDENCE_TEST_SERVER=127.0.0.1:7741
    /// PROVIDENCE_TEST_TOKEN=… cargo test -- --ignored live_server`.
    #[test]
    #[ignore]
    fn live_server_round_trip() {
        let url = std::env::var("PROVIDENCE_TEST_SERVER").unwrap();
        let token = std::env::var("PROVIDENCE_TEST_TOKEN").unwrap();
        let (a, b) = (Db::in_memory().unwrap(), Db::in_memory().unwrap());
        let input = crate::records::RecordInput { id: "live-p1".into(), parent_id: None, data: json!({"title": "live"}), position: 0.0 };
        crate::records::upsert(&a, "pages", input).unwrap();
        assert!(Http::new(&url, &token).health().unwrap()["schema"].as_i64().unwrap() >= 10);
        assert!(sync::sync_with(&a, "t", &mut Http::new(&url, &token)).unwrap().pushed >= 1);
        sync::sync_with(&b, "t", &mut Http::new(&url, &token)).unwrap();
        assert_eq!(crate::records::find(&b, "pages", "live-p1").unwrap().unwrap().data["title"], "live");
        assert!(sync::sync_with(&b, "t", &mut Http::new(&url, "wrong")).unwrap_err().to_string().contains("token"));
    }

    #[test]
    fn normalizes_addresses() {
        assert_eq!(normalize(" providence.local:7741/ "), "http://providence.local:7741");
        assert_eq!(normalize("https://pi.example/"), "https://pi.example");
        assert_eq!(normalize(""), "");
    }
}
