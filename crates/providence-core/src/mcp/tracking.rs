//! Production tracking: a watchlist of item and production order numbers that the user
//! follows in Planning → Tracking. PROVIDENCE cannot reach Business Central itself, so
//! Claude desktop (which has the BC connector) reads the orders and stores a snapshot
//! per watched number with `save_tracking_snapshot`. Read-only towards BC.

use serde_json::{json, Value};

use crate::db::Db;
use crate::records::{self, Record, RecordInput};

use super::tools::uuidv7;

type R<T> = Result<T, String>;

const TABLE: &str = "tracking";
const MAX_ORDERS: usize = 50;
const MAX_COMPONENTS: usize = 200;
const MAX_TEXT_LINES: usize = 40;

/// How Claude fetches a snapshot. Returned by `list_tracking_requests` so any trigger
/// (the prompt, a pasted request, a scheduled task) gets the same procedure.
pub const INSTRUCTIONS: &str = r#"Refresh PROVIDENCE production tracking from Business Central. READ ONLY: never create, modify or post anything in Business Central.
Company: when a request has a company, it was found there before: use only that company. Otherwise {COMPANY_ORDER}. Pass the company you used as company to save_tracking_snapshot (PROVIDENCE remembers it for later runs), and keep using it for every query of that request. Run the AL queries below with bc_data_query (returnData: true, top: 50), replacing <NOS> with the production order numbers joined by '|'.

For each request:
1. Resolve what the number is (kind 'auto' = try order first, then item):
   - order: Production Order with "No." = the number and Status Firm Planned, Released or Finished.
   - item: Production Orders with "Source No." = the number and Status Firm Planned or Released (open orders only; at most 25, earliest due date first). If an item has no open orders, save it with resolved_as 'item' and an empty orders list (not not_found).
   - If neither matches, call save_tracking_snapshot with not_found: true.
2. Fetch, for all orders of the request at once. If Production Order has a custom field for the initial due date (check once per run with bc_data_get_table_schema), add column(InitialDueDate; "<field name>") { } to ProvOrders and pass it as initialDueDate; otherwise leave it out:

query 50110 ProvOrders
{
    elements
    {
        dataitem(PO; "Production Order")
        {
            DataItemTableFilter = Status = filter("Firm Planned" | Released | Finished), "No." = filter('<NOS>');
            column(Status; Status) { }
            column(No; "No.") { }
            column(Description; Description) { }
            column(SourceNo; "Source No.") { }
            column(Quantity; Quantity) { }
            column(StartingDate; "Starting Date") { }
            column(EndingDate; "Ending Date") { }
            column(DueDate; "Due Date") { }
            column(FinishedDate; "Finished Date") { }
            column(Location; "Location Code") { }
            dataitem(L; "Prod. Order Line")
            {
                DataItemLink = Status = PO.Status, "Prod. Order No." = PO."No.";
                SqlJoinType = LeftOuterJoin;
                column(FinishedQty; "Finished Quantity") { }
                column(RemainingQty; "Remaining Quantity") { }
                column(UoM; "Unit of Measure Code") { }
            }
        }
    }
}

query 50112 ProvRouting
{
    OrderBy = ascending(OrderNo, OperationNo);
    elements
    {
        dataitem(R; "Prod. Order Routing Line")
        {
            DataItemTableFilter = Status = filter("Firm Planned" | Released | Finished), "Prod. Order No." = filter('<NOS>');
            column(OrderNo; "Prod. Order No.") { }
            column(OperationNo; "Operation No.") { }
            column(NextOperationNo; "Next Operation No.") { }
            column(Description; Description) { }
            column(WorkCenterNo; "Work Center No.") { }
            column(InputQty; "Input Quantity") { }
            column(StartingDateTime; "Starting Date-Time") { }
            column(EndingDateTime; "Ending Date-Time") { }
            dataitem(WC; "Work Center")
            {
                DataItemLink = "No." = R."Work Center No.";
                SqlJoinType = LeftOuterJoin;
                column(WorkCenterName; Name) { }
            }
        }
    }
}

query 50111 ProvOutput
{
    elements
    {
        dataitem(C; "Capacity Ledger Entry")
        {
            DataItemTableFilter = "Order Type" = const(Production), "Order No." = filter('<NOS>');
            column(OrderNo; "Order No.") { }
            column(OperationNo; "Operation No.") { }
            column(OutputQty; "Output Quantity") { Method = Sum; }
            column(ScrapQty; "Scrap Quantity") { Method = Sum; }
        }
    }
}

query 50113 ProvLinks
{
    elements
    {
        dataitem(P; "Reservation Entry")
        {
            DataItemTableFilter = Positive = const(true), "Source Type" = const(5406), "Source ID" = filter('<NOS>');
            column(OrderNo; "Source ID") { }
            column(LinkType; "Reservation Status") { }
            column(Qty; Quantity) { Method = Sum; }
            dataitem(N; "Reservation Entry")
            {
                DataItemLink = "Entry No." = P."Entry No.";
                DataItemTableFilter = Positive = const(false), "Source Type" = filter(37 | 5407);
                column(DemandTable; "Source Type") { }
                column(DemandNo; "Source ID") { }
                column(DemandLine; "Source Ref. No.") { }
            }
        }
    }
}

query 50114 ProvComponents
{
    elements
    {
        dataitem(C; "Prod. Order Component")
        {
            DataItemTableFilter = Status = filter("Firm Planned" | Released | Finished), "Prod. Order No." = filter('<NOS>');
            column(OrderNo; "Prod. Order No.") { }
            column(LineNo; "Line No.") { }
            column(ItemNo; "Item No.") { }
            column(Description; Description) { }
            column(ExpectedQty; "Expected Quantity") { }
            column(RemainingQty; "Remaining Quantity") { }
            column(UoM; "Unit of Measure Code") { }
            column(DueDate; "Due Date") { }
            dataitem(I; Item)
            {
                DataItemLink = "No." = C."Item No.";
                SqlJoinType = LeftOuterJoin;
                column(Replenishment; "Replenishment System") { }
                column(VendorNo; "Vendor No.") { }
            }
        }
    }
}

query 50115 ProvSupply
{
    elements
    {
        dataitem(N; "Reservation Entry")
        {
            DataItemTableFilter = Positive = const(false), "Source Type" = const(5407), "Source ID" = filter('<NOS>');
            column(OrderNo; "Source ID") { }
            column(CompLine; "Source Ref. No.") { }
            column(ItemNo; "Item No.") { }
            column(Qty; Quantity) { }
            dataitem(P; "Reservation Entry")
            {
                DataItemLink = "Entry No." = N."Entry No.";
                DataItemTableFilter = Positive = const(true);
                SqlJoinType = LeftOuterJoin;
                column(SupplyTable; "Source Type") { }
                column(SupplyNo; "Source ID") { }
                column(SupplyLine; "Source Ref. No.") { }
                column(ExpectedDate; "Expected Receipt Date") { }
            }
        }
    }
}

query 50116 ProvExtText
{
    OrderBy = ascending(No, TextNo, LineNo);
    elements
    {
        dataitem(X; "Extended Text Line")
        {
            DataItemTableFilter = "Table Name" = const(Item), "Language Code" = const(''), "No." = filter('<ITEMS>');
            column(No; "No.") { }
            column(TextNo; "Text No.") { }
            column(LineNo; "Line No.") { }
            column(Text; Text) { }
        }
    }
}

   Components: match ProvSupply rows to components by order no. + CompLine = LineNo. SupplyTable 32 (Item Ledger Entry) → supply type 'stock'; 39 (Purchase Line) → 'purchase_order' with SupplyNo as no and SupplyLine as line; 246 (Requisition Line) → 'planned'; 5406 → 'prod_order' with SupplyNo; 5741 (Transfer Line) → 'transfer'; anything else → 'other'. Use the absolute quantity. For the purchase orders found, read "Purchase Line" (Document Type = Order, "Document No." + "Line No.") for Outstanding Quantity, Quantity Received and Expected Receipt Date, and "Purchase Header" for Buy-from Vendor Name. For a Purchase component with no supply rows, list the open purchase order lines for that item (Type Item, "No." = item, Outstanding Quantity > 0, at most 3, earliest Expected Receipt Date first) as 'purchase_order' supply with pegged false. Skip components with Expected Quantity 0.
   Extended texts: run ProvExtText with <ITEMS> = the order items and every component item joined by '|' (page with skip when there are more than 50 rows) and pass each item's lines in order as extText on the order (its own item) and on each component. PROVIDENCE reads the drawing status from them; do not interpret them yourself.
   For the sales orders found (DemandTable 37), read "Sales Header" (Document Type = Order, "No." in the list): Sell-to Customer Name, External Document No., Requested Delivery Date, Promised Delivery Date, Shipment Date.
3. Call save_tracking_snapshot once per request with every order: header fields, finished/remaining quantity, extText, every component with its supply and extText, every routing operation with its summed output and scrap (0 when nothing is posted), and the links (DemandTable 37 → type 'sales_order', 5407 → type 'prod_order'; LinkType Reservation → 'reservation', Tracking → 'tracking'). Dates as YYYY-MM-DD, date-times as ISO. Do not work out the current operation yourself; PROVIDENCE derives it from the output per operation.
4. If a query fails, fix it once (check field names with bc_data_get_table_schema); if it still fails, save the request with error set to a one-line reason.
A request with missingDetail true was saved without components and extended texts: fetch it again completely, including ProvComponents, ProvSupply and ProvExtText. Never leave components or extText out of save_tracking_snapshot; send an empty list only when Business Central really has none.
Finish with one line per request: number, status, and where it sits.
Then call list_bom_requests and fetch any due Business Central BOMs the same way."#;

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

fn now(db: &Db) -> String {
    let conn = db.0.lock().unwrap();
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0)).unwrap_or_default()
}

fn ago(db: &Db, minutes: i64) -> String {
    let conn = db.0.lock().unwrap();
    conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now', ?1)", [format!("-{minutes} minutes")], |r| r.get(0))
        .unwrap_or_default()
}

fn all(db: &Db) -> R<Vec<Record>> {
    records::list(db, TABLE, None).map_err(|e| e.to_string())
}

fn find<'a>(rows: &'a [Record], query: &str) -> Option<&'a Record> {
    rows.iter().find(|r| s(&r.data, "query").map(|q| q.eq_ignore_ascii_case(query)).unwrap_or(false))
}

fn save(db: &Db, id: String, data: Value, position: f64) -> R<Record> {
    records::upsert(db, TABLE, RecordInput { id, parent_id: None, data, position }).map_err(|e| e.to_string())
}

/// A request needs fetching when it was never fetched, the user asked for a refresh
/// after the last fetch, or the snapshot is older than `max_age` minutes.
/// A snapshot whose orders came without components and extended texts (taken with an
/// older procedure, or a run that skipped those steps). Such requests are due again.
fn needs_detail(r: &Record) -> bool {
    let empty = |o: &Value, k: &str| o.get(k).and_then(Value::as_array).map(|a| a.is_empty()).unwrap_or(true);
    r.data["orders"].as_array().map(|orders| orders.iter().any(|o| empty(o, "components") && empty(o, "extText"))).unwrap_or(false)
}

fn is_due(r: &Record, cutoff: &str) -> bool {
    if s(&r.data, "state").as_deref() == Some("ok") && needs_detail(r) {
        return true;
    }
    let fetched = s(&r.data, "fetchedAt");
    let requested = s(&r.data, "requestedAt");
    match fetched {
        None => true,
        Some(f) => requested.map(|q| q > f).unwrap_or(false) || f.as_str() < cutoff,
    }
}

fn brief(r: &Record, cutoff: &str) -> Value {
    json!({
        "query": r.data["query"],
        "kind": r.data.get("kind").cloned().unwrap_or(json!("auto")),
        "resolvedAs": r.data["resolvedAs"],
        "company": r.data["company"],
        "state": r.data.get("state").cloned().unwrap_or(json!("pending")),
        "fetchedAt": r.data["fetchedAt"],
        "orders": r.data["orders"].as_array().map(|a| a.len()).unwrap_or(0),
        "due": is_due(r, cutoff),
        "missingDetail": needs_detail(r),
    })
}

fn kind_of(a: &Value) -> String {
    match s(a, "kind").as_deref() {
        Some("order") => "order".into(),
        Some("item") => "item".into(),
        _ => "auto".into(),
    }
}

/// Keep only object-shaped orders, with list fields as arrays, so a sloppy call can't
/// store something the view can't render.
fn clean_orders(v: Option<&Value>) -> R<Vec<Value>> {
    let Some(v) = v else { return Ok(vec![]) };
    let arr = v.as_array().ok_or("orders must be an array")?;
    let mut out = Vec::new();
    for o in arr.iter().take(MAX_ORDERS) {
        let Some(obj) = o.as_object() else { return Err("each order must be an object".into()) };
        if s(o, "no").is_none() {
            return Err("each order needs 'no' (the production order number)".into());
        }
        let mut obj = obj.clone();
        for k in ["operations", "links"] {
            obj.insert(k.into(), Value::Array(objects(obj.get(k), usize::MAX)));
        }
        // Operation numbers are text in BC ("10", "0020"); accept numbers, drop unnumbered.
        if let Some(Value::Array(ops)) = obj.get_mut("operations") {
            for op in ops.iter_mut() {
                for k in ["no", "nextNo"] {
                    if let Some(n) = op.get(k).filter(|v| v.is_number()).map(|v| v.to_string()) {
                        op[k] = Value::String(n);
                    }
                }
            }
            ops.retain(|op| s(op, "no").is_some());
        }
        // Only clean what was sent: a missing components/extText key means the snapshot was
        // taken without them (see needs_detail), which is not the same as "none".
        if obj.contains_key("extText") {
            clean_text(&mut obj);
        }
        if obj.contains_key("components") {
            let comps: Vec<Value> = objects(obj.get("components"), MAX_COMPONENTS)
                .into_iter()
                .filter(|c| s(c, "itemNo").is_some())
                .map(|mut c| {
                    let m = c.as_object_mut().unwrap();
                    m.insert("supply".into(), Value::Array(objects(m.get("supply"), usize::MAX)));
                    if m.contains_key("extText") {
                        clean_text(m);
                    }
                    c
                })
                .collect();
            obj.insert("components".into(), Value::Array(comps));
        }
        out.push(Value::Object(obj));
    }
    Ok(out)
}

/// The objects of an array field, at most `max`; anything else becomes an empty list.
fn objects(v: Option<&Value>, max: usize) -> Vec<Value> {
    v.and_then(Value::as_array).map(|a| a.iter().filter(|x| x.is_object()).take(max).cloned().collect()).unwrap_or_default()
}

/// extText as a list of strings (a single string is split into lines).
fn clean_text(obj: &mut serde_json::Map<String, Value>) {
    let lines: Vec<Value> = match obj.get("extText") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(|x| json!(x)).take(MAX_TEXT_LINES).collect(),
        Some(Value::String(t)) => t.lines().map(|x| json!(x)).take(MAX_TEXT_LINES).collect(),
        _ => vec![],
    };
    obj.insert("extText".into(), Value::Array(lines));
}

pub fn definitions() -> Vec<Value> {
    let number = json!({ "type": "string", "description": "Item number or production order number as the user typed it" });
    let date = json!({ "type": "string", "description": "YYYY-MM-DD" });
    let qty = json!({ "type": "number" });
    let operation = json!({
        "type": "object",
        "properties": {
            "no": { "type": "string", "description": "Operation No., e.g. 030" },
            "nextNo": { "type": "string" },
            "description": { "type": "string" },
            "workCenterNo": { "type": "string" },
            "workCenterName": { "type": "string" },
            "inputQty": qty, "outputQty": qty, "scrapQty": qty,
            "start": { "type": "string", "description": "Starting Date-Time (ISO)" },
            "end": { "type": "string", "description": "Ending Date-Time (ISO)" },
        },
        "required": ["no"],
    });
    let link = json!({
        "type": "object",
        "properties": {
            "type": { "type": "string", "enum": ["sales_order", "prod_order"] },
            "kind": { "type": "string", "enum": ["reservation", "tracking"] },
            "no": { "type": "string" }, "line": { "type": "integer" }, "qty": qty,
            "customer": { "type": "string" }, "externalDocNo": { "type": "string" },
            "requestedDate": date, "promisedDate": date, "shipmentDate": date,
        },
        "required": ["type", "no"],
    });
    let text = json!({ "type": "array", "items": { "type": "string" }, "description": "Item Extended Text lines (Language Code blank), in Text No. / Line No. order" });
    let supply = json!({
        "type": "object",
        "properties": {
            "type": { "type": "string", "enum": ["stock", "purchase_order", "planned", "prod_order", "transfer", "other"] },
            "no": { "type": "string", "description": "Purchase or production order number" },
            "line": { "type": "integer" }, "qty": qty,
            "expectedDate": date,
            "vendor": { "type": "string" },
            "outstandingQty": qty, "receivedQty": qty,
            "pegged": { "type": "boolean", "description": "false for an open purchase line of the item that is not reserved/tracked to this order" },
        },
        "required": ["type"],
    });
    let component = json!({
        "type": "object",
        "properties": {
            "lineNo": { "type": "integer" },
            "itemNo": { "type": "string" },
            "description": { "type": "string" },
            "qty": { "type": "number", "description": "Expected Quantity" },
            "remainingQty": qty,
            "uom": { "type": "string" },
            "dueDate": date,
            "replenishment": { "type": "string", "description": "Item Replenishment System: Purchase, Prod. Order, Assembly, Transfer" },
            "vendor": { "type": "string" },
            "supply": { "type": "array", "items": supply },
            "extText": text,
        },
        "required": ["itemNo"],
    });
    let order = json!({
        "type": "object",
        "properties": {
            "no": { "type": "string" },
            "status": { "type": "string", "enum": ["Firm Planned", "Released", "Finished"] },
            "description": { "type": "string" },
            "itemNo": { "type": "string" },
            "quantity": qty, "finishedQty": qty, "remainingQty": qty,
            "uom": { "type": "string" },
            "startingDate": date, "endingDate": date, "dueDate": date,
            "initialDueDate": date, "finishedDate": date,
            "location": { "type": "string" },
            "operations": { "type": "array", "items": operation },
            "links": { "type": "array", "items": link },
            "components": { "type": "array", "items": component },
            "extText": text,
        },
        "required": ["no", "status"],
    });
    vec![
        json!({
            "name": "list_tracking_requests",
            "title": "List production tracking requests",
            "description": "List the item and production order numbers the user tracks in PROVIDENCE (Planning → Tracking), with which ones are due for a refresh, plus the exact procedure and Business Central queries to fetch them. Then fetch each due one and call save_tracking_snapshot.",
            "inputSchema": { "type": "object", "properties": {
                "all": { "type": "boolean", "default": false, "description": "Include requests that are not due" },
                "max_age_minutes": { "type": "integer", "default": 30, "description": "Snapshots older than this are due" },
            }, "required": [] },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "openWorldHint": false },
        }),
        json!({
            "name": "track_production",
            "title": "Track an item or production order",
            "description": "Add an item number or production order number to the user's tracking watchlist (only when the user asks).",
            "inputSchema": { "type": "object", "properties": {
                "query": number,
                "kind": { "type": "string", "enum": ["auto", "order", "item"], "default": "auto" },
            }, "required": ["query"] },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
        }),
        json!({
            "name": "save_tracking_snapshot",
            "title": "Save a production tracking snapshot",
            "description": "Store what Business Central says about one tracked number: every matching production order with its routing operations, posted output per operation and linked sales orders. Replaces the previous snapshot for that number.",
            "inputSchema": { "type": "object", "properties": {
                "query": number,
                "company": { "type": "string", "description": "Business Central company the orders were read from" },
                "resolved_as": { "type": "string", "enum": ["order", "item"] },
                "orders": { "type": "array", "items": order },
                "not_found": { "type": "boolean", "description": "Nothing in Business Central matches the number" },
                "error": { "type": "string", "description": "One-line reason when the fetch failed" },
            }, "required": ["query"] },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
        }),
        json!({
            "name": "link_tracking_to_project",
            "title": "Link a tracked number to a project",
            "description": "Link a tracked item or production order number to a project, so it shows on the project page and counts toward its production progress (components threaded under it count too). Omit project to unlink. Only when the user asks.",
            "inputSchema": { "type": "object", "properties": {
                "query": number,
                "project": { "type": "string", "description": "Project title, id or unique id (e.g. PRJ-4); omit to unlink" },
            }, "required": ["query"] },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false },
        }),
    ]
}

pub fn call(db: &Db, name: &str, a: &Value) -> Option<R<Value>> {
    Some(match name {
        "list_tracking_requests" => list_requests(db, a),
        "track_production" => track(db, a),
        "save_tracking_snapshot" => save_snapshot(db, a),
        _ => return None,
    })
}

fn list_requests(db: &Db, a: &Value) -> R<Value> {
    let max_age = a.get("max_age_minutes").and_then(Value::as_i64).filter(|m| *m > 0).unwrap_or(30);
    let cutoff = ago(db, max_age);
    let want_all = a.get("all").and_then(Value::as_bool).unwrap_or(false);
    let rows = all(db)?;
    let requests: Vec<Value> = rows.iter().filter(|r| want_all || is_due(r, &cutoff)).map(|r| brief(r, &cutoff)).collect();
    let note = if rows.is_empty() {
        "The user tracks nothing yet. They add numbers in PROVIDENCE → Planning → Tracking."
    } else if requests.is_empty() {
        "Everything is fresh; nothing to fetch."
    } else {
        "Fetch each request below as described in instructions."
    };
    Ok(json!({ "note": note, "requests": requests, "instructions": super::with_companies(db, INSTRUCTIONS) }))
}

fn track(db: &Db, a: &Value) -> R<Value> {
    let query = s(a, "query").ok_or("query is required")?;
    let rows = all(db)?;
    if let Some(r) = find(&rows, &query) {
        return Ok(json!({ "id": r.id, "duplicate": true, "note": "Already tracked." }));
    }
    let pos = rows.iter().map(|r| r.position).fold(0.0, f64::min) - 1.0;
    let data = json!({ "query": query, "kind": kind_of(a), "state": "pending", "requestedAt": now(db), "orders": [] });
    let r = save(db, uuidv7(), data, pos)?;
    Ok(json!({ "id": r.id, "duplicate": false }))
}

fn save_snapshot(db: &Db, a: &Value) -> R<Value> {
    let query = s(a, "query").ok_or("query is required")?;
    let orders = clean_orders(a.get("orders"))?;
    let rows = all(db)?;
    let (id, mut data, pos) = match find(&rows, &query) {
        Some(r) => (r.id.clone(), r.data.clone(), r.position),
        None => {
            let pos = rows.iter().map(|r| r.position).fold(0.0, f64::min) - 1.0;
            (uuidv7(), json!({ "query": query, "kind": "auto" }), pos)
        }
    };
    let error = s(a, "error");
    let not_found = a.get("not_found").and_then(Value::as_bool).unwrap_or(false);
    let state = if error.is_some() {
        "error"
    } else if not_found {
        "not_found"
    } else {
        "ok"
    };
    data["state"] = json!(state);
    data["error"] = json!(error);
    data["fetchedAt"] = json!(now(db));
    // Remember the company only where the number was found, so later runs go straight there.
    if state == "ok" {
        if let Some(c) = s(a, "company") {
            data["company"] = json!(c);
        }
    }
    if state == "ok" {
        data["orders"] = json!(orders);
        data["resolvedAs"] = json!(s(a, "resolved_as").unwrap_or_else(|| if orders.len() == 1 { "order".into() } else { "item".into() }));
    } else if state == "not_found" {
        data["orders"] = json!([]);
    }
    // On error the previous snapshot stays, marked with the error, rather than vanishing.
    let n = orders.len();
    save(db, id.clone(), data, pos)?;
    Ok(json!({ "id": id, "state": state, "orders": n }))
}

// ── Projects ─────────────────────────────────────────────────────────────────

/// Link a tracked number to a project page (or unlink with None). Tracks it first if needed.
pub fn set_project(db: &Db, query: &str, project_id: Option<&str>) -> R<()> {
    let rows = all(db)?;
    let (id, mut data, pos) = match find(&rows, query) {
        Some(r) => (r.id.clone(), r.data.clone(), r.position),
        None => {
            if project_id.is_none() {
                return Err(format!("{query} is not tracked."));
            }
            let pos = rows.iter().map(|r| r.position).fold(0.0, f64::min) - 1.0;
            let q = query.trim().to_uppercase();
            (uuidv7(), json!({ "query": q, "kind": "auto", "state": "pending", "requestedAt": now(db), "orders": [] }), pos)
        }
    };
    data["projectId"] = json!(project_id);
    save(db, id, data, pos)?;
    Ok(())
}

/// Tracked numbers linked to a project, with a short line per order. Components threaded
/// beneath them in the app are not listed here.
pub fn for_project(db: &Db, project_id: &str) -> R<Vec<Value>> {
    Ok(all(db)?
        .iter()
        .filter(|r| r.data.get("projectId").and_then(Value::as_str) == Some(project_id))
        .map(|r| {
            let orders: Vec<Value> = r.data["orders"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|o| {
                            json!({
                                "no": o["no"], "status": o["status"], "description": o["description"],
                                "quantity": o["quantity"], "finishedQty": o["finishedQty"], "dueDate": o["dueDate"],
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            json!({ "query": r.data["query"], "state": r.data["state"], "fetchedAt": r.data["fetchedAt"], "orders": orders })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operation_numbers_become_text() {
        let db = Db::in_memory().unwrap();
        save_snapshot(&db, &json!({ "query": "A", "orders": [{ "no": "A1", "status": "Released",
            "operations": [{ "no": 10, "nextNo": 20 }, { "no": "20" }, { "description": "no number" }] }] })).unwrap();
        let ops = all(&db).unwrap()[0].data["orders"][0]["operations"].clone();
        assert_eq!(ops, json!([{ "no": "10", "nextNo": "20" }, { "no": "20" }]));
    }

    #[test]
    fn watchlist_and_snapshots() {
        let db = Db::in_memory().unwrap();
        track(&db, &json!({ "query": "PO-0001" })).unwrap();
        assert_eq!(track(&db, &json!({ "query": "po-0001" })).unwrap()["duplicate"], true);

        let due = list_requests(&db, &json!({})).unwrap();
        assert_eq!(due["requests"].as_array().unwrap().len(), 1);
        assert!(due["instructions"].as_str().unwrap().contains("Capacity Ledger Entry"));

        let r = save_snapshot(&db, &json!({
            "query": "PO-0001",
            "orders": [{ "no": "PO-0001", "status": "Released", "quantity": 30,
                "operations": [{ "no": "010", "inputQty": 30, "outputQty": 0 }, "junk"],
                "components": [], "extText": ["sample text"] }],
        }))
        .unwrap();
        assert_eq!(r["state"], "ok");
        let rows = all(&db).unwrap();
        assert_eq!(rows[0].data["resolvedAs"], "order");
        assert_eq!(rows[0].data["orders"][0]["operations"].as_array().unwrap().len(), 1);
        assert_eq!(rows[0].data["orders"][0]["links"], json!([]));

        // Fresh now, so nothing is due; with `all` it is still listed.
        assert_eq!(list_requests(&db, &json!({})).unwrap()["requests"].as_array().unwrap().len(), 0);
        assert_eq!(list_requests(&db, &json!({ "all": true })).unwrap()["requests"][0]["due"], false);

        // An error keeps the last good orders.
        save_snapshot(&db, &json!({ "query": "PO-0001", "error": "BC timed out" })).unwrap();
        let rows = all(&db).unwrap();
        assert_eq!(rows[0].data["state"], "error");
        assert_eq!(rows[0].data["orders"].as_array().unwrap().len(), 1);

        assert!(save_snapshot(&db, &json!({ "query": "X", "orders": [{ "status": "Released" }] })).is_err());
        let nf = save_snapshot(&db, &json!({ "query": "NOPE", "not_found": true })).unwrap();
        assert_eq!(nf["state"], "not_found");
    }

    #[test]
    fn company_is_remembered() {
        let db = Db::in_memory().unwrap();
        track(&db, &json!({ "query": "ITEM-1001" })).unwrap();
        // Not found in the company tried last: nothing to remember.
        save_snapshot(&db, &json!({ "query": "ITEM-1001", "not_found": true, "company": "Example Company B" })).unwrap();
        assert_eq!(list_requests(&db, &json!({ "all": true })).unwrap()["requests"][0]["company"], Value::Null);
        save_snapshot(&db, &json!({ "query": "ITEM-1001", "company": "Example Company B", "resolved_as": "item", "orders": [] })).unwrap();
        // A later save without a company keeps it, and the request carries it.
        save_snapshot(&db, &json!({ "query": "ITEM-1001", "resolved_as": "item", "orders": [] })).unwrap();
        let req = list_requests(&db, &json!({ "all": true })).unwrap();
        assert_eq!(req["requests"][0]["company"], "Example Company B");
        assert!(req["instructions"].as_str().unwrap().contains("use only that company"));
    }

    #[test]
    fn components_and_texts_are_cleaned() {
        let db = Db::in_memory().unwrap();
        save_snapshot(&db, &json!({
            "query": "ITEM-1001", "company": "Example Company B",
            "orders": [{ "no": "PO-0002", "status": "Released",
                "extText": "DRW-0001\nPRODUCTION Draft\nA",
                "components": [
                    { "itemNo": "ITEM-2002", "replenishment": "Purchase", "supply": [{ "type": "stock", "qty": 4 }, 7], "extText": ["screw", 3] },
                    { "description": "no item" },
                    "junk",
                ] }],
        }))
        .unwrap();
        let rows = all(&db).unwrap();
        let o = &rows[0].data["orders"][0];
        assert_eq!(rows[0].data["company"], "Example Company B");
        assert_eq!(o["extText"], json!(["DRW-0001", "PRODUCTION Draft", "A"]));
        assert_eq!(o["components"].as_array().unwrap().len(), 1);
        assert_eq!(o["components"][0]["supply"].as_array().unwrap().len(), 1);
        assert_eq!(o["components"][0]["extText"], json!(["screw"]));
    }

    #[test]
    fn snapshot_without_detail_stays_due() {
        let db = Db::in_memory().unwrap();
        save_snapshot(&db, &json!({ "query": "A", "orders": [{ "no": "A1", "status": "Released" }] })).unwrap();
        let rows = all(&db).unwrap();
        assert!(rows[0].data["orders"][0].get("components").is_none());
        let due = list_requests(&db, &json!({})).unwrap();
        assert_eq!(due["requests"][0]["missingDetail"], true);

        save_snapshot(&db, &json!({ "query": "A", "orders": [{ "no": "A1", "status": "Released", "components": [], "extText": ["x"] }] })).unwrap();
        assert_eq!(list_requests(&db, &json!({})).unwrap()["requests"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn snapshot_keeps_unknown_fields() {
        let db = Db::in_memory().unwrap();
        track(&db, &json!({ "query": "ITEM-1001" })).unwrap();
        let id = all(&db).unwrap()[0].id.clone();
        let mut data = all(&db).unwrap()[0].data.clone();
        data["projectId"] = json!("p1");
        save(&db, id, data, 0.0).unwrap();
        save_snapshot(&db, &json!({ "query": "ITEM-1001", "orders": [] })).unwrap();
        assert_eq!(all(&db).unwrap()[0].data["projectId"], "p1");
    }

    #[test]
    fn project_links_survive_snapshots() {
        let db = Db::in_memory().unwrap();
        set_project(&db, "ITEM-1001", Some("prj")).unwrap();
        assert_eq!(for_project(&db, "prj").unwrap().len(), 1);
        save_snapshot(&db, &json!({ "query": "ITEM-1001", "resolved_as": "item",
            "orders": [{ "no": "PO-1", "status": "Released" }] })).unwrap();
        let linked = for_project(&db, "prj").unwrap();
        assert_eq!(linked[0]["orders"][0]["no"], "PO-1");
        set_project(&db, "ITEM-1001", None).unwrap();
        assert!(for_project(&db, "prj").unwrap().is_empty());
        assert!(set_project(&db, "NOPE", None).is_err());
    }
}
