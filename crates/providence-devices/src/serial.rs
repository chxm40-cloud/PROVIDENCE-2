//! Serial (COM / USB) devices, e.g. an Arduino, ESP32 or a Modbus RTU module.
//!
//! Two formats:
//! - **Text lines**: the board prints one line per reading, either JSON
//!   (`{"temp":21.4,"pump":true}`) or key=value pairs (`temp=21.4,pump=1`). Each tag
//!   picks one key. Writes send one JSON line back, e.g. `{"pump":1}`.
//! - **Modbus RTU**: polled like Modbus TCP (same tags, plan, decode and encode), framed
//!   with a unit id and CRC-16 over the serial line.
//!
//! The reader / poller owns the port; writes reach it through `Links` (a cloned port
//! handle for text, the shared RTU client for Modbus).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::modbus::{check_response, Transport};
use super::{now_ms, DeviceValues, Sink};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    #[default]
    Text,
    Rtu,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialConfig {
    #[serde(default)]
    pub enabled: bool,
    /// "COM3" on Windows, "/dev/ttyUSB0" or "/dev/ttyACM0" on Linux.
    #[serde(default)]
    pub serial_port: String,
    #[serde(default = "default_baud")]
    pub baud: u32,
    /// "none" | "even" | "odd"
    #[serde(default)]
    pub parity: Option<String>,
    #[serde(default)]
    pub stop_bits: Option<u8>,
    #[serde(default)]
    pub format: Format,
    #[serde(default = "super::default_unit")]
    pub unit_id: u8,
    #[serde(default = "super::default_poll")]
    pub poll_ms: u64,
    #[serde(default = "super::default_timeout")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub tags: Vec<Value>,
}

fn default_baud() -> u32 {
    9600
}

impl SerialConfig {
    fn open(&self, timeout: Duration) -> Result<Box<dyn serialport::SerialPort>, String> {
        let parity = match self.parity.as_deref() {
            Some("even") => serialport::Parity::Even,
            Some("odd") => serialport::Parity::Odd,
            _ => serialport::Parity::None,
        };
        let stop = if self.stop_bits == Some(2) { serialport::StopBits::Two } else { serialport::StopBits::One };
        serialport::new(self.serial_port.trim(), self.baud)
            .parity(parity)
            .stop_bits(stop)
            .timeout(timeout)
            .open()
            .map_err(|e| explain_open(self.serial_port.trim(), &e))
    }

    /// Text-line tags as (id, key, scale, offset); the key defaults to the tag name.
    fn text_tags(&self) -> Vec<(String, String, f64, f64)> {
        self.tags
            .iter()
            .filter_map(|t| {
                let id = t.get("id")?.as_str()?.to_string();
                let key = t.get("key").and_then(Value::as_str).filter(|k| !k.trim().is_empty()).or_else(|| t.get("name").and_then(Value::as_str))?;
                let num = |k: &str| t.get(k).and_then(Value::as_f64);
                Some((id, key.trim().to_lowercase(), num("scale").unwrap_or(1.0), num("offset").unwrap_or(0.0)))
            })
            .collect()
    }

    fn rtu_tags(&self) -> Vec<super::Tag> {
        self.tags.iter().filter_map(|t| serde_json::from_value(t.clone()).ok()).collect()
    }
}

fn explain_open(port: &str, e: &serialport::Error) -> String {
    let s = e.to_string();
    let hint = if s.contains("Access is denied") || s.contains("Permission denied") || s.contains("busy") {
        " · another program has the port open (Arduino IDE serial monitor?), or on Linux add the user to the dialout group"
    } else if s.contains("not find") || s.contains("No such file") || s.contains("not found") {
        " · the port doesn't exist: check the cable and pick the port again"
    } else {
        ""
    };
    format!("{port}: {s}{hint}")
}

// ── Text lines ───────────────────────────────────────────────────────────────

/// Splits a byte stream into lines (\n or \r\n), keeping a partial line for later.
#[derive(Default)]
pub struct LineBuf(Vec<u8>);

impl LineBuf {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.0.extend_from_slice(bytes);
        let mut out = Vec::new();
        while let Some(i) = self.0.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.0.drain(..=i).collect();
            let s = String::from_utf8_lossy(&line).trim().to_string();
            if !s.is_empty() {
                out.push(s);
            }
        }
        // A board that never sends a newline shouldn't grow this forever.
        if self.0.len() > 4096 {
            self.0.clear();
        }
        out
    }
}

fn scalar(v: &Value) -> Option<f64> {
    match v {
        Value::Bool(b) => Some(*b as u8 as f64),
        Value::Number(n) => n.as_f64(),
        Value::String(s) => word(s),
        _ => None,
    }
}

fn word(s: &str) -> Option<f64> {
    let s = s.trim();
    match s.to_ascii_lowercase().as_str() {
        "true" | "on" | "high" => Some(1.0),
        "false" | "off" | "low" => Some(0.0),
        _ => s.parse::<f64>().ok().filter(|x| x.is_finite()),
    }
}

/// The numeric values in one line, keys lower-cased. JSON objects (one level of
/// nesting becomes `outer.inner`) or key=value / key:value pairs separated by
/// commas, semicolons, spaces or tabs.
pub fn parse_line(line: &str) -> Vec<(String, f64)> {
    let line = line.trim();
    let mut out = Vec::new();
    if line.starts_with('{') {
        if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(line) {
            for (k, v) in m {
                match v {
                    Value::Object(inner) => {
                        for (k2, v2) in inner {
                            if let Some(x) = scalar(&v2) {
                                out.push((format!("{k}.{k2}").to_lowercase(), x));
                            }
                        }
                    }
                    v => {
                        if let Some(x) = scalar(&v) {
                            out.push((k.to_lowercase(), x));
                        }
                    }
                }
            }
        }
        return out;
    }
    for part in line.split([',', ';', ' ', '\t']).filter(|p| !p.is_empty()) {
        if let Some((k, v)) = part.split_once(['=', ':']) {
            if let Some(x) = word(v) {
                if !k.trim().is_empty() {
                    out.push((k.trim().to_lowercase(), x));
                }
            }
        }
    }
    out
}

/// The JSON line a write sends for `key` = `raw`.
pub fn write_line(key: &str, raw: f64, as_bool: bool) -> String {
    let v = if as_bool {
        Value::Bool(raw != 0.0)
    } else if raw.fract() == 0.0 && raw.abs() < 9e15 {
        Value::from(raw as i64)
    } else {
        Value::from(raw)
    };
    let mut m = serde_json::Map::new();
    m.insert(key.to_string(), v);
    format!("{}\n", Value::Object(m))
}

// ── Modbus RTU ───────────────────────────────────────────────────────────────

pub fn crc16(data: &[u8]) -> u16 {
    let mut crc = 0xFFFFu16;
    for &b in data {
        crc ^= b as u16;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xA001 } else { crc >> 1 };
        }
    }
    crc
}

/// Modbus RTU master over any byte stream (a serial port, or a fake in tests).
pub struct Rtu<P: Read + Write> {
    port: P,
    unit: u8,
    /// Silence before each frame: at least 3.5 characters.
    gap: Duration,
}

impl<P: Read + Write> Rtu<P> {
    pub fn new(port: P, unit: u8, baud: u32) -> Self {
        let char_us = 11_000_000 / baud.max(300) as u64;
        Self { port, unit, gap: Duration::from_micros((char_us * 4).max(2000)) }
    }

    fn read_n(&mut self, n: usize) -> Result<Vec<u8>, String> {
        let mut b = vec![0u8; n];
        self.port.read_exact(&mut b).map_err(|e| {
            if e.kind() == std::io::ErrorKind::TimedOut {
                format!("no answer from unit {} (check unit id, baud rate, parity and wiring)", self.unit)
            } else {
                format!("receive: {e}")
            }
        })?;
        Ok(b)
    }
}

impl<P: Read + Write> Transport for Rtu<P> {
    fn transact(&mut self, req_pdu: &[u8]) -> Result<Vec<u8>, String> {
        std::thread::sleep(self.gap);
        let mut frame = Vec::with_capacity(req_pdu.len() + 3);
        frame.push(self.unit);
        frame.extend_from_slice(req_pdu);
        let crc = crc16(&frame);
        frame.extend_from_slice(&crc.to_le_bytes());
        self.port.write_all(&frame).map_err(|e| format!("send: {e}"))?;
        self.port.flush().ok();

        let mut resp = self.read_n(2)?;
        let fc = resp[1];
        let rest = if fc & 0x80 != 0 {
            3
        } else {
            match fc {
                1..=4 => {
                    let n = self.read_n(1)?;
                    resp.extend_from_slice(&n);
                    n[0] as usize + 2
                }
                5 | 6 | 15 | 16 => 6,
                _ => return Err(format!("unexpected function code {fc}")),
            }
        };
        resp.extend(self.read_n(rest)?);
        let body = resp.len() - 2;
        if crc16(&resp[..body]).to_le_bytes() != [resp[body], resp[body + 1]] {
            return Err("CRC error (noise on the line, or the wrong baud rate)".into());
        }
        if resp[0] != self.unit {
            return Err(format!("answer from unit {} instead of {}", resp[0], self.unit));
        }
        check_response(req_pdu[0], resp[1..body].to_vec())
    }
}

// ── Links (for writes) and pollers ───────────────────────────────────────────

pub enum Link {
    /// A second handle on the port, for sending lines.
    Text(Box<dyn serialport::SerialPort>),
    Rtu(Rtu<Box<dyn serialport::SerialPort>>),
}

pub type Links = Arc<Mutex<HashMap<String, Arc<Mutex<Link>>>>>;

fn forget(links: &Links, id: &str, link: &Arc<Mutex<Link>>) {
    let mut m = links.lock().unwrap();
    if m.get(id).is_some_and(|l| Arc::ptr_eq(l, link)) {
        m.remove(id);
    }
}

fn emit(sink: &Sink, id: &str, ok: bool, error: Option<String>, values: HashMap<String, f64>, latency_ms: Option<f64>, raw: Option<String>) {
    sink(DeviceValues { device_id: id.to_string(), ok, error, values, latency_ms, ts: now_ms(), raw });
}

/// Sleep in small steps so a reload stops us quickly.
fn nap(d: Duration, stop: &AtomicBool) {
    let until = Instant::now() + d;
    while Instant::now() < until && !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(50).min(until - Instant::now()));
    }
}

pub fn run(sink: Sink, id: String, cfg: SerialConfig, stop: Arc<AtomicBool>, links: Links) {
    match cfg.format {
        Format::Text => run_text(sink, id, cfg, stop, links),
        Format::Rtu => run_rtu(sink, id, cfg, stop, links),
    }
}

fn run_text(sink: Sink, id: String, cfg: SerialConfig, stop: Arc<AtomicBool>, links: Links) {
    let tags = cfg.text_tags();
    let period = Duration::from_millis(cfg.poll_ms.clamp(50, 60_000));
    let stale = Duration::from_millis((cfg.poll_ms * 3).max(5000));
    let mut backoff = Duration::from_secs(1);
    while !stop.load(Ordering::Relaxed) {
        let mut port = match cfg.open(Duration::from_millis(100)) {
            Ok(p) => p,
            Err(e) => {
                emit(&sink, &id, false, Some(e), HashMap::new(), None, None);
                nap(backoff, &stop);
                backoff = (backoff * 2).min(Duration::from_secs(10));
                continue;
            }
        };
        backoff = Duration::from_secs(1);
        let link = port.try_clone().ok().map(|w| Arc::new(Mutex::new(Link::Text(w))));
        if let Some(l) = &link {
            links.lock().unwrap().insert(id.clone(), l.clone());
        }
        let opened = Instant::now();
        let (mut buf, mut values, mut last_line) = (LineBuf::default(), HashMap::new(), None::<String>);
        let (mut last_data, mut last_emit, mut fresh, mut unmatched) = (None::<Instant>, Instant::now(), false, false);
        let mut chunk = [0u8; 512];
        let error = loop {
            if stop.load(Ordering::Relaxed) {
                break None;
            }
            match port.read(&mut chunk) {
                Ok(0) => {}
                Ok(n) => {
                    for line in buf.push(&chunk[..n]) {
                        let pairs = parse_line(&line);
                        let mut hit = false;
                        for (k, v) in &pairs {
                            for (tid, key, scale, offset) in &tags {
                                if key == k {
                                    values.insert(tid.clone(), v * scale + offset);
                                    hit = true;
                                }
                            }
                        }
                        unmatched = pairs.is_empty();
                        if hit || !pairs.is_empty() {
                            last_data = Some(Instant::now());
                        }
                        fresh |= hit;
                        last_line = Some(line.chars().take(200).collect());
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) => break Some(format!("{}: {e} · was the board unplugged?", cfg.serial_port.trim())),
            }
            if last_emit.elapsed() >= period {
                last_emit = Instant::now();
                let quiet = last_data.map_or(opened.elapsed(), |t| t.elapsed());
                if quiet >= stale {
                    let msg = match (&last_line, unmatched) {
                        (Some(l), true) => format!("receiving \"{l}\", which isn't JSON or key=value (wrong baud rate?)"),
                        _ => format!("no data on {} for {} s · check the baud rate and that the board prints lines", cfg.serial_port.trim(), quiet.as_secs()),
                    };
                    emit(&sink, &id, false, Some(msg), HashMap::new(), None, last_line.clone());
                } else if fresh || last_data.is_some() {
                    fresh = false;
                    let missing: Vec<&str> = tags.iter().filter(|(tid, ..)| !values.contains_key(tid)).map(|(_, k, ..)| k.as_str()).collect();
                    let err = (!missing.is_empty()).then(|| format!("not in the data yet: {}", missing.join(", ")));
                    emit(&sink, &id, true, err, values.clone(), None, last_line.clone());
                }
            }
        };
        if let Some(l) = &link {
            forget(&links, &id, l);
        }
        if let Some(e) = error {
            emit(&sink, &id, false, Some(e), HashMap::new(), None, None);
            nap(backoff, &stop);
        }
    }
}

fn run_rtu(sink: Sink, id: String, cfg: SerialConfig, stop: Arc<AtomicBool>, links: Links) {
    let tags = cfg.rtu_tags();
    let timeout = Duration::from_millis(cfg.timeout_ms.clamp(100, 10_000));
    let period = Duration::from_millis(cfg.poll_ms.clamp(100, 60_000));
    let mut link: Option<Arc<Mutex<Link>>> = None;
    let mut backoff = Duration::from_secs(1);
    while !stop.load(Ordering::Relaxed) {
        let started = Instant::now();
        let result = (|| {
            if link.is_none() {
                let port = cfg.open(timeout)?;
                let l = Arc::new(Mutex::new(Link::Rtu(Rtu::new(port, cfg.unit_id, cfg.baud))));
                links.lock().unwrap().insert(id.clone(), l.clone());
                link = Some(l);
            }
            let mut g = link.as_ref().unwrap().lock().unwrap();
            let Link::Rtu(rtu) = &mut *g else { unreachable!() };
            super::poll(rtu, &tags)
        })();
        let failed = result.is_err();
        match result {
            Ok(values) => {
                backoff = Duration::from_secs(1);
                emit(&sink, &id, true, None, values, Some(started.elapsed().as_secs_f64() * 1000.0), None);
            }
            Err(e) => {
                // A timeout keeps the port; a port error reopens it.
                if !e.starts_with("no answer") {
                    if let Some(l) = link.take() {
                        forget(&links, &id, &l);
                    }
                }
                emit(&sink, &id, false, Some(e), HashMap::new(), None, None);
            }
        }
        let wait = if failed {
            let w = backoff;
            backoff = (backoff * 2).min(Duration::from_secs(10));
            w.max(period)
        } else {
            period.saturating_sub(started.elapsed())
        };
        nap(wait, &stop);
    }
    if let Some(l) = link {
        forget(&links, &id, &l);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub name: String,
    /// e.g. "Arduino Uno (USB 2341:0043)"
    pub description: String,
}

/// The serial ports on this machine, USB ones first.
pub fn serial_ports() -> Vec<PortInfo> {
    let mut ports: Vec<(bool, PortInfo)> = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|p| match p.port_type {
            serialport::SerialPortType::UsbPort(u) => {
                let what = u.product.or(u.manufacturer).unwrap_or_else(|| "USB serial".into());
                (true, PortInfo { name: p.port_name, description: format!("{what} (USB {:04x}:{:04x})", u.vid, u.pid) })
            }
            serialport::SerialPortType::BluetoothPort => (false, PortInfo { name: p.port_name, description: "Bluetooth".into() }),
            serialport::SerialPortType::PciPort => (false, PortInfo { name: p.port_name, description: "built-in".into() }),
            serialport::SerialPortType::Unknown => (false, PortInfo { name: p.port_name, description: String::new() }),
        })
        .collect();
    ports.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.name.cmp(&b.1.name)));
    ports.into_iter().map(|(_, p)| p).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modbus::Area;
    use crate::{encode, poll, DataType, Tag};
    use std::collections::VecDeque;

    #[test]
    fn splits_lines_across_chunks() {
        let mut b = LineBuf::default();
        assert!(b.push(b"temp=2").is_empty());
        assert_eq!(b.push(b"1.5\r\n{\"a\":1}\n\npartial"), vec!["temp=21.5", "{\"a\":1}"]);
        assert_eq!(b.push(b"\n"), vec!["partial"]);
    }

    #[test]
    fn parses_json_and_key_value_lines() {
        assert_eq!(parse_line(r#"{"Temp":21.4,"pump":true,"name":"x","env":{"hum":"55"}}"#).len(), 3);
        let p: HashMap<_, _> = parse_line(r#"{"Temp":21.4,"pump":true,"env":{"hum":"55"}}"#).into_iter().collect();
        assert_eq!((p["temp"], p["pump"], p["env.hum"]), (21.4, 1.0, 55.0));
        let p: HashMap<_, _> = parse_line("temp=21.5, level:80;pump=on\tbad=x").into_iter().collect();
        assert_eq!((p["temp"], p["level"], p["pump"]), (21.5, 80.0, 1.0));
        assert!(!p.contains_key("bad"));
        assert!(parse_line("Hello from Arduino").is_empty());
        assert!(parse_line("{broken").is_empty());
    }

    #[test]
    fn write_lines_are_json() {
        assert_eq!(write_line("pump", 1.0, true), "{\"pump\":true}\n");
        assert_eq!(write_line("sp", 1200.0, false), "{\"sp\":1200}\n");
        assert_eq!(write_line("sp", 12.5, false), "{\"sp\":12.5}\n");
    }

    /// A real port (a Linux pseudo-terminal pair): lines arrive, silence is a timeout.
    #[cfg(unix)]
    #[test]
    fn reads_lines_from_a_real_port() {
        use serialport::SerialPort;
        let (mut board, mut app) = serialport::TTYPort::pair().unwrap();
        app.set_timeout(Duration::from_millis(100)).unwrap();
        board.write_all(b"temp=21.5,pump=1\n").unwrap();
        let (mut buf, mut chunk, mut lines) = (LineBuf::default(), [0u8; 64], Vec::new());
        let until = Instant::now() + Duration::from_secs(2);
        while lines.is_empty() && Instant::now() < until {
            match app.read(&mut chunk) {
                Ok(n) => lines.extend(buf.push(&chunk[..n])),
                Err(e) => assert_eq!(e.kind(), std::io::ErrorKind::TimedOut),
            }
        }
        assert_eq!(lines, vec!["temp=21.5,pump=1"]);
        assert_eq!(app.read(&mut chunk).unwrap_err().kind(), std::io::ErrorKind::TimedOut);
        let mut w = app.try_clone().unwrap();
        w.write_all(write_line("pump", 0.0, true).as_bytes()).unwrap();
        board.set_timeout(Duration::from_millis(500)).unwrap();
        let n = board.read(&mut chunk).unwrap();
        assert_eq!(&chunk[..n], b"{\"pump\":false}\n");
    }

    #[test]
    fn crc_matches_the_spec_example() {
        // Read 10 holding registers from unit 1: 01 03 00 00 00 0A C5 CD
        assert_eq!(crc16(&[0x01, 0x03, 0x00, 0x00, 0x00, 0x0A]).to_le_bytes(), [0xC5, 0xCD]);
    }

    /// An RTU slave in memory: answers each complete request frame written to it.
    struct FakeSlave {
        unit: u8,
        regs: Vec<u16>,
        coils: Vec<bool>,
        out: VecDeque<u8>,
        corrupt: bool,
    }

    impl Write for FakeSlave {
        fn write(&mut self, f: &[u8]) -> std::io::Result<usize> {
            assert_eq!(crc16(&f[..f.len() - 2]).to_le_bytes(), [f[f.len() - 2], f[f.len() - 1]], "request CRC");
            if f[0] != self.unit {
                return Ok(f.len()); // not for us: silence
            }
            let (fc, a, n) = (f[1], u16::from_be_bytes([f[2], f[3]]) as usize, u16::from_be_bytes([f[4], f[5]]) as usize);
            let mut r = vec![self.unit, fc];
            match fc {
                3 if a + n <= self.regs.len() => {
                    r.push((n * 2) as u8);
                    for w in &self.regs[a..a + n] {
                        r.extend_from_slice(&w.to_be_bytes());
                    }
                }
                1 if a + n <= self.coils.len() => {
                    let mut bytes = vec![0u8; n.div_ceil(8)];
                    for (i, c) in self.coils[a..a + n].iter().enumerate() {
                        bytes[i / 8] |= (*c as u8) << (i % 8);
                    }
                    r.push(bytes.len() as u8);
                    r.extend(bytes);
                }
                5 => {
                    self.coils[a] = n == 0xFF00;
                    r.extend_from_slice(&f[2..6]);
                }
                6 => {
                    self.regs[a] = n as u16;
                    r.extend_from_slice(&f[2..6]);
                }
                16 => {
                    for i in 0..n {
                        self.regs[a + i] = u16::from_be_bytes([f[7 + 2 * i], f[8 + 2 * i]]);
                    }
                    r.extend_from_slice(&f[2..6]);
                }
                _ => r = vec![self.unit, fc | 0x80, 2],
            }
            let crc = crc16(&r);
            r.extend_from_slice(&crc.to_le_bytes());
            if self.corrupt {
                let last = r.len() - 1;
                r[last] ^= 0xFF;
            }
            self.out.extend(r);
            Ok(f.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl Read for FakeSlave {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.out.is_empty() {
                return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "timed out"));
            }
            let n = buf.len().min(self.out.len());
            for b in buf.iter_mut().take(n) {
                *b = self.out.pop_front().unwrap();
            }
            Ok(n)
        }
    }

    fn slave() -> FakeSlave {
        let f = 21.75f32.to_bits();
        FakeSlave { unit: 7, regs: vec![42, (f >> 16) as u16, f as u16, 0, 0], coils: vec![false, true], out: VecDeque::new(), corrupt: false }
    }

    fn tag(id: &str, area: Area, address: u16, ty: DataType) -> Tag {
        Tag { id: id.into(), area, address, ty, word_order: None, byte_swap: false, scale: None, offset: None }
    }

    #[test]
    fn rtu_polls_and_writes() {
        let mut rtu = Rtu::new(slave(), 7, 115_200);
        let tags = vec![tag("n", Area::Holding, 0, DataType::Uint16), tag("t", Area::Holding, 1, DataType::Float32), tag("c", Area::Coil, 1, DataType::Bool)];
        let v = poll(&mut rtu, &tags).unwrap();
        assert_eq!((v["n"], v["t"], v["c"]), (42.0, 21.75, 1.0));
        rtu.write_registers(1, &encode(&tags[1], -3.5).unwrap()).unwrap();
        rtu.write_registers(0, &[7]).unwrap();
        rtu.write_coil(0, true).unwrap();
        let v = poll(&mut rtu, &tags).unwrap();
        assert_eq!((v["n"], v["t"]), (7.0, -3.5));
        assert!(rtu.port.coils[0]);
        let e = rtu.read(Area::Holding, 50, 1).unwrap_err();
        assert!(e.contains("illegal data address"), "{e}");
    }

    #[test]
    fn rtu_reports_silence_and_bad_crc() {
        let e = Rtu::new(slave(), 3, 9600).read(Area::Holding, 0, 1).unwrap_err();
        assert!(e.starts_with("no answer from unit 3"), "{e}");
        let mut bad = slave();
        bad.corrupt = true;
        let e = Rtu::new(bad, 7, 9600).read(Area::Holding, 0, 1).unwrap_err();
        assert!(e.contains("CRC"), "{e}");
    }
}
