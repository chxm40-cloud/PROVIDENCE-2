//! Ordered schema migrations, tracked with `PRAGMA user_version`.
//!
//! Conventions for every synced table (see docs/ARCHITECTURE.md):
//! `id TEXT PRIMARY KEY` (UUIDv7), `created_at`, `updated_at`, `deleted_at`, `rev`.
//! Never edit a shipped migration; append a new one.

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

const MIGRATIONS: &[&str] = &[
    // 1: app settings (key/value, device-local, not synced)
    r#"
    CREATE TABLE settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    "#,
    // 2: Notion-style databases. Every table has the same sync-ready shape:
    // `parent_id` (owning database), `data` (JSON body), soft delete and a revision.
    r#"
    CREATE TABLE databases (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE properties (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT REFERENCES databases(id),
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE views (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT REFERENCES databases(id),
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE pages (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT REFERENCES databases(id),
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX properties_parent ON properties(parent_id) WHERE deleted_at IS NULL;
    CREATE INDEX views_parent ON views(parent_id) WHERE deleted_at IS NULL;
    CREATE INDEX pages_parent ON pages(parent_id) WHERE deleted_at IS NULL;
    "#,
    // 3: canvas blocks. `parent_id` is the page (or, later, dashboard) they live on.
    r#"
    CREATE TABLE blocks (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX blocks_parent ON blocks(parent_id) WHERE deleted_at IS NULL;
    "#,
    // 4: Inbox. Items filed by Claude (through the MCP server) or by hand, reviewed by
    // the user and accepted into projects or dismissed.
    r#"
    CREATE TABLE inbox (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX inbox_source_ref ON inbox(json_extract(data, '$.source.ref'));
    "#,
    // 5: dashboards (standalone canvases; their blocks live in `blocks`) and devices
    // (PLC connections with their tag lists).
    r#"
    CREATE TABLE dashboards (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE devices (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    "#,
    // 6: production tracking watchlist. One row per item or production order number the
    // user follows; Claude desktop fills `data.orders` with Business Central snapshots.
    r#"
    CREATE TABLE tracking (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    "#,
    // 7: late-work alert marks. One row per alert key (`page:<id>`, `order:<no>`,
    // `inbox:<id>`) holding acknowledge / snooze / notified state, plus a `config` row.
    r#"
    CREATE TABLE alerts (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    "#,
    // 8: project BOMs. Per project page (parent_id): a `custom` row with the user's own BOM
    // table, and a `bc` row with a Business Central item number whose BOM Claude fills in.
    r#"
    CREATE TABLE boms (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    "#,
    // 9: audit log of every write to a device (dashboard controls). Append-only and
    // device-local: not a synced record table.
    r#"
    CREATE TABLE write_log (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        ts          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        device_id   TEXT NOT NULL,
        device_name TEXT NOT NULL DEFAULT '',
        tag_id      TEXT NOT NULL,
        tag_name    TEXT NOT NULL DEFAULT '',
        target      TEXT NOT NULL DEFAULT '',
        value       REAL,
        ok          INTEGER NOT NULL,
        error       TEXT,
        source      TEXT,
        user        TEXT
    );
    CREATE INDEX write_log_ts ON write_log(ts);
    "#,
    // 10: offline-first sync. `sync_log` holds one row per changed record, re-numbered on
    // every write by the triggers below (delete + insert rather than INSERT OR REPLACE,
    // which an outer statement's ON CONFLICT would override), so "everything after seq N" is exactly what a
    // peer hasn't seen yet. Existing rows are logged once so a first sync sends them all.
    // `sync_state` keeps per-remote cursors. Both are local to each copy, never synced.
    r#"
    CREATE TABLE sync_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        tbl TEXT NOT NULL,
        id  TEXT NOT NULL,
        UNIQUE (tbl, id)
    );
    CREATE TABLE sync_state (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TRIGGER sync_databases_ins AFTER INSERT ON databases BEGIN DELETE FROM sync_log WHERE tbl = 'databases' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('databases', NEW.id); END;
    CREATE TRIGGER sync_databases_upd AFTER UPDATE ON databases BEGIN DELETE FROM sync_log WHERE tbl = 'databases' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('databases', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'databases', id FROM databases;
    CREATE TRIGGER sync_properties_ins AFTER INSERT ON properties BEGIN DELETE FROM sync_log WHERE tbl = 'properties' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('properties', NEW.id); END;
    CREATE TRIGGER sync_properties_upd AFTER UPDATE ON properties BEGIN DELETE FROM sync_log WHERE tbl = 'properties' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('properties', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'properties', id FROM properties;
    CREATE TRIGGER sync_views_ins AFTER INSERT ON views BEGIN DELETE FROM sync_log WHERE tbl = 'views' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('views', NEW.id); END;
    CREATE TRIGGER sync_views_upd AFTER UPDATE ON views BEGIN DELETE FROM sync_log WHERE tbl = 'views' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('views', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'views', id FROM views;
    CREATE TRIGGER sync_pages_ins AFTER INSERT ON pages BEGIN DELETE FROM sync_log WHERE tbl = 'pages' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('pages', NEW.id); END;
    CREATE TRIGGER sync_pages_upd AFTER UPDATE ON pages BEGIN DELETE FROM sync_log WHERE tbl = 'pages' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('pages', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'pages', id FROM pages;
    CREATE TRIGGER sync_blocks_ins AFTER INSERT ON blocks BEGIN DELETE FROM sync_log WHERE tbl = 'blocks' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('blocks', NEW.id); END;
    CREATE TRIGGER sync_blocks_upd AFTER UPDATE ON blocks BEGIN DELETE FROM sync_log WHERE tbl = 'blocks' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('blocks', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'blocks', id FROM blocks;
    CREATE TRIGGER sync_inbox_ins AFTER INSERT ON inbox BEGIN DELETE FROM sync_log WHERE tbl = 'inbox' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('inbox', NEW.id); END;
    CREATE TRIGGER sync_inbox_upd AFTER UPDATE ON inbox BEGIN DELETE FROM sync_log WHERE tbl = 'inbox' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('inbox', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'inbox', id FROM inbox;
    CREATE TRIGGER sync_dashboards_ins AFTER INSERT ON dashboards BEGIN DELETE FROM sync_log WHERE tbl = 'dashboards' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('dashboards', NEW.id); END;
    CREATE TRIGGER sync_dashboards_upd AFTER UPDATE ON dashboards BEGIN DELETE FROM sync_log WHERE tbl = 'dashboards' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('dashboards', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'dashboards', id FROM dashboards;
    CREATE TRIGGER sync_devices_ins AFTER INSERT ON devices BEGIN DELETE FROM sync_log WHERE tbl = 'devices' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('devices', NEW.id); END;
    CREATE TRIGGER sync_devices_upd AFTER UPDATE ON devices BEGIN DELETE FROM sync_log WHERE tbl = 'devices' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('devices', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'devices', id FROM devices;
    CREATE TRIGGER sync_tracking_ins AFTER INSERT ON tracking BEGIN DELETE FROM sync_log WHERE tbl = 'tracking' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('tracking', NEW.id); END;
    CREATE TRIGGER sync_tracking_upd AFTER UPDATE ON tracking BEGIN DELETE FROM sync_log WHERE tbl = 'tracking' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('tracking', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'tracking', id FROM tracking;
    CREATE TRIGGER sync_alerts_ins AFTER INSERT ON alerts BEGIN DELETE FROM sync_log WHERE tbl = 'alerts' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('alerts', NEW.id); END;
    CREATE TRIGGER sync_alerts_upd AFTER UPDATE ON alerts BEGIN DELETE FROM sync_log WHERE tbl = 'alerts' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('alerts', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'alerts', id FROM alerts;
    CREATE TRIGGER sync_boms_ins AFTER INSERT ON boms BEGIN DELETE FROM sync_log WHERE tbl = 'boms' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('boms', NEW.id); END;
    CREATE TRIGGER sync_boms_upd AFTER UPDATE ON boms BEGIN DELETE FROM sync_log WHERE tbl = 'boms' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('boms', NEW.id); END;
    INSERT INTO sync_log (tbl, id) SELECT 'boms', id FROM boms;
    "#,
    // 11: page templates (parent_id: the database they belong to; data holds the page and
    // a copy of its canvas) and personal finance (parent_id null: an account; parent_id
    // an account id: one balance check-in). Both synced like the other record tables.
    r#"
    CREATE TABLE templates (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE TRIGGER sync_templates_ins AFTER INSERT ON templates BEGIN DELETE FROM sync_log WHERE tbl = 'templates' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('templates', NEW.id); END;
    CREATE TRIGGER sync_templates_upd AFTER UPDATE ON templates BEGIN DELETE FROM sync_log WHERE tbl = 'templates' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('templates', NEW.id); END;
    CREATE TABLE finance (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE TRIGGER sync_finance_ins AFTER INSERT ON finance BEGIN DELETE FROM sync_log WHERE tbl = 'finance' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('finance', NEW.id); END;
    CREATE TRIGGER sync_finance_upd AFTER UPDATE ON finance BEGIN DELETE FROM sync_log WHERE tbl = 'finance' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('finance', NEW.id); END;
    "#,
    // 12: project tasks (parent_id: the project page). Synced like the other record tables.
    r#"
    CREATE TABLE tasks (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX tasks_parent ON tasks (parent_id);
    CREATE TRIGGER sync_tasks_ins AFTER INSERT ON tasks BEGIN DELETE FROM sync_log WHERE tbl = 'tasks' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('tasks', NEW.id); END;
    CREATE TRIGGER sync_tasks_upd AFTER UPDATE ON tasks BEGIN DELETE FROM sync_log WHERE tbl = 'tasks' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('tasks', NEW.id); END;
    "#,
    // 13: files on a page's Documentation tab (parent_id: the page). `data` holds the name, type,
    // size, category and where the file is stored; the file itself stays on this PC. Synced like the other record tables.
    r#"
    CREATE TABLE documents (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT,
        data       TEXT NOT NULL DEFAULT '{}',
        position   REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        rev        INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX documents_parent ON documents (parent_id);
    CREATE TRIGGER sync_documents_ins AFTER INSERT ON documents BEGIN DELETE FROM sync_log WHERE tbl = 'documents' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('documents', NEW.id); END;
    CREATE TRIGGER sync_documents_upd AFTER UPDATE ON documents BEGIN DELETE FROM sync_log WHERE tbl = 'documents' AND id = NEW.id; INSERT INTO sync_log (tbl, id) VALUES ('documents', NEW.id); END;
    "#,
];

/// Schema version this build creates.
pub const LATEST: i64 = MIGRATIONS.len() as i64;

pub fn version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.pragma_query_value(None, "user_version", |r| r.get(0))?)
}

pub fn run(conn: &mut Connection) -> AppResult<()> {
    let current = version(conn)?;
    if current > LATEST {
        // Written by a newer PROVIDENCE: this build doesn't know those tables or shapes,
        // and writing to it could damage data the newer version relies on.
        return Err(AppError::Invalid(format!(
            "This database was created by a newer version of PROVIDENCE (schema {current}, this build knows {LATEST}). Install the latest version."
        )));
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_newer_schema() {
        let mut conn = Connection::open_in_memory().unwrap();
        run(&mut conn).unwrap();
        assert_eq!(version(&conn).unwrap(), LATEST);
        run(&mut conn).unwrap(); // idempotent
        conn.pragma_update(None, "user_version", LATEST + 1).unwrap();
        assert!(run(&mut conn).is_err());
    }
}
