import { useThemeRev } from "@/lib/useThemeRev";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWheel } from "@/lib/useWheel";
import { CircleDot, List as ListIcon, Plus, RotateCcw, X } from "lucide-react";
import { shortId } from "@/lib/ids";
import { compileNumeric } from "@/lib/math";
import { Popover } from "@/app/Popover";
import { useCanvas, type Block } from "../store";
import { COLORS, colorCss } from "../blocks/live";
import { useVars } from "../signals";

/**
 * fn: y = f(x) · param: (x(t), y(t)) for t in [tmin, tmax] · polar: r(θ) for θ (also t)
 * in [tmin, tmax] · point: (x, y) as a dot or a vector from the origin.
 * Every expression can use canvas variables (sliders, Lua outputs, tags).
 */
type SeriesKind = "fn" | "param" | "polar" | "point";
interface Series {
  id: string;
  kind?: SeriesKind;
  /** y(x), x(t), r(θ) or the point's x. */
  expr: string;
  /** y(t) or the point's y. */
  expr2?: string;
  /** Parameter range, as expressions (e.g. "0", "2*pi", "theta"). */
  tmin?: string;
  tmax?: string;
  /** Points: a dot, or an arrow from the origin. */
  style?: "dot" | "vector";
  /** Points: dashed lines down to the x axis and across to the y axis. */
  proj?: boolean;
  label?: string;
  color: string;
}
interface ViewBox {
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
}
interface GraphData {
  series?: Series[];
  view?: ViewBox;
  /** Same scale on both axes, so circles stay round. */
  equal?: boolean;
  /** x axis labels: plain numbers, multiples of π, or degrees. */
  xAxis?: "num" | "pi" | "deg";
  /** Series list folded away, leaving the plot the whole block. */
  hideSeries?: boolean;
}

const KINDS: { id: SeriesKind; label: string; title: string }[] = [
  { id: "fn", label: "y =", title: "Function y = f(x)" },
  { id: "param", label: "x,y(t)", title: "Parametric curve" },
  { id: "polar", label: "r(θ)", title: "Polar curve r(θ)" },
  { id: "point", label: "point", title: "Point or vector" },
];
const TWO_PI = "2*pi";

/** Unit circle: the circle, a point at angle theta with its sin / cos, and the angle arc. */
const unitCircle = (): Series[] => [
  { id: shortId(), kind: "param", expr: "cos(t)", expr2: "sin(t)", tmin: "0", tmax: TWO_PI, color: "" },
  { id: shortId(), kind: "param", expr: "0.25 cos(t)", expr2: "0.25 sin(t)", tmin: "0", tmax: "theta", color: "orange" },
  { id: shortId(), kind: "point", expr: "cos(theta)", expr2: "0", label: "cos θ", color: "blue" },
  { id: shortId(), kind: "point", expr: "0", expr2: "sin(theta)", label: "sin θ", color: "red" },
  { id: shortId(), kind: "point", expr: "cos(theta)", expr2: "sin(theta)", style: "vector", proj: true, label: "P", color: "" },
];

/** New functions cycle through these; any of them can be changed from the swatch. */
const PALETTE = ["", "blue", "green", "red", "purple", "orange"];

/** Stored colour → CSS. Accepts a COLORS id, "" / "accent" (theme accent) or a raw hex from older graphs. */
const seriesCss = (c: string | undefined) => (c?.startsWith("#") ? c : (colorCss(c) ?? "var(--accent)"));
/** Stored colour → COLORS id for the picker (old raw hexes show no selection). */
const seriesId = (c: string | undefined) => (c === undefined || c === "accent" ? "" : c);
const DEFAULT_VIEW: ViewBox = { xmin: -10, xmax: 10, ymin: -6, ymax: 6 };

/** "Nice" tick step for a range: 1, 2 or 5 × 10^n, about `target` ticks. */
function niceStep(range: number, target: number): number {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
}

const tickLabel = (v: number, step: number) => {
  const digits = Math.min(20, Math.max(0, -Math.floor(Math.log10(step))));
  return Math.abs(v) < step / 1e6 ? "0" : v.toFixed(digits);
};

/** Tick step in multiples of π: π/12, π/6, π/4, π/2, π, 2π, … */
function piStep(range: number, target: number): number {
  const raw = range / target / Math.PI;
  const fracs = [1 / 12, 1 / 6, 1 / 4, 1 / 2, 1];
  const f = fracs.find((x) => x >= raw);
  return (f ?? niceStep(raw, 1)) * Math.PI;
}

/** Label for a multiple of π, as a reduced fraction (π/2, 3π/4, −2π). */
function piLabel(v: number, step: number): string {
  const den = Math.max(1, Math.round(Math.PI / step));
  let n = Math.round((v / Math.PI) * den);
  if (n === 0) return "0";
  let d = den;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
  const k = gcd(n, d);
  n /= k;
  d /= k;
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  return `${sign}${a === 1 ? "" : a}π${d === 1 ? "" : "/" + d}`;
}

/**
 * Function plotter. Each series is a math.js expression in x and any canvas variable
 * (slider, Lua output). Redraws at most once per animation frame. Drag to pan,
 * wheel to zoom, double-click to reset.
 */
export function GraphBlock({ block, canvasId }: { block: Block<GraphData>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const vars = useVars(canvasId);
  const series = block.data.series ?? [];
  const [view, setView] = useState<ViewBox>(block.data.view ?? DEFAULT_VIEW);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 300, h: 200 });
  const frame = useRef(0);

  const equal = !!block.data.equal;
  const xAxis = block.data.xAxis ?? "num";
  const compiled = useMemo(
    () =>
      series.map((s) => {
        const kind = s.kind ?? "fn";
        const two = kind === "param" || kind === "point";
        const ranged = kind === "param" || kind === "polar";
        return {
          ...s,
          kind,
          fn: compileNumeric(s.expr),
          fn2: two ? compileNumeric(s.expr2 || "0") : null,
          t0: ranged ? compileNumeric(s.tmin || "0") : null,
          t1: ranged ? compileNumeric(s.tmax || TWO_PI) : null,
        };
      }),
    [series],
  );
  /** The view as drawn: with equal axes, the y range follows the x range and the block's shape. */
  const shown = useMemo<ViewBox>(() => {
    if (!equal || !size.w || !size.h) return view;
    // Fit the stored view inside the block with one scale for both axes.
    const k = Math.max((view.xmax - view.xmin) / size.w, (view.ymax - view.ymin) / size.h);
    const cx = (view.xmin + view.xmax) / 2;
    const cy = (view.ymin + view.ymax) / 2;
    return { xmin: cx - (k * size.w) / 2, xmax: cx + (k * size.w) / 2, ymin: cy - (k * size.h) / 2, ymax: cy + (k * size.h) / 2 };
  }, [equal, view, size]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const themeRev = useThemeRev();
  // Draw, throttled to one frame (and again when the theme changes its colours).
  useEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvas.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      const { w, h } = size;
      c.width = w * dpr;
      c.height = h * dpr;
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const css = getComputedStyle(c);
      const col = (v: string) => css.getPropertyValue(v).trim();
      const X = (x: number) => ((x - shown.xmin) / (shown.xmax - shown.xmin)) * w;
      const Y = (y: number) => h - ((y - shown.ymin) / (shown.ymax - shown.ymin)) * h;

      // Grid and labels
      const sx = xAxis === "pi" ? piStep(shown.xmax - shown.xmin, w / 70) : niceStep(shown.xmax - shown.xmin, w / 70);
      const xLabel = (x: number) => (xAxis === "pi" ? piLabel(x, sx) : tickLabel(x, sx) + (xAxis === "deg" ? "°" : ""));
      const sy = niceStep(shown.ymax - shown.ymin, h / 45);
      g.lineWidth = 1;
      g.strokeStyle = col("--border");
      g.fillStyle = col("--text-faint");
      g.font = `10px ${col("--font-mono") || "monospace"}`;
      g.beginPath();
      for (let x = Math.ceil(shown.xmin / sx) * sx; x <= shown.xmax; x += sx) {
        g.moveTo(Math.round(X(x)) + 0.5, 0);
        g.lineTo(Math.round(X(x)) + 0.5, h);
      }
      for (let y = Math.ceil(shown.ymin / sy) * sy; y <= shown.ymax; y += sy) {
        g.moveTo(0, Math.round(Y(y)) + 0.5);
        g.lineTo(w, Math.round(Y(y)) + 0.5);
      }
      g.stroke();
      // Axes
      g.strokeStyle = col("--text-faint");
      g.beginPath();
      const ax = Math.min(h - 1, Math.max(0, Y(0)));
      const ay = Math.min(w - 1, Math.max(0, X(0)));
      g.moveTo(0, Math.round(ax) + 0.5);
      g.lineTo(w, Math.round(ax) + 0.5);
      g.moveTo(Math.round(ay) + 0.5, 0);
      g.lineTo(Math.round(ay) + 0.5, h);
      g.stroke();
      for (let x = Math.ceil(shown.xmin / sx) * sx; x <= shown.xmax; x += sx)
        if (Math.abs(x) > sx / 2) g.fillText(xLabel(x), X(x) + 3, Math.min(h - 3, ax + 12));
      for (let y = Math.ceil(shown.ymin / sy) * sy; y <= shown.ymax; y += sy)
        if (Math.abs(y) > sy / 2) g.fillText(tickLabel(y, sy), Math.min(w - 30, ay + 4), Y(y) - 3);

      // Curves
      g.lineWidth = 2;
      g.lineJoin = "round";
      const num = (f: unknown, scope: Record<string, unknown>) => {
        if (typeof f !== "function") return NaN;
        try {
          return (f as (s: Record<string, unknown>) => number)(scope);
        } catch {
          return NaN;
        }
      };
      for (const s of compiled) {
        if (typeof s.fn !== "function") continue;
        const sc = seriesCss(s.color);
        const stroke = sc.startsWith("var(") ? col("--accent") : sc;
        g.strokeStyle = stroke;
        g.fillStyle = stroke;
        g.setLineDash([]);
        g.lineWidth = 2;
        if (s.kind === "point") {
          const x = num(s.fn, vars);
          const y = num(s.fn2, vars);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          const [px, py] = [X(x), Y(y)];
          if (s.proj) {
            g.save();
            g.lineWidth = 1;
            g.setLineDash([4, 4]);
            g.globalAlpha = 0.7;
            g.beginPath();
            g.moveTo(px, py);
            g.lineTo(px, Y(0));
            g.moveTo(px, py);
            g.lineTo(X(0), py);
            g.stroke();
            g.restore();
          }
          if (s.style === "vector") {
            const [ox, oy] = [X(0), Y(0)];
            const a = Math.atan2(py - oy, px - ox);
            g.beginPath();
            g.moveTo(ox, oy);
            g.lineTo(px, py);
            g.stroke();
            if (Math.hypot(px - ox, py - oy) > 6) {
              g.beginPath();
              g.moveTo(px, py);
              g.lineTo(px - 9 * Math.cos(a - 0.4), py - 9 * Math.sin(a - 0.4));
              g.lineTo(px - 9 * Math.cos(a + 0.4), py - 9 * Math.sin(a + 0.4));
              g.closePath();
              g.fill();
            }
          } else {
            g.beginPath();
            g.arc(px, py, 4, 0, Math.PI * 2);
            g.fill();
          }
          if (s.label) {
            g.font = `11px ${col("--font-mono") || "monospace"}`;
            g.fillText(s.label, px + 6, py - 6);
          }
          continue;
        }
        g.beginPath();
        let pen = false;
        let lastY = 0;
        const plot = (px: number, py: number) => {
          // Break the line on gaps and on vertical asymptotes.
          if (!Number.isFinite(px) || !Number.isFinite(py) || (pen && Math.abs(py - lastY) > h * 2)) {
            pen = false;
            return;
          }
          if (pen) g.lineTo(px, py);
          else g.moveTo(px, py);
          pen = true;
          lastY = py;
        };
        if (s.kind === "fn") {
          for (let px = 0; px <= w; px++) {
            const x = shown.xmin + (px / w) * (shown.xmax - shown.xmin);
            plot(px, Y(num(s.fn, { ...vars, x })));
          }
        } else {
          const t0 = num(s.t0, vars);
          const t1 = num(s.t1, vars);
          if (Number.isFinite(t0) && Number.isFinite(t1) && t0 !== t1) {
            const steps = 720;
            for (let i = 0; i <= steps; i++) {
              const t = t0 + ((t1 - t0) * i) / steps;
              const scope = { ...vars, t, θ: t };
              if (s.kind === "param") plot(X(num(s.fn, scope)), Y(num(s.fn2, scope)));
              else {
                const r = num(s.fn, scope);
                plot(X(r * Math.cos(t)), Y(r * Math.sin(t)));
              }
            }
          }
        }
        g.stroke();
      }
    });
    return () => cancelAnimationFrame(frame.current);
  }, [compiled, vars, shown, size, xAxis, themeRev]);

  // Pan and zoom
  const drag = useRef<{ x: number; y: number; v: ViewBox } | null>(null);
  const saveView = useRef<ReturnType<typeof setTimeout>>(undefined);
  const updateView = (v: ViewBox) => {
    setView(v);
    clearTimeout(saveView.current);
    saveView.current = setTimeout(() => setData(block.id, { view: v }), 500);
  };
  useWheel(wrap, (e) => {
    const r = canvas.current!.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = 1 - (e.clientY - r.top) / r.height;
    const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    const v = shown;
    const cx = v.xmin + fx * (v.xmax - v.xmin);
    const cy = v.ymin + fy * (v.ymax - v.ymin);
    updateView({
      xmin: cx - (cx - v.xmin) * k,
      xmax: cx + (v.xmax - cx) * k,
      ymin: cy - (cy - v.ymin) * k,
      ymax: cy + (v.ymax - cy) * k,
    });
  });

  const setSeries = (next: Series[], debounce = false) => setData(block.id, { series: next }, debounce);
  const addBlock = useCanvas((s) => s.add);
  const setLayouts = useCanvas((s) => s.setLayouts);
  const hideSeries = !!block.data.hideSeries;
  /** Unit circle preset: replaces the series, sets equal axes, and adds a theta slider if the canvas has none. */
  const addUnitCircle = () => {
    const v: ViewBox = { xmin: -1.6, xmax: 1.6, ymin: -1.3, ymax: 1.3 };
    setView(v);
    setData(block.id, { series: unitCircle(), equal: true, xAxis: "num", view: v, hideSeries: true });
    const { x, y, w } = block.layout;
    // Room for a round circle.
    const h = Math.max(block.layout.h, 14);
    if (h !== block.layout.h) setLayouts(block.parentId, [{ i: block.id, ...block.layout, h }]);
    if (vars.theta === undefined) {
      addBlock(block.parentId, "slider", { x, y: y + h, w: Math.max(4, Math.min(w, 6)), h: 3 }, { name: "theta", min: 0, max: 6.2832, step: 0.01, value: 0.7854 });
    }
  };

  return (
    <div className="graph-block">
      <div
        ref={wrap}
        className="graph-canvas"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, v: shown };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const { x, y, v } = drag.current;
          const dx = ((e.clientX - x) / size.w) * (v.xmax - v.xmin);
          const dy = ((e.clientY - y) / size.h) * (v.ymax - v.ymin);
          updateView({ xmin: v.xmin - dx, xmax: v.xmax - dx, ymin: v.ymin + dy, ymax: v.ymax + dy });
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => updateView(DEFAULT_VIEW)}
      >
        <canvas ref={canvas} style={{ width: size.w, height: size.h }} />
        <div className="graph-tools" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <button className="icon-btn tiny" title="Reset view" onClick={() => updateView(DEFAULT_VIEW)}>
            <RotateCcw size={11} />
          </button>
          <button
            className={`icon-btn tiny ${hideSeries ? "" : "on"}`}
            title={hideSeries ? `Show the ${series.length} series` : "Hide the series list"}
            onClick={() => setData(block.id, { hideSeries: !hideSeries })}
          >
            <ListIcon size={11} />
          </button>
        </div>
      </div>
      {!hideSeries && <div className="graph-series">
        {compiled.map((s, i) => {
          const set = (patch: Partial<Series>, debounce = false) => setSeries(series.map((x, j) => (j === i ? { ...x, ...patch } : x)), debounce);
          const field = (key: "expr" | "expr2" | "tmin" | "tmax", f: unknown, prefix: string, title: string, cls = "") => (
            <>
              {prefix && <span className="mono muted gs-prefix">{prefix}</span>}
              <input
                key={`${s.id}-${key}-${s.kind}`}
                className={`mono ${cls} ${f && typeof f !== "function" ? "bad" : ""}`}
                defaultValue={(s[key] as string | undefined) ?? (key === "tmin" ? "0" : key === "tmax" ? TWO_PI : "")}
                title={f && typeof f !== "function" ? (f as { error: string }).error : title}
                onChange={(e) => set({ [key]: e.target.value }, true)}
              />
            </>
          );
          return (
            <div key={s.id} className={`gs-row k-${s.kind}`}>
              <SeriesColor value={s.color} onChange={(color) => set({ color })} />
              <select
                className="gs-kind mono"
                value={s.kind}
                title={KINDS.find((k) => k.id === s.kind)?.title}
                onChange={(e) => {
                  const kind = e.target.value as SeriesKind;
                  set(kind === "param" && !s.expr2 ? { kind, expr: s.expr || "cos(t)", expr2: "sin(t)" } : { kind });
                }}
              >
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              {s.kind === "fn" && field("expr", s.fn, "", "math.js expression in x and canvas variables")}
              {s.kind === "param" && (
                <>
                  {field("expr", s.fn, "x =", "x(t)")}
                  {field("expr2", s.fn2, "y =", "y(t)")}
                </>
              )}
              {s.kind === "polar" && field("expr", s.fn, "r =", "r(θ), θ (or t) is the angle in radians")}
              {s.kind === "point" && (
                <>
                  {field("expr", s.fn, "(", "x")}
                  {field("expr2", s.fn2, ",", "y")}
                  <span className="mono muted gs-prefix">)</span>
                  <input
                    className="mono gs-label"
                    placeholder="label"
                    defaultValue={s.label ?? ""}
                    onChange={(e) => set({ label: e.target.value || undefined }, true)}
                  />
                  <button
                    className={`icon-btn tiny ${s.style === "vector" ? "on" : ""}`}
                    title="Draw as an arrow from the origin"
                    onClick={() => set({ style: s.style === "vector" ? "dot" : "vector" })}
                  >
                    ↗
                  </button>
                  <button className={`icon-btn tiny ${s.proj ? "on" : ""}`} title="Projection lines to the axes" onClick={() => set({ proj: !s.proj })}>
                    ⌟
                  </button>
                </>
              )}
              {(s.kind === "param" || s.kind === "polar") && (
                <>
                  {field("tmin", s.t0, s.kind === "polar" ? "θ" : "t", "Start of the range", "gs-range")}
                  {field("tmax", s.t1, "…", "End of the range", "gs-range")}
                </>
              )}
              <button className="icon-btn tiny" onClick={() => setSeries(series.filter((x) => x.id !== s.id))} title="Remove">
                <X size={11} />
              </button>
            </div>
          );
        })}
        <div className="gs-actions">
          <button
            className="btn ghost small"
            onClick={() => setSeries([...series, { id: shortId(), expr: "", color: PALETTE[series.length % PALETTE.length] }])}
          >
            <Plus size={12} /> Function
          </button>
          <button className="btn ghost small" title="Circle, a point at angle theta with sin and cos, and a theta slider" onClick={addUnitCircle}>
            <CircleDot size={12} /> Unit circle
          </button>
          <span className="te-spacer" />
          <button
            className={`btn ghost small ${equal ? "on" : ""}`}
            title="Same scale on both axes"
            aria-pressed={equal}
            onClick={() => setData(block.id, { equal: !equal })}
          >
            1:1
          </button>
          <select className="gs-kind mono" value={xAxis} title="x axis labels" onChange={(e) => setData(block.id, { xAxis: e.target.value as GraphData["xAxis"] })}>
            <option value="num">x: 1, 2…</option>
            <option value="pi">x: π/2, π…</option>
            <option value="deg">x: 90°…</option>
          </select>
        </div>
      </div>}
    </div>
  );
}

function SeriesColor({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const cur = seriesId(value);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="gs-swatch"
        title="Line colour"
        style={{ background: seriesCss(value) }}
        onClick={() => setOpen((o) => !o)}
      />
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={164} className="gs-colors">
        <div className="swatches" role="radiogroup" aria-label="Line colour">
          {COLORS.map((c) => (
            <button
              key={c.id || "theme"}
              type="button"
              role="radio"
              aria-checked={cur === c.id}
              title={c.label}
              className={`swatch ${cur === c.id ? "on" : ""} ${c.id ? "" : "theme"}`}
              style={{ background: c.css }}
              onClick={() => {
                onChange(c.id);
                setOpen(false);
              }}
            />
          ))}
        </div>
      </Popover>
    </>
  );
}
