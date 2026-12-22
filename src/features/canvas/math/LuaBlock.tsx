import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Play, RotateCcw, Square } from "lucide-react";
import { isTauri } from "@/lib/backend";
import { useCanvas, type Block } from "../store";
import { useSignals } from "../signals";

interface LuaData {
  script?: string;
  rate?: number;
  running?: boolean;
}

interface TickResult {
  outputs: Record<string, number>;
  logs: string[];
  error: string | null;
}

export const LUA_TEMPLATE = `-- Runs in a sandbox (math, string, table only).
-- inputs: every variable on this canvas (sliders, other scripts).
-- Return a table: each entry becomes a variable on the canvas.
t = t or 0

function tick(inputs, dt)
  t = t + dt
  local a = inputs.a or 1
  return { wave = a * math.sin(t) }
end
`;

/**
 * Sandboxed Lua script on its own throttled tick (1–30 Hz). Outputs go to the
 * canvas signal bus only; a script can never write to the page.
 */
export function LuaBlock({ block, canvasId }: { block: Block<LuaData>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const { publish, retract } = useSignals();
  const script = block.data.script ?? LUA_TEMPLATE;
  const rate = Math.min(30, Math.max(1, block.data.rate ?? 10));
  const [running, setRunning] = useState(!!block.data.running && isTauri);
  const [result, setResult] = useState<TickResult | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const busy = useRef(false);
  const last = useRef(performance.now());

  useEffect(() => {
    if (!running || !isTauri) return;
    last.current = performance.now();
    const t = setInterval(async () => {
      if (busy.current) return; // never queue ticks behind a slow script
      busy.current = true;
      const now = performance.now();
      const dt = (now - last.current) / 1000;
      last.current = now;
      try {
        const vars = { ...(useSignals.getState().vars[canvasId] ?? {}) };
        const r = await invoke<TickResult>("lua_tick", { id: block.id, source: script, inputs: vars, dt });
        setResult(r);
        if (r.logs.length) setLogs((l) => [...l, ...r.logs].slice(-20));
        if (r.error) setRunning(false);
        else publish(canvasId, block.id, r.outputs);
      } finally {
        busy.current = false;
      }
    }, 1000 / rate);
    return () => clearInterval(t);
  }, [running, rate, script, canvasId, block.id, publish]);

  useEffect(() => () => retract(canvasId, block.id), [canvasId, block.id, retract]);

  const toggle = () => {
    const next = !running;
    setRunning(next);
    setData(block.id, { running: next });
    if (next) setLogs([]);
  };
  const reset = () => {
    if (isTauri) invoke("lua_reset", { id: block.id });
    retract(canvasId, block.id);
    setResult(null);
    setLogs([]);
  };

  return (
    <div className="lua-block">
      <div className="lua-bar">
        <span className="mono muted">lua</span>
        <button className={`icon-btn tiny ${running ? "on" : ""}`} onClick={toggle} disabled={!isTauri} title={running ? "Stop" : "Run"}>
          {running ? <Square size={11} /> : <Play size={12} />}
        </button>
        <button className="icon-btn tiny" onClick={reset} title="Reset state">
          <RotateCcw size={11} />
        </button>
        <select className="lua-rate mono" value={rate} onChange={(e) => setData(block.id, { rate: Number(e.target.value) })} title="Tick rate">
          {[1, 2, 5, 10, 20, 30].map((r) => (
            <option key={r} value={r}>
              {r} Hz
            </option>
          ))}
        </select>
        <span className="lua-outputs mono">
          {result?.error ? (
            <span className="err" title={result.error}>
              {result.error.split("\n")[0]}
            </span>
          ) : result ? (
            Object.entries(result.outputs)
              .map(([k, v]) => `${k}=${Math.round(v * 1000) / 1000}`)
              .join("  ")
          ) : !isTauri ? (
            "scripts run in the desktop app"
          ) : (
            ""
          )}
        </span>
      </div>
      <textarea
        className="lua-src mono"
        spellCheck={false}
        defaultValue={script}
        onChange={(e) => setData(block.id, { script: e.target.value }, true)}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            e.preventDefault();
            const ta = e.currentTarget;
            const { selectionStart: s, selectionEnd: en } = ta;
            ta.setRangeText("  ", s, en, "end");
            setData(block.id, { script: ta.value }, true);
          }
        }}
      />
      {logs.length > 0 && <pre className="lua-log mono">{logs.join("\n")}</pre>}
    </div>
  );
}
