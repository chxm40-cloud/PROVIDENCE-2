//! Device polling shared by the desktop app and the server (edge gateway): Modbus TCP,
//! OPC UA and serial (text lines or Modbus RTU).
//!
//! Devices are generic records (table `devices`). `Manager::reload` stops all pollers and
//! starts one thread per enabled Modbus TCP / serial device and one async task per OPC UA
//! device. Every poll hands a `DeviceValues` (decoded tag values, or the error) to the
//! `Sink`: the desktop emits it to the frontend's signal bus, the server keeps the latest
//! values and the history. Writes (desktop) reach live connections through
//! `Manager::session` / `Manager::link`.

pub mod modbus;
pub mod opcua;
pub mod serial;

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use modbus::{Area, Client, Transport};

/// Where poll results go.
pub type Sink = Arc<dyn Fn(DeviceValues) + Send + Sync>;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DataType {
    Bool,
    Int16,
    #[default]
    Uint16,
    Int32,
    Uint32,
    Float32,
}

impl DataType {
    fn words(self) -> u16 {
        match self {
            DataType::Int32 | DataType::Uint32 | DataType::Float32 => 2,
            _ => 1,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub id: String,
    pub area: Area,
    pub address: u16,
    #[serde(default, rename = "type")]
    pub ty: DataType,
    /// "big" = high word first (ABCD, Modbus default); "little" = low word first (CDAB).
    #[serde(default)]
    pub word_order: Option<String>,
    #[serde(default)]
    pub byte_swap: bool,
    #[serde(default)]
    pub scale: Option<f64>,
    #[serde(default)]
    pub offset: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceConfig {
    #[serde(default)]
    pub protocol: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_unit")]
    pub unit_id: u8,
    #[serde(default = "default_poll")]
    pub poll_ms: u64,
    #[serde(default = "default_timeout")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub tags: Vec<Tag>,
}

pub(crate) fn default_port() -> u16 {
    502
}
pub(crate) fn default_unit() -> u8 {
    1
}
pub(crate) fn default_poll() -> u64 {
    1000
}
pub(crate) fn default_timeout() -> u64 {
    2000
}

/// Decode one tag from the words starting at its address.
pub fn decode(tag: &Tag, words: &[u16]) -> Option<f64> {
    let fix = |w: u16| if tag.byte_swap { w.swap_bytes() } else { w };
    let raw = match tag.ty {
        DataType::Bool => (*words.first()? != 0) as u8 as f64,
        DataType::Uint16 => fix(*words.first()?) as f64,
        DataType::Int16 => fix(*words.first()?) as i16 as f64,
        DataType::Int32 | DataType::Uint32 | DataType::Float32 => {
            let (a, b) = (fix(*words.first()?), fix(*words.get(1)?));
            let (hi, lo) = if tag.word_order.as_deref() == Some("little") { (b, a) } else { (a, b) };
            let bits = ((hi as u32) << 16) | lo as u32;
            match tag.ty {
                DataType::Int32 => bits as i32 as f64,
                DataType::Uint32 => bits as f64,
                _ => f32::from_bits(bits) as f64,
            }
        }
    };
    Some(raw * tag.scale.unwrap_or(1.0) + tag.offset.unwrap_or(0.0))
}

/// The register words (or the 0/1 of a bit) that make a tag read back as `value`:
/// the inverse of `decode`, with integers rounded and range checked.
pub fn encode(tag: &Tag, value: f64) -> Result<Vec<u16>, String> {
    let scale = tag.scale.unwrap_or(1.0);
    if scale == 0.0 {
        return Err("the tag's scale is 0, so the raw value can't be worked out".into());
    }
    let raw = (value - tag.offset.unwrap_or(0.0)) / scale;
    if !raw.is_finite() {
        return Err("not a number".into());
    }
    let range = |lo: f64, hi: f64, ty: &str| {
        let r = raw.round();
        if r < lo || r > hi {
            Err(format!("{value} is out of range for {ty}"))
        } else {
            Ok(r)
        }
    };
    let fix = |w: u16| if tag.byte_swap { w.swap_bytes() } else { w };
    if tag.area.is_bits() || tag.ty == DataType::Bool {
        return Ok(vec![(raw != 0.0) as u16]);
    }
    let pair = |bits: u32| {
        let (hi, lo) = ((bits >> 16) as u16, bits as u16);
        let (a, b) = if tag.word_order.as_deref() == Some("little") { (lo, hi) } else { (hi, lo) };
        vec![fix(a), fix(b)]
    };
    Ok(match tag.ty {
        DataType::Bool => unreachable!(),
        DataType::Uint16 => vec![fix(range(0.0, 65535.0, "uint16")? as u16)],
        DataType::Int16 => vec![fix(range(-32768.0, 32767.0, "int16")? as i16 as u16)],
        DataType::Uint32 => pair(range(0.0, u32::MAX as f64, "uint32")? as u32),
        DataType::Int32 => pair(range(i32::MIN as f64, i32::MAX as f64, "int32")? as i32 as u32),
        DataType::Float32 => {
            if raw.abs() > f32::MAX as f64 {
                return Err(format!("{value} is out of range for float32"));
            }
            pair((raw as f32).to_bits())
        }
    })
}

/// Group tags into as few requests as possible: per area, contiguous spans up to the
/// protocol limit (gaps of a few registers are read rather than split).
pub fn plan(tags: &[Tag]) -> Vec<(Area, u16, u16)> {
    let mut by_area: BTreeMap<u8, Vec<(u16, u16, Area)>> = BTreeMap::new();
    for t in tags {
        let len = if t.area.is_bits() { 1 } else { t.ty.words() };
        by_area.entry(t.area as u8).or_default().push((t.address, len, t.area));
    }
    let mut out = Vec::new();
    for (_, mut v) in by_area {
        v.sort();
        let area = v[0].2;
        let max = area.max_count() as u32;
        let (mut start, mut end) = (v[0].0 as u32, v[0].0 as u32 + v[0].1 as u32);
        for &(a, l, _) in &v[1..] {
            let (a, e) = (a as u32, a as u32 + l as u32);
            if a <= end + 8 && e.max(end) - start <= max {
                end = end.max(e);
            } else {
                out.push((area, start as u16, (end - start) as u16));
                start = a;
                end = e;
            }
        }
        out.push((area, start as u16, (end - start) as u16));
    }
    out
}

/// Poll once: read every planned block and decode all tags.
pub fn poll(client: &mut impl Transport, tags: &[Tag]) -> Result<HashMap<String, f64>, String> {
    let mut blocks: Vec<(Area, u16, Vec<u16>)> = Vec::new();
    for (area, start, count) in plan(tags) {
        blocks.push((area, start, client.read(area, start, count)?));
    }
    let mut values = HashMap::new();
    for t in tags {
        let block = blocks.iter().find(|(a, s, w)| *a == t.area && t.address >= *s && (t.address - s) < w.len() as u16);
        if let Some((_, s, w)) = block {
            if let Some(v) = decode(t, &w[(t.address - s) as usize..]) {
                values.insert(t.id.clone(), v);
            }
        }
    }
    Ok(values)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceValues {
    pub device_id: String,
    pub ok: bool,
    pub error: Option<String>,
    pub values: HashMap<String, f64>,
    /// Round-trip time of the poll in ms.
    pub latency_ms: Option<f64>,
    pub ts: u64,
    /// Serial text devices: the last line received, for checking what the board sends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn run(sink: Sink, id: String, cfg: DeviceConfig, stop: Arc<AtomicBool>) {
    let timeout = Duration::from_millis(cfg.timeout_ms.clamp(200, 10_000));
    let period = Duration::from_millis(cfg.poll_ms.clamp(100, 60_000));
    let mut client: Option<Client> = None;
    let mut backoff = Duration::from_secs(1);
    while !stop.load(Ordering::Relaxed) {
        let started = Instant::now();
        let result = (|| {
            if client.is_none() {
                client = Some(Client::connect(&cfg.host, cfg.port, cfg.unit_id, timeout)?);
            }
            poll(client.as_mut().unwrap(), &cfg.tags)
        })();
        let msg = match result {
            Ok(values) => {
                backoff = Duration::from_secs(1);
                DeviceValues { device_id: id.clone(), ok: true, error: None, values, latency_ms: Some(started.elapsed().as_secs_f64() * 1000.0), ts: now_ms(), raw: None }
            }
            Err(e) => {
                client = None; // reconnect next time
                DeviceValues { device_id: id.clone(), ok: false, error: Some(e), values: HashMap::new(), latency_ms: None, ts: now_ms(), raw: None }
            }
        };
        let failed = !msg.ok;
        sink(msg);
        let wait = if failed {
            let w = backoff;
            backoff = (backoff * 2).min(Duration::from_secs(10));
            w.max(period)
        } else {
            period.saturating_sub(started.elapsed())
        };
        // Sleep in small steps so a reload stops us quickly.
        let until = Instant::now() + wait;
        while Instant::now() < until && !stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(50).min(until - Instant::now()));
        }
    }
}

async fn run_opcua(sink: Sink, id: String, cfg: opcua::OpcConfig, stop: Arc<AtomicBool>, sessions: Sessions) {
    let timeout = Duration::from_millis(cfg.timeout_ms.clamp(500, 15_000));
    let period = Duration::from_millis(cfg.poll_ms.clamp(100, 60_000));
    let mut conn: Option<opcua::Conn> = None;
    let mut backoff = Duration::from_secs(1);
    while !stop.load(Ordering::Relaxed) {
        let started = Instant::now();
        let result = async {
            if conn.is_none() {
                let c = opcua::connect(&cfg.endpoint, &cfg.username, &cfg.password, cfg.security, timeout).await?;
                // Writes from dashboards go through this session.
                sessions.lock().unwrap().insert(id.clone(), c.session.clone());
                conn = Some(c);
            }
            let session = conn.as_ref().unwrap().session.clone();
            tokio::time::timeout(timeout, opcua::poll(&session, &cfg.tags)).await.map_err(|_| "read timed out".to_string())?
        }
        .await;
        let msg = match result {
            Ok((values, bad)) => {
                backoff = Duration::from_secs(1);
                // Partial success still counts as live; name the failing tags.
                let error = (!bad.is_empty()).then(|| bad.join(" · "));
                DeviceValues { device_id: id.clone(), ok: true, error, values, latency_ms: Some(started.elapsed().as_secs_f64() * 1000.0), ts: now_ms(), raw: None }
            }
            Err(e) => {
                if let Some(c) = conn.take() {
                    forget(&sessions, &id, &c.session);
                    tokio::spawn(c.close());
                }
                DeviceValues { device_id: id.clone(), ok: false, error: Some(e), values: HashMap::new(), latency_ms: None, ts: now_ms(), raw: None }
            }
        };
        let failed = !msg.ok;
        sink(msg);
        let wait = if failed {
            let w = backoff;
            backoff = (backoff * 2).min(Duration::from_secs(15));
            w.max(period)
        } else {
            period.saturating_sub(started.elapsed())
        };
        let until = Instant::now() + wait;
        while Instant::now() < until && !stop.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(50).min(until - Instant::now())).await;
        }
    }
    if let Some(c) = conn {
        forget(&sessions, &id, &c.session);
        c.close().await;
    }
}

/// Live OPC UA sessions by device id, shared by the pollers and the write command.
type Sessions = Arc<Mutex<HashMap<String, Arc<::opcua::client::Session>>>>;

/// Drop a device's session from the map, unless a newer poller already replaced it.
fn forget(sessions: &Sessions, id: &str, session: &Arc<::opcua::client::Session>) {
    let mut m = sessions.lock().unwrap();
    if m.get(id).is_some_and(|s| Arc::ptr_eq(s, session)) {
        m.remove(id);
    }
}

/// The running pollers.
#[derive(Default)]
pub struct Manager {
    running: Mutex<Vec<Arc<AtomicBool>>>,
    sessions: Sessions,
    links: serial::Links,
}

/// A device record: its id and its data.
pub struct DeviceRecord {
    pub id: String,
    pub data: serde_json::Value,
}

impl Manager {
    /// The connected session of an OPC UA device, if its poller is online.
    pub fn session(&self, id: &str) -> Option<Arc<::opcua::client::Session>> {
        self.sessions.lock().unwrap().get(id).cloned()
    }

    /// The open port of a serial device, if its reader / poller is running.
    pub fn link(&self, id: &str) -> Option<Arc<Mutex<serial::Link>>> {
        self.links.lock().unwrap().get(id).cloned()
    }

    /// Stop every poller.
    pub fn stop(&self) {
        for s in self.running.lock().unwrap().drain(..) {
            s.store(true, Ordering::Relaxed);
        }
    }

    /// Stop every poller and start one per enabled device in `records`. OPC UA pollers
    /// run on `rt`. Returns how many started.
    pub fn reload(&self, records: impl IntoIterator<Item = DeviceRecord>, sink: Sink, rt: &tokio::runtime::Handle) -> std::io::Result<usize> {
        let mut running = self.running.lock().unwrap();
        for s in running.drain(..) {
            s.store(true, Ordering::Relaxed);
        }
        let mut started = 0;
        for r in records {
            let protocol = r.data.get("protocol").and_then(|p| p.as_str()).unwrap_or("");
            if protocol == "opcua" {
                let Ok(cfg) = serde_json::from_value::<opcua::OpcConfig>(r.data.clone()) else { continue };
                if !cfg.enabled || cfg.endpoint.trim().is_empty() || cfg.tags.is_empty() {
                    continue;
                }
                let stop = Arc::new(AtomicBool::new(false));
                running.push(stop.clone());
                rt.spawn(run_opcua(sink.clone(), r.id.clone(), cfg, stop, self.sessions.clone()));
                started += 1;
                continue;
            }
            if protocol == "serial" {
                let Ok(cfg) = serde_json::from_value::<serial::SerialConfig>(r.data.clone()) else { continue };
                if !cfg.enabled || cfg.serial_port.trim().is_empty() || cfg.tags.is_empty() {
                    continue;
                }
                let stop = Arc::new(AtomicBool::new(false));
                running.push(stop.clone());
                let (sink, id, links) = (sink.clone(), r.id.clone(), self.links.clone());
                std::thread::Builder::new().name(format!("serial-{id}")).spawn(move || serial::run(sink, id, cfg, stop, links))?;
                started += 1;
                continue;
            }
            let Ok(cfg) = serde_json::from_value::<DeviceConfig>(r.data.clone()) else { continue };
            if !cfg.enabled || cfg.protocol != "modbus" || cfg.host.trim().is_empty() || cfg.tags.is_empty() {
                continue;
            }
            let stop = Arc::new(AtomicBool::new(false));
            running.push(stop.clone());
            let (sink, id) = (sink.clone(), r.id.clone());
            std::thread::Builder::new().name(format!("modbus-{id}")).spawn(move || run(sink, id, cfg, stop))?;
            started += 1;
        }
        Ok(started)
    }
}

/// Where a device is polled: `"server"` when the record asks for the server (edge
/// gateway), else this PC.
pub fn polled_on_server(data: &serde_json::Value) -> bool {
    data.get("pollOn").and_then(|v| v.as_str()) == Some("server")
}

/// One-off read for the "Test" button: raw words/bits.
pub fn modbus_test(host: &str, port: u16, unit_id: u8, area: Area, address: u16, count: u16) -> Result<Vec<u16>, String> {
    let mut c = Client::connect(host, port, unit_id, Duration::from_secs(2))?;
    c.read(area, address, count.max(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tag(id: &str, area: Area, address: u16, ty: DataType) -> Tag {
        Tag { id: id.into(), area, address, ty, word_order: None, byte_swap: false, scale: None, offset: None }
    }

    #[test]
    fn decodes_types_and_orders() {
        let f = 12.5f32.to_bits();
        let (hi, lo) = ((f >> 16) as u16, f as u16);
        assert_eq!(decode(&tag("a", Area::Holding, 0, DataType::Float32), &[hi, lo]), Some(12.5));
        let mut t = tag("b", Area::Holding, 0, DataType::Float32);
        t.word_order = Some("little".into());
        assert_eq!(decode(&t, &[lo, hi]), Some(12.5));
        assert_eq!(decode(&tag("c", Area::Holding, 0, DataType::Int16), &[0xFFFE]), Some(-2.0));
        assert_eq!(decode(&tag("d", Area::Holding, 0, DataType::Int32), &[0xFFFF, 0xFFFF]), Some(-1.0));
        let mut s = tag("e", Area::Input, 0, DataType::Uint16);
        s.scale = Some(0.1);
        s.offset = Some(-40.0);
        assert!((decode(&s, &[650]).unwrap() - 25.0).abs() < 1e-9);
    }

    #[test]
    fn plans_few_requests() {
        let tags = vec![
            tag("a", Area::Holding, 0, DataType::Uint16),
            tag("b", Area::Holding, 2, DataType::Float32),
            tag("c", Area::Holding, 300, DataType::Uint16),
            tag("d", Area::Coil, 5, DataType::Bool),
        ];
        let p = plan(&tags);
        assert!(p.contains(&(Area::Holding, 0, 4)));
        assert!(p.contains(&(Area::Holding, 300, 1)));
        assert!(p.contains(&(Area::Coil, 5, 1)));
        assert_eq!(p.len(), 3);
    }

    #[test]
    fn polls_a_fake_plc() {
        let f = 21.75f32.to_bits();
        let port = modbus::fake::serve(vec![7, (f >> 16) as u16, f as u16, 0, 0], vec![false, true]);
        let mut c = Client::connect("127.0.0.1", port, 1, Duration::from_secs(2)).unwrap();
        let tags = vec![
            tag("n", Area::Holding, 0, DataType::Uint16),
            tag("t", Area::Holding, 1, DataType::Float32),
            tag("run", Area::Discrete, 1, DataType::Bool),
        ];
        let v = poll(&mut c, &tags).unwrap();
        assert_eq!(v["n"], 7.0);
        assert_eq!(v["t"], 21.75);
        assert_eq!(v["run"], 1.0);
    }

    #[test]
    fn encodes_as_the_inverse_of_decode() {
        let cases: Vec<(Tag, f64)> = {
            let mut little = tag("l", Area::Holding, 0, DataType::Float32);
            little.word_order = Some("little".into());
            little.byte_swap = true;
            let mut scaled = tag("s", Area::Holding, 0, DataType::Uint16);
            scaled.scale = Some(0.1);
            scaled.offset = Some(-40.0);
            vec![
                (tag("a", Area::Holding, 0, DataType::Float32), 12.5),
                (little, -3.25),
                (tag("b", Area::Holding, 0, DataType::Int16), -2.0),
                (tag("c", Area::Holding, 0, DataType::Int32), -70000.0),
                (tag("d", Area::Holding, 0, DataType::Uint32), 4_000_000_000.0),
                (scaled, 25.0),
                (tag("e", Area::Coil, 0, DataType::Bool), 1.0),
            ]
        };
        for (t, v) in cases {
            let w = encode(&t, v).unwrap();
            assert!((decode(&t, &w).unwrap() - v).abs() < 1e-6, "{} {v} → {w:?}", t.id);
        }
        assert!(encode(&tag("x", Area::Holding, 0, DataType::Uint16), -1.0).unwrap_err().contains("out of range"));
        assert!(encode(&tag("x", Area::Holding, 0, DataType::Int16), 40000.0).is_err());
        assert_eq!(encode(&tag("x", Area::Holding, 0, DataType::Uint16), 7.6).unwrap(), vec![8]);
    }
}
