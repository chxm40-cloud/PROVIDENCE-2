use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use providence_core::db::Db;
use providence_server::{router, AppState};
use serde_json::{json, Value};
use tower::ServiceExt;

const TOKEN: &str = "test-token";

fn app() -> axum::Router {
    router(Arc::new(AppState { db: Db::in_memory().unwrap(), token: TOKEN.into(), gateway: None }))
}

async fn call(app: &axum::Router, method: &str, uri: &str, token: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        req = req.header("authorization", format!("Bearer {t}"));
    }
    let req = match body {
        Some(b) => req.header("content-type", "application/json").body(Body::from(b.to_string())).unwrap(),
        None => req.body(Body::empty()).unwrap(),
    };
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn health_is_open_everything_else_needs_the_token() {
    let app = app();
    let (s, v) = call(&app, "GET", "/api/health", None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["name"], "providence-server");
    assert_eq!(call(&app, "GET", "/api/sync/pull", None, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(call(&app, "GET", "/api/sync/pull", Some("wrong-tokenx"), None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(call(&app, "GET", "/api/sync/pull", Some(TOKEN), None).await.0, StatusCode::OK);
}

#[tokio::test]
async fn records_and_sync_round_trip() {
    let app = app();
    let t = Some(TOKEN);
    let (s, page) = call(&app, "PUT", "/api/records/pages", t, Some(json!({"id": "p1", "parentId": null, "data": {"title": "Hello"}}))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(page["data"]["seq"], 1);

    let (_, patched) = call(&app, "PATCH", "/api/records/pages/p1", t, Some(json!({"set": {"/title": "Hi"}}))).await;
    assert_eq!(patched["data"]["title"], "Hi");

    let (_, list) = call(&app, "GET", "/api/records/pages", t, None).await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    let (_, batch) = call(&app, "GET", "/api/sync/pull?since=0", t, None).await;
    assert_eq!(batch["rows"][0]["id"], "p1");
    let cursor = batch["cursor"].as_i64().unwrap();

    // A client pushes a newer edit and a new block.
    let mut row = batch["rows"][0].clone();
    row["data"]["title"] = json!("From laptop");
    row["updatedAt"] = json!("2999-01-01T00:00:00.000Z");
    let block = json!({"table": "blocks", "id": "b1", "parentId": "p1", "data": {}, "position": 0.0,
        "createdAt": "2026-12-16T00:00:00.000Z", "updatedAt": "2026-12-16T00:00:00.000Z", "deletedAt": null, "rev": 1});
    let (s, applied) = call(&app, "POST", "/api/sync/push", t, Some(json!({"rows": [row, block]}))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(applied["applied"], 2);

    let (_, batch) = call(&app, "GET", &format!("/api/sync/pull?since={cursor}"), t, None).await;
    assert_eq!(batch["rows"].as_array().unwrap().len(), 2);

    let (s, _) = call(&app, "DELETE", "/api/records/pages/p1", t, None).await;
    assert_eq!(s, StatusCode::OK);
    let (_, list) = call(&app, "GET", "/api/records/pages", t, None).await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn bad_input_is_a_400() {
    let app = app();
    let (s, v) = call(&app, "GET", "/api/records/settings", Some(TOKEN), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert!(v["error"].as_str().unwrap().contains("unknown table"));
}

#[tokio::test(flavor = "multi_thread")]
async fn gateway_polls_server_devices_and_keeps_history() {
    use providence_core::records::{self, RecordInput};
    use providence_server::gateway::Gateway;

    let plc = providence_devices::modbus::fake::serve(vec![42, 7], vec![]);
    let gw = Gateway::in_memory().unwrap();
    let state = Arc::new(AppState { db: Db::in_memory().unwrap(), token: TOKEN.into(), gateway: Some(gw.clone()) });
    let tag = |id: &str, address: u16| json!({ "id": id, "area": "holding", "address": address, "type": "uint16" });
    let device = |id: &str, poll_on: &str| RecordInput {
        id: id.into(),
        parent_id: None,
        data: json!({ "name": id, "protocol": "modbus", "enabled": true, "host": "127.0.0.1", "port": plc, "pollMs": 100, "pollOn": poll_on, "tags": [tag("level", 0), tag("speed", 1)] }),
        position: 0.0,
    };
    records::upsert(&state.db, "devices", device("line1", "server")).unwrap();
    records::upsert(&state.db, "devices", device("desk", "")).unwrap();

    let rt = tokio::runtime::Handle::current();
    let (g, s) = (gw.clone(), state.clone());
    tokio::task::spawn_blocking(move || g.rescan(&s.db, &rt)).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(800)).await;

    let app = router(state.clone());
    let (st, v) = call(&app, "GET", "/api/devices/values", Some(TOKEN), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["line1"]["ok"], true, "{v}");
    assert_eq!(v["line1"]["values"]["level"], 42.0);
    assert!(v.get("desk").is_none(), "devices polled on a PC stay off the server");

    // Unchanged values are stored once (then once a minute), not on every poll.
    let (st, h) = call(&app, "GET", "/api/history?device=line1&tag=speed&from=0", Some(TOKEN), None).await;
    assert_eq!(st, StatusCode::OK, "{h}");
    let points = h["points"].as_array().unwrap();
    assert_eq!(points.len(), 1, "{h}");
    assert_eq!(points[0][1], 7.0);
    assert_eq!(call(&app, "GET", "/api/history?device=line1&tag=speed", None, None).await.0, StatusCode::UNAUTHORIZED);
}

#[test]
fn history_is_averaged_into_buckets_and_pruned() {
    use providence_devices::DeviceValues;
    use providence_server::gateway::Gateway;
    use std::collections::HashMap;

    let gw = Gateway::in_memory().unwrap();
    for i in 0..1000u64 {
        let mut values = HashMap::new();
        values.insert("t".to_string(), i as f64);
        gw.record(DeviceValues { device_id: "d".into(), ok: true, error: None, values, latency_ms: None, ts: 1_000 + i * 1000, raw: None });
    }
    let all = gw.history("d", "t", 0, u64::MAX / 2, 5000).unwrap();
    assert_eq!(all.points.len(), 1000);
    let few = gw.history("d", "t", 1_000, 1_000 + 999_000, 10).unwrap();
    assert!(few.points.len() <= 11 && few.points.len() >= 9, "{}", few.points.len());
    assert!((few.points[0].1 - 49.5).abs() < 1.0, "{:?}", few.points[0]);
    // 90 days later everything is gone.
    assert_eq!(gw.prune(1_000_000 + 91 * 86_400_000).unwrap(), 1000);
}
