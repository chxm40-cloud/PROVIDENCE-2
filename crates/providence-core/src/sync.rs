//! Offline-first sync between copies of the database (desktop apps and the headless server).
//!
//! Every copy logs changed records in `sync_log` (filled by triggers, see migration 10).
//! A peer asks for "everything after seq N" and gets whole rows, deleted ones included.
//! Rows are merged last-writer-wins: the copy with the newer `updated_at` (then the higher
//! `rev`) is kept. That is per record, so two people editing different pages never clash;
//! two edits to the same record keep the newest one.
//!
//! A client syncs with [`sync_with`]: push its own changes, then pull the server's. The
//! server side is just [`changes_since`] and [`apply`] behind HTTP.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::records::{table, TABLES};

/// One record as it travels between copies: the full row, soft-deleted ones included.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRow {
    pub table: String,
    pub id: String,
    pub parent_id: Option<String>,
    pub data: Value,
    pub position: f64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub rev: i64,
}

/// A page of changes. Ask again with `cursor` while `more` is true.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub rows: Vec<SyncRow>,
    pub cursor: i64,
    pub more: bool,
}

/// What [`apply`] did with a pushed batch.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// Rows that were new or newer than ours.
    pub applied: usize,
    /// Rows we already had in the same or a newer state.
    pub skipped: usize,
}

/// Bumped whenever [`apply`] changes rows in this process, so the UI can notice merges
/// (PRAGMA data_version only reports commits from other connections).
static GENERATION: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

pub fn generation() -> i64 {
    GENERATION.load(std::sync::atomic::Ordering::Relaxed)
}

/// Largest page [`changes_since`] returns.
pub const MAX_BATCH: usize = 500;

fn read_row(conn: &Connection, t: &str, id: &str) -> AppResult<Option<SyncRow>> {
    Ok(conn
        .query_row(
            &format!("SELECT parent_id, data, position, created_at, updated_at, deleted_at, rev FROM {t} WHERE id = ?1"),
            [id],
            |r| {
                let data: String = r.get(1)?;
                Ok(SyncRow {
                    table: t.to_string(),
                    id: id.to_string(),
                    parent_id: r.get(0)?,
                    data: serde_json::from_str(&data).unwrap_or(Value::Object(Default::default())),
                    position: r.get(2)?,
                    created_at: r.get(3)?,
                    updated_at: r.get(4)?,
                    deleted_at: r.get(5)?,
                    rev: r.get(6)?,
                })
            },
        )
        .optional()?)
}

/// Records changed after `since` (a `sync_log` seq), oldest first, at most `limit`.
pub fn changes_since(db: &Db, since: i64, limit: usize) -> AppResult<Batch> {
    let limit = limit.clamp(1, MAX_BATCH);
    let conn = db.0.lock().unwrap();
    let mut st = conn.prepare("SELECT seq, tbl, id FROM sync_log WHERE seq > ?1 ORDER BY seq LIMIT ?2")?;
    let log: Vec<(i64, String, String)> = st
        .query_map(params![since, (limit + 1) as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let more = log.len() > limit;
    let mut cursor = since;
    let mut rows = Vec::new();
    for (seq, tbl, id) in log.into_iter().take(limit) {
        cursor = seq;
        // Tables this build doesn't know (logged by a newer schema) are skipped.
        if let Ok(t) = table(&tbl) {
            if let Some(row) = read_row(&conn, t, &id)? {
                rows.push(row);
            }
        }
    }
    Ok(Batch { rows, cursor, more })
}

/// Newest `sync_log` seq: a cursor that means "nothing new yet".
pub fn head(db: &Db) -> AppResult<i64> {
    let conn = db.0.lock().unwrap();
    Ok(conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_log", [], |r| r.get(0))?)
}

/// True when `incoming` should replace `local`.
fn newer(incoming: &SyncRow, local: &SyncRow) -> bool {
    (incoming.updated_at.as_str(), incoming.rev) > (local.updated_at.as_str(), local.rev)
}

/// Merge rows from a peer, last-writer-wins per record, in one transaction.
pub fn apply(db: &Db, rows: Vec<SyncRow>) -> AppResult<Applied> {
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut out = Applied::default();
    let mut pages: Vec<String> = Vec::new();
    for row in rows {
        let t = table(&row.table)?;
        if !row.data.is_object() {
            return Err(AppError::Invalid(format!("{t} {}: data must be an object", row.id)));
        }
        match read_row(&tx, t, &row.id)? {
            Some(local) if !newer(&row, &local) => out.skipped += 1,
            _ => {
                let body = serde_json::to_string(&row.data).map_err(|e| AppError::Invalid(e.to_string()))?;
                tx.execute(
                    &format!(
                        "INSERT INTO {t} (id, parent_id, data, position, created_at, updated_at, deleted_at, rev)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                         ON CONFLICT(id) DO UPDATE SET parent_id = excluded.parent_id, data = excluded.data,
                           position = excluded.position, created_at = excluded.created_at,
                           updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, rev = excluded.rev"
                    ),
                    params![row.id, row.parent_id, body, row.position, row.created_at, row.updated_at, row.deleted_at, row.rev],
                )?;
                if t == "pages" {
                    pages.push(row.id.clone());
                }
                out.applied += 1;
            }
        }
    }
    for id in &pages {
        renumber_clash(&tx, id)?;
    }
    tx.commit()?;
    if out.applied > 0 {
        GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }
    Ok(out)
}

/**
 * Two copies that were offline can both hand out the same page number (`PRJ-4`). When a
 * synced page shares its number with another live page of the same database, the one
 * created later gets the next free number. The rule is the same on every copy, and the
 * renumbered row is a normal (newer) edit, so it syncs back and all copies agree.
 */
fn renumber_clash(tx: &rusqlite::Transaction, id: &str) -> AppResult<()> {
    let clash: Option<(String, Option<String>)> = tx
        .query_row(
            "SELECT CASE WHEN (o.created_at, o.id) > (p.created_at, p.id) THEN o.id ELSE p.id END, p.parent_id
             FROM pages p JOIN pages o
               ON o.parent_id IS p.parent_id AND o.id <> p.id AND o.deleted_at IS NULL
              AND json_extract(o.data, '$.seq') = json_extract(p.data, '$.seq')
             WHERE p.id = ?1 AND p.deleted_at IS NULL AND json_extract(p.data, '$.seq') IS NOT NULL
             LIMIT 1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((loser, parent)) = clash else { return Ok(()) };
    tx.execute(
        "UPDATE pages SET
           data = json_set(data, '$.seq',
             (SELECT COALESCE(MAX(CAST(json_extract(data, '$.seq') AS INTEGER)), 0) + 1 FROM pages WHERE parent_id IS ?2)),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), rev = rev + 1
         WHERE id = ?1",
        params![loser, parent],
    )?;
    Ok(())
}

pub fn state_get(db: &Db, key: &str) -> AppResult<Option<String>> {
    let conn = db.0.lock().unwrap();
    Ok(conn.query_row("SELECT value FROM sync_state WHERE key = ?1", [key], |r| r.get(0)).optional()?)
}

pub fn state_set(db: &Db, key: &str, value: &str) -> AppResult<()> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "INSERT INTO sync_state (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

/// The other side of a sync: the server, reached over HTTP or (in tests) in process.
pub trait Remote {
    fn pull(&mut self, since: i64) -> AppResult<Batch>;
    fn push(&mut self, rows: Vec<SyncRow>) -> AppResult<Applied>;
}

/// Result of one [`sync_with`] round.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub pushed: usize,
    pub pulled: Applied,
}

/// One sync round with `remote`: push our changes since the last round, then pull theirs.
/// `name` keys the cursors, so one copy can sync with several servers.
pub fn sync_with(db: &Db, name: &str, remote: &mut impl Remote) -> AppResult<Report> {
    let pushed_key = format!("remote:{name}:pushed");
    let pulled_key = format!("remote:{name}:pulled");
    let cursor = |key: &str| -> AppResult<i64> { Ok(state_get(db, key)?.and_then(|v| v.parse().ok()).unwrap_or(0)) };
    let mut report = Report::default();

    let mut since = cursor(&pushed_key)?;
    loop {
        let batch = changes_since(db, since, MAX_BATCH)?;
        if !batch.rows.is_empty() {
            report.pushed += batch.rows.len();
            remote.push(batch.rows)?;
        }
        since = batch.cursor;
        state_set(db, &pushed_key, &since.to_string())?;
        if !batch.more {
            break;
        }
    }

    let mut since = cursor(&pulled_key)?;
    loop {
        let batch = remote.pull(since)?;
        let got = apply(db, batch.rows)?;
        report.pulled.applied += got.applied;
        report.pulled.skipped += got.skipped;
        since = batch.cursor;
        state_set(db, &pulled_key, &since.to_string())?;
        if !batch.more {
            break;
        }
    }
    Ok(report)
}

/// Every synced table name, for callers that validate input.
pub fn tables() -> &'static [&'static str] {
    TABLES
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::records::{self, RecordInput};
    use serde_json::json;

    struct InProcess<'a>(&'a Db);
    impl Remote for InProcess<'_> {
        fn pull(&mut self, since: i64) -> AppResult<Batch> {
            changes_since(self.0, since, 2) // tiny pages to exercise paging
        }
        fn push(&mut self, rows: Vec<SyncRow>) -> AppResult<Applied> {
            apply(self.0, rows)
        }
    }

    fn put(db: &Db, t: &str, id: &str, data: Value) {
        records::upsert(db, t, RecordInput { id: id.into(), parent_id: None, data, position: 0.0 }).unwrap();
    }

    fn title(db: &Db, t: &str, id: &str) -> Option<Value> {
        records::find(db, t, id).unwrap().map(|r| r.data["title"].clone())
    }

    #[test]
    fn two_clients_converge_through_server() {
        let (server, a, b) = (Db::in_memory().unwrap(), Db::in_memory().unwrap(), Db::in_memory().unwrap());
        put(&a, "pages", "p1", json!({"title": "From A"}));
        put(&a, "blocks", "b1", json!({"title": "Block"}));
        put(&b, "inbox", "i1", json!({"title": "From B"}));

        assert_eq!(sync_with(&a, "s", &mut InProcess(&server)).unwrap().pushed, 2);
        sync_with(&b, "s", &mut InProcess(&server)).unwrap();
        sync_with(&a, "s", &mut InProcess(&server)).unwrap();

        for db in [&server, &a, &b] {
            assert_eq!(title(db, "pages", "p1"), Some(json!("From A")));
            assert_eq!(title(db, "blocks", "b1"), Some(json!("Block")));
            assert_eq!(title(db, "inbox", "i1"), Some(json!("From B")));
        }
    }

    #[test]
    fn newest_edit_wins_and_deletes_travel() {
        let (server, a, b) = (Db::in_memory().unwrap(), Db::in_memory().unwrap(), Db::in_memory().unwrap());
        put(&a, "pages", "p1", json!({"title": "v1"}));
        sync_with(&a, "s", &mut InProcess(&server)).unwrap();
        sync_with(&b, "s", &mut InProcess(&server)).unwrap();

        // A edits first, B later: B's edit is newer and must win everywhere.
        put(&a, "pages", "p1", json!({"title": "A edit", "seq": 1}));
        std::thread::sleep(std::time::Duration::from_millis(5));
        put(&b, "pages", "p1", json!({"title": "B edit", "seq": 1}));
        sync_with(&b, "s", &mut InProcess(&server)).unwrap();
        sync_with(&a, "s", &mut InProcess(&server)).unwrap();
        sync_with(&b, "s", &mut InProcess(&server)).unwrap();
        for db in [&server, &a, &b] {
            assert_eq!(title(db, "pages", "p1"), Some(json!("B edit")));
        }

        records::delete(&a, "pages", "p1").unwrap();
        sync_with(&a, "s", &mut InProcess(&server)).unwrap();
        sync_with(&b, "s", &mut InProcess(&server)).unwrap();
        assert_eq!(title(&b, "pages", "p1"), None);
    }

    #[test]
    fn clashing_page_numbers_are_renumbered() {
        let (server, a, b) = (Db::in_memory().unwrap(), Db::in_memory().unwrap(), Db::in_memory().unwrap());
        let page = |db: &Db, id: &str| {
            records::upsert(db, "pages", RecordInput { id: id.into(), parent_id: Some("db1".into()), data: json!({"title": id}), position: 0.0 }).unwrap()
        };
        for db in [&server, &a, &b] {
            put(db, "databases", "db1", json!({"name": "Projects"}));
        }
        // Both copies are offline and each hands out number 1.
        assert_eq!(page(&a, "pa").data["seq"], 1);
        std::thread::sleep(std::time::Duration::from_millis(5));
        assert_eq!(page(&b, "pb").data["seq"], 1);
        for _ in 0..2 {
            sync_with(&a, "s", &mut InProcess(&server)).unwrap();
            sync_with(&b, "s", &mut InProcess(&server)).unwrap();
        }
        let seq = |db: &Db, id: &str| records::find(db, "pages", id).unwrap().unwrap().data["seq"].clone();
        for db in [&server, &a, &b] {
            // The older page keeps its number; the newer one moves on.
            assert_eq!(seq(db, "pa"), json!(1));
            assert_eq!(seq(db, "pb"), json!(2));
        }
    }

    #[test]
    fn existing_data_is_sent_on_first_sync() {
        // Rows written before sync existed are in the log from migration 10, and any
        // row written since is logged by the triggers.
        let db = Db::in_memory().unwrap();
        put(&db, "dashboards", "d1", json!({"title": "Line 1"}));
        let batch = changes_since(&db, 0, 10).unwrap();
        assert_eq!(batch.rows.len(), 1);
        assert_eq!(batch.cursor, head(&db).unwrap());
        assert!(changes_since(&db, batch.cursor, 10).unwrap().rows.is_empty());
    }

    #[test]
    fn rejects_unknown_tables() {
        let db = Db::in_memory().unwrap();
        let row = SyncRow {
            table: "settings".into(),
            id: "x".into(),
            parent_id: None,
            data: json!({}),
            position: 0.0,
            created_at: "2026-01-01T00:00:00.000Z".into(),
            updated_at: "2026-01-01T00:00:00.000Z".into(),
            deleted_at: None,
            rev: 1,
        };
        assert!(apply(&db, vec![row]).is_err());
    }
}
