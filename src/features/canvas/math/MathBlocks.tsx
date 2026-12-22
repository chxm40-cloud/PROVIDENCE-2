import { useEffect, useMemo, useRef, useState } from "react";
import { useEditing } from "../editing";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Globe, Pause, Play } from "lucide-react";
import { IDENT } from "@/lib/math";
import { useCanvas, type Block } from "../store";
import { GLOBAL_VARS, useSignals, useVars } from "../signals";

const fmt = (v: number) => (Math.abs(v) >= 1000 || Number.isInteger(v) ? String(Math.round(v * 1000) / 1000) : v.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));

// ── Slider ───────────────────────────────────────────────────────────────────

interface SliderData {
  name?: string;
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  /** "global": visible on every dashboard; otherwise only on this canvas. */
  scope?: "scoped" | "global";
}

/** A named variable on the canvas. Graphs, formulas and scripts read it live. */
export function SliderBlock({ block, canvasId }: { block: Block<SliderData>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const { publish, retract, release, forget } = useSignals();
  const { name = "a", min = 0, max = 10, step = 0.1 } = block.data;
  const global = block.data.scope === "global";
  const ns = global ? GLOBAL_VARS : canvasId;
  const [value, setValue] = useState(block.data.value ?? 1);
  const [playing, setPlaying] = useState(false);
  const [editing, setEditing] = useEditing(block.id);
  const dir = useRef(1);

  // Publish to the bus; retract when renamed or removed. A global variable keeps its
  // last value when the dashboard closes, but an old name is dropped on rename.
  useEffect(() => {
    const own = useSignals.getState().owners[GLOBAL_VARS] ?? {};
    const gone = Object.keys(own).filter((k) => own[k] === block.id && !(global && k === name));
    if (gone.length) forget(GLOBAL_VARS, gone);
  }, [block.id, global, name, forget]);
  useEffect(() => {
    publish(ns, block.id, { [name]: value });
  }, [ns, block.id, name, value, publish]);
  useEffect(() => () => retract(canvasId, block.id), [canvasId, block.id, name, global, retract]);
  useEffect(() => () => release(GLOBAL_VARS, block.id), [block.id, release]);

  // Animation sweeps min ↔ max on its own 30 Hz tick. It only touches the bus,
  // never the saved value.
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setValue((v) => {
        let n = v + dir.current * Math.max(step, (max - min) / 150);
        if (n >= max || n <= min) {
          dir.current *= -1;
          n = Math.min(max, Math.max(min, n));
        }
        return n;
      });
    }, 1000 / 30);
    return () => clearInterval(t);
  }, [playing, min, max, step]);

  const commit = (v: number) => setData(block.id, { value: v });

  return (
    <div className="blk-pad slider-block">
      <div className="sl-head">
        {editing ? (
          <div className="sl-config">
            <input className="input mono" defaultValue={name} title="Variable name" onBlur={(e) => IDENT.test(e.target.value) && setData(block.id, { name: e.target.value })} />
            <input className="input mono" type="number" defaultValue={min} title="Min" onBlur={(e) => setData(block.id, { min: Number(e.target.value) })} />
            <input className="input mono" type="number" defaultValue={max} title="Max" onBlur={(e) => setData(block.id, { max: Number(e.target.value) })} />
            <input className="input mono" type="number" defaultValue={step} title="Step" onBlur={(e) => setData(block.id, { step: Number(e.target.value) || 0.1 })} />
            <button
              className={`icon-btn tiny ${global ? "on" : ""}`}
              title={global ? "Global: visible on every dashboard. Click to keep it on this canvas" : "Scoped to this canvas. Click to make it global"}
              onClick={() => setData(block.id, { scope: global ? "scoped" : "global" })}
            >
              <Globe size={12} />
            </button>
            <button className="btn small" onClick={() => setEditing(false)}>
              Done
            </button>
          </div>
        ) : (
          <>
            <button className={`icon-btn tiny sl-play ${playing ? "on" : ""}`} onClick={() => setPlaying(!playing)} title={playing ? "Pause" : "Animate"}>
              {playing ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <button className="sl-name mono" onClick={() => setEditing(true)} title={global ? "Global variable. Configure" : "Configure"}>
              {global && <Globe size={10} className="sl-global" />}
              {name}
            </button>
            <span className="sl-value mono">= {fmt(value)}</span>
          </>
        )}
      </div>
      <input
        type="range"
        className="sl-range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => setValue(Number(e.target.value))}
        onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
      />
      <div className="sl-scale mono muted">
        <span>{fmt(min)}</span>
        <span>{fmt(max)}</span>
      </div>
    </div>
  );
}

// ── LaTeX ────────────────────────────────────────────────────────────────────

/** LaTeX rendered with KaTeX. `{{name}}` is replaced by the live value of a variable. */
export function LatexBlock({ block, canvasId }: { block: Block<{ tex?: string }>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const vars = useVars(canvasId);
  const tex = block.data.tex ?? "";
  const [editing, setEditing] = useEditing(block.id, !tex);
  const html = useMemo(() => {
    const filled = tex.replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g, (_, n: string) => (n in vars ? fmt(vars[n]) : `\\text{${n}?}`));
    return katex.renderToString(filled || "\\text{Click to write an equation}", { displayMode: true, throwOnError: false, trust: false });
  }, [tex, vars]);

  return (
    <div className="latex-block">
      <div className="latex-out" onClick={() => setEditing(true)} dangerouslySetInnerHTML={{ __html: html }} />
      {editing && (
        <textarea
          className="latex-src mono"
          autoFocus
          defaultValue={tex}
          placeholder="E = mc^2   ·   use {{a}} for a live variable"
          onChange={(e) => setData(block.id, { tex: e.target.value }, true)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => e.key === "Escape" && (e.target as HTMLTextAreaElement).blur()}
        />
      )}
    </div>
  );
}
