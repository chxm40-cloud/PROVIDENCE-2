//! Local MCP server for the Claude desktop app.
//!
//! `providence.exe --mcp` speaks the Model Context Protocol over stdio (newline-delimited
//! JSON-RPC 2.0). Claude desktop starts it as a subprocess, so no API key is involved:
//! Claude reads mail, Teams and Business Central through its own connectors and files
//! what it finds into PROVIDENCE through the tools below. It opens the same SQLite file
//! as the app (WAL mode), and the app picks up changes by polling `PRAGMA data_version`.
//!
//! Nothing but protocol messages may be written to stdout; diagnostics go to stderr.

pub mod bom;
pub mod build;
pub mod tools;
pub mod tracking;

use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;

use crate::db::Db;

pub const SERVER_NAME: &str = "providence";
const PROTOCOLS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS: &str = "PROVIDENCE is the user's local project tracker (Notion-style). \
Projects live in the 'Projects' database; each project page has properties (Status, Priority, \
Timeline, Progress, …) and a canvas of blocks with notes. \
When you find actionable work for the user in mail, Teams, meetings or Business Central, file it \
with create_inbox_item and always pass source_ref (the message/item id) so repeated scans do not \
create duplicates. To suggest a new project, file it with kind 'project'; never create projects directly. \
The user reviews the Inbox in the app and accepts items into projects; do not \
change project properties unless the user asks. Refer to projects by title or unique id (e.g. PRJ-4). \
The user also tracks production orders and items in Planning → Tracking: list_tracking_requests says which \
numbers to refresh and how; read them from Business Central (read only, never write to BC) and store them with \
save_tracking_snapshot. A tracked number can be linked to a project (link_tracking_to_project, only when the user \
asks); get_project then lists its production orders. \
When the user wants a CODESYS program or a SolidWorks part made from a page, call get_build_context first and follow its steps; \
add_model_to_page shows an exported 3D model on a page.";

/// Fill `{COMPANY_ORDER}` in a Business Central procedure with the companies set in
/// Settings → Business Central, in the order to try them.
pub(crate) fn with_companies(db: &Db, text: &str) -> String {
    let names: Vec<String> = crate::settings::bc_companies(db).iter().map(|c| format!("'{c}'")).collect();
    let order = match names.as_slice() {
        [] => "call list_companies and look in each company in turn until the number is found".to_string(),
        [one] => format!("use {one}"),
        [first, rest @ ..] => format!("look in {first} first; if the number is not found there, try {} in that order", rest.join(", then ")),
    };
    text.replace("{COMPANY_ORDER}", &order)
}

/// Where the app keeps its data. Mirrors Tauri's `app_data_dir()` for the bundle
/// identifier, so the app and the MCP server open the same database.
pub fn data_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("PROVIDENCE_DATA_DIR") {
        return PathBuf::from(d);
    }
    const ID: &str = "com.providence.app";
    #[cfg(windows)]
    if let Some(a) = std::env::var_os("APPDATA") {
        return PathBuf::from(a).join(ID);
    }
    #[cfg(target_os = "macos")]
    if let Some(h) = std::env::var_os("HOME") {
        return PathBuf::from(h).join("Library/Application Support").join(ID);
    }
    if let Some(x) = std::env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(x).join(ID);
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap_or_default();
    PathBuf::from(home).join(".local/share").join(ID)
}

/// Run the stdio server until stdin closes. Returns the process exit code.
pub fn serve() -> i32 {
    let db = match Db::open(&data_dir()) {
        Ok(db) => db,
        Err(e) => {
            eprintln!("providence-mcp: cannot open database: {e}");
            return 1;
        }
    };
    eprintln!("providence-mcp: serving {}", data_dir().display());
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(Value::Array(batch)) => {
                let r: Vec<Value> = batch.into_iter().filter_map(|m| handle(&db, m)).collect();
                (!r.is_empty()).then(|| Value::Array(r))
            }
            Ok(msg) => handle(&db, msg),
            Err(e) => Some(error(Value::Null, -32700, &format!("parse error: {e}"))),
        };
        if let Some(r) = reply {
            if writeln!(out, "{r}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    }
    0
}

fn error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

/// Handle one message. Notifications (no id) get no reply.
pub fn handle(db: &Db, msg: Value) -> Option<Value> {
    let method = msg.get("method").and_then(Value::as_str).unwrap_or_default().to_string();
    let id = msg.get("id").cloned();
    let params = msg.get("params").cloned().unwrap_or(json!({}));
    let id = match id {
        Some(id) if !id.is_null() => id,
        _ => return None, // notification (e.g. notifications/initialized)
    };
    Some(match method.as_str() {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOLS[0]);
            let version = if PROTOCOLS.contains(&asked) { asked } else { PROTOCOLS[0] };
            let client = params
                .pointer("/clientInfo/name")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string();
            tools::touch(db, &client);
            ok(
                id,
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": { "listChanged": false }, "prompts": { "listChanged": false } },
                    "serverInfo": { "name": SERVER_NAME, "title": "PROVIDENCE", "version": env!("CARGO_PKG_VERSION") },
                    "instructions": INSTRUCTIONS,
                }),
            )
        }
        "ping" => ok(id, json!({})),
        "tools/list" => ok(id, json!({ "tools": tools::definitions() })),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            tools::touch(db, "");
            match tools::call(db, name, &args) {
                Ok(v) => ok(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&v).unwrap_or_default() }],
                        "isError": false,
                    }),
                ),
                // Tool errors go back to the model as results so it can correct itself.
                Err(e) => ok(id, json!({ "content": [{ "type": "text", "text": e }], "isError": true })),
            }
        }
        "prompts/list" => ok(id, json!({ "prompts": tools::prompts() })),
        "prompts/get" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match tools::prompt(name, &args) {
                Some(p) => ok(id, p),
                None => error(id, -32602, &format!("unknown prompt {name}")),
            }
        }
        "resources/list" => ok(id, json!({ "resources": [] })),
        _ => error(id, -32601, &format!("method not found: {method}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rpc(db: &Db, method: &str, params: Value) -> Value {
        handle(db, json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })).unwrap()
    }

    #[test]
    fn handshake_and_listing() {
        let db = Db::in_memory().unwrap();
        let init = rpc(&db, "initialize", json!({ "protocolVersion": "2025-06-18", "clientInfo": { "name": "claude-ai" } }));
        assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
        assert!(handle(&db, json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none());
        let tools = rpc(&db, "tools/list", json!({}));
        assert!(tools["result"]["tools"].as_array().unwrap().len() >= 10);
        let unknown = rpc(&db, "nope", json!({}));
        assert_eq!(unknown["error"]["code"], -32601);
        let bad = rpc(&db, "tools/call", json!({ "name": "get_project", "arguments": { "project": "missing" } }));
        assert_eq!(bad["result"]["isError"], true);
    }

    #[test]
    fn company_order_follows_settings() {
        let db = Db::in_memory().unwrap();
        assert!(with_companies(&db, "Otherwise {COMPANY_ORDER}.").contains("list_companies"));
        crate::settings::set(&db, "bcCompanies", "Acme Ltd\nAcme Holding").unwrap();
        assert_eq!(
            with_companies(&db, "Otherwise {COMPANY_ORDER}."),
            "Otherwise look in 'Acme Ltd' first; if the number is not found there, try 'Acme Holding' in that order."
        );
    }
}
