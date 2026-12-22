//! Devices polled on the server (edge gateway): this PC doesn't talk to them, it reads
//! their latest values from the server once a second and emits them like local ones, so
//! dashboards don't see a difference. Needs the server set up in Settings → Server.

use std::collections::HashMap;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

use super::{DeviceValues, Devices};
use crate::db::Db;

const PERIOD: Duration = Duration::from_secs(1);

/// Start the background thread. Call once, after `Devices` and the database are managed.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::Builder::new()
        .name("gateway".into())
        .spawn(move || {
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(3)))
                .http_status_as_error(false)
                .build()
                .into();
            loop {
                std::thread::sleep(PERIOD);
                let remote = app.state::<Devices>().remote.lock().unwrap().clone();
                if remote.is_empty() {
                    continue;
                }
                let server = crate::sync_client::server(&app.state::<Db>()).ok().flatten();
                let result = match &server {
                    None => Err("these devices are polled by the server, but no server is set up (Settings → Server)".to_string()),
                    Some((url, token)) => fetch(&agent, url, token),
                };
                for id in remote {
                    let v = match &result {
                        Ok(all) => all.get(&id).cloned().unwrap_or_else(|| offline(&id, "the server isn't polling this device yet (it picks up changes within a few seconds of a sync)")),
                        Err(e) => offline(&id, e),
                    };
                    let _ = app.emit("device-values", v);
                }
            }
        })
        .expect("gateway thread");
}

fn offline(id: &str, error: &str) -> DeviceValues {
    DeviceValues { device_id: id.to_string(), ok: false, error: Some(error.to_string()), values: HashMap::new(), latency_ms: None, ts: providence_devices::now_ms(), raw: None }
}

fn fetch(agent: &ureq::Agent, url: &str, token: &str) -> Result<HashMap<String, DeviceValues>, String> {
    let mut res = agent
        .get(format!("{url}/api/devices/values"))
        .header("Authorization", format!("Bearer {token}"))
        .call()
        .map_err(|e| format!("could not reach the server at {url}: {e}"))?;
    match res.status().as_u16() {
        200 => res.body_mut().read_json().map_err(|e| format!("unexpected answer from the server: {e}")),
        401 => Err("the server refused the access token".into()),
        404 => Err("the server is too old for polling devices; update it".into()),
        s => Err(format!("server error {s}")),
    }
}
