//! SQLite storage. One file in the app data dir, WAL mode, ordered migrations.

mod migrations;

use rusqlite::Connection;
use std::path::Path;
use std::sync::Mutex;

use crate::error::AppResult;

pub struct Db(pub Mutex<Connection>);

/// Schema version this build creates and expects.
pub fn schema_version() -> i64 {
    migrations::LATEST
}

/// `VACUUM INTO` writes a consistent snapshot even while the MCP server is writing.
fn backup(conn: &Connection, to: &Path) -> AppResult<()> {
    let tmp = to.with_extension("db.tmp");
    let _ = std::fs::remove_file(&tmp);
    conn.execute("VACUUM INTO ?1", [tmp.to_string_lossy()])?;
    std::fs::rename(&tmp, to)?;
    Ok(())
}

impl Db {
    pub fn open(dir: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(dir)?;
        let mut conn = Connection::open(dir.join("providence.db"))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        // The app and the MCP server (a second process) share this file.
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let current = migrations::version(&conn)?;
        if current > 0 && current < migrations::LATEST {
            // An update is about to change the schema: keep a copy of the data as it was.
            let to = dir.join(format!("providence.pre-schema-{}.db", migrations::LATEST));
            if let Err(e) = backup(&conn, &to) {
                eprintln!("PROVIDENCE: backup before migration failed: {e}");
            }
        }
        migrations::run(&mut conn)?;
        Ok(Self(Mutex::new(conn)))
    }

    /// Consistent copy of the whole database to `to` (replaced if it exists).
    pub fn backup_to(&self, to: &Path) -> AppResult<()> {
        let conn = self.0.lock().unwrap();
        backup(&conn, to)
    }

    /// Changes whenever another connection (the MCP server) commits to the file.
    pub fn data_version(&self) -> AppResult<i64> {
        let conn = self.0.lock().unwrap();
        Ok(conn.pragma_query_value(None, "data_version", |r| r.get(0))?)
    }

    /// A fresh, migrated database in memory (tests).
    pub fn in_memory() -> AppResult<Self> {
        let mut conn = Connection::open_in_memory()?;
        migrations::run(&mut conn)?;
        Ok(Self(Mutex::new(conn)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backs_up() {
        let dir = std::env::temp_dir().join(format!("providence-test-{}", std::process::id()));
        let db = Db::open(&dir).unwrap();
        db.0.lock().unwrap().execute("INSERT INTO settings (key, value) VALUES ('k', 'v')", []).unwrap();
        let to = dir.join("copy.db");
        db.backup_to(&to).unwrap();
        db.backup_to(&to).unwrap(); // replaces
        let copy = Connection::open(&to).unwrap();
        let v: String = copy.query_row("SELECT value FROM settings WHERE key = 'k'", [], |r| r.get(0)).unwrap();
        assert_eq!(v, "v");
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
