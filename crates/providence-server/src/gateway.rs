//! Edge gateway: the server polls the devices set to "Poll on: server" (same pollers as
//! the desktop app, from `providence-devices`), keeps their latest values for the desktop
//! apps (`/api/devices/values`) and records tag history in `history.db`
//! (`/api/history`). The device list is read from the database every few seconds, so a
//! device edited on a PC and synced here is picked up without a restart.
//!
//! History keeps a point when a value changes, and at least once a minute while it
//! doesn't, so a flat line costs little. Points older than the retention are removed
//! once a day.

use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use providence_core::db::Db;
use providence_core::records;
use providence_devices::{polled_on_server, DeviceRecord, DeviceValues, Manager, Sink};
use rusqlite::{params, Connection};
use serde::Serialize;

/// How often the device list is checked for changes.
const RESCAN: Duration = Duration::from_secs(5);
/// A tag that doesn't change still gets a point this often.
const KEEPALIVE_MS: u64 = 60_000;
/// Default history retention.
pub const DEFAULT_DAYS: u32 = 90;

struct Point {
    device: String,
    tag: String,
    ts: u64,
    value: f64,
}

pub struct Gateway {
    manager: Manager,
    latest: Mutex<HashMap<String, DeviceValues>>,
    /// Last stored (ts, value) per device/tag, to skip unchanged values.
    stored: Mutex<HashMap<(String, String), (u64, f64)>>,
    /// Device ids currently polled, and the config they were started with.
    running: Mutex<(Vec<String>, String)>,
    history: Mutex<Connection>,
    writer: Mutex<Option<Sender<Point>>>,
    days: u32,
}

#[derive(Debug, Serialize)]
pub struct History {
    pub device: String,
    pub tag: String,
    /// `[ts_ms, value]`, oldest first. Averaged into buckets when there are many.
    pub points: Vec<(u64, f64)>,
}

impl Gateway {
    /// Open (or create) `history.db` in `dir`. Use `":memory:"`-like tests via `in_memory`.
    pub fn open(dir: &Path, days: u32) -> rusqlite::Result<Arc<Self>> {
        Self::with(Connection::open(dir.join("history.db"))?, days)
    }

    pub fn in_memory() -> rusqlite::Result<Arc<Self>> {
        Self::with(Connection::open_in_memory()?, DEFAULT_DAYS)
    }

    fn with(conn: Connection, days: u32) -> rusqlite::Result<Arc<Self>> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS history (device TEXT NOT NULL, tag TEXT NOT NULL, ts INTEGER NOT NULL, value REAL NOT NULL);
             CREATE INDEX IF NOT EXISTS history_tag_ts ON history (device, tag, ts);",
        )?;
        Ok(Arc::new(Self {
            manager: Manager::default(),
            latest: Mutex::new(HashMap::new()),
            stored: Mutex::new(HashMap::new()),
            running: Mutex::new((Vec::new(), String::new())),
            history: Mutex::new(conn),
            writer: Mutex::new(None),
            days: days.max(1),
        }))
    }

    /// Start the writer thread and the device watcher. Call once, inside the runtime.
    pub fn start(self: &Arc<Self>, state: Arc<crate::AppState>) {
        let (tx, rx) = channel::<Point>();
        *self.writer.lock().unwrap() = Some(tx);
        let me = self.clone();
        std::thread::Builder::new().name("history".into()).spawn(move || me.write_loop(rx)).expect("history thread");
        let me = self.clone();
        let rt = tokio::runtime::Handle::current();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(RESCAN);
            loop {
                tick.tick().await;
                let (me, state, rt) = (me.clone(), state.clone(), rt.clone());
                let _ = tokio::task::spawn_blocking(move || me.rescan(&state.db, &rt)).await;
            }
        });
    }

    /// Restart the pollers when the set of server-polled devices (or their settings) changed.
    pub fn rescan(self: &Arc<Self>, db: &Db, rt: &tokio::runtime::Handle) {
        let list = match records::list(db, "devices", None) {
            Ok(l) => l,
            Err(e) => return crate::log(format!("gateway: could not read devices: {e}")),
        };
        let mine: Vec<DeviceRecord> = list.into_iter().filter(|r| polled_on_server(&r.data)).map(|r| DeviceRecord { id: r.id, data: r.data }).collect();
        let sig = serde_json::to_string(&mine.iter().map(|r| (&r.id, &r.data)).collect::<Vec<_>>()).unwrap_or_default();
        let mut running = self.running.lock().unwrap();
        if running.1 == sig {
            return;
        }
        let ids: Vec<String> = mine.iter().map(|r| r.id.clone()).collect();
        self.latest.lock().unwrap().retain(|id, _| ids.contains(id));
        let me = Arc::downgrade(self);
        let sink: Sink = Arc::new(move |v: DeviceValues| {
            if let Some(me) = me.upgrade() {
                me.record(v);
            }
        });
        match self.manager.reload(mine, sink, rt) {
            Ok(n) => {
                if n > 0 || !running.0.is_empty() {
                    crate::log(format!("gateway: polling {n} device(s)"));
                }
            }
            Err(e) => crate::log(format!("gateway: could not start pollers: {e}")),
        }
        *running = (ids, sig);
    }

    /// A poll result: keep it as the latest, and queue the history points worth keeping.
    pub fn record(&self, v: DeviceValues) {
        if v.ok {
            let mut stored = self.stored.lock().unwrap();
            let writer = self.writer.lock().unwrap();
            for (tag, &value) in &v.values {
                let key = (v.device_id.clone(), tag.clone());
                let keep = match stored.get(&key) {
                    Some(&(ts, last)) => last != value || v.ts.saturating_sub(ts) >= KEEPALIVE_MS,
                    None => true,
                };
                if keep {
                    stored.insert(key, (v.ts, value));
                    if let Some(w) = writer.as_ref() {
                        let _ = w.send(Point { device: v.device_id.clone(), tag: tag.clone(), ts: v.ts, value });
                    } else {
                        // No writer thread (tests): write straight away.
                        let _ = self.insert(&[Point { device: v.device_id.clone(), tag: tag.clone(), ts: v.ts, value }]);
                    }
                }
            }
        }
        self.latest.lock().unwrap().insert(v.device_id.clone(), v);
    }

    fn insert(&self, points: &[Point]) -> rusqlite::Result<()> {
        let mut conn = self.history.lock().unwrap();
        let tx = conn.transaction()?;
        {
            let mut st = tx.prepare_cached("INSERT INTO history (device, tag, ts, value) VALUES (?1, ?2, ?3, ?4)")?;
            for p in points {
                st.execute(params![p.device, p.tag, p.ts as i64, p.value])?;
            }
        }
        tx.commit()
    }

    /// Write queued points in batches (every 2 s), and prune once a day.
    fn write_loop(&self, rx: Receiver<Point>) {
        let mut last_prune = std::time::Instant::now() - Duration::from_secs(86_400);
        loop {
            let mut batch = Vec::new();
            match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(p) => batch.push(p),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(_) => return,
            }
            std::thread::sleep(Duration::from_millis(200));
            batch.extend(rx.try_iter());
            if !batch.is_empty() {
                if let Err(e) = self.insert(&batch) {
                    crate::log(format!("gateway: could not write history: {e}"));
                }
            }
            if last_prune.elapsed() >= Duration::from_secs(86_400) {
                last_prune = std::time::Instant::now();
                let _ = self.prune(providence_devices::now_ms());
            }
        }
    }

    /// Remove points older than the retention.
    pub fn prune(&self, now_ms: u64) -> rusqlite::Result<usize> {
        let cutoff = now_ms.saturating_sub(self.days as u64 * 86_400_000) as i64;
        self.history.lock().unwrap().execute("DELETE FROM history WHERE ts < ?1", [cutoff])
    }

    pub fn latest(&self) -> HashMap<String, DeviceValues> {
        self.latest.lock().unwrap().clone()
    }

    /// Points of one tag between `from` and `to` (ms). More than `max` points are averaged
    /// into `max` equal time buckets.
    pub fn history(&self, device: &str, tag: &str, from: u64, to: u64, max: usize) -> rusqlite::Result<History> {
        let conn = self.history.lock().unwrap();
        let max = max.clamp(2, 10_000) as i64;
        let (from, to) = (from as i64, to.max(from) as i64);
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM history WHERE device = ?1 AND tag = ?2 AND ts BETWEEN ?3 AND ?4", params![device, tag, from, to], |r| r.get(0))?;
        let points = if count <= max {
            let mut st = conn.prepare("SELECT ts, value FROM history WHERE device = ?1 AND tag = ?2 AND ts BETWEEN ?3 AND ?4 ORDER BY ts")?;
            let rows = st.query_map(params![device, tag, from, to], |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, f64>(1)?)))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            let bucket = ((to - from) / max).max(1);
            let mut st = conn.prepare(
                "SELECT CAST(AVG(ts) AS INTEGER), AVG(value) FROM history WHERE device = ?1 AND tag = ?2 AND ts BETWEEN ?3 AND ?4
                 GROUP BY (ts - ?3) / ?5 ORDER BY 1",
            )?;
            let rows = st.query_map(params![device, tag, from, to, bucket], |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, f64>(1)?)))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        Ok(History { device: device.into(), tag: tag.into(), points })
    }
}

impl Drop for Gateway {
    fn drop(&mut self) {
        self.manager.stop();
    }
}
