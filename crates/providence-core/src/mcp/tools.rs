//! MCP tools and prompts. Every tool reads or writes the generic record tables, using
//! the same JSON shapes as the frontend (see src/features/database/types.ts).

use serde_json::{json, Map, Value};
use std::collections::HashMap;

use crate::db::Db;
use crate::records::{self, Record, RecordInput};

pub(super) type R<T> = Result<T, String>;

// ── Schema helpers ───────────────────────────────────────────────────────────

pub(super) fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string).filter(|x| !x.trim().is_empty())
}

fn list(db: &Db, t: &str, parent: Option<&str>) -> R<Vec<Record>> {
    records::list(db, t, parent).map_err(|e| e.to_string())
}

fn upsert(db: &Db, t: &str, id: String, parent: Option<String>, data: Value, position: f64) -> R<Record> {
    records::upsert(db, t, RecordInput { id, parent_id: parent, data, position }).map_err(|e| e.to_string())
}

/// UUIDv7: 48-bit unix ms timestamp, version and variant bits, random rest.
pub fn uuidv7() -> String {
    use std::hash::{BuildHasher, Hasher};
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
    let r1 = h.finish();
    h.write_u64(ms);
    let r2 = h.finish();
    let mut b = [0u8; 16];
    b[..6].copy_from_slice(&ms.to_be_bytes()[2..]);
    b[6..14].copy_from_slice(&r1.to_be_bytes());
    b[14..].copy_from_slice(&r2.to_be_bytes()[..2]);
    b[6] = (b[6] & 0x0f) | 0x70;
    b[8] = (b[8] & 0x3f) | 0x80;
    let x: String = b.iter().map(|v| format!("{v:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &x[..8], &x[8..12], &x[12..16], &x[16..20], &x[20..])
}

/// Record that Claude talked to us (shown on Home). Best effort.
pub fn touch(db: &Db, client: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES ('mcp.lastSeen', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [],
    );
    if !client.is_empty() {
        let _ = conn.execute(
            "INSERT INTO settings (key, value) VALUES ('mcp.client', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [client],
        );
    }
}

pub(super) struct Model {
    databases: Vec<Record>,
    props: HashMap<String, Vec<Record>>, // database id → properties
    pages: Vec<Record>,
}

impl Model {
    pub(super) fn load(db: &Db) -> R<Self> {
        let databases = list(db, "databases", None)?;
        let mut props: HashMap<String, Vec<Record>> = HashMap::new();
        for p in list(db, "properties", None)? {
            props.entry(p.parent_id.clone().unwrap_or_default()).or_default().push(p);
        }
        Ok(Self { databases, props, pages: list(db, "pages", None)? })
    }

    fn database(&self, key: &str) -> R<&Record> {
        let k = key.trim().to_lowercase();
        self.databases
            .iter()
            .find(|d| d.id == key || s(&d.data, "name").map(|n| n.to_lowercase()) == Some(k.clone()))
            .ok_or_else(|| {
                let names: Vec<String> = self.databases.iter().filter_map(|d| s(&d.data, "name")).collect();
                if names.is_empty() {
                    "No databases yet. Open PROVIDENCE once so it can create the Projects database.".to_string()
                } else {
                    format!("No database named '{key}'. Available: {}", names.join(", "))
                }
            })
    }

    fn props_of(&self, db_id: &str) -> &[Record] {
        self.props.get(db_id).map(Vec::as_slice).unwrap_or(&[])
    }

    fn db_name(&self, db_id: &str) -> String {
        self.databases.iter().find(|d| d.id == db_id).and_then(|d| s(&d.data, "name")).unwrap_or_default()
    }

    fn unique_id(&self, page: &Record) -> Option<String> {
        let db_id = page.parent_id.as_deref()?;
        let p = self.props_of(db_id).iter().find(|p| s(&p.data, "type").as_deref() == Some("unique_id"))?;
        let prefix = p.data.pointer("/config/prefix").and_then(Value::as_str).unwrap_or("");
        let seq = page.data.get("seq").and_then(Value::as_i64)?;
        Some(if prefix.is_empty() { seq.to_string() } else { format!("{prefix}-{seq}") })
    }

    /// Resolve a page by id, unique id ("PRJ-4") or title (exact, then unique partial match).
    pub(super) fn page(&self, key: &str, db_id: Option<&str>) -> R<&Record> {
        let pool: Vec<&Record> = self.pages.iter().filter(|p| db_id.map_or(true, |d| p.parent_id.as_deref() == Some(d))).collect();
        let k = key.trim().to_lowercase();
        if let Some(p) = pool.iter().find(|p| p.id == key) {
            return Ok(p);
        }
        if let Some(p) = pool.iter().find(|p| self.unique_id(p).map(|u| u.to_lowercase()) == Some(k.clone())) {
            return Ok(p);
        }
        let title = |p: &Record| s(&p.data, "title").unwrap_or_default().to_lowercase();
        if let Some(p) = pool.iter().find(|p| title(p) == k) {
            return Ok(p);
        }
        let partial: Vec<&&Record> = pool.iter().filter(|p| title(p).contains(&k)).collect();
        match partial.len() {
            1 => Ok(partial[0]),
            0 => Err(format!("No page matches '{key}'. Use search_pages or list_projects to find it.")),
            _ => Err(format!(
                "'{key}' matches several pages: {}. Be more specific or pass the id.",
                partial.iter().take(8).map(|p| format!("\"{}\"", s(&p.data, "title").unwrap_or_default())).collect::<Vec<_>>().join(", ")
            )),
        }
    }

    fn page_title(&self, id: &str) -> String {
        self.pages.iter().find(|p| p.id == id).and_then(|p| s(&p.data, "title")).unwrap_or_else(|| id.to_string())
    }

    /// Human-readable value of one property.
    fn value(&self, page: &Record, prop: &Record) -> Value {
        let ty = s(&prop.data, "type").unwrap_or_default();
        let raw = page.data.pointer(&format!("/props/{}", prop.id)).cloned().unwrap_or(Value::Null);
        let opts = |key: &str| prop.data.pointer(&format!("/config/{key}")).and_then(Value::as_array).cloned().unwrap_or_default();
        let opt_name = |key: &str, id: &Value| {
            opts(key).iter().find(|o| o.get("id") == Some(id)).and_then(|o| o.get("name").cloned()).unwrap_or(Value::Null)
        };
        match ty.as_str() {
            "title" => page.data.get("title").cloned().unwrap_or(Value::Null),
            "status" => {
                let o = opts("statusOptions");
                match o.iter().find(|x| x.get("id") == Some(&raw)) {
                    Some(x) => json!({ "name": x["name"], "group": x["group"] }),
                    None => Value::Null,
                }
            }
            "select" => opt_name("options", &raw),
            "multi_select" => Value::Array(raw.as_array().cloned().unwrap_or_default().iter().map(|v| opt_name("options", v)).collect()),
            "relation" => Value::Array(
                raw.as_array().cloned().unwrap_or_default().iter().filter_map(Value::as_str).map(|id| json!(self.page_title(id))).collect(),
            ),
            "created_time" => json!(page.created_at),
            "last_edited_time" => json!(page.updated_at),
            "unique_id" => self.unique_id(page).map(Value::from).unwrap_or(Value::Null),
            "formula" | "rollup" | "button" | "created_by" | "last_edited_by" => Value::Null,
            _ => raw,
        }
    }

    fn summary(&self, page: &Record) -> Value {
        let db_id = page.parent_id.clone().unwrap_or_default();
        let mut props = Map::new();
        for p in self.props_of(&db_id) {
            let ty = s(&p.data, "type").unwrap_or_default();
            if matches!(ty.as_str(), "title" | "formula" | "rollup" | "button" | "created_by" | "last_edited_by") {
                continue;
            }
            let v = self.value(page, p);
            if !v.is_null() && v != json!([]) && v != json!("") {
                props.insert(s(&p.data, "name").unwrap_or_default(), v);
            }
        }
        let mut v = json!({
            "id": page.id,
            "uniqueId": self.unique_id(page),
            "title": s(&page.data, "title").unwrap_or_default(),
            "database": self.db_name(&db_id),
            "properties": props,
            "updatedAt": page.updated_at,
        });
        // The project it is part of. A deleted parent leaves its id behind.
        if let Some(parent) = s(&page.data, "parent").and_then(|id| self.pages.iter().find(|p| p.id == id && p.parent_id == page.parent_id)) {
            v["parent"] = brief(parent);
        }
        // What has to be done first.
        let blockers: Vec<Value> = page.data["blockedBy"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|id| self.pages.iter().find(|p| Some(p.id.as_str()) == id.as_str() && p.parent_id == page.parent_id))
            .map(brief)
            .collect();
        if !blockers.is_empty() {
            v["blockedBy"] = json!(blockers);
        }
        v
    }

    /// The pages that wait for this one.
    fn blocks(&self, page: &Record) -> Vec<Value> {
        let waits = |p: &&Record| p.data["blockedBy"].as_array().is_some_and(|ids| ids.iter().any(|id| id.as_str() == Some(&page.id)));
        self.pages.iter().filter(|p| p.parent_id == page.parent_id && p.id != page.id).filter(waits).map(brief).collect()
    }

    /// The pages directly under a page (its sub-projects), in short.
    fn children(&self, page: &Record) -> Vec<Value> {
        self.pages
            .iter()
            .filter(|p| p.parent_id == page.parent_id && p.id != page.id && s(&p.data, "parent").as_deref() == Some(&page.id))
            .map(|p| {
                let v = self.summary(p);
                json!({ "id": v["id"], "uniqueId": v["uniqueId"], "title": v["title"], "properties": v["properties"] })
            })
            .collect()
    }
}

/// A page as a reference: enough to name it and look it up.
fn brief(page: &Record) -> Value {
    json!({ "id": page.id, "title": s(&page.data, "title").unwrap_or_default() })
}

fn strip_html(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    let mut tag = String::new();
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                tag.clear();
            }
            '>' if in_tag => {
                in_tag = false;
                let t = tag.trim_start_matches('/').split_whitespace().next().unwrap_or("").to_lowercase();
                if matches!(t.as_str(), "p" | "li" | "br" | "h1" | "h2" | "h3" | "blockquote" | "pre" | "div")
                    && !out.ends_with('\n')
                    && !out.ends_with("] ")
                    && !out.ends_with("- ")
                {
                    out.push('\n');
                }
                if t == "li" && !tag.starts_with('/') {
                    out.push_str(if tag.contains("data-checked=\"true\"") { "[x] " } else if tag.contains("data-checked") { "[ ] " } else { "- " });
                }
            }
            _ if in_tag => tag.push(c),
            _ => out.push(c),
        }
    }
    let out = out.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    out.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).collect::<Vec<_>>().join("\n")
}

fn escape_html(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Every block of a canvas in reading order, each container followed by what is inside it.
/// The flag says the block, or a container around it, is marked "don't share".
pub(super) fn page_blocks(db: &Db, page_id: &str) -> R<Vec<(Record, bool)>> {
    fn walk(db: &Db, parent: &str, private: bool, depth: usize, out: &mut Vec<(Record, bool)>) -> R<()> {
        let mut blocks = list(db, "blocks", Some(parent))?;
        blocks.sort_by(|a, b| a.position.partial_cmp(&b.position).unwrap_or(std::cmp::Ordering::Equal));
        for b in blocks {
            let private = private || b.data.pointer("/data/private").and_then(Value::as_bool) == Some(true);
            let inner: Vec<String> = match b.data["type"].as_str() {
                Some("section" | "scroll") => vec![b.id.clone()],
                Some("tabs") => tabs(&b.data["data"]).iter().filter_map(|t| s(t, "id")).map(|t| format!("{}.{t}", b.id)).collect(),
                _ => Vec::new(),
            };
            out.push((b, private));
            if depth < 8 {
                for i in inner {
                    walk(db, &i, private, depth + 1, out)?;
                }
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(db, page_id, false, 0, &mut out)?;
    Ok(out)
}

fn tabs(data: &Value) -> Vec<Value> {
    data.get("tabs").and_then(Value::as_array).cloned().unwrap_or_default()
}

/// Plain text of a page's canvas blocks, top to bottom.
fn page_text(db: &Db, page_id: &str) -> R<Vec<Value>> {
    Ok(page_blocks(db, page_id)?
        .iter()
        .filter_map(|(b, private)| {
            let ty = s(&b.data, "type")?;
            let d = b.data.get("data").cloned().unwrap_or(json!({}));
            let text = match ty.as_str() {
                "text" => strip_html(d.get("html").and_then(Value::as_str).unwrap_or("")),
                "callout" => s(&d, "text").unwrap_or_default(),
                "bookmark" => s(&d, "url").unwrap_or_default(),
                "file" | "model" => s(&d, "name").unwrap_or_default(),
                "latex" => s(&d, "tex").unwrap_or_default(),
                "section" => s(&d, "title").unwrap_or_default(),
                "tabs" => tabs(&d).iter().filter_map(|t| s(t, "name")).collect::<Vec<_>>().join(" | "),
                "table" => d
                    .get("rows")
                    .and_then(Value::as_array)
                    .map(|rows| {
                        let line = |r: &Value| r.as_array().map(|c| c.iter().map(|v| v.as_str().unwrap_or("")).collect::<Vec<_>>().join(" | "));
                        rows.iter().filter_map(line).collect::<Vec<_>>().join("\n")
                    })
                    .unwrap_or_default(),
                "lua" => "(Lua script)".to_string(),
                _ => return None,
            };
            let mut out = json!({ "type": ty, "text": text });
            // The user marked it "don't share": fine to use here, not to pass on.
            if *private {
                out["private"] = json!(true);
            }
            (!text.is_empty()).then_some(out)
        })
        .collect())
}

/// Append a block of `size` (columns, rows) below everything else on a page's canvas.
pub(super) fn append_block(db: &Db, page_id: &str, ty: &str, size: (i64, i64), data: Value) -> R<Record> {
    let blocks = list(db, "blocks", Some(page_id))?;
    let bottom = blocks
        .iter()
        .filter_map(|b| {
            let l = b.data.get("layout")?;
            Some(l.get("y")?.as_f64()? + l.get("h")?.as_f64()?)
        })
        .fold(0.0, f64::max);
    upsert(
        db,
        "blocks",
        uuidv7(),
        Some(page_id.to_string()),
        json!({ "type": ty, "layout": { "x": 0, "y": bottom, "w": size.0, "h": size.1 }, "data": data }),
        bottom * 100.0,
    )
}

pub(super) fn append_text(db: &Db, page_id: &str, html: String) -> R<Record> {
    let lines = html.matches("<p>").count() + html.matches("<li").count();
    let h = (2 + lines as i64).clamp(3, 12);
    append_block(db, page_id, "text", (12, h), json!({ "html": html }))
}

pub(super) fn text_to_html(text: &str) -> String {
    text.split("\n\n")
        .map(|para| format!("<p>{}</p>", escape_html(para.trim()).replace('\n', "<br>")))
        .collect()
}

/// Parse a value given by Claude into the stored shape for a property type.
fn parse_value(prop: &Record, v: &Value) -> R<Value> {
    let ty = s(&prop.data, "type").unwrap_or_default();
    let name = s(&prop.data, "name").unwrap_or_default();
    let as_text = || match v {
        Value::String(t) => t.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    };
    let find_opt = |key: &str, want: &str| -> R<Value> {
        let opts = prop.data.pointer(&format!("/config/{key}")).and_then(Value::as_array).cloned().unwrap_or_default();
        opts.iter()
            .find(|o| o["name"].as_str().map(|n| n.eq_ignore_ascii_case(want.trim())).unwrap_or(false))
            .map(|o| o["id"].clone())
            .ok_or_else(|| {
                let names: Vec<&str> = opts.iter().filter_map(|o| o["name"].as_str()).collect();
                format!("'{want}' is not an option of {name}. Options: {}", names.join(", "))
            })
    };
    Ok(match ty.as_str() {
        "status" => find_opt("statusOptions", &as_text())?,
        "select" => {
            if v.is_null() || as_text().is_empty() {
                Value::Null
            } else {
                find_opt("options", &as_text())?
            }
        }
        "multi_select" => {
            let items: Vec<String> = match v {
                Value::Array(a) => a.iter().map(|x| x.as_str().unwrap_or_default().to_string()).collect(),
                _ => as_text().split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect(),
            };
            Value::Array(items.iter().map(|i| find_opt("options", i)).collect::<R<Vec<_>>>()?)
        }
        "number" => match v {
            Value::Number(_) => v.clone(),
            Value::Null => Value::Null,
            _ => {
                let t = as_text().trim().trim_end_matches('%').to_string();
                json!(t.parse::<f64>().map_err(|_| format!("{name} needs a number"))?)
            }
        },
        "checkbox" => json!(matches!(v, Value::Bool(true)) || matches!(as_text().to_lowercase().as_str(), "true" | "yes" | "1")),
        "date" => {
            let valid = |d: &str| d.len() >= 10 && d.as_bytes()[4] == b'-' && d.as_bytes()[7] == b'-';
            let (start, end) = match v {
                Value::Object(o) => (o.get("start").and_then(Value::as_str).map(str::to_string), o.get("end").and_then(Value::as_str).map(str::to_string)),
                Value::Null => return Ok(Value::Null),
                _ => {
                    let t = as_text();
                    match t.split_once("..") {
                        Some((a, b)) => (Some(a.trim().to_string()), Some(b.trim().to_string())),
                        None => (Some(t.trim().to_string()), None),
                    }
                }
            };
            let start = start.filter(|d| valid(d)).ok_or_else(|| format!("{name} needs a date like 2026-12-31 or 2026-12-01..2026-12-31"))?;
            match end.filter(|d| valid(d)) {
                Some(e) => json!({ "start": start, "end": e }),
                None => json!({ "start": start }),
            }
        }
        "text" | "url" | "email" | "phone" | "person" => json!(as_text()),
        other => return Err(format!("{name} is a {other} property and cannot be set from Claude.")),
    })
}

// ── Tool definitions ─────────────────────────────────────────────────────────

pub(super) fn tool(name: &str, title: &str, description: &str, props: Value, required: &[&str], read_only: bool) -> Value {
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": { "type": "object", "properties": props, "required": required },
        "annotations": { "readOnlyHint": read_only, "destructiveHint": false, "openWorldHint": false },
    })
}

pub fn definitions() -> Vec<Value> {
    let mut all = base_definitions();
    all.extend(super::tracking::definitions());
    all.extend(super::bom::definitions());
    all.extend(super::build::definitions());
    all
}

fn base_definitions() -> Vec<Value> {
    let page = json!({ "type": "string", "description": "Page id, unique id (e.g. PRJ-4) or title" });
    vec![
        tool("list_databases", "List databases", "List the databases in PROVIDENCE with their properties and option names.", json!({}), &[], true),
        tool(
            "list_projects",
            "List projects",
            "List projects with their properties (status, priority, timeline, progress…). Optionally filter.",
            json!({
                "status": { "type": "string", "description": "Status name (e.g. 'In progress') or group: todo, in_progress, complete, open (= not complete)" },
                "search": { "type": "string", "description": "Text to match in the title or text properties" },
            }),
            &[],
            true,
        ),
        tool("get_project", "Get project", "Get one project: all properties, its parent and sub-projects (children), what it waits for (blockedBy) and what waits for it (blocks), and the text of its page canvas (notes, to-dos). Notes with private: true are marked \"don't share\": never put them in anything meant for other people.", json!({ "project": page }), &["project"], true),
        tool(
            "search_pages",
            "Search pages",
            "Full-text search across all pages: titles, text properties and canvas notes.",
            json!({ "query": { "type": "string" }, "limit": { "type": "integer", "default": 20 } }),
            &["query"],
            true,
        ),
        tool("get_page", "Get page", "Get any page (from any database) with properties, its parent and sub-pages (children), and canvas text. Notes with private: true are marked \"don't share\": never put them in anything meant for other people.", json!({ "page": page }), &["page"], true),
        tool(
            "query_database",
            "Query database",
            "List the rows of a database, optionally filtered by text and by property values.",
            json!({
                "database": { "type": "string", "description": "Database name or id" },
                "search": { "type": "string" },
                "where": { "type": "object", "description": "Property name → value that must match (case-insensitive; for multi-select, contains)", "additionalProperties": true },
                "limit": { "type": "integer", "default": 50 },
            }),
            &["database"],
            true,
        ),
        tool(
            "create_inbox_item",
            "File a task in the Inbox",
            "File an actionable item found in mail, Teams, a meeting or Business Central into the PROVIDENCE Inbox for the user to review. \
             Always pass source_ref (the message or record id) so repeated scans skip items already filed.",
            json!({
                "title": { "type": "string", "description": "Short imperative task, e.g. 'Send calibration certificate to Acme'" },
                "body": { "type": "string", "description": "Context: who asked, what exactly, relevant quotes" },
                "source": { "type": "string", "enum": ["mail", "teams", "meeting", "business_central", "manual", "other"] },
                "source_ref": { "type": "string", "description": "Stable id of the source item, used to skip duplicates" },
                "source_url": { "type": "string", "description": "Link that opens the source (Outlook web link, Teams link…)" },
                "from": { "type": "string", "description": "Sender or requester" },
                "received_at": { "type": "string", "description": "ISO timestamp of the source item" },
                "due_date": { "type": "string", "description": "YYYY-MM-DD if a deadline is stated or clearly implied" },
                "project": { "type": "string", "description": "Best-matching existing project (title or unique id), if any" },
                "priority": { "type": "string", "enum": ["low", "medium", "high", "critical"] },
                "kind": {
                    "type": "string",
                    "enum": ["task", "project"],
                    "default": "task",
                    "description": "'project' when the source starts a new piece of work that fits none of the user's open projects \
                                    (a new customer order or RFQ, a new internal project). The title is then the proposed project name; \
                                    the user approves it in the Inbox before the project exists.",
                },
                "track": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "Production order or item numbers mentioned for a suggested project; tracked and linked to it when the user creates it",
                },
            }),
            &["title", "source"],
            false,
        ),
        tool(
            "list_inbox_items",
            "List Inbox items",
            "List items in the PROVIDENCE Inbox.",
            json!({ "status": { "type": "string", "enum": ["new", "accepted", "dismissed", "all"], "default": "new" } }),
            &[],
            true,
        ),
        tool(
            "list_alerts",
            "List late-work alerts",
            "List PROVIDENCE's alerts for late work: overdue and at-risk projects, pages, production orders and Inbox items, with \
             their reasons. Computed by the app (the same list as on Home), so `asOf` says when it last looked. Use it to write \
             follow-ups or a daily digest; acknowledging and snoozing stay with the user.",
            json!({ "state": { "type": "string", "enum": ["active", "all"], "default": "active", "description": "'active' leaves out acknowledged and snoozed alerts" } }),
            &[],
            true,
        ),
        tool(
            "update_project_property",
            "Update a project property",
            "Set one property of a project (or any page). Status/select take an option name; dates take YYYY-MM-DD or start..end. Only when the user asks.",
            json!({ "project": page, "property": { "type": "string", "description": "Property name, e.g. Status" }, "value": { "description": "New value" } }),
            &["project", "property", "value"],
            false,
        ),
        tool(
            "append_page_note",
            "Append a note to a page",
            "Append a note to the bottom of a page's canvas. Plain text; blank lines separate paragraphs. Optional to-do items become checkboxes.",
            json!({
                "page": page,
                "text": { "type": "string" },
                "todos": { "type": "array", "items": { "type": "string" }, "description": "Checkbox items to add under the note" },
            }),
            &["page"],
            false,
        ),
    ]
}

pub fn call(db: &Db, name: &str, a: &Value) -> R<Value> {
    if let Some(r) = super::tracking::call(db, name, a) {
        return r;
    }
    if let Some(r) = super::bom::call(db, name, a) {
        return r;
    }
    if let Some(r) = super::build::call(db, name, a) {
        return r;
    }
    match name {
        "list_databases" => {
            let m = Model::load(db)?;
            Ok(json!(m
                .databases
                .iter()
                .map(|d| {
                    let props: Vec<Value> = m
                        .props_of(&d.id)
                        .iter()
                        .map(|p| {
                            let opts: Vec<Value> = ["options", "statusOptions"]
                                .iter()
                                .flat_map(|k| p.data.pointer(&format!("/config/{k}")).and_then(Value::as_array).cloned().unwrap_or_default())
                                .map(|o| o["name"].clone())
                                .collect();
                            let mut v = json!({ "name": p.data["name"], "type": p.data["type"] });
                            if !opts.is_empty() {
                                v["options"] = json!(opts);
                            }
                            v
                        })
                        .collect();
                    let rows = m.pages.iter().filter(|p| p.parent_id.as_deref() == Some(&d.id)).count();
                    json!({ "id": d.id, "name": d.data["name"], "rows": rows, "properties": props })
                })
                .collect::<Vec<_>>()))
        }
        "list_projects" => {
            let mut args = a.clone();
            args["database"] = json!("Projects");
            let rows = call(db, "query_database", &args)?;
            let wanted = s(a, "status").map(|x| x.to_lowercase());
            let Some(w) = wanted else { return Ok(rows) };
            Ok(json!(rows
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|r| {
                    let st = &r["properties"]["Status"];
                    let group = st["group"].as_str().unwrap_or("todo");
                    let name = st["name"].as_str().unwrap_or("").to_lowercase();
                    match w.as_str() {
                        "open" => group != "complete",
                        "todo" | "in_progress" | "complete" => group == w,
                        _ => name == w,
                    }
                })
                .collect::<Vec<_>>()))
        }
        "query_database" => {
            let m = Model::load(db)?;
            let d = m.database(&s(a, "database").unwrap_or_default())?;
            let search = s(a, "search").map(|x| x.to_lowercase());
            let wh = a.get("where").and_then(Value::as_object).cloned().unwrap_or_default();
            let limit = a.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
            let out: Vec<Value> = m
                .pages
                .iter()
                .filter(|p| p.parent_id.as_deref() == Some(&d.id))
                .map(|p| m.summary(p))
                .filter(|v| search.as_ref().map_or(true, |q| v.to_string().to_lowercase().contains(q)))
                .filter(|v| {
                    wh.iter().all(|(k, want)| {
                        let have = v["properties"].as_object().and_then(|o| o.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, x)| x.clone()));
                        let want = want.as_str().map(str::to_lowercase).unwrap_or_else(|| want.to_string());
                        match have {
                            Some(Value::Array(items)) => items.iter().any(|i| i.as_str().map(str::to_lowercase) == Some(want.clone())),
                            Some(Value::Object(o)) => o.get("name").and_then(Value::as_str).map(str::to_lowercase) == Some(want.clone()),
                            Some(Value::String(t)) => t.to_lowercase() == want,
                            Some(other) => other.to_string().to_lowercase() == want,
                            None => false,
                        }
                    })
                })
                .take(limit)
                .collect();
            Ok(json!(out))
        }
        "get_project" | "get_page" => {
            let m = Model::load(db)?;
            let key = s(a, if name == "get_project" { "project" } else { "page" }).ok_or("missing page")?;
            let scope = if name == "get_project" { Some(m.database("Projects")?.id.clone()) } else { None };
            let page = m.page(&key, scope.as_deref())?;
            let mut v = m.summary(page);
            v["canvas"] = json!(page_text(db, &page.id)?);
            let documents: Vec<Value> = list(db, "documents", Some(&page.id))?
                .iter()
                .map(|r| json!({ "name": s(&r.data, "name"), "category": s(&r.data, "category"), "addedAt": r.created_at }))
                .collect();
            if !documents.is_empty() {
                v["documents"] = json!(documents);
            }
            v["createdAt"] = json!(page.created_at);
            let children = m.children(page);
            if !children.is_empty() {
                v["children"] = json!(children);
            }
            let blocks = m.blocks(page);
            if !blocks.is_empty() {
                v["blocks"] = json!(blocks);
            }
            let production = super::tracking::for_project(db, &page.id)?;
            if !production.is_empty() {
                v["production"] = json!(production);
            }
            Ok(v)
        }
        "search_pages" => {
            let m = Model::load(db)?;
            let q = s(a, "query").ok_or("missing query")?.to_lowercase();
            let limit = a.get("limit").and_then(Value::as_u64).unwrap_or(20) as usize;
            let mut hits = Vec::new();
            for p in &m.pages {
                let summary = m.summary(p);
                let in_props = summary.to_string().to_lowercase().contains(&q);
                let canvas = page_text(db, &p.id)?;
                let snippet = canvas
                    .iter()
                    .filter_map(|b| b["text"].as_str())
                    .find(|t| t.to_lowercase().contains(&q))
                    .map(|t| {
                        let i = t.to_lowercase().find(&q).unwrap_or(0);
                        let start = t.char_indices().map(|(i, _)| i).filter(|&j| j + 60 <= i).last().unwrap_or(0);
                        t[start..].chars().take(160).collect::<String>()
                    });
                if in_props || snippet.is_some() {
                    hits.push(json!({
                        "id": p.id,
                        "uniqueId": summary["uniqueId"],
                        "title": summary["title"],
                        "database": summary["database"],
                        "snippet": snippet,
                    }));
                }
                if hits.len() >= limit {
                    break;
                }
            }
            Ok(json!(hits))
        }
        "create_inbox_item" => {
            let title = s(a, "title").ok_or("title is required")?;
            let source = s(a, "source").unwrap_or_else(|| "other".into());
            let source_ref = s(a, "source_ref");
            let existing = list(db, "inbox", None)?;
            if let Some(r) = &source_ref {
                if let Some(dup) = existing.iter().find(|i| i.data.pointer("/source/ref").and_then(Value::as_str) == Some(r)) {
                    return Ok(json!({ "id": dup.id, "duplicate": true, "status": dup.data["status"], "note": "Already filed; skipped." }));
                }
            }
            let mut project = Value::Null;
            if let Some(hint) = s(a, "project") {
                if let Ok(m) = Model::load(db) {
                    if let Ok(pdb) = m.database("Projects") {
                        if let Ok(p) = m.page(&hint, Some(&pdb.id)) {
                            project = json!({ "id": p.id, "title": p.data["title"] });
                        }
                    }
                }
            }
            let due = s(a, "due_date").filter(|d| d.len() >= 10).map(|d| d[..10].to_string());
            let data = json!({
                "title": title,
                "body": s(a, "body").unwrap_or_default(),
                "source": {
                    "kind": source,
                    "ref": source_ref,
                    "url": s(a, "source_url"),
                    "from": s(a, "from"),
                    "receivedAt": s(a, "received_at"),
                },
                "dueDate": due,
                "priority": s(a, "priority"),
                "projectHint": s(a, "project"),
                "project": project,
                "kind": if s(a, "kind").as_deref() == Some("project") { "project" } else { "task" },
                "track": a.get("track").and_then(Value::as_array).map(|t| t.iter().filter_map(|x| x.as_str().map(|v| v.trim().to_uppercase())).filter(|v| !v.is_empty()).collect::<Vec<_>>()),
                "status": "new",
                "createdBy": "claude",
            });
            let r = upsert(db, "inbox", uuidv7(), None, data, -(existing.len() as f64))?;
            Ok(json!({ "id": r.id, "duplicate": false, "matchedProject": project }))
        }
        "list_inbox_items" => {
            let want = s(a, "status").unwrap_or_else(|| "new".into());
            Ok(json!(list(db, "inbox", None)?
                .iter()
                .filter(|i| want == "all" || i.data["status"].as_str() == Some(&want))
                .map(|i| json!({
                    "id": i.id,
                    "title": i.data["title"],
                    "status": i.data["status"],
                    "source": i.data["source"],
                    "dueDate": i.data["dueDate"],
                    "project": i.data["project"],
                    "kind": i.data.get("kind").cloned().unwrap_or(json!("task")),
                    "createdAt": i.created_at,
                }))
                .collect::<Vec<_>>()))
        }
        "list_alerts" => {
            let snap = list(db, "alerts", None)?.into_iter().find(|r| r.id == "snapshot");
            let Some(snap) = snap else {
                return Ok(json!({ "asOf": null, "alerts": [], "note": "No alert list yet: open the PROVIDENCE app once so it can compute one." }));
            };
            let all = s(a, "state").as_deref() == Some("all");
            let alerts: Vec<Value> = snap.data["alerts"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|x| all || x["state"].as_str() == Some("active"))
                .collect();
            Ok(json!({ "asOf": snap.data["at"], "count": alerts.len(), "alerts": alerts }))
        }
        "update_project_property" => {
            let m = Model::load(db)?;
            let page = m.page(&s(a, "project").ok_or("missing project")?, None)?;
            let db_id = page.parent_id.clone().unwrap_or_default();
            let pname = s(a, "property").ok_or("missing property")?;
            let prop = m
                .props_of(&db_id)
                .iter()
                .find(|p| s(&p.data, "name").map(|n| n.eq_ignore_ascii_case(&pname)).unwrap_or(false))
                .ok_or_else(|| {
                    let names: Vec<String> = m.props_of(&db_id).iter().filter_map(|p| s(&p.data, "name")).collect();
                    format!("No property '{pname}'. Properties: {}", names.join(", "))
                })?;
            let value = a.get("value").cloned().unwrap_or(Value::Null);
            let mut data = page.data.clone();
            if s(&prop.data, "type").as_deref() == Some("title") {
                data["title"] = json!(value.as_str().unwrap_or_default());
            } else {
                let parsed = parse_value(prop, &value)?;
                if !data["props"].is_object() {
                    data["props"] = json!({});
                }
                data["props"][&prop.id] = parsed;
            }
            let r = upsert(db, "pages", page.id.clone(), page.parent_id.clone(), data, page.position)?;
            let m = Model::load(db)?;
            let updated = m.pages.iter().find(|p| p.id == r.id).ok_or("page vanished")?;
            Ok(m.summary(updated))
        }
        "append_page_note" => {
            let m = Model::load(db)?;
            let page = m.page(&s(a, "page").ok_or("missing page")?, None)?;
            let text = s(a, "text").unwrap_or_default();
            let todos: Vec<String> = a.get("todos").and_then(Value::as_array).cloned().unwrap_or_default().iter().filter_map(|t| t.as_str().map(str::to_string)).collect();
            if text.is_empty() && todos.is_empty() {
                return Err("Give text or todos.".into());
            }
            let mut html = text_to_html(&text);
            if text.is_empty() {
                html.clear();
            }
            if !todos.is_empty() {
                html.push_str("<ul data-type=\"taskList\">");
                for t in &todos {
                    html.push_str(&format!("<li data-type=\"taskItem\" data-checked=\"false\"><p>{}</p></li>", escape_html(t)));
                }
                html.push_str("</ul>");
            }
            let b = append_text(db, &page.id, html)?;
            Ok(json!({ "page": s(&page.data, "title"), "blockId": b.id }))
        }
        "link_tracking_to_project" => {
            let query = s(a, "query").ok_or("query is required")?;
            let project = match s(a, "project") {
                Some(key) => {
                    let m = Model::load(db)?;
                    let pdb = m.database("Projects")?.id.clone();
                    let p = m.page(&key, Some(&pdb))?;
                    Some((p.id.clone(), s(&p.data, "title").unwrap_or_default()))
                }
                None => None,
            };
            super::tracking::set_project(db, &query, project.as_ref().map(|p| p.0.as_str()))?;
            Ok(json!({ "query": query.to_uppercase(), "project": project.map(|p| p.1) }))
        }
        other => Err(format!("Unknown tool {other}")),
    }
}

// ── Prompts ──────────────────────────────────────────────────────────────────

/// Same text as the app's "Copy refresh request" button.
pub const REFRESH_REQUEST: &str = "Refresh my production tracking in PROVIDENCE: call list_tracking_requests, then fetch every due \
request from Business Central exactly as its instructions say (read only) and store each with save_tracking_snapshot.";

pub fn prompts() -> Vec<Value> {
    vec![
        json!({
            "name": "scan_for_tasks",
            "title": "Scan mail and Teams for tasks",
            "description": "Look through recent mail, Teams chats and meetings for work aimed at me and file it in the PROVIDENCE Inbox.",
            "arguments": [{ "name": "days", "description": "How many days back (default 3)", "required": false }],
        }),
        json!({
            "name": "project_briefing",
            "title": "Project briefing",
            "description": "Summarise one project from PROVIDENCE plus related recent mail and Teams messages.",
            "arguments": [{ "name": "project", "description": "Project title or unique id", "required": true }],
        }),
        json!({
            "name": "refresh_tracking",
            "title": "Refresh production tracking",
            "description": "Read the production orders and items I track in PROVIDENCE from Business Central and update them.",
            "arguments": [],
        }),
        json!({
            "name": "alerts_digest",
            "title": "Late-work digest",
            "description": "A short digest of what is overdue or at risk in PROVIDENCE, with suggested follow-ups.",
            "arguments": [],
        }),
        json!({
            "name": "codesys_from_page",
            "title": "CODESYS program from a page",
            "description": "Write a CODESYS program from what a PROVIDENCE page describes.",
            "arguments": [{ "name": "page", "description": "Page title or unique id", "required": true }],
        }),
        json!({
            "name": "solidworks_from_page",
            "title": "SolidWorks part from a page",
            "description": "Model a SolidWorks part from what a PROVIDENCE page describes, and show it on the page.",
            "arguments": [{ "name": "page", "description": "Page title or unique id", "required": true }],
        }),
    ]
}

pub fn prompt(name: &str, args: &Value) -> Option<Value> {
    let text = match name {
        "scan_for_tasks" => {
            let days = args.get("days").and_then(|d| d.as_str().map(str::to_string).or_else(|| d.as_u64().map(|n| n.to_string()))).unwrap_or_else(|| "3".into());
            format!(
                "Scan my work for the last {days} days and file actionable items in PROVIDENCE.\n\n\
                 1. Call list_projects (status: open) so you know my current projects.\n\
                 2. Using the Microsoft 365 tools, search my Outlook mail (inbox and sent), my Teams chats and channel messages, \
                    and meeting action items from the last {days} days.\n\
                 3. Keep only items where someone asks me to do something, I promised to do something, or a deadline affects me. \
                    Skip newsletters, notifications, FYIs and things already done.\n\
                 4. For each item call create_inbox_item with a short imperative title, the context in body, the source kind, \
                    source_ref = the message/chat/event id, source_url when available, from, received_at, a due_date if one is stated \
                    or clearly implied, and project = the best-matching project title if one fits.\n\
                 5. When something clearly starts new work that fits none of my open projects (a new customer order, an RFQ, \
                    a new internal project), file it once with kind 'project' and the proposed project name as title; add the \
                    production order or item numbers it mentions in track. I approve it in the Inbox before the project exists.\n\
                 6. Finish with a short table of what you filed and what you skipped as duplicates."
            )
        }
        "project_briefing" => {
            let p = args.get("project").and_then(Value::as_str).unwrap_or("the project");
            format!(
                "Give me a briefing on {p}.\n\n\
                 1. Call get_project for it.\n\
                 2. Search my recent Outlook mail and Teams messages for its title, client and key terms.\n\
                 3. Summarise: status and timeline, what happened recently, open questions, and the next three actions. \
                    Flag anything that contradicts the project's properties, but do not change them unless I say so."
            )
        }
        "codesys_from_page" | "solidworks_from_page" => {
            let page = args.get("page").and_then(Value::as_str).unwrap_or("the page");
            let (what, target) = if name == "codesys_from_page" { ("Write a CODESYS program", "codesys") } else { ("Model a SolidWorks part", "solidworks") };
            format!("{what} from the PROVIDENCE page \"{page}\": call get_build_context for it with target {target} and follow its steps.")
        }
        "refresh_tracking" => REFRESH_REQUEST.to_string(),
        "alerts_digest" => "Give me a digest of late work in PROVIDENCE.\n\n\
             1. Call list_alerts (active ones) and note its asOf time.\n\
             2. Group them: overdue first, then at risk. One line each: what, where, why, and the date.\n\
             3. For the top five, suggest one concrete follow-up each (who to chase, what to check). For production \
                orders, say which operation or purchase part holds it up if the alert says so.\n\
             4. Do not change anything in PROVIDENCE and do not send messages; offer drafts if a follow-up needs one."
            .to_string(),
        _ => return None,
    };
    Some(json!({ "messages": [{ "role": "user", "content": { "type": "text", "text": text } }] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(db: &Db) {
        upsert(db, "databases", "db".into(), None, json!({ "name": "Projects" }), 0.0).unwrap();
        upsert(db, "properties", "pt".into(), Some("db".into()), json!({ "name": "Name", "type": "title", "config": {} }), 0.0).unwrap();
        upsert(
            db,
            "properties",
            "ps".into(),
            Some("db".into()),
            json!({ "name": "Status", "type": "status", "config": { "statusOptions": [
                { "id": "s1", "name": "Not started", "group": "todo" },
                { "id": "s2", "name": "In progress", "group": "in_progress" },
                { "id": "s3", "name": "Done", "group": "complete" }
            ] } }),
            1.0,
        )
        .unwrap();
        upsert(db, "properties", "pd".into(), Some("db".into()), json!({ "name": "Timeline", "type": "date", "config": {} }), 2.0).unwrap();
        upsert(db, "properties", "pu".into(), Some("db".into()), json!({ "name": "ID", "type": "unique_id", "config": { "prefix": "PRJ" } }), 3.0).unwrap();
        upsert(db, "pages", "p1".into(), Some("db".into()), json!({ "title": "Sensor housing", "props": { "ps": "s2" } }), 0.0).unwrap();
        upsert(db, "pages", "p2".into(), Some("db".into()), json!({ "title": "Audit", "props": { "ps": "s3" } }), 1.0).unwrap();
    }

    #[test]
    fn projects_and_properties() {
        let db = Db::in_memory().unwrap();
        seed(&db);
        let open = call(&db, "list_projects", &json!({ "status": "open" })).unwrap();
        assert_eq!(open.as_array().unwrap().len(), 1);
        assert_eq!(open[0]["uniqueId"], "PRJ-1");

        let p = call(&db, "get_project", &json!({ "project": "prj-1" })).unwrap();
        assert_eq!(p["title"], "Sensor housing");
        assert_eq!(p["properties"]["Status"]["name"], "In progress");

        let u = call(&db, "update_project_property", &json!({ "project": "sensor", "property": "status", "value": "done" })).unwrap();
        assert_eq!(u["properties"]["Status"]["group"], "complete");
        let u = call(&db, "update_project_property", &json!({ "project": "Audit", "property": "Timeline", "value": "2026-12-01..2026-12-20" })).unwrap();
        assert_eq!(u["properties"]["Timeline"]["end"], "2026-12-20");
        assert!(call(&db, "update_project_property", &json!({ "project": "Audit", "property": "Status", "value": "Bogus" })).is_err());
    }

    #[test]
    fn sub_projects() {
        let db = Db::in_memory().unwrap();
        seed(&db);
        upsert(&db, "pages", "p3".into(), Some("db".into()), json!({ "title": "Bracket", "parent": "p1", "props": {} }), 2.0).unwrap();
        upsert(&db, "pages", "p4".into(), Some("db".into()), json!({ "title": "Orphan", "parent": "gone", "props": {} }), 3.0).unwrap();
        let p = call(&db, "get_project", &json!({ "project": "p1" })).unwrap();
        assert_eq!(p["children"].as_array().unwrap().len(), 1);
        assert_eq!(p["children"][0]["title"], "Bracket");
        assert!(p.get("parent").is_none());
        let c = call(&db, "get_project", &json!({ "project": "p3" })).unwrap();
        assert_eq!(c["parent"]["title"], "Sensor housing");
        assert!(c.get("children").is_none());
        assert!(call(&db, "get_project", &json!({ "project": "p4" })).unwrap().get("parent").is_none());
    }

    #[test]
    fn dependencies() {
        let db = Db::in_memory().unwrap();
        seed(&db);
        upsert(&db, "pages", "p3".into(), Some("db".into()), json!({ "title": "Install", "blockedBy": ["p1", "gone"], "props": {} }), 2.0).unwrap();
        let p = call(&db, "get_project", &json!({ "project": "p3" })).unwrap();
        assert_eq!(p["blockedBy"], json!([{ "id": "p1", "title": "Sensor housing" }]));
        assert!(p.get("blocks").is_none());
        let p = call(&db, "get_project", &json!({ "project": "p1" })).unwrap();
        assert_eq!(p["blocks"][0]["title"], "Install");
        assert!(p.get("blockedBy").is_none());
    }

    #[test]
    fn notes_and_search() {
        let db = Db::in_memory().unwrap();
        seed(&db);
        call(&db, "append_page_note", &json!({ "page": "Audit", "text": "Call <Acme> about the flange\n\nSecond para", "todos": ["Send certificate"] })).unwrap();
        let p = call(&db, "get_page", &json!({ "page": "Audit" })).unwrap();
        let text = p["canvas"][0]["text"].as_str().unwrap();
        assert!(text.contains("Call <Acme> about the flange"));
        assert!(text.contains("[ ] Send certificate"));
        let hits = call(&db, "search_pages", &json!({ "query": "flange" })).unwrap();
        assert_eq!(hits[0]["title"], "Audit");
    }

    #[test]
    fn page_lists_its_files() {
        let db = Db::in_memory().unwrap();
        seed(&db);
        assert!(call(&db, "get_page", &json!({ "page": "Audit" })).unwrap().get("documents").is_none());
        let id = Model::load(&db).unwrap().page("Audit", None).unwrap().id.clone();
        upsert(&db, "documents", uuidv7(), Some(id.clone()), json!({ "name": "Manual.pdf", "category": "Manuals", "src": "/x/Manual.pdf" }), 0.0).unwrap();
        upsert(&db, "blocks", uuidv7(), Some(id), json!({ "type": "file", "layout": { "x": 0, "y": 0, "w": 6, "h": 8 }, "data": { "name": "Drawing.pdf" } }), 0.0).unwrap();
        let p = call(&db, "get_page", &json!({ "page": "Audit" })).unwrap();
        assert_eq!(p["documents"][0]["name"], "Manual.pdf");
        assert_eq!(p["documents"][0]["category"], "Manuals");
        assert_eq!(p["canvas"][0]["text"], "Drawing.pdf");
    }

    #[test]
    fn inbox_dedupes_by_source_ref() {
        let db = Db::in_memory().unwrap();
        seed(&db);
        let a = call(&db, "create_inbox_item", &json!({ "title": "Send drawings", "source": "mail", "source_ref": "AAMk1", "project": "sensor" })).unwrap();
        assert_eq!(a["duplicate"], false);
        assert_eq!(a["matchedProject"]["title"], "Sensor housing");
        let b = call(&db, "create_inbox_item", &json!({ "title": "Send drawings again", "source": "mail", "source_ref": "AAMk1" })).unwrap();
        assert_eq!(b["duplicate"], true);
        assert_eq!(call(&db, "list_inbox_items", &json!({})).unwrap().as_array().unwrap().len(), 1);

        // Alerts come from the snapshot the app writes; snoozed ones only with state "all".
        assert_eq!(call(&db, "list_alerts", &json!({})).unwrap()["alerts"], json!([]));
        upsert(
            &db,
            "alerts",
            "snapshot".into(),
            None,
            json!({ "at": "2026-12-16T09:00:00Z", "alerts": [
                { "key": "page:p1", "severity": "overdue", "state": "active", "title": "Gearbox" },
                { "key": "page:p2", "severity": "at_risk", "state": "snoozed", "title": "Pump" }
            ] }),
            0.0,
        )
        .unwrap();
        assert_eq!(call(&db, "list_alerts", &json!({})).unwrap()["count"], 1);
        assert_eq!(call(&db, "list_alerts", &json!({ "state": "all" })).unwrap()["count"], 2);
    }

    #[test]
    fn uuidv7_shape() {
        let a = uuidv7();
        let b = uuidv7();
        assert_ne!(a, b);
        assert_eq!(a.len(), 36);
        assert_eq!(&a[14..15], "7");
    }
}
