//! Business Central BOMs for the BOM tab of a project. The app stores one `bc` row per
//! project (parent = project page) holding the project's BC item number; Claude desktop
//! reads that item's production BOM (or assembly BOM) and stores its lines with
//! `save_bom`. Read-only towards BC. Rows of kind `custom` are the user's own BOM table
//! and are never touched here.

use serde_json::{json, Value};

use crate::db::Db;
use crate::records::{self, Record, RecordInput};

type R<T> = Result<T, String>;

const TABLE: &str = "boms";
const MAX_LINES: usize = 500;
/// A fetched BOM is refreshed after this many days.
const MAX_AGE_DAYS: i64 = 7;

pub const INSTRUCTIONS: &str = r#"Refresh the Business Central BOMs shown in PROVIDENCE project pages (BOM tab). READ ONLY: never create, modify or post anything in Business Central.
Company: when a request has a company, use only that one. Otherwise {COMPANY_ORDER}. Pass the company you used to save_bom.
For each request (an item number):
1. Read the item and its production BOM versions (bc_data_query, returnData true):

query 50130 ProvBomItem
{
    elements
    {
        dataitem(I; Item)
        {
            DataItemTableFilter = "No." = filter('<ITEM>');
            column(ItemNo; "No.") { }
            column(Description; Description) { }
            column(ProductionBOMNo; "Production BOM No.") { }
            column(Replenishment; "Replenishment System") { }
            dataitem(V; "Production BOM Version")
            {
                DataItemLink = "Production BOM No." = I."Production BOM No.";
                SqlJoinType = LeftOuterJoin;
                column(VersionCode; "Version Code") { }
                column(VersionStatus; Status) { }
                column(StartingDate; "Starting Date") { }
            }
        }
    }
}

   No row: save_bom with not_found true.
2. If the item has a Production BOM No.: the active version is the Certified version with the latest Starting Date on or before today; if there is none, use the blank version (''). Read its lines (top 50, page with skip until done):

query 50131 ProvBomLines
{
    elements
    {
        dataitem(L; "Production BOM Line")
        {
            DataItemTableFilter = "Production BOM No." = filter('<BOM>'), "Version Code" = filter('<VERSION>');
            column(LineNo; "Line No.") { }
            column(Type; Type) { }
            column(No; "No.") { }
            column(Description; Description) { }
            column(QtyPer; "Quantity per") { }
            column(UoM; "Unit of Measure Code") { }
            column(Position; Position) { }
        }
    }
}

   (For the blank version use filter('''''').) Save with source 'production', bom_no and version.
3. Otherwise read the assembly BOM: table "BOM Component" filtered on "Parent Item No." = the item, same columns (Line No., Type, No., Description, Quantity per, Unit of Measure Code, Position). Save with source 'assembly'. An item with neither is saved with an empty lines list.
4. If a query fails, fix it once (bc_data_get_table_schema); if it still fails, save_bom with error set to a one-line reason.
Finish with one line per item: number and how many lines."#;

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

fn sql_time(db: &Db, modifier: &str) -> String {
    let conn = db.0.lock().unwrap();
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now', ?1)", [modifier], |r| r.get(0))
        .unwrap_or_default()
}

fn bc_rows(db: &Db) -> R<Vec<Record>> {
    Ok(records::list(db, TABLE, None)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|r| s(&r.data, "kind").as_deref() == Some("bc") && s(&r.data, "itemNo").is_some())
        .collect())
}

fn is_due(r: &Record, cutoff: &str) -> bool {
    match s(&r.data, "fetchedAt") {
        None => true,
        Some(f) => s(&r.data, "requestedAt").map(|q| q > f).unwrap_or(false) || f.as_str() < cutoff,
    }
}

pub fn definitions() -> Vec<Value> {
    let line = json!({
        "type": "object",
        "properties": {
            "lineNo": { "type": "integer" },
            "type": { "type": "string", "description": "Item, Production BOM, Resource, …" },
            "no": { "type": "string" },
            "description": { "type": "string" },
            "qtyPer": { "type": "number", "description": "Quantity per" },
            "uom": { "type": "string" },
            "position": { "type": "string" },
        },
        "required": ["no"],
    });
    vec![
        json!({
            "name": "list_bom_requests",
            "title": "List BOM requests",
            "description": "List the Business Central item numbers whose BOM the user shows on PROVIDENCE project pages, with which are due for a refresh, plus the procedure and queries to fetch them. Then fetch each due one and call save_bom.",
            "inputSchema": { "type": "object", "properties": {
                "all": { "type": "boolean", "default": false, "description": "Include requests that are not due" },
            }, "required": [] },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "openWorldHint": false },
        }),
        json!({
            "name": "save_bom",
            "title": "Save a BOM",
            "description": "Store the BOM lines Business Central has for one item number. Replaces the previous BOM of every project that shows this item.",
            "inputSchema": { "type": "object", "properties": {
                "item_no": { "type": "string" },
                "company": { "type": "string", "description": "Business Central company the BOM was read from" },
                "description": { "type": "string", "description": "Item description" },
                "source": { "type": "string", "enum": ["production", "assembly"] },
                "bom_no": { "type": "string", "description": "Production BOM No." },
                "version": { "type": "string", "description": "Production BOM version used ('' for the blank version)" },
                "lines": { "type": "array", "items": line },
                "not_found": { "type": "boolean", "description": "No item with this number" },
                "error": { "type": "string", "description": "One-line reason when the fetch failed" },
            }, "required": ["item_no"] },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
        }),
    ]
}

pub fn call(db: &Db, name: &str, a: &Value) -> Option<R<Value>> {
    Some(match name {
        "list_bom_requests" => list_requests(db, a),
        "save_bom" => save(db, a),
        _ => return None,
    })
}

fn list_requests(db: &Db, a: &Value) -> R<Value> {
    let cutoff = sql_time(db, &format!("-{MAX_AGE_DAYS} days"));
    let want_all = a.get("all").and_then(Value::as_bool).unwrap_or(false);
    let rows = bc_rows(db)?;
    // One request per item number, however many projects show it.
    let mut seen = std::collections::HashSet::new();
    let requests: Vec<Value> = rows
        .iter()
        .filter(|r| seen.insert(s(&r.data, "itemNo").unwrap_or_default().to_uppercase()))
        .filter(|r| want_all || is_due(r, &cutoff))
        .map(|r| {
            json!({
                "itemNo": r.data["itemNo"],
                "company": r.data["company"],
                "state": r.data.get("state").cloned().unwrap_or(json!("pending")),
                "fetchedAt": r.data["fetchedAt"],
                "due": is_due(r, &cutoff),
            })
        })
        .collect();
    let note = if rows.is_empty() {
        "No project shows a Business Central BOM yet."
    } else if requests.is_empty() {
        "Every BOM is fresh; nothing to fetch."
    } else {
        "Fetch each request below as described in instructions."
    };
    Ok(json!({ "note": note, "requests": requests, "instructions": super::with_companies(db, INSTRUCTIONS) }))
}

fn clean_lines(v: Option<&Value>) -> R<Vec<Value>> {
    let Some(v) = v else { return Ok(vec![]) };
    let arr = v.as_array().ok_or("lines must be an array")?;
    Ok(arr
        .iter()
        .filter(|l| l.is_object())
        .take(MAX_LINES)
        .map(|l| {
            let mut l = l.clone();
            // BC codes are text; accept numbers.
            for k in ["no", "position"] {
                if let Some(n) = l.get(k).filter(|v| v.is_number()).map(|v| v.to_string()) {
                    l[k] = Value::String(n);
                }
            }
            l
        })
        .filter(|l| s(l, "no").is_some())
        .collect())
}

fn save(db: &Db, a: &Value) -> R<Value> {
    let item = s(a, "item_no").ok_or("item_no is required")?;
    let lines = clean_lines(a.get("lines"))?;
    let rows: Vec<Record> = bc_rows(db)?
        .into_iter()
        .filter(|r| s(&r.data, "itemNo").map(|i| i.eq_ignore_ascii_case(&item)).unwrap_or(false))
        .collect();
    if rows.is_empty() {
        return Err(format!("No project shows the BOM of {item}; nothing to save."));
    }
    let error = s(a, "error");
    let not_found = a.get("not_found").and_then(Value::as_bool).unwrap_or(false);
    let state = if error.is_some() {
        "error"
    } else if not_found {
        "not_found"
    } else {
        "ok"
    };
    let now = sql_time(db, "+0 seconds");
    for r in &rows {
        let mut data = r.data.clone();
        data["state"] = json!(state);
        data["error"] = json!(error);
        data["fetchedAt"] = json!(now);
        if state == "ok" {
            for (k, key) in [("company", "company"), ("description", "description"), ("source", "source"), ("bom_no", "bomNo")] {
                data[key] = json!(s(a, k));
            }
            data["version"] = json!(a.get("version").and_then(Value::as_str).map(str::trim));
            data["lines"] = json!(lines);
        } else if state == "not_found" {
            data["lines"] = json!([]);
        }
        records::upsert(db, TABLE, RecordInput { id: r.id.clone(), parent_id: r.parent_id.clone(), data, position: r.position })
            .map_err(|e| e.to_string())?;
    }
    Ok(json!({ "itemNo": item, "state": state, "lines": lines.len(), "projects": rows.len() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(db: &Db, project: &str, item: &str) {
        records::upsert(db, TABLE, RecordInput {
            id: format!("bom-{project}"),
            parent_id: Some(project.into()),
            data: json!({ "kind": "bc", "itemNo": item, "state": "pending", "requestedAt": "2026-01-01T00:00:00.000Z" }),
            position: 0.0,
        })
        .unwrap();
    }

    #[test]
    fn requests_and_save() {
        let db = Db::in_memory().unwrap();
        request(&db, "p1", "ITEM-1");
        request(&db, "p2", "item-1");
        records::upsert(&db, TABLE, RecordInput { id: "c".into(), parent_id: Some("p1".into()), data: json!({ "kind": "custom", "rows": [] }), position: 0.0 }).unwrap();

        let due = list_requests(&db, &json!({})).unwrap();
        assert_eq!(due["requests"].as_array().unwrap().len(), 1, "one request per item");
        assert!(due["instructions"].as_str().unwrap().contains("Production BOM Line"));

        let r = save(&db, &json!({ "item_no": "ITEM-1", "company": "C", "source": "production", "version": "10.0",
            "lines": [{ "no": 123, "qtyPer": 2 }, { "description": "no number" }, "junk"] })).unwrap();
        assert_eq!(r["projects"], 2);
        assert_eq!(r["lines"], 1);
        let rows = bc_rows(&db).unwrap();
        assert!(rows.iter().all(|r| r.data["lines"][0]["no"] == "123" && r.data["state"] == "ok"));
        assert!(list_requests(&db, &json!({})).unwrap()["requests"].as_array().unwrap().is_empty());

        assert!(save(&db, &json!({ "item_no": "OTHER" })).is_err());
        let custom = records::list(&db, TABLE, None).unwrap().into_iter().find(|r| r.id == "c").unwrap();
        assert_eq!(custom.data, json!({ "kind": "custom", "rows": [] }));
    }
}
