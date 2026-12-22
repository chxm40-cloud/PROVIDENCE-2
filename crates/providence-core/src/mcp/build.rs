//! Building from a page with the user's other local MCP servers: CODESYS programs and
//! SolidWorks parts. Claude reads a page through `get_build_context`, works in the other
//! server's tools, and puts the result back on the page: a note, or a 3D model with
//! `add_model_to_page`. The servers never talk to each other directly.

use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};

use super::tools::{self, s, Model, R};
use crate::db::Db;
use crate::records;

/// What the 3D model block can show.
const MODEL_EXTS: &[&str] = &["step", "stp", "stl", "3mf"];
const MAX_MODEL_BYTES: u64 = 250 * 1024 * 1024;

const CODESYS_STEPS: &str = "\
1. Read the page below: it says what to build. Note the inputs and outputs, setpoints, limits, units and sequence it gives. \
Ask about anything missing that decides how the machine behaves (I/O, limits, safe states); list smaller assumptions at the end.
2. Use the codesys tools. Call cds_status, ask which .project to work in if the page doesn't name one, then cds_project_tree and \
cds_read_pou before writing. If the listener isn't running, tell the user how to start it: writing needs it.
3. Write Structured Text with the page's names and units, run cds_build and fix the errors.
4. Show what changed and ask before cds_save. Stop there: the user reviews the project and downloads it to the PLC.
5. Record the result with append_page_note: project file, POUs added or changed, build result, assumptions and open points.";

const SOLIDWORKS_STEPS: &str = "\
1. Read the page below: it says what to model. Collect the dimensions, material and standards it gives. Ask for a missing dimension \
that decides fit or strength; list smaller assumptions at the end.
2. Use the solidworks tools. Call sw_status, model the part in millimetres with fully defined sketches, and check it with \
sw_mass_properties and sw_screenshot.
3. Ask before saving the native file (sw_save_as). Then export a STEP copy with sw_export.
4. Call add_model_to_page with the path sw_export returned (exported_to), and in its note the native file, material, mass, \
assumptions and open points. Use the same file name for a later revision, so the model on the page is updated.";

pub fn definitions() -> Vec<Value> {
    let page = json!({ "type": "string", "description": "Page id, unique id (e.g. PRJ-4) or title" });
    vec![
        tools::tool(
            "get_build_context",
            "Get a page as build context",
            "Call this first when the user wants a CODESYS program or a SolidWorks part made from a PROVIDENCE page. Returns the page \
             (properties, notes, tables, file names) and the steps to follow with the codesys or solidworks tools. Notes with \
             private: true are marked \"don't share\": use them, but don't copy them into code comments or file properties.",
            json!({ "page": page, "target": { "type": "string", "enum": ["codesys", "solidworks"] } }),
            &["page", "target"],
            true,
        ),
        tools::tool(
            "add_model_to_page",
            "Add a 3D model to a page",
            "Show a 3D model on a page, from a STEP, STL or 3MF file on this PC, for example one written by sw_export. The file is \
             copied into PROVIDENCE. A model with the same file name already on the page is updated in place.",
            json!({
                "page": page,
                "file": { "type": "string", "description": "Full path of the .step, .stp, .stl or .3mf file" },
                "note": { "type": "string", "description": "Text to add under it: material, mass, source file, assumptions" },
            }),
            &["page", "file"],
            false,
        ),
    ]
}

pub fn call(db: &Db, name: &str, a: &Value) -> Option<R<Value>> {
    match name {
        "get_build_context" => Some(context(db, a)),
        "add_model_to_page" => Some(add_model(db, &super::data_dir().join("assets"), a)),
        _ => None,
    }
}

fn context(db: &Db, a: &Value) -> R<Value> {
    let steps = match s(a, "target").as_deref() {
        Some("codesys") => CODESYS_STEPS,
        Some("solidworks") => SOLIDWORKS_STEPS,
        _ => return Err("target must be codesys or solidworks".into()),
    };
    let page = tools::call(db, "get_page", &json!({ "page": s(a, "page").ok_or("missing page")? }))?;
    Ok(json!({ "steps": steps, "page": page }))
}

/// The file if it is a model the viewer can open, with its lower-case extension.
fn check_model(path: &str) -> R<(PathBuf, String)> {
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() {
        return Err("Give the full path of the file.".into());
    }
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    if !MODEL_EXTS.contains(&ext.as_str()) {
        return Err("Use a STEP, STL or 3MF file. Export other formats first, for example with sw_export to a .step path.".into());
    }
    let meta = std::fs::metadata(&p).map_err(|e| format!("Cannot read {}: {e}", p.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a file.", p.display()));
    }
    if meta.len() > MAX_MODEL_BYTES {
        return Err(format!("The file is {} MB; the limit is {} MB.", meta.len() >> 20, MAX_MODEL_BYTES >> 20));
    }
    let mut head = Vec::new();
    std::fs::File::open(&p).and_then(|f| f.take(512).read_to_end(&mut head)).map_err(|e| format!("Cannot read {}: {e}", p.display()))?;
    let valid = match ext.as_str() {
        "3mf" => head.starts_with(b"PK"),
        // Text, or a binary file of at least its 84-byte header.
        "stl" => head.starts_with(b"solid") || head.len() >= 84,
        _ => String::from_utf8_lossy(&head).contains("ISO-10303-21"),
    };
    if !valid {
        return Err(format!("{} is not a valid {} file.", p.display(), ext.to_uppercase()));
    }
    Ok((p, ext))
}

fn add_model(db: &Db, assets: &Path, a: &Value) -> R<Value> {
    let m = Model::load(db)?;
    let page = m.page(&s(a, "page").ok_or("missing page")?, None)?;
    let (file, ext) = check_model(&s(a, "file").ok_or("missing file")?)?;
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();

    // Same naming as the app's own uploads. The file it replaces stays, so undo keeps working.
    let to = assets.join(format!("{}.{ext}", tools::uuidv7()));
    std::fs::create_dir_all(assets).and_then(|_| std::fs::copy(&file, &to)).map_err(|e| format!("Cannot copy the file: {e}"))?;
    let src = to.to_string_lossy().into_owned();

    let placed = (|| -> R<(String, bool)> {
        let same = tools::page_blocks(db, &page.id)?.into_iter().map(|(b, _)| b).find(|b| {
            b.data["type"] == "model" && b.data.pointer("/data/name").and_then(Value::as_str).is_some_and(|n| n.eq_ignore_ascii_case(&name))
        });
        match same {
            Some(b) => {
                let set = [("/data/src".to_string(), json!(src))].into_iter().collect();
                records::patch(db, "blocks", &b.id, set).map_err(|e| e.to_string())?;
                Ok((b.id, true))
            }
            None => Ok((tools::append_block(db, &page.id, "model", (6, 10), json!({ "src": src, "name": name }))?.id, false)),
        }
    })();
    let (block, updated) = placed.inspect_err(|_| {
        let _ = std::fs::remove_file(&to);
    })?;
    if let Some(note) = s(a, "note") {
        tools::append_text(db, &page.id, tools::text_to_html(&note))?;
    }
    Ok(json!({ "page": s(&page.data, "title"), "blockId": block, "name": name, "updated": updated }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::records::RecordInput;

    fn put(db: &Db, t: &str, id: &str, parent: Option<&str>, data: Value) {
        records::upsert(db, t, RecordInput { id: id.into(), parent_id: parent.map(Into::into), data, position: 0.0 }).unwrap();
    }

    fn seed() -> Db {
        let db = Db::in_memory().unwrap();
        put(&db, "databases", "db", None, json!({ "name": "Projects" }));
        put(&db, "pages", "p1", Some("db"), json!({ "title": "Pump skid", "props": {} }));
        db
    }

    #[test]
    fn context_reads_tables_and_sections() {
        let db = seed();
        let at = |y: i64| json!({ "x": 0, "y": y, "w": 12, "h": 4 });
        put(&db, "blocks", "b1", Some("p1"), json!({ "type": "section", "layout": at(0), "data": { "title": "I/O", "private": true } }));
        put(&db, "blocks", "b2", Some("b1"), json!({ "type": "table", "layout": at(0), "data": { "rows": [["Tag", "Type"], ["Level", "REAL"]] } }));
        put(&db, "blocks", "b3", Some("p1"), json!({ "type": "tabs", "layout": at(5), "data": { "tabs": [{ "id": "a", "name": "Sequence" }] } }));
        put(&db, "blocks", "b4", Some("b3.a"), json!({ "type": "text", "layout": at(0), "data": { "html": "<p>Start at 20 %</p>" } }));

        let c = context(&db, &json!({ "page": "pump", "target": "codesys" })).unwrap();
        assert!(c["steps"].as_str().unwrap().contains("cds_build"));
        let canvas = c["page"]["canvas"].as_array().unwrap();
        assert_eq!(canvas[0]["text"], "I/O");
        assert_eq!(canvas[1]["text"], "Tag | Type\nLevel | REAL");
        // Blocks inside a private section are private too.
        assert_eq!(canvas[1]["private"], true);
        assert_eq!(canvas[2]["text"], "Sequence");
        assert_eq!(canvas[3]["text"], "Start at 20 %");
        assert!(canvas[3].get("private").is_none());
        assert!(context(&db, &json!({ "page": "pump", "target": "excel" })).is_err());
    }

    #[test]
    fn model_is_copied_then_updated() {
        let db = seed();
        let dir = std::env::temp_dir().join(format!("providence-model-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let assets = dir.join("assets");
        let file = dir.join("Valve.STEP");
        std::fs::write(&file, "ISO-10303-21;\nHEADER;").unwrap();
        let args = json!({ "page": "pump", "file": file.to_string_lossy(), "note": "316L" });

        let first = add_model(&db, &assets, &args).unwrap();
        assert_eq!(first["updated"], false);
        let src = |id: &Value| {
            let b = records::find(&db, "blocks", id.as_str().unwrap()).unwrap().unwrap();
            assert_eq!(b.data["type"], "model");
            assert_eq!(b.data["data"]["name"], "Valve.STEP");
            b.data["data"]["src"].as_str().unwrap().to_string()
        };
        let before = src(&first["blockId"]);
        assert!(before.ends_with(".step") && Path::new(&before).starts_with(&assets));

        std::fs::write(&file, "ISO-10303-21;\nHEADER; rev 2").unwrap();
        let again = add_model(&db, &assets, &json!({ "page": "pump", "file": file.to_string_lossy() })).unwrap();
        assert_eq!(again["updated"], true);
        assert_eq!(again["blockId"], first["blockId"]);
        let after = src(&again["blockId"]);
        assert_ne!(before, after);
        assert!(std::fs::read_to_string(after).unwrap().contains("rev 2"));
        // One model and one note.
        assert_eq!(records::list(&db, "blocks", Some("p1")).unwrap().len(), 2);

        let refuse = |f: &Path| add_model(&db, &assets, &json!({ "page": "pump", "file": f.to_string_lossy() })).unwrap_err();
        assert!(refuse(Path::new("Valve.step")).contains("full path"));
        assert!(refuse(&dir.join("Valve.sldprt")).contains("sw_export"));
        assert!(refuse(&dir.join("gone.step")).contains("Cannot read"));
        let fake = dir.join("fake.step");
        std::fs::write(&fake, "hello").unwrap();
        assert!(refuse(&fake).contains("not a valid"));
        assert_eq!(std::fs::read_dir(&assets).unwrap().count(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
