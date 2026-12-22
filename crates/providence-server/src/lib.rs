//! HTTP API of the headless server. Everything under `/api` except `/api/health` needs
//! `Authorization: Bearer <token>`.
//!
//! | Method | Path | Body / query | Does |
//! |---|---|---|---|
//! | GET | `/api/health` | | version + schema, no token needed |
//! | GET | `/api/sync/pull` | `?since=<cursor>&limit=<n>` | changes after `since` |
//! | POST | `/api/sync/push` | `{ "rows": [SyncRow] }` | merge a client's changes |
//! | GET | `/api/records/{table}` | `?parent=<id>` | live records of a table |
//! | PUT | `/api/records/{table}` | `RecordInput` | insert or update one record |
//! | PATCH | `/api/records/{table}/{id}` | `{ "set": { "/json/pointer": value } }` | change fields |
//! | DELETE | `/api/records/{table}/{id}` | | soft delete |
//! | GET | `/api/devices/values` | | latest values of the devices polled here, by device id |
//! | GET | `/api/history` | `?device=&tag=&from=&to=&points=` | tag history (ms, averaged to `points`) |

pub mod gateway;

use std::sync::Arc;

use axum::extract::{Path, Query, Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use providence_core::db::Db;
use providence_core::error::AppError;
use providence_core::records::{self, RecordInput};
use providence_core::sync::{self, SyncRow};
use serde::Deserialize;
use serde_json::{json, Value};

pub struct AppState {
    pub db: Db,
    pub token: String,
    /// The edge gateway (device polling and history), when running.
    pub gateway: Option<Arc<gateway::Gateway>>,
}

/// Set when running as a Windows service, which has no console to write to.
pub static LOG_FILE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// A line for the console (journalctl on Linux) and, as a service, `server.log`.
pub fn log(msg: impl AsRef<str>) {
    use std::io::Write;
    let msg = msg.as_ref();
    eprintln!("{msg}");
    if let Some(path) = LOG_FILE.get() {
        // Keep the log from growing without end: start over past 5 MB.
        if std::fs::metadata(path).map(|m| m.len() > 5 << 20).unwrap_or(false) {
            let _ = std::fs::rename(path, path.with_extension("log.old"));
        }
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let _ = writeln!(f, "[{ts}] {msg}");
        }
    }
}

type Shared = Arc<AppState>;

/// An error as JSON: 400 for bad input, 500 for anything else.
pub struct ApiError(AppError);

impl From<AppError> for ApiError {
    fn from(e: AppError) -> Self {
        Self(e)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self.0 {
            AppError::Invalid(_) => StatusCode::BAD_REQUEST,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({ "error": self.0.to_string() }))).into_response()
    }
}

type ApiResult<T> = Result<Json<T>, ApiError>;

/// Runs a blocking database call off the async workers.
async fn blocking<T: Send + 'static>(
    state: &Shared,
    f: impl FnOnce(&Db) -> Result<T, AppError> + Send + 'static,
) -> Result<T, ApiError> {
    let state = state.clone();
    tokio::task::spawn_blocking(move || f(&state.db))
        .await
        .map_err(|e| ApiError(AppError::Invalid(format!("worker failed: {e}"))))?
        .map_err(ApiError)
}

/// Same length check first, then a comparison that doesn't stop at the first difference.
fn token_matches(given: &str, expected: &str) -> bool {
    given.len() == expected.len() && given.bytes().zip(expected.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

async fn require_token(State(state): State<Shared>, req: Request, next: Next) -> Response {
    let given = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if token_matches(given, &state.token) {
        next.run(req).await
    } else {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": "missing or wrong token" }))).into_response()
    }
}

async fn health(State(state): State<Shared>) -> ApiResult<Value> {
    let head = blocking(&state, sync::head).await?;
    Ok(Json(json!({
        "name": "providence-server",
        "version": env!("CARGO_PKG_VERSION"),
        "schema": providence_core::db::schema_version(),
        "head": head,
    })))
}

#[derive(Deserialize)]
struct PullQuery {
    #[serde(default)]
    since: i64,
    limit: Option<usize>,
}

async fn pull(State(state): State<Shared>, Query(q): Query<PullQuery>) -> ApiResult<sync::Batch> {
    let limit = q.limit.unwrap_or(sync::MAX_BATCH);
    Ok(Json(blocking(&state, move |db| sync::changes_since(db, q.since, limit)).await?))
}

#[derive(Deserialize)]
struct PushBody {
    rows: Vec<SyncRow>,
}

async fn push(State(state): State<Shared>, Json(body): Json<PushBody>) -> ApiResult<sync::Applied> {
    Ok(Json(blocking(&state, move |db| sync::apply(db, body.rows)).await?))
}

#[derive(Deserialize)]
struct ListQuery {
    parent: Option<String>,
}

async fn list(State(state): State<Shared>, Path(table): Path<String>, Query(q): Query<ListQuery>) -> ApiResult<Vec<records::Record>> {
    Ok(Json(blocking(&state, move |db| records::list(db, &table, q.parent.as_deref())).await?))
}

async fn upsert(State(state): State<Shared>, Path(table): Path<String>, Json(input): Json<RecordInput>) -> ApiResult<records::Record> {
    Ok(Json(blocking(&state, move |db| records::upsert(db, &table, input)).await?))
}

#[derive(Deserialize)]
struct PatchBody {
    set: serde_json::Map<String, Value>,
}

async fn patch_record(
    State(state): State<Shared>,
    Path((table, id)): Path<(String, String)>,
    Json(body): Json<PatchBody>,
) -> ApiResult<records::Record> {
    Ok(Json(blocking(&state, move |db| records::patch(db, &table, &id, body.set)).await?))
}

async fn delete_record(State(state): State<Shared>, Path((table, id)): Path<(String, String)>) -> ApiResult<Value> {
    blocking(&state, move |db| records::delete(db, &table, &id)).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn device_values(State(state): State<Shared>) -> ApiResult<Value> {
    let values = state.gateway.as_ref().map(|g| g.latest()).unwrap_or_default();
    Ok(Json(serde_json::to_value(values).unwrap_or(Value::Null)))
}

#[derive(Deserialize)]
struct HistoryQuery {
    device: String,
    tag: String,
    from: Option<u64>,
    to: Option<u64>,
    points: Option<usize>,
}

async fn history(State(state): State<Shared>, Query(q): Query<HistoryQuery>) -> ApiResult<gateway::History> {
    let Some(g) = state.gateway.clone() else {
        return Err(ApiError(AppError::Invalid("device polling is off on this server".into())));
    };
    let now = providence_devices::now_ms();
    let to = q.to.unwrap_or(now);
    let from = q.from.unwrap_or(to.saturating_sub(3_600_000));
    let points = q.points.unwrap_or(500);
    tokio::task::spawn_blocking(move || g.history(&q.device, &q.tag, from, to, points))
        .await
        .map_err(|e| ApiError(AppError::Invalid(format!("worker failed: {e}"))))?
        .map(Json)
        .map_err(|e| ApiError(AppError::Invalid(format!("history: {e}"))))
}

pub fn router(state: Arc<AppState>) -> Router {
    let protected = Router::new()
        .route("/sync/pull", get(pull))
        .route("/sync/push", post(push))
        .route("/records/{table}", get(list).put(upsert))
        .route("/records/{table}/{id}", patch(patch_record).delete(delete_record))
        .route("/devices/values", get(device_values))
        .route("/history", get(history))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_token));
    let api = Router::new().route("/health", get(health)).merge(protected);
    // Pushes carry whole pages and canvases: allow larger bodies than axum's 2 MB default.
    Router::new()
        .nest("/api", api)
        .layer(axum::extract::DefaultBodyLimit::max(64 * 1024 * 1024))
        .with_state(state)
}

/// A new random token: 32 bytes as hex.
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("no random source");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
