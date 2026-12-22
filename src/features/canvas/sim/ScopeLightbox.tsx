/**
 * A scope opened large: axes with ticks, a legend, a crosshair that reads the values
 * under the pointer, and export as PNG (save or copy) or CSV. Keeps updating while the
 * simulation runs, since the simulator re-renders it every frame.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, FileSpreadsheet, ImageDown, Pause, Play, RotateCcw, StepForward, X } from "lucide-react";
import type { Trace } from "./engine";

export const TRACE_COLORS = ["var(--accent)", "#3b82d6", "#4d9a62", "#d4544a", "#a26fd6", "#d9893a", "#3aa8a8", "#c46aa8"];

interface Props {
  title: string;
  /** Legend name of each trace. */
  names: string[];
  trace: Trace | undefined;
  /** CSS colour of each trace (hex or a theme variable). */
  colors: string[];
  /** Pick a new colour for trace i. */
  onColor: (i: number, color: string) => void;
  tEnd: number;
  t: number;
  running: boolean;
  /** The diagram compiles, so it can run. */
  canRun: boolean;
  onPlay: () => void;
  onStep: () => void;
  onReset: () => void;
  onClose: () => void;
}

const fmt = (v: number) => {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(2);
  return String(Math.round(v * 1000) / 1000);
};

/** About `count` round tick values covering [lo, hi]. */
function ticks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

interface Theme {
  bg: string;
  grid: string;
  axis: string;
  text: string;
  colors: string[];
  font: string;
}

function theme(el: Element, colors: string[]): Theme {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  return {
    bg: v("--surface", "#161512"),
    grid: v("--border", "#2a2722"),
    axis: v("--text-faint", "#77705f"),
    text: v("--text-muted", "#b9b1a0"),
    colors: (colors.length ? colors : TRACE_COLORS).map((c) => (c.startsWith("var(") ? v(c.slice(4, -1), "#d4a72c") : c)),
    font: v("--font-mono", "ui-monospace, monospace"),
  };
}

interface Layout {
  pad: { l: number; r: number; t: number; b: number };
  tMax: number;
  lo: number;
  hi: number;
}

function layout(tr: Trace | undefined, tEnd: number): Layout {
  let lo = Infinity;
  let hi = -Infinity;
  for (const a of tr?.v ?? []) for (const v of a) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  if (!Number.isFinite(lo)) (lo = -1), (hi = 1);
  if (hi - lo < 1e-9) (lo -= 1), (hi += 1);
  const m = (hi - lo) * 0.06;
  const tMax = Math.max(tr?.t[tr.t.length - 1] ?? 0, tEnd, 1e-9);
  return { pad: { l: Math.min(80, 18 + 7 * Math.max(fmt(hi).length, fmt(lo).length)), r: 18, t: 36, b: 34 }, tMax, lo: lo - m, hi: hi + m };
}

/** Draw the plot into a 2D context of css size w × h. Shared by the view and the PNG export. */
function draw(ctx: CanvasRenderingContext2D, w: number, h: number, tr: Trace | undefined, names: string[], title: string, L: Layout, th: Theme) {
  const { pad, tMax, lo, hi } = L;
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const X = (t: number) => pad.l + (t / tMax) * pw;
  const Y = (v: number) => pad.t + ph - ((v - lo) / (hi - lo)) * ph;
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.font = `11px ${th.font}`;
  ctx.lineWidth = 1;
  // Grid and tick labels.
  ctx.strokeStyle = th.grid;
  ctx.fillStyle = th.axis;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const v of ticks(lo, hi, Math.max(3, Math.round(ph / 60)))) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(pad.l + pw, y);
    ctx.stroke();
    ctx.fillText(fmt(v), pad.l - 6, y);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const t of ticks(0, tMax, Math.max(3, Math.round(pw / 90)))) {
    const x = Math.round(X(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, pad.t);
    ctx.lineTo(x, pad.t + ph);
    ctx.stroke();
    ctx.fillText(fmt(t), x, pad.t + ph + 6);
  }
  ctx.textAlign = "right";
  ctx.fillText("t [s]", pad.l + pw, pad.t + ph + 19);
  // Axes.
  ctx.strokeStyle = th.axis;
  ctx.strokeRect(pad.l + 0.5, pad.t + 0.5, pw, ph);
  if (lo < 0 && hi > 0) {
    ctx.beginPath();
    ctx.moveTo(pad.l, Math.round(Y(0)) + 0.5);
    ctx.lineTo(pad.l + pw, Math.round(Y(0)) + 0.5);
    ctx.stroke();
  }
  // Traces, clipped to the plot area.
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.l, pad.t, pw, ph);
  ctx.clip();
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  tr?.v.forEach((a, i) => {
    ctx.strokeStyle = th.colors[i % th.colors.length];
    ctx.beginPath();
    let pen = false;
    a.forEach((v, j) => {
      if (!Number.isFinite(v)) return void (pen = false);
      const [x, y] = [X(tr.t[j]), Y(v)];
      if (pen) ctx.lineTo(x, y);
      else ctx.moveTo(x, y), (pen = true);
    });
    ctx.stroke();
  });
  ctx.restore();
  // Title and legend.
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = th.text;
  ctx.font = `600 12px ${th.font}`;
  ctx.fillText(title, pad.l, 18);
  ctx.font = `11px ${th.font}`;
  let x = pad.l + pw;
  ctx.textAlign = "right";
  for (let i = names.length - 1; i >= 0; i--) {
    ctx.fillStyle = th.text;
    ctx.fillText(names[i], x, 18);
    x -= ctx.measureText(names[i]).width + 8;
    ctx.fillStyle = th.colors[i % th.colors.length];
    ctx.fillRect(x - 12, 17, 12, 2.5);
    x -= 24;
  }
}

const fileName = (title: string, ext: string) => `${title.replace(/[^\w-]+/g, "_").replace(/^_|_$/g, "") || "scope"}.${ext}`;

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function ScopeLightbox({ title, names, trace, colors: traceColors, onColor, tEnd, t, running, canRun, onPlay, onStep, onReset, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [sz, setSz] = useState({ w: 900, h: 480 });
  const [hover, setHover] = useState<number | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSz({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const L = layout(trace, tEnd);
  // Redraw on every render: the trace arrays grow in place while running.
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = sz.w * dpr;
    c.height = sz.h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(ctx, sz.w, sz.h, trace, names, title, L, theme(c, traceColors));
  });

  const png = (): Promise<Blob | null> => {
    const c = document.createElement("canvas");
    const [w, h, k] = [Math.max(800, sz.w), Math.max(420, sz.h), 2];
    c.width = w * k;
    c.height = h * k;
    const ctx = c.getContext("2d")!;
    ctx.scale(k, k);
    draw(ctx, w, h, trace, names, title, layout(trace, tEnd), theme(cv.current ?? document.body, traceColors));
    return new Promise((r) => c.toBlob(r, "image/png"));
  };
  const flash = (what: string) => {
    setDone(what);
    setTimeout(() => setDone(null), 1500);
  };
  const savePng = async () => {
    const b = await png();
    if (b) download(b, fileName(title, "png")), flash("png");
  };
  const copyPng = async () => {
    const b = await png();
    if (!b) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": b })]);
      flash("copy");
    } catch {
      download(b, fileName(title, "png"));
      flash("png");
    }
  };
  const saveCsv = () => {
    if (!trace) return;
    const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const rows = [["t", ...names].map(esc).join(",")];
    trace.t.forEach((tt, j) => rows.push([tt, ...trace.v.map((a) => a[j])].join(",")));
    download(new Blob([rows.join("\n")], { type: "text/csv" }), fileName(title, "csv"));
    flash("csv");
  };

  // Crosshair: the sample nearest to the pointer's time.
  const { pad, tMax } = L;
  const pw = sz.w - pad.l - pad.r;
  const ph = sz.h - pad.t - pad.b;
  const onMove = (e: React.PointerEvent) => {
    if (!trace?.t.length) return setHover(null);
    const r = cv.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x < pad.l || x > pad.l + pw) return setHover(null);
    const tt = ((x - pad.l) / pw) * tMax;
    let lo = 0;
    let hi = trace.t.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (trace.t[m] < tt) lo = m;
      else hi = m;
    }
    setHover(Math.abs(trace.t[lo] - tt) <= Math.abs(trace.t[hi] - tt) ? lo : hi);
  };
  const hx = hover !== null && trace ? pad.l + (trace.t[hover] / tMax) * pw : null;
  const colors = theme(cv.current ?? document.body, traceColors).colors;
  const toHex = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : /^#[0-9a-f]{3}$/i.test(c) ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : "#d4a72c");

  return createPortal(
    <div className="scope-lb-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="scope-lb" role="dialog" aria-label={title}>
        <div className="scope-lb-head">
          <button className={`icon-btn ${running ? "on" : ""}`} onClick={onPlay} disabled={!canRun} title={running ? "Pause" : "Run the simulation"}>
            {running ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button className="icon-btn" onClick={onStep} disabled={!canRun} title="One step">
            <StepForward size={14} />
          </button>
          <button className="icon-btn" onClick={onReset} title="Reset to t = 0">
            <RotateCcw size={13} />
          </button>
          <span className="scope-lb-title">{title}</span>
          <span className="mono muted">
            t = {fmt(t)} s{running ? " · running" : ""}
          </span>
          <span className="sim-sep grow" />
          <span className="scope-lb-legend">
            {names.map((nm, i) => (
              <label key={i} className="scope-lb-chip mono" title={`Colour of ${nm}: click to change`}>
                <input type="color" value={toHex(colors[i % colors.length])} onChange={(e) => onColor(i, e.target.value)} />
                <span className="swatch" style={{ background: colors[i % colors.length] }} />
                {nm}
              </label>
            ))}
          </span>
          <button className="btn ghost small" onClick={copyPng} title="Copy the plot as an image">
            {done === "copy" ? <Check size={13} /> : <Copy size={13} />} Copy
          </button>
          <button className="btn ghost small" onClick={savePng} title="Save the plot as a PNG image">
            {done === "png" ? <Check size={13} /> : <ImageDown size={13} />} PNG
          </button>
          <button className="btn ghost small" onClick={saveCsv} disabled={!trace?.t.length} title="Save the samples as CSV (t and one column per trace)">
            {done === "csv" ? <Check size={13} /> : <FileSpreadsheet size={13} />} CSV
          </button>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            <X size={15} />
          </button>
        </div>
        <div ref={box} className="scope-lb-plot" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          <canvas ref={cv} style={{ width: sz.w, height: sz.h }} />
          {hx !== null && hover !== null && trace && (
            <>
              <div className="scope-lb-cross" style={{ left: hx, top: pad.t, height: ph }} />
              <div className={`scope-lb-tip mono ${hx > sz.w - 200 ? "left" : ""}`} style={{ left: hx, top: pad.t + 6 }}>
                <div className="muted">t = {fmt(trace.t[hover])} s</div>
                {trace.v.map((a, i) => (
                  <div key={i}>
                    <span className="swatch" style={{ background: colors[i % colors.length] }} />
                    {names[i] ?? `u${i + 1}`} <b>{fmt(a[hover])}</b>
                  </div>
                ))}
              </div>
            </>
          )}
          {!trace?.t.length && <div className="scope-lb-empty mono muted">No samples yet. Run the simulation.</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
