//! Generic record store for the Notion-style data model.
//!
//! The tables (`databases`, `properties`, `views`, `pages`, `blocks`) share one shape, so a
//! single set of commands serves them all. The frontend owns the schema of `data`;
//! Rust owns identity, timestamps, revisions and soft deletes.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Db;
use crate::error::{AppError, AppResult};

/// Every synced record table. Keep in step with the sync triggers in the migrations (10 and later).
pub const TABLES: &[&str] = &["databases", "properties", "views", "pages", "blocks", "inbox", "dashboards", "devices", "tracking", "alerts", "boms", "templates", "finance", "tasks", "documents"];

pub(crate) fn table(name: &str) -> AppResult<&'static str> {
    TABLES
        .iter()
        .find(|t| **t == name)
        .copied()
        .ok_or_else(|| AppError::Invalid(format!("unknown table {name}")))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: String,
    pub parent_id: Option<String>,
    pub data: Value,
    pub position: f64,
    pub created_at: String,
    pub updated_at: String,
    pub rev: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordInput {
    pub id: String,
    pub parent_id: Option<String>,
    pub data: Value,
    #[serde(default)]
    pub position: f64,
}


fn from_row(r: &Row) -> rusqlite::Result<Record> {
    let data: String = r.get("data")?;
    Ok(Record {
        id: r.get("id")?,
        parent_id: r.get("parent_id")?,
        data: serde_json::from_str(&data).unwrap_or(Value::Object(Default::default())),
        position: r.get("position")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
        rev: r.get("rev")?,
    })
}

fn get(conn: &Connection, t: &str, id: &str) -> AppResult<Option<Record>> {
    Ok(conn
        .query_row(&format!("SELECT * FROM {t} WHERE id = ?1"), [id], from_row)
        .optional()?)
}

/// One live (not deleted) record by id.
pub fn find(db: &Db, t: &str, id: &str) -> AppResult<Option<Record>> {
    let t = table(t)?;
    let conn = db.0.lock().unwrap();
    Ok(get(&conn, t, id)?.filter(|_| {
        conn.query_row(&format!("SELECT deleted_at IS NULL FROM {t} WHERE id = ?1"), [id], |r| r.get::<_, bool>(0)).unwrap_or(false)
    }))
}

pub fn list(db: &Db, t: &str, parent_id: Option<&str>) -> AppResult<Vec<Record>> {
    let t = table(t)?;
    let conn = db.0.lock().unwrap();
    let mut out = Vec::new();
    match parent_id {
        Some(p) => {
            let mut st = conn.prepare(&format!(
                "SELECT * FROM {t} WHERE deleted_at IS NULL AND parent_id = ?1 ORDER BY position, created_at"
            ))?;
            for r in st.query_map([p], from_row)? {
                out.push(r?);
            }
        }
        None => {
            let mut st = conn.prepare(&format!(
                "SELECT * FROM {t} WHERE deleted_at IS NULL ORDER BY position, created_at"
            ))?;
            for r in st.query_map([], from_row)? {
                out.push(r?);
            }
        }
    }
    Ok(out)
}

/// Insert or update. On insert into `pages`, assigns `data.seq` (the unique-ID counter)
/// as one more than the highest in the same database.
pub fn upsert(db: &Db, t: &str, input: RecordInput) -> AppResult<Record> {
    let t = table(t)?;
    let conn = db.0.lock().unwrap();
    let ts = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
    let mut data = input.data;
    if !data.is_object() {
        return Err(AppError::Invalid("data must be an object".into()));
    }
    let existing = get(&conn, t, &input.id)?;
    if existing.is_none() && t == "pages" && data.get("seq").and_then(Value::as_i64).is_none() {
        let max: Option<i64> = conn.query_row(
            "SELECT MAX(CAST(json_extract(data, '$.seq') AS INTEGER)) FROM pages WHERE parent_id IS ?1",
            [&input.parent_id],
            |r| r.get(0),
        )?;
        data["seq"] = Value::from(max.unwrap_or(0) + 1);
    }
    let body = serde_json::to_string(&data).map_err(|e| AppError::Invalid(e.to_string()))?;
    if existing.is_some() {
        conn.execute(
            &format!(
                "UPDATE {t} SET parent_id = ?2, data = ?3, position = ?4, updated_at = {ts},
                 deleted_at = NULL, rev = rev + 1 WHERE id = ?1"
            ),
            params![input.id, input.parent_id, body, input.position],
        )?;
    } else {
        conn.execute(
            &format!(
                "INSERT INTO {t} (id, parent_id, data, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, {ts}, {ts})"
            ),
            params![input.id, input.parent_id, body, input.position],
        )?;
    }
    get(&conn, t, &input.id)?.ok_or_else(|| AppError::Invalid("record vanished".into()))
}

/// Set (or, with `null`, remove) individual fields of a record's `data`, keyed by JSON
/// pointer (`/props/<id>`, `/projectId`). Reads and writes the current row in one
/// transaction, so fields another writer (the MCP server, another window) changed since
/// this caller loaded the record are kept instead of being overwritten by a stale copy.
pub fn patch(db: &Db, t: &str, id: &str, set: serde_json::Map<String, Value>) -> AppResult<Record> {
    let t = table(t)?;
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current = get(&tx, t, id)?.ok_or_else(|| AppError::Invalid(format!("{t} {id} not found")))?;
    let mut data = current.data;
    for (pointer, value) in set {
        set_pointer(&mut data, &pointer, value)?;
    }
    let body = serde_json::to_string(&data).map_err(|e| AppError::Invalid(e.to_string()))?;
    tx.execute(
        &format!(
            "UPDATE {t} SET data = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), rev = rev + 1 WHERE id = ?1"
        ),
        params![id, body],
    )?;
    let out = get(&tx, t, id)?.ok_or_else(|| AppError::Invalid("record vanished".into()))?;
    tx.commit()?;
    Ok(out)
}

/// Set `value` at a JSON pointer, creating objects on the way; `null` removes the key.
fn set_pointer(root: &mut Value, pointer: &str, value: Value) -> AppResult<()> {
    let parts: Vec<String> = pointer
        .strip_prefix('/')
        .ok_or_else(|| AppError::Invalid(format!("bad pointer {pointer}")))?
        .split('/')
        .map(|p| p.replace("~1", "/").replace("~0", "~"))
        .collect();
    let (last, path) = parts.split_last().ok_or_else(|| AppError::Invalid("empty pointer".into()))?;
    let mut cur = root;
    for key in path {
        if !cur.is_object() {
            return Err(AppError::Invalid(format!("{pointer}: not an object")));
        }
        cur = cur.as_object_mut().unwrap().entry(key.clone()).or_insert_with(|| Value::Object(Default::default()));
        if cur.is_null() {
            *cur = Value::Object(Default::default());
        }
    }
    let obj = cur.as_object_mut().ok_or_else(|| AppError::Invalid(format!("{pointer}: not an object")))?;
    if value.is_null() {
        obj.remove(last);
    } else {
        obj.insert(last.clone(), value);
    }
    Ok(())
}

/// Soft delete (kept for sync and undo).
pub fn delete(db: &Db, t: &str, id: &str) -> AppResult<()> {
    let t = table(t)?;
    let conn = db.0.lock().unwrap();
    conn.execute(
        &format!(
            "UPDATE {t} SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), rev = rev + 1 WHERE id = ?1"
        ),
        [id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(id: &str, parent: Option<&str>, data: Value) -> RecordInput {
        RecordInput { id: id.into(), parent_id: parent.map(Into::into), data, position: 0.0 }
    }

    #[test]
    fn upsert_list_delete() {
        let db = Db::in_memory().unwrap();
        upsert(&db, "databases", input("db1", None, json!({"name": "Projects"}))).unwrap();
        let a = upsert(&db, "pages", input("p1", Some("db1"), json!({"title": "A"}))).unwrap();
        let b = upsert(&db, "pages", input("p2", Some("db1"), json!({"title": "B"}))).unwrap();
        assert_eq!(a.data["seq"], 1);
        assert_eq!(b.data["seq"], 2);
        assert_eq!(a.rev, 1);

        let a2 = upsert(&db, "pages", input("p1", Some("db1"), json!({"title": "A2", "seq": 1}))).unwrap();
        assert_eq!(a2.rev, 2);
        assert_eq!(a2.data["title"], "A2");

        assert_eq!(list(&db, "pages", Some("db1")).unwrap().len(), 2);
        delete(&db, "pages", "p2").unwrap();
        assert_eq!(list(&db, "pages", Some("db1")).unwrap().len(), 1);
    }

    #[test]
    fn patch_keeps_other_writers_fields() {
        let db = Db::in_memory().unwrap();
        upsert(&db, "pages", input("p1", None, json!({"title": "A", "props": {"status": "s1", "due": {"start": "2026-01-01"}}}))).unwrap();
        // Another writer changes status after our copy was loaded.
        upsert(&db, "pages", input("p1", None, json!({"title": "A", "seq": 1, "props": {"status": "s2", "due": {"start": "2026-01-01"}}}))).unwrap();
        let mut set = serde_json::Map::new();
        set.insert("/props/due".into(), json!({"start": "2026-02-01"}));
        set.insert("/props/a~1b".into(), json!(1));
        set.insert("/icon".into(), Value::Null);
        let p = patch(&db, "pages", "p1", set).unwrap();
        assert_eq!(p.data["props"]["status"], "s2");
        assert_eq!(p.data["props"]["due"], json!({"start": "2026-02-01"}));
        assert_eq!(p.data["props"]["a/b"], 1);
        assert_eq!(p.rev, 3);

        let mut del = serde_json::Map::new();
        del.insert("/props/due".into(), Value::Null);
        assert!(patch(&db, "pages", "p1", del).unwrap().data["props"].get("due").is_none());
        assert!(patch(&db, "pages", "nope", serde_json::Map::new()).is_err());
    }

    #[test]
    fn rejects_unknown_table() {
        let db = Db::in_memory().unwrap();
        assert!(list(&db, "settings; DROP TABLE pages", None).is_err());
    }
}
