//! Writes from dashboard controls to device tags, with an audit log.
//!
//! Safety model (see docs/ARCHITECTURE.md, "Device writes"):
//! - A tag can only be written when the user switched on "Writable" for it in Devices.
//!   The frontend only names a device and a tag id; the node id or register, the type,
//!   scale and the limits all come from the stored device record, never the caller.
//! - Optional min/max on the tag are enforced here, not just in the UI.
//! - OPC UA writes go through the poller's live session (same login, same security mode);
//!   a disconnected device refuses writes instead of quietly reconnecting.
//! - Every attempt, accepted or refused, lands in `write_log` with who, what and why.
//!
//! Interlocks and confirm steps live in the dashboard control; the PLC program stays
//! responsible for anything safety related.

use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use super::modbus::Transport;
use super::{encode, modbus, opcua, serial, Devices};
use crate::db::Db;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteLogEntry {
    pub id: i64,
    pub ts: String,
    pub device_id: String,
    pub device_name: String,
    pub tag_id: String,
    pub tag_name: String,
    pub target: String,
    pub value: Option<f64>,
    pub ok: bool,
    pub error: Option<String>,
    pub source: Option<String>,
    pub user: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    /// The value as written, after rounding to the tag's type (display units).
    pub value: f64,
}

fn user() -> Option<String> {
    let u = std::env::var("USERNAME").or_else(|_| std::env::var("USER")).ok()?;
    let host = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).ok();
    Some(match host {
        Some(h) if !h.is_empty() => format!("{u}@{h}"),
        _ => u,
    })
}

struct Target {
    device_name: String,
    tag_name: String,
    /// Node id or "coil 12" / "holding 40": shown in the log.
    label: String,
}

#[allow(clippy::too_many_arguments)]
fn log(db: &Db, device_id: &str, tag_id: &str, t: Option<&Target>, value: f64, result: &Result<f64, String>, source: Option<&str>) -> AppResult<WriteLogEntry> {
    let conn = db.0.lock().unwrap();
    let (ok, err, v) = match result {
        Ok(v) => (true, None, Some(*v)),
        Err(e) => (false, Some(e.clone()), value.is_finite().then_some(value)),
    };
    let (dn, tn, label) = t.map(|t| (t.device_name.as_str(), t.tag_name.as_str(), t.label.as_str())).unwrap_or(("", "", ""));
    conn.execute(
        "INSERT INTO write_log (device_id, device_name, tag_id, tag_name, target, value, ok, error, source, user) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![device_id, dn, tag_id, tn, label, v, ok, err, source, user()],
    )?;
    let id = conn.last_insert_rowid();
    Ok(conn.query_row("SELECT * FROM write_log WHERE id = ?1", [id], row)?)
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<WriteLogEntry> {
    Ok(WriteLogEntry {
        id: r.get("id")?,
        ts: r.get("ts")?,
        device_id: r.get("device_id")?,
        device_name: r.get("device_name")?,
        tag_id: r.get("tag_id")?,
        tag_name: r.get("tag_name")?,
        target: r.get("target")?,
        value: r.get("value")?,
        ok: r.get("ok")?,
        error: r.get("error")?,
        source: r.get("source")?,
        user: r.get("user")?,
    })
}

pub fn recent(db: &Db, device_id: Option<&str>, limit: u32) -> AppResult<Vec<WriteLogEntry>> {
    let conn = db.0.lock().unwrap();
    let mut st = conn.prepare("SELECT * FROM write_log WHERE (?1 IS NULL OR device_id = ?1) ORDER BY id DESC LIMIT ?2")?;
    let rows = st.query_map(params![device_id, limit.clamp(1, 1000)], row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// What one write needs, resolved from the stored device record.
#[derive(Debug)]
enum Plan {
    Opc { node_id: String, scale: Option<f64>, offset: Option<f64> },
    Modbus { cfg: super::DeviceConfig, tag: super::Tag },
    /// Serial text device: one JSON line, e.g. {"pump":1}.
    SerialText { key: String, scale: Option<f64>, offset: Option<f64>, as_bool: bool },
    SerialRtu { tag: super::Tag },
    /// Simulator: nothing to send; the frontend holds the value.
    Sim,
}

/// Check the request against the stored device: tag exists, is writable, value is in
/// range. Returns what to send, or why not.
fn resolve(record: &Value, tag_id: &str, value: f64) -> (Option<Target>, Result<Plan, String>) {
    let device_name = record.get("name").and_then(Value::as_str).unwrap_or("").to_string();
    let Some(tag) = record.get("tags").and_then(Value::as_array).and_then(|a| a.iter().find(|t| t.get("id").and_then(Value::as_str) == Some(tag_id))) else {
        return (None, Err("this tag no longer exists on the device".into()));
    };
    let tag_name = tag.get("name").and_then(Value::as_str).unwrap_or("").to_string();
    let protocol = record.get("protocol").and_then(Value::as_str).unwrap_or("");
    let rtu = protocol == "serial" && record.get("format").and_then(Value::as_str) == Some("rtu");
    let key = tag.get("key").and_then(Value::as_str).filter(|k| !k.trim().is_empty()).unwrap_or(&tag_name).trim().to_string();
    let label = match protocol {
        "serial" if rtu => format!("unit {} {} {}", record.get("unitId").and_then(Value::as_u64).unwrap_or(1), tag.get("area").and_then(Value::as_str).unwrap_or("?"), tag.get("address").and_then(Value::as_u64).unwrap_or(0)),
        "serial" => format!("key {key}"),
        "opcua" => tag.get("nodeId").and_then(Value::as_str).unwrap_or("").to_string(),
        "modbus" => format!("{} {}", tag.get("area").and_then(Value::as_str).unwrap_or("?"), tag.get("address").and_then(Value::as_u64).unwrap_or(0)),
        _ => "simulator".into(),
    };
    let target = Some(Target { device_name, tag_name, label });
    let check = || -> Result<Plan, String> {
        if !tag.get("writable").and_then(Value::as_bool).unwrap_or(false) {
            return Err("writing is switched off for this tag (Devices → tag → Writable)".into());
        }
        if !value.is_finite() {
            return Err("not a number".into());
        }
        let lim = |k: &str| tag.get(k).and_then(Value::as_f64);
        if let Some(min) = lim("writeMin") {
            if value < min {
                return Err(format!("{value} is below this tag's minimum of {min}"));
            }
        }
        if let Some(max) = lim("writeMax") {
            if value > max {
                return Err(format!("{value} is above this tag's maximum of {max}"));
            }
        }
        if !record.get("enabled").and_then(Value::as_bool).unwrap_or(false) {
            return Err("the device is disabled".into());
        }
        match protocol {
            "opcua" => Ok(Plan::Opc {
                node_id: tag.get("nodeId").and_then(Value::as_str).unwrap_or("").to_string(),
                scale: lim("scale"),
                offset: lim("offset"),
            }),
            "modbus" => {
                let cfg: super::DeviceConfig = serde_json::from_value(record.clone()).map_err(|e| e.to_string())?;
                let tag: super::Tag = serde_json::from_value(tag.clone()).map_err(|e| e.to_string())?;
                if !matches!(tag.area, modbus::Area::Coil | modbus::Area::Holding) {
                    return Err("only coils and holding registers can be written".into());
                }
                Ok(Plan::Modbus { cfg, tag })
            }
            "serial" if rtu => {
                let tag: super::Tag = serde_json::from_value(tag.clone()).map_err(|e| e.to_string())?;
                if !matches!(tag.area, modbus::Area::Coil | modbus::Area::Holding) {
                    return Err("only coils and holding registers can be written".into());
                }
                Ok(Plan::SerialRtu { tag })
            }
            "serial" => Ok(Plan::SerialText { key: key.clone(), scale: lim("scale"), offset: lim("offset"), as_bool: tag.get("type").and_then(Value::as_str) == Some("bool") }),
            "sim" => Ok(Plan::Sim),
            p => Err(format!("writes are not supported for {p} devices")),
        }
    };
    (target, check())
}

async fn send(devices: &Devices, device_id: &str, plan: Plan, value: f64) -> Result<f64, String> {
    match plan {
        Plan::Sim => Ok(value),
        Plan::Opc { node_id, scale, offset } => {
            let session = devices.session(device_id).ok_or("the device is not connected right now")?;
            let raw = tokio::time::timeout(Duration::from_secs(5), opcua::write(&session, &node_id, value, scale, offset))
                .await
                .map_err(|_| "the write timed out".to_string())??;
            Ok(raw * scale.unwrap_or(1.0) + offset.unwrap_or(0.0))
        }
        Plan::SerialText { key, scale, offset, as_bool } => {
            let link = devices.link(device_id).ok_or("the port is not open right now")?;
            let scale = scale.unwrap_or(1.0);
            if scale == 0.0 {
                return Err("the tag's scale is 0, so the raw value can't be worked out".into());
            }
            let raw = (value - offset.unwrap_or(0.0)) / scale;
            let line = serial::write_line(&key, raw, as_bool);
            tauri::async_runtime::spawn_blocking(move || {
                let mut g = link.lock().unwrap();
                let serial::Link::Text(port) = &mut *g else { return Err("the port is busy".to_string()) };
                use std::io::Write;
                port.write_all(line.as_bytes()).and_then(|_| port.flush()).map_err(|e| format!("send: {e}"))
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(if as_bool { (raw != 0.0) as u8 as f64 * scale + offset.unwrap_or(0.0) } else { value })
        }
        Plan::SerialRtu { tag } => {
            let link = devices.link(device_id).ok_or("the port is not open right now")?;
            tauri::async_runtime::spawn_blocking(move || {
                let words = encode(&tag, value)?;
                let mut g = link.lock().unwrap();
                let serial::Link::Rtu(rtu) = &mut *g else { return Err("the port is busy".to_string()) };
                if tag.area == modbus::Area::Coil {
                    rtu.write_coil(tag.address, words[0] != 0)?;
                } else {
                    rtu.write_registers(tag.address, &words)?;
                }
                Ok(super::decode(&tag, &words).unwrap_or(value))
            })
            .await
            .map_err(|e| e.to_string())?
        }
        Plan::Modbus { cfg, tag } => tauri::async_runtime::spawn_blocking(move || {
            let words = encode(&tag, value)?;
            let timeout = Duration::from_millis(cfg.timeout_ms.clamp(200, 10_000));
            let mut c = modbus::Client::connect(&cfg.host, cfg.port, cfg.unit_id, timeout)?;
            if tag.area == modbus::Area::Coil {
                c.write_coil(tag.address, words[0] != 0)?;
            } else {
                c.write_registers(tag.address, &words)?;
            }
            Ok(super::decode(&tag, &words).unwrap_or(value))
        })
        .await
        .map_err(|e| e.to_string())?,
    }
}

/// Check, send and log one write.
async fn write_once(app: &AppHandle, device_id: &str, tag_id: &str, value: f64, source: Option<&str>) -> AppResult<f64> {
    let db = app.state::<Db>();
    let devices = app.state::<Devices>();
    let record = crate::records::find(&db, "devices", device_id)?.ok_or_else(|| AppError::Invalid("this device no longer exists".into()))?;
    let (target, plan) = resolve(&record.data, tag_id, value);
    let result = match plan {
        Ok(plan) => send(&devices, device_id, plan, value).await,
        Err(e) => Err(e),
    };
    let entry = log(&db, device_id, tag_id, target.as_ref(), value, &result, source)?;
    let _ = app.emit("device-write", entry);
    result.map_err(AppError::Invalid)
}

/// Write one value from a dashboard control. With `pulse_ms`, the tag is set back to
/// `reset` (default 0) after that many ms, from here, so a closed window or a lost
/// mouse-up can't leave a pulse standing.
#[tauri::command]
pub async fn device_write(app: AppHandle, device_id: String, tag_id: String, value: f64, pulse_ms: Option<u64>, reset: Option<f64>, source: Option<String>) -> AppResult<WriteResult> {
    let written = write_once(&app, &device_id, &tag_id, value, source.as_deref()).await?;
    if let Some(ms) = pulse_ms {
        let ms = ms.clamp(50, 60_000);
        let src = source.map(|s| format!("{s} · pulse end"));
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(ms)).await;
            let _ = write_once(&app, &device_id, &tag_id, reset.unwrap_or(0.0), src.as_deref()).await;
        });
    }
    Ok(WriteResult { value: written })
}

#[tauri::command]
pub fn device_write_log(db: State<'_, Db>, device_id: Option<String>, limit: Option<u32>) -> AppResult<Vec<WriteLogEntry>> {
    recent(&db, device_id.as_deref(), limit.unwrap_or(200))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn device() -> Value {
        json!({
            "name": "Line 1", "protocol": "opcua", "enabled": true,
            "tags": [
                { "id": "a", "name": "xEnable", "nodeId": "ns=4;s=x", "writable": true },
                { "id": "b", "name": "speed", "nodeId": "ns=4;s=s", "writable": true, "writeMin": 0, "writeMax": 1500 },
                { "id": "c", "name": "temp", "nodeId": "ns=4;s=t" }
            ]
        })
    }

    #[test]
    fn only_writable_tags_within_limits() {
        let d = device();
        let (t, p) = resolve(&d, "a", 1.0);
        assert!(p.is_ok());
        assert_eq!(t.unwrap().label, "ns=4;s=x");
        assert!(resolve(&d, "c", 1.0).1.unwrap_err().contains("switched off"));
        assert!(resolve(&d, "b", 1600.0).1.unwrap_err().contains("maximum of 1500"));
        assert!(resolve(&d, "b", -1.0).1.unwrap_err().contains("minimum of 0"));
        assert!(resolve(&d, "b", f64::NAN).1.is_err());
        assert!(resolve(&d, "zz", 1.0).1.unwrap_err().contains("no longer exists"));
        let mut off = device();
        off["enabled"] = json!(false);
        assert!(resolve(&off, "a", 1.0).1.unwrap_err().contains("disabled"));
        let mut m = json!({ "name": "m", "protocol": "modbus", "enabled": true, "host": "x",
            "tags": [{ "id": "i", "name": "in", "area": "input", "address": 0, "type": "uint16", "writable": true }] });
        assert!(resolve(&m, "i", 1.0).1.unwrap_err().contains("holding"));
        m["tags"][0]["area"] = json!("holding");
        assert!(matches!(resolve(&m, "i", 1.0).1, Ok(Plan::Modbus { .. })));

        let mut s = json!({ "name": "uno", "protocol": "serial", "enabled": true, "serialPort": "COM3",
            "tags": [{ "id": "p", "name": "pump", "key": "relay1", "type": "bool", "writable": true }] });
        let (t, p) = resolve(&s, "p", 1.0);
        assert_eq!(t.unwrap().label, "key relay1");
        assert!(matches!(p, Ok(Plan::SerialText { ref key, as_bool: true, .. }) if key == "relay1"));
        s["format"] = json!("rtu");
        s["tags"][0]["area"] = json!("coil");
        s["tags"][0]["address"] = json!(4);
        assert!(matches!(resolve(&s, "p", 1.0).1, Ok(Plan::SerialRtu { .. })));
    }

    #[test]
    fn logs_accepted_and_refused_writes() {
        let db = Db::in_memory().unwrap();
        let t = Target { device_name: "Line 1".into(), tag_name: "speed".into(), label: "ns=4;s=s".into() };
        log(&db, "d", "b", Some(&t), 10.0, &Ok(10.0), Some("Dashboard · Speed")).unwrap();
        log(&db, "d", "b", Some(&t), 9000.0, &Err("too high".into()), None).unwrap();
        let r = recent(&db, Some("d"), 10).unwrap();
        assert_eq!(r.len(), 2);
        assert!(!r[0].ok && r[0].error.as_deref() == Some("too high") && r[0].value == Some(9000.0));
        assert!(r[1].ok && r[1].source.as_deref() == Some("Dashboard · Speed"));
        assert!(recent(&db, Some("other"), 10).unwrap().is_empty());
    }
}
