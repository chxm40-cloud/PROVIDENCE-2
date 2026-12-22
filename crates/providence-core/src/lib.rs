//! Shared core of PROVIDENCE: the SQLite store, the record tables, settings, the MCP
//! tools and offline-first sync. Used by the desktop app (`src-tauri`) and the headless
//! server (`crates/providence-server`), so both read and write the same schema.

pub mod db;
pub mod error;
pub mod mcp;
pub mod records;
pub mod settings;
pub mod sync;
