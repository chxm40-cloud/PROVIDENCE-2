//! Sandboxed Lua 5.4 for script blocks.
//!
//! Each script block gets its own Lua state, kept between ticks so scripts can hold
//! state in globals. Scripts define `function tick(inputs, dt)` and return a table of
//! numbers; those values go to the canvas signal bus. Scripts cannot touch the document
//! store, the filesystem or the OS:
//! * only the `math`, `string` and `table` libraries are loaded (no io, os, require, debug),
//! * memory is capped per state,
//! * each tick has an instruction budget, so an endless loop fails instead of hanging.

use mlua::{HookTriggers, Lua, LuaOptions, StdLib, Table, Value, VmState};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

const MEMORY_LIMIT: usize = 16 * 1024 * 1024;
/// Hook granularity and budget: 1000 × 5000 = 5M VM instructions per tick.
const HOOK_EVERY: u32 = 1000;
const HOOK_BUDGET: u32 = 5000;
const MAX_LOGS: usize = 50;

struct Engine {
    lua: Lua,
    source: String,
    ticks: Arc<AtomicU32>,
    logs: Arc<Mutex<Vec<String>>>,
}

#[derive(Default)]
pub struct LuaEngines(Mutex<HashMap<String, Engine>>);

#[derive(Debug, Serialize, Default)]
pub struct TickResult {
    pub outputs: BTreeMap<String, f64>,
    pub logs: Vec<String>,
    pub error: Option<String>,
}

fn new_engine(source: &str) -> mlua::Result<Engine> {
    let lua = Lua::new_with(StdLib::MATH | StdLib::STRING | StdLib::TABLE, LuaOptions::default())?;
    lua.set_memory_limit(MEMORY_LIMIT)?;

    let ticks = Arc::new(AtomicU32::new(0));
    let counter = ticks.clone();
    lua.set_hook(HookTriggers::new().every_nth_instruction(HOOK_EVERY), move |_, _| {
        if counter.fetch_add(1, Ordering::Relaxed) >= HOOK_BUDGET {
            return Err(mlua::Error::runtime("instruction limit exceeded (endless loop?)"));
        }
        Ok(VmState::Continue)
    })?;

    // print() goes to the block's log instead of stdout.
    let logs = Arc::new(Mutex::new(Vec::new()));
    let sink = logs.clone();
    let print = lua.create_function(move |_, args: mlua::Variadic<Value>| {
        let line = args
            .iter()
            .map(|v| v.to_string().unwrap_or_else(|_| format!("{v:?}")))
            .collect::<Vec<_>>()
            .join("\t");
        let mut l = sink.lock().unwrap();
        if l.len() < MAX_LOGS {
            l.push(line);
        }
        Ok(())
    })?;
    lua.globals().set("print", print)?;

    ticks.store(0, Ordering::Relaxed);
    lua.load(source).set_name("script").exec()?;
    Ok(Engine { lua, source: source.to_string(), ticks, logs })
}

fn run_tick(e: &Engine, inputs: &HashMap<String, f64>, dt: f64) -> mlua::Result<BTreeMap<String, f64>> {
    e.ticks.store(0, Ordering::Relaxed);
    let tick: mlua::Function = match e.lua.globals().get::<Value>("tick")? {
        Value::Function(f) => f,
        _ => return Err(mlua::Error::runtime("define a function tick(inputs, dt) that returns a table")),
    };
    let t = e.lua.create_table()?;
    for (k, v) in inputs {
        t.set(k.as_str(), *v)?;
    }
    let ret: Value = tick.call((t, dt))?;
    let mut out = BTreeMap::new();
    match ret {
        Value::Table(tbl) => collect(&tbl, &mut out)?,
        Value::Nil => {}
        Value::Number(n) => {
            out.insert("value".into(), n);
        }
        Value::Integer(i) => {
            out.insert("value".into(), i as f64);
        }
        other => return Err(mlua::Error::runtime(format!("tick returned {}, expected a table", other.type_name()))),
    }
    Ok(out)
}

fn collect(tbl: &Table, out: &mut BTreeMap<String, f64>) -> mlua::Result<()> {
    for pair in tbl.pairs::<String, Value>() {
        let (k, v) = pair?;
        let n = match v {
            Value::Number(n) => n,
            Value::Integer(i) => i as f64,
            Value::Boolean(b) => f64::from(u8::from(b)),
            _ => continue,
        };
        if n.is_finite() {
            out.insert(k, n);
        }
    }
    Ok(())
}

impl LuaEngines {
    /// Run one tick of block `id`. The state is (re)created when the source changes.
    pub fn tick(&self, id: &str, source: &str, inputs: &HashMap<String, f64>, dt: f64) -> TickResult {
        let mut engines = self.0.lock().unwrap();
        let stale = engines.get(id).map(|e| e.source != source).unwrap_or(true);
        if stale {
            engines.remove(id);
            match new_engine(source) {
                Ok(e) => {
                    engines.insert(id.to_string(), e);
                }
                Err(err) => return TickResult { error: Some(err.to_string()), ..Default::default() },
            }
        }
        let e = engines.get(id).expect("engine just inserted");
        let result = run_tick(e, inputs, dt);
        let logs = std::mem::take(&mut *e.logs.lock().unwrap());
        match result {
            Ok(outputs) => TickResult { outputs, logs, error: None },
            Err(err) => TickResult { outputs: BTreeMap::new(), logs, error: Some(err.to_string()) },
        }
    }

    pub fn reset(&self, id: &str) {
        self.0.lock().unwrap().remove(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inputs(pairs: &[(&str, f64)]) -> HashMap<String, f64> {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    #[test]
    fn keeps_state_between_ticks() {
        let e = LuaEngines::default();
        let src = "n = 0\nfunction tick(i, dt) n = n + 1; return { count = n, twice = i.a * 2 } end";
        e.tick("b", src, &inputs(&[("a", 3.0)]), 0.1);
        let r = e.tick("b", src, &inputs(&[("a", 4.0)]), 0.1);
        assert_eq!(r.error, None);
        assert_eq!(r.outputs["count"], 2.0);
        assert_eq!(r.outputs["twice"], 8.0);
    }

    #[test]
    fn sandbox_has_no_io_or_os() {
        let e = LuaEngines::default();
        let r = e.tick("b", "function tick() return { x = io.open('x') } end", &HashMap::new(), 0.1);
        assert!(r.error.is_some());
        let r = e.tick("c", "function tick() os.execute('echo hi') end", &HashMap::new(), 0.1);
        assert!(r.error.is_some());
        let r = e.tick("d", "function tick() return { ok = require == nil and 1 or 0 } end", &HashMap::new(), 0.1);
        assert_eq!(r.outputs["ok"], 1.0);
    }

    #[test]
    fn endless_loop_is_stopped() {
        let e = LuaEngines::default();
        let r = e.tick("b", "function tick() while true do end end", &HashMap::new(), 0.1);
        assert!(r.error.unwrap().contains("instruction limit"));
    }

    #[test]
    fn memory_is_capped() {
        let e = LuaEngines::default();
        let r = e.tick("b", "function tick() local t = {} for i = 1, 1e9 do t[i] = string.rep('x', 1024) end end", &HashMap::new(), 0.1);
        assert!(r.error.is_some());
    }

    #[test]
    fn print_is_captured() {
        let e = LuaEngines::default();
        let r = e.tick("b", "function tick() print('hello', 42) return {} end", &HashMap::new(), 0.1);
        assert_eq!(r.logs, vec!["hello\t42".to_string()]);
    }
}
