/**
 * Live blocks for dashboards: value tile, gauge, trend, lamp, clock, timer and a device
 * tag table. Values are math.js expressions over the signal bus (sliders, Lua outputs
 * and PLC tags such as `plc1_temp`), so `plc1_temp * 1.8 + 32` works anywhere.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { compileNumeric } from "@/lib/math";
import { useCanvas, type Block } from "../store";
import { useVars } from "../signals";
import { useEditing } from "../editing";
import { tagColor, tagsByGroup, useDevices, varName, type Tag } from "@/features/devices/store";

/** Decimals as typed (or stored) → 0…10, or undefined for automatic. toFixed throws outside 0…100. */
const clampDecimals = (d: unknown): number | undefined => {
  const n = Number(d);
  return d === undefined || d === null || d === "" || !Number.isFinite(n) ? undefined : Math.min(10, Math.max(0, Math.round(n)));
};

export const fmtNum = (v: number, decimals?: number) => {
  if (!Number.isFinite(v)) return "—";
  const dp = clampDecimals(decimals);
  if (dp !== undefined) return v.toFixed(dp);
  const a = Math.abs(v);
  return a >= 1000
    ? v.toFixed(0)
    : a >= 100
      ? v.toFixed(1)
      : a >= 1
        ? v.toFixed(2)
        : v.toPrecision(3);
};

/** Evaluate an expression against the canvas variables. */
export function useExpr(
  canvasId: string,
  expr: string | undefined,
): { value: number; error?: string } {
  const vars = useVars(canvasId);
  const fn = useMemo(
    () => (expr?.trim() ? compileNumeric(expr) : { error: "no expression" }),
    [expr],
  );
  if ("error" in fn) return { value: NaN, error: fn.error };
  try {
    return { value: fn(vars) };
  } catch (e) {
    return {
      value: NaN,
      error: (e as Error).message.replace(/^Undefined symbol /, "unknown: "),
    };
  }
}

/** Small config form toggled by a gear button. */
export function Config({
  open,
  children,
  onClose,
}: {
  open: boolean;
  children: React.ReactNode;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="live-config"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      {children}
      <button className="btn small" onClick={onClose}>
        Done
      </button>
    </div>
  );
}

/** Fixed colours, independent of the UI theme. "" = follow the theme accent. */
export const COLORS: { id: string; label: string; css: string }[] = [
  { id: "", label: "theme", css: "var(--accent)" },
  { id: "blue", label: "blue", css: "#3b82f6" },
  { id: "cyan", label: "cyan", css: "#06b6d4" },
  { id: "green", label: "green", css: "#22a35a" },
  { id: "lime", label: "lime", css: "#84cc16" },
  { id: "amber", label: "amber", css: "#f59e0b" },
  { id: "orange", label: "orange", css: "#f97316" },
  { id: "red", label: "red", css: "#e5484d" },
  { id: "pink", label: "pink", css: "#ec4899" },
  { id: "purple", label: "purple", css: "#8b5cf6" },
  { id: "grey", label: "grey", css: "#8a8f98" },
];
const LEGACY: Record<string, string> = {
  ok: "green",
  warn: "amber",
  err: "red",
  accent: "",
};
export const colorCss = (id?: string) =>
  COLORS.find(
    (c) =>
      c.id === (id !== undefined && id in LEGACY ? LEGACY[id] : (id ?? "")),
  )?.css;
const cVar = (id?: string) => ({ "--c": colorCss(id) }) as React.CSSProperties;

export function ColorField({
  label = "Colour",
  value,
  onChange,
}: {
  label?: string;
  value?: string;
  onChange: (v: string | undefined) => void;
}) {
  const cur =
    value !== undefined && value in LEGACY ? LEGACY[value] : (value ?? "");
  return (
    <label className="live-field" style={{ flex: "0 0 auto" }}>
      <span>{label}</span>
      <div className="swatches" role="radiogroup" aria-label={label}>
        {COLORS.map((c) => (
          <button
            key={c.id || "theme"}
            type="button"
            role="radio"
            aria-checked={cur === c.id}
            title={c.label}
            className={`swatch ${cur === c.id ? "on" : ""} ${c.id ? "" : "theme"}`}
            style={{ background: c.css }}
            onClick={() => onChange(c.id || undefined)}
          />
        ))}
      </div>
    </label>
  );
}

export function Field({
  label,
  value,
  onChange,
  type = "text",
  width,
}: {
  label: string;
  value: string | number | undefined;
  onChange: (v: string) => void;
  type?: string;
  width?: number;
}) {
  return (
    <label
      className="live-field"
      style={width ? { flex: `0 0 ${width}px` } : undefined}
    >
      <span>{label}</span>
      <input
        className="input mono"
        type={type}
        defaultValue={value ?? ""}
        onBlur={(e) => onChange(e.target.value)}
        onKeyDown={(e) =>
          e.key === "Enter" && (e.target as HTMLInputElement).blur()
        }
      />
    </label>
  );
}

/**
 * The variables on this canvas (sliders, scripts, simulator outputs and Goto tags, PLC
 * tags) as chips; clicking one links the block to it.
 */
export function VarPicker({ canvasId, onPick, active }: { canvasId: string; onPick: (name: string) => void; active?: string[] }) {
  const vars = useVars(canvasId);
  const names = Object.keys(vars).sort((a, b) => a.localeCompare(b));
  const devices = useDevices((s) => s.devices);
  /** Variable → the colour its tag or tag group has in Devices. */
  const colors = useMemo(() => new Map(devices.flatMap((d) => d.tags.map((t) => [varName(d, t), tagColor(d, t)] as const))), [devices]);
  const tags = useLocalGotos(canvasId).filter((t) => !(t.tag in vars));
  if (!names.length && !tags.length) return null;
  return (
    <div className="live-vars">
      {names.length > 0 && <span className="live-vars-lbl">Variables</span>}
      {names.map((n) => (
        <button key={n} type="button" className={`live-var mono ${active?.includes(n) ? "on" : ""}`} onClick={() => onPick(n)}>
          {colors.get(n) && <span className="tg-dot" style={{ background: colorCss(colors.get(n)) }} />}
          {n}
        </button>
      ))}
      {tags.length > 0 && <span className="live-vars-lbl">Goto tags</span>}
      {tags.map((t) => (
        <button
          key={`${t.blockId}:${t.tag}`}
          type="button"
          className="live-var mono local"
          title={`Local Goto tag in a simulator. Picking it makes the tag visible on this dashboard (scope: Scoped), so this block can read it.`}
          onClick={() => {
            shareGoto(t.blockId, t.tag);
            onPick(t.tag);
          }}
        >
          [{t.tag}]
        </button>
      ))}
    </div>
  );
}

/** Goto tags kept local inside this canvas's simulators (scoped and global ones are variables already). */
function useLocalGotos(canvasId: string): { blockId: string; tag: string }[] {
  const blocks = useCanvas((s) => s.byParent[canvasId]);
  return useMemo(() => {
    const out: { blockId: string; tag: string }[] = [];
    const walk = (blockId: string, nodes: SimNodeLike[] | undefined) => {
      for (const n of nodes ?? []) {
        if (n.kind === "goto" && (n.p?.scope ?? "local") === "local" && /^[A-Za-z_]\w*$/.test(String(n.p?.tag ?? ""))) out.push({ blockId, tag: String(n.p.tag) });
        if (n.sub) walk(blockId, n.sub.nodes);
      }
    };
    for (const b of blocks ?? []) if (b.type === "sim") walk(b.id, (b.data as { nodes?: SimNodeLike[] }).nodes);
    return out.filter((t, i) => out.findIndex((x) => x.tag === t.tag) === i).sort((a, b) => a.tag.localeCompare(b.tag));
  }, [blocks]);
}
type SimNodeLike = { kind: string; p: Record<string, unknown>; sub?: { nodes: SimNodeLike[] } };

/** Switch a simulator's local Goto blocks with this tag to "scoped", so the dashboard sees the tag. */
function shareGoto(blockId: string, tag: string) {
  const st = useCanvas.getState();
  const b = Object.values(st.byParent).flat().find((x) => x.id === blockId);
  if (!b) return;
  const fix = (nodes: SimNodeLike[] | undefined): SimNodeLike[] | undefined =>
    nodes?.map((n) => ({
      ...n,
      ...(n.kind === "goto" && String(n.p?.tag) === tag && (n.p?.scope ?? "local") === "local" ? { p: { ...n.p, scope: "scoped" } } : {}),
      ...(n.sub ? { sub: { ...n.sub, nodes: fix(n.sub.nodes)! } } : {}),
    }));
  st.setData(blockId, { nodes: fix((b.data as { nodes?: SimNodeLike[] }).nodes) });
}

export const num = (s: string) => (s.trim() === "" ? undefined : Number(s));


// ── Value tile ───────────────────────────────────────────────────────────────

type ValueData = {
  label?: string;
  expr?: string;
  unit?: string;
  decimals?: number;
  warn?: number;
  alarm?: number;
  color?: string;
};

export function ValueBlock({
  block,
  canvasId,
}: {
  block: Block<ValueData>;
  canvasId: string;
}) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const [edit, setEdit] = useEditing(block.id, !d.expr);
  const { value, error } = useExpr(canvasId, d.expr);
  const level = Number.isFinite(value)
    ? d.alarm !== undefined && value >= d.alarm
      ? "alarm"
      : d.warn !== undefined && value >= d.warn
        ? "warn"
        : ""
    : "";
  return (
    <div
      className={`blk-pad live-value ${level} ${d.color ? "colored" : ""}`}
      style={cVar(d.color)}
    >
      <div className="live-head">
        <span className="live-label">{d.label || d.expr || "Value"}</span>
      </div>
      <div className="live-big mono" title={error}>
        {fmtNum(value, d.decimals)}
        {d.unit && <span className="live-unit">{d.unit}</span>}
      </div>
      {error && !edit && <div className="live-err mono">{error}</div>}
      <Config open={edit} onClose={() => setEdit(false)}>
        <Field
          key={d.expr}
          label="Expression"
          value={d.expr}
          onChange={(v) => setData(block.id, { expr: v })}
        />
        <VarPicker canvasId={canvasId} active={d.expr ? [d.expr.trim()] : []} onPick={(v) => setData(block.id, { expr: v })} />
        <Field
          label="Label"
          value={d.label}
          onChange={(v) => setData(block.id, { label: v })}
        />
        <Field
          label="Unit"
          value={d.unit}
          onChange={(v) => setData(block.id, { unit: v })}
          width={70}
        />
        <Field
          label="Decimals"
          type="number"
          value={d.decimals}
          onChange={(v) => setData(block.id, { decimals: clampDecimals(num(v)) })}
          width={70}
        />
        <Field
          label="Warn ≥"
          type="number"
          value={d.warn}
          onChange={(v) => setData(block.id, { warn: num(v) })}
          width={80}
        />
        <Field
          label="Alarm ≥"
          type="number"
          value={d.alarm}
          onChange={(v) => setData(block.id, { alarm: num(v) })}
          width={80}
        />
        <ColorField
          value={d.color}
          onChange={(color) => setData(block.id, { color })}
        />
      </Config>
    </div>
  );
}

// ── Gauge ────────────────────────────────────────────────────────────────────

/** How a gauge draws its value. "dial" is the original 240° arc, and the default. */
export type GaugeStyle = "dial" | "vbar" | "hbar" | "tank" | "digital" | "spark";
const GAUGE_STYLES: { id: GaugeStyle; label: string }[] = [
  { id: "dial", label: "Dial" },
  { id: "vbar", label: "Vertical" },
  { id: "hbar", label: "Horizontal" },
  { id: "tank", label: "Tank" },
  { id: "digital", label: "Digital" },
  { id: "spark", label: "Sparkline" },
];

type GaugeData = ValueData & { min?: number; max?: number; style?: GaugeStyle; windowS?: number };

/** What every gauge style needs: the value, where it sits on min…max, and the warn/alarm zones. */
interface GaugeView {
  value: number;
  text: string;
  unit?: string;
  min: number;
  max: number;
  /** Value as a 0…1 fraction of min…max, clamped. */
  f: number;
  warn?: number;
  alarm?: number;
}

export function GaugeBlock({
  block,
  canvasId,
}: {
  block: Block<GaugeData>;
  canvasId: string;
}) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const style: GaugeStyle = GAUGE_STYLES.some((s) => s.id === d.style) ? d.style! : "dial";
  const [edit, setEdit] = useEditing(block.id, !d.expr);
  const { value, error } = useExpr(canvasId, d.expr);
  const min = d.min ?? 0;
  const max = d.max ?? 100;
  const frac = (v: number) => Math.min(1, Math.max(0, (v - min) / (max - min || 1)));
  const view: GaugeView = {
    value,
    text: fmtNum(value, d.decimals),
    unit: d.unit,
    min,
    max,
    f: Number.isFinite(value) ? frac(value) : 0,
    warn: d.warn === undefined ? undefined : frac(d.warn),
    alarm: d.alarm === undefined ? undefined : frac(d.alarm),
  };
  const level = Number.isFinite(value)
    ? d.alarm !== undefined && value >= d.alarm
      ? "alarm"
      : d.warn !== undefined && value >= d.warn
        ? "warn"
        : ""
    : "";
  const windowS = d.windowS ?? 60;
  const history = useHistory(value, style === "spark" ? windowS : 0);
  return (
    <div className={`blk-pad live-gauge gs-${style} ${level}`} style={cVar(d.color)}>
      <div className="live-head">
        <span className="live-label">{d.label || d.expr || "Gauge"}</span>
        {style === "hbar" && <GaugeNumber v={view} />}
      </div>
      {style === "dial" && <DialGauge v={view} label={d.label} />}
      {style === "vbar" && <VBarGauge v={view} />}
      {style === "hbar" && <HBarGauge v={view} />}
      {style === "tank" && <TankGauge v={view} />}
      {style === "digital" && <DigitalGauge v={view} decimals={d.decimals} />}
      {style === "spark" && <SparkGauge v={view} history={history} windowS={windowS} fixed={d.min !== undefined || d.max !== undefined ? { lo: d.min, hi: d.max } : undefined} />}
      {error && !edit && <div className="live-err mono">{error}</div>}
      <Config open={edit} onClose={() => setEdit(false)}>
        <div className="live-field" style={{ flex: "1 1 100%" }}>
          <span>Style</span>
          <div className="seg small gauge-styles" role="radiogroup" aria-label="Gauge style">
            {GAUGE_STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={style === s.id}
                className={style === s.id ? "on" : ""}
                onClick={() => setData(block.id, { style: s.id === "dial" ? undefined : s.id })}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <Field
          key={d.expr}
          label="Expression"
          value={d.expr}
          onChange={(v) => setData(block.id, { expr: v })}
        />
        <VarPicker canvasId={canvasId} active={d.expr ? [d.expr.trim()] : []} onPick={(v) => setData(block.id, { expr: v })} />
        <Field
          label="Label"
          value={d.label}
          onChange={(v) => setData(block.id, { label: v })}
        />
        <Field
          label="Min"
          type="number"
          value={d.min}
          onChange={(v) => setData(block.id, { min: num(v) })}
          width={70}
        />
        <Field
          label="Max"
          type="number"
          value={d.max}
          onChange={(v) => setData(block.id, { max: num(v) })}
          width={70}
        />
        <Field
          label="Unit"
          value={d.unit}
          onChange={(v) => setData(block.id, { unit: v })}
          width={60}
        />
        <Field
          label="Decimals"
          type="number"
          value={d.decimals}
          onChange={(v) => setData(block.id, { decimals: clampDecimals(num(v)) })}
          width={70}
        />
        <Field
          label="Warn ≥"
          type="number"
          value={d.warn}
          onChange={(v) => setData(block.id, { warn: num(v) })}
          width={70}
        />
        <Field
          label="Alarm ≥"
          type="number"
          value={d.alarm}
          onChange={(v) => setData(block.id, { alarm: num(v) })}
          width={70}
        />
        {style === "spark" && (
          <Field
            label="Window s"
            type="number"
            value={windowS}
            onChange={(v) => setData(block.id, { windowS: Math.max(5, num(v) ?? 60) })}
            width={80}
          />
        )}
        <ColorField
          value={d.color}
          onChange={(color) => setData(block.id, { color })}
        />
      </Config>
    </div>
  );
}

/** Rolling 4 Hz buffer of a value over the last `windowS` seconds; 0 turns sampling off. In memory only. */
function useHistory(value: number, windowS: number) {
  const buf = useRef<{ t: number; v: number }[]>([]);
  const latest = useRef(value);
  latest.current = value;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!windowS) {
      buf.current = [];
      return;
    }
    const t = setInterval(() => {
      if (document.hidden) return;
      const now = Date.now();
      buf.current.push({ t: now, v: latest.current });
      const cut = now - windowS * 1000;
      while (buf.current.length && buf.current[0].t < cut) buf.current.shift();
      setTick((n) => n + 1);
    }, 250);
    return () => clearInterval(t);
  }, [windowS]);
  return buf.current;
}

/** Big number with its unit; shared by the bar, tank and sparkline styles. */
const GaugeNumber = ({ v, className = "" }: { v: GaugeView; className?: string }) => (
  <div className={`g-num mono ${className}`}>
    {v.text}
    {v.unit && <span className="live-unit">{v.unit}</span>}
  </div>
);

function DialGauge({ v, label }: { v: GaugeView; label?: string }) {
  // 240° arc from -210° to 30°
  const a0 = (-210 * Math.PI) / 180;
  const sweep = (240 * Math.PI) / 180;
  const pt = (t: number, r: number) => [
    50 + r * Math.cos(a0 + sweep * t),
    54 + r * Math.sin(a0 + sweep * t),
  ];
  const arc = (t0: number, t1: number, r: number) => {
    const [x0, y0] = pt(t0, r);
    const [x1, y1] = pt(t1, r);
    return `M ${x0} ${y0} A ${r} ${r} 0 ${sweep * (t1 - t0) > Math.PI ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const [nx, ny] = pt(v.f, 30);
  // Shrink long values so they stay between the min/max labels (~52 units wide).
  const chars = v.text.length + (v.unit ? (v.unit.length + 1) * 0.75 : 0);
  const valueSize = Math.min(12, 52 / (chars * 0.6));
  return (
    <svg
      viewBox="0 8 100 80"
      className="gauge-svg"
      role="img"
      aria-label={`${label ?? "gauge"} ${fmtNum(v.value)}`}
    >
      <path d={arc(0, 1, 38)} className="g-track" />
      {v.warn !== undefined && <path d={arc(v.warn, v.alarm ?? 1, 38)} className="g-warn" />}
      {v.alarm !== undefined && <path d={arc(v.alarm, 1, 38)} className="g-alarm" />}
      <path d={arc(0, Math.max(0.001, v.f), 38)} className="g-fill" />
      <line x1={50} y1={54} x2={nx} y2={ny} className="g-needle" />
      <circle cx={50} cy={54} r={2.6} className="g-hub" />
      <text x={50} y={74} className="g-value" style={{ fontSize: valueSize }}>
        {v.text}
        {v.unit && <tspan className="g-unit">{` ${v.unit}`}</tspan>}
      </text>
      <text x={pt(0, 38)[0]} y={pt(0, 38)[1] + 11} className="g-scale mid">
        {fmtNum(v.min)}
      </text>
      <text x={pt(1, 38)[0]} y={pt(1, 38)[1] + 11} className="g-scale mid">
        {fmtNum(v.max)}
      </text>
    </svg>
  );
}

/** Warn and alarm bands along a bar, as percentages of its length. */
function Zones({ v, axis }: { v: GaugeView; axis: "v" | "h" }) {
  const band = (from: number, to: number, cls: string) => {
    const pos = axis === "v" ? { bottom: `${from * 100}%`, height: `${(to - from) * 100}%` } : { left: `${from * 100}%`, width: `${(to - from) * 100}%` };
    return <div className={`gb-zone ${cls}`} style={pos} />;
  };
  return (
    <>
      {v.warn !== undefined && band(v.warn, v.alarm ?? 1, "warn")}
      {v.alarm !== undefined && band(v.alarm, 1, "alarm")}
    </>
  );
}

const TICKS = [0, 0.25, 0.5, 0.75, 1];

function VBarGauge({ v }: { v: GaugeView }) {
  return (
    <div className="gb-v">
      <GaugeNumber v={v} />
      <div className="gb-v-body">
        <div className="gb-v-scale mono">
          <span>{fmtNum(v.max)}</span>
          <span>{fmtNum((v.min + v.max) / 2)}</span>
          <span>{fmtNum(v.min)}</span>
        </div>
        <div className="gb-v-track">
          <div className="gb-fill" style={{ height: `${v.f * 100}%` }} />
          {TICKS.slice(1, -1).map((t) => (
            <div key={t} className="gb-tick" style={{ bottom: `${t * 100}%` }} />
          ))}
        </div>
        <div className="gb-v-zones">
          <Zones v={v} axis="v" />
        </div>
      </div>
    </div>
  );
}

function HBarGauge({ v }: { v: GaugeView }) {
  return (
    <div className="gb-h">
      <div className="gb-h-track">
        <div className="gb-fill" style={{ width: `${v.f * 100}%` }} />
        {TICKS.slice(1, -1).map((t) => (
          <div key={t} className="gb-tick" style={{ left: `${t * 100}%` }} />
        ))}
      </div>
      <div className="gb-h-zones">
        <Zones v={v} axis="h" />
      </div>
      <div className="gb-h-scale mono">
        <span>{fmtNum(v.min)}</span>
        <span>{fmtNum((v.min + v.max) / 2)}</span>
        <span>{fmtNum(v.max)}</span>
      </div>
    </div>
  );
}

function TankGauge({ v }: { v: GaugeView }) {
  const pct = Math.round(v.f * 100);
  return (
    <div className="gb-v">
      <GaugeNumber v={v} />
      <div className="gb-v-body">
        <div className="gb-v-scale mono">
          <span>{fmtNum(v.max)}</span>
          <span>{fmtNum((v.min + v.max) / 2)}</span>
          <span>{fmtNum(v.min)}</span>
        </div>
        <div className="gb-tank" role="img" aria-label={`${pct}% full`}>
          <div className="gb-liquid" style={{ height: `${v.f * 100}%` }}>
            <svg className="gb-wave" viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden>
              <path d="M0 5 Q 15 0 30 5 T 60 5 T 90 5 T 120 5 V 10 H 0 Z" />
            </svg>
          </div>
          {TICKS.slice(1, -1).map((t) => (
            <div key={t} className="gb-tank-tick" style={{ bottom: `${t * 100}%` }} />
          ))}
          {v.warn !== undefined && <div className="gb-tank-mark warn" style={{ bottom: `${v.warn * 100}%` }} />}
          {v.alarm !== undefined && <div className="gb-tank-mark alarm" style={{ bottom: `${v.alarm * 100}%` }} />}
          <span className="gb-tank-pct mono">{pct}%</span>
        </div>
      </div>
    </div>
  );
}

// Seven-segment digits. A digit cell is 10 × 18 units, segments 1.8 thick.
const SEG_T = 1.8;
const hSeg = (x0: number, x1: number, y: number) =>
  `${x0},${y} ${x0 + SEG_T / 2},${y - SEG_T / 2} ${x1 - SEG_T / 2},${y - SEG_T / 2} ${x1},${y} ${x1 - SEG_T / 2},${y + SEG_T / 2} ${x0 + SEG_T / 2},${y + SEG_T / 2}`;
const vSeg = (x: number, y0: number, y1: number) =>
  `${x},${y0} ${x + SEG_T / 2},${y0 + SEG_T / 2} ${x + SEG_T / 2},${y1 - SEG_T / 2} ${x},${y1} ${x - SEG_T / 2},${y1 - SEG_T / 2} ${x - SEG_T / 2},${y0 + SEG_T / 2}`;
const G = 0.45;
const SEGS: Record<string, string> = {
  a: hSeg(0.9 + G, 9.1 - G, 0.9),
  b: vSeg(9.1, 0.9 + G, 9 - G),
  c: vSeg(9.1, 9 + G, 17.1 - G),
  d: hSeg(0.9 + G, 9.1 - G, 17.1),
  e: vSeg(0.9, 9 + G, 17.1 - G),
  f: vSeg(0.9, 0.9 + G, 9 - G),
  g: hSeg(0.9 + G, 9.1 - G, 9),
};
const GLYPHS: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
  "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg",
  "-": "g", "—": "g", e: "adefg", E: "adefg", " ": "",
};
const CELL = 13;

/** "-12.5" → cells of segments, with the decimal point folded into the digit before it. */
function toCells(s: string) {
  const cells: { on: string; dp: boolean }[] = [];
  for (const ch of s) {
    if (ch === "." || ch === ",") {
      if (cells.length) cells[cells.length - 1].dp = true;
      else cells.push({ on: "", dp: true });
    } else cells.push({ on: GLYPHS[ch] ?? "", dp: false });
  }
  return cells;
}

function DigitalGauge({ v, decimals }: { v: GaugeView; decimals?: number }) {
  const cells = toCells(Number.isFinite(v.value) ? v.text : "----");
  // Pad with unlit digits to the width of the scale, like a real panel meter.
  const width = Math.max(
    cells.length,
    toCells(fmtNum(v.max, decimals)).length,
    toCells(fmtNum(v.min, decimals)).length,
  );
  while (cells.length < width) cells.unshift({ on: "", dp: false });
  const W = cells.length * CELL;
  return (
    <div className="gb-digital">
      <svg
        className="gb-seg"
        viewBox={`-2 -1 ${W + 2} 20`}
        role="img"
        aria-label={`${v.text}${v.unit ? ` ${v.unit}` : ""}`}
      >
        <g transform="skewX(-6) translate(1.5 0)">
          {cells.map((c, i) => (
            <g key={i} transform={`translate(${i * CELL} 0)`}>
              {Object.entries(SEGS).map(([k, p]) => (
                <polygon key={k} points={p} className={c.on.includes(k) ? "on" : "off"} />
              ))}
              <circle cx={11.2} cy={17.1} r={1} className={c.dp ? "on" : "off"} />
            </g>
          ))}
        </g>
      </svg>
      {v.unit && <span className="gb-digital-unit mono">{v.unit}</span>}
    </div>
  );
}

function SparkGauge({
  v,
  history,
  windowS,
  fixed,
}: {
  v: GaugeView;
  history: { t: number; v: number }[];
  windowS: number;
  fixed?: { lo?: number; hi?: number };
}) {
  const pts = history.filter((p) => Number.isFinite(p.v));
  const vals = pts.map((p) => p.v);
  const seenLo = vals.length ? Math.min(...vals) : 0;
  const seenHi = vals.length ? Math.max(...vals) : 1;
  let lo = fixed?.lo ?? seenLo;
  let hi = fixed?.hi ?? seenHi;
  if (hi - lo < 1e-9) {
    hi += 0.5;
    lo -= 0.5;
  }
  const W = 200;
  const H = 60;
  const now = history.length ? history[history.length - 1].t : Date.now();
  const x = (t: number) => W - ((now - t) / (windowS * 1000)) * W;
  const y = (val: number) => H - 2 - ((Math.min(hi, Math.max(lo, val)) - lo) / (hi - lo)) * (H - 4);
  const line = pts.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <div className="gb-spark">
      <div className="gb-spark-top">
        <GaugeNumber v={v} />
        {vals.length > 1 && (
          <span className="gb-spark-range mono">
            ▲ {fmtNum(seenHi)} ▼ {fmtNum(seenLo)}
          </span>
        )}
      </div>
      <svg className="gb-spark-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        {pts.length > 1 && (
          <>
            <polygon className="gb-spark-area" points={`${x(pts[0].t).toFixed(1)},${H} ${line} ${x(last.t).toFixed(1)},${H}`} />
            <polyline className="gb-spark-line" points={line} />
          </>
        )}
      </svg>
      <div className="t-time mono">
        <span>−{windowS}s</span>
        <span>now</span>
      </div>
    </div>
  );
}

// ── Trend ────────────────────────────────────────────────────────────────────

type TrendData = {
  label?: string;
  series?: { id: string; expr: string; color?: string }[];
  windowS?: number;
  min?: number;
  max?: number;
};
const SERIES_COLORS = [
  "var(--accent)",
  "#3b82f6",
  "#22a35a",
  "#e5484d",
  "#8b5cf6",
];
const seriesColor = (s: { color?: string }, i: number) =>
  s.color ? colorCss(s.color) : SERIES_COLORS[i % SERIES_COLORS.length];

/** Rolling chart. Samples at 4 Hz into an in-memory buffer (never saved). */
export function TrendBlock({
  block,
  canvasId,
}: {
  block: Block<TrendData>;
  canvasId: string;
}) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const series = d.series ?? [];
  const windowS = d.windowS ?? 60;
  const [edit, setEdit] = useEditing(block.id, series.length === 0);
  const vars = useVars(canvasId);
  const varsRef = useRef(vars);
  varsRef.current = vars;
  const fns = useMemo(
    () => series.map((s) => compileNumeric(s.expr)),
    [series],
  );
  const buf = useRef<{ t: number; v: number[] }[]>([]);
  const [, setTick] = useState(0);

  useEffect(() => {
    buf.current = [];
  }, [fns]);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return;
      const now = Date.now();
      const v = fns.map((f) => {
        if ("error" in f) return NaN;
        try {
          return f(varsRef.current);
        } catch {
          return NaN;
        }
      });
      buf.current.push({ t: now, v });
      const cut = now - windowS * 1000;
      while (buf.current.length && buf.current[0].t < cut) buf.current.shift();
      setTick((n) => n + 1);
    }, 250);
    return () => clearInterval(t);
  }, [fns, windowS]);

  const pts = buf.current;
  const all = pts.flatMap((p) => p.v.filter(Number.isFinite));
  let lo = d.min ?? (all.length ? Math.min(...all) : 0);
  let hi = d.max ?? (all.length ? Math.max(...all) : 1);
  if (hi - lo < 1e-9) {
    hi += 0.5;
    lo -= 0.5;
  } else if (d.min === undefined || d.max === undefined) {
    const pad = (hi - lo) * 0.08;
    if (d.min === undefined) lo -= pad;
    if (d.max === undefined) hi += pad;
  }
  const now = pts.length ? pts[pts.length - 1].t : Date.now();
  const W = 300;
  const H = 100;
  const x = (t: number) => W - ((now - t) / (windowS * 1000)) * W;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const last = pts[pts.length - 1]?.v ?? [];

  return (
    <div className="blk-pad live-trend">
      <div className="live-head">
        <span className="live-label">{d.label || "Trend"}</span>
        <span className="trend-legend mono">
          {series.map((s, i) => (
            <span key={s.id} style={{ color: seriesColor(s, i) }}>
              {s.expr} {fmtNum(last[i] ?? NaN)}
            </span>
          ))}
        </span>
      </div>
      <div className="trend-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {[0.25, 0.5, 0.75].map((g) => (
            <line
              key={g}
              x1={0}
              x2={W}
              y1={H * g}
              y2={H * g}
              className="t-grid"
            />
          ))}
          {series.map((s, i) => (
            <polyline
              key={s.id}
              fill="none"
              stroke={seriesColor(s, i)}
              strokeWidth={1.6}
              vectorEffect="non-scaling-stroke"
              points={pts
                .filter((p) => Number.isFinite(p.v[i]))
                .map((p) => `${x(p.t).toFixed(1)},${y(p.v[i]).toFixed(1)}`)
                .join(" ")}
            />
          ))}
        </svg>
        <span className="t-axis mono top">{fmtNum(hi)}</span>
        <span className="t-axis mono bottom">{fmtNum(lo)}</span>
      </div>
      <div className="t-time mono">
        <span>−{windowS}s</span>
        <span>now</span>
      </div>
      <Config open={edit} onClose={() => setEdit(false)}>
        <Field
          key={series.map((x) => x.expr).join(",")}
          label="Series (comma separated)"
          value={series.map((s) => s.expr).join(", ")}
          onChange={(v) =>
            setData(block.id, {
              series: v
                .split(",")
                .map((e) => e.trim())
                .filter(Boolean)
                .map((expr, i) => ({
                  id: series[i]?.id ?? `s${Date.now()}${i}`,
                  expr,
                  color: series[i]?.color,
                })),
            })
          }
        />
        <VarPicker
          canvasId={canvasId}
          active={series.map((x) => x.expr.trim())}
          onPick={(v) =>
            setData(block.id, {
              // Toggle: a variable already plotted is removed, otherwise added as a series.
              series: series.some((x) => x.expr.trim() === v)
                ? series.filter((x) => x.expr.trim() !== v)
                : [...series, { id: `s${Date.now()}`, expr: v }],
            })
          }
        />
        <Field
          label="Label"
          value={d.label}
          onChange={(v) => setData(block.id, { label: v })}
        />
        <Field
          label="Window s"
          type="number"
          value={windowS}
          onChange={(v) =>
            setData(block.id, { windowS: Math.max(5, num(v) ?? 60) })
          }
          width={80}
        />
        <Field
          label="Min"
          type="number"
          value={d.min}
          onChange={(v) => setData(block.id, { min: num(v) })}
          width={70}
        />
        <Field
          label="Max"
          type="number"
          value={d.max}
          onChange={(v) => setData(block.id, { max: num(v) })}
          width={70}
        />
        {series.map((sr, i) => (
          <ColorField
            key={sr.id}
            label={sr.expr}
            value={
              sr.color ??
              (i === 0
                ? undefined
                : COLORS.find(
                    (c) => c.css === SERIES_COLORS[i % SERIES_COLORS.length],
                  )?.id)
            }
            onChange={(color) =>
              setData(block.id, {
                series: series.map((x) =>
                  x.id === sr.id ? { ...x, color } : x,
                ),
              })
            }
          />
        ))}
      </Config>
    </div>
  );
}

// ── Lamp ─────────────────────────────────────────────────────────────────────

type LampData = {
  label?: string;
  expr?: string;
  color?: string;
  onText?: string;
  offText?: string;
};

export function LampBlock({
  block,
  canvasId,
}: {
  block: Block<LampData>;
  canvasId: string;
}) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const [edit, setEdit] = useEditing(block.id, !d.expr);
  const { value, error } = useExpr(canvasId, d.expr);
  const on = Number.isFinite(value) && value > 0.5;
  return (
    <div
      className="blk-pad live-lamp"
      style={{ "--c": colorCss(d.color ?? "green") } as React.CSSProperties}
    >
      <span
        className={`lamp ${on ? "on" : ""} ${error ? "bad" : ""}`}
        title={error}
      />
      <div className="lamp-text">
        <div className="live-label">{d.label || d.expr || "Lamp"}</div>
        <div className="mono muted">
          {error ? "—" : on ? (d.onText ?? "on") : (d.offText ?? "off")}
        </div>
      </div>
      <Config open={edit} onClose={() => setEdit(false)}>
        <Field
          label="On when (> 0.5)"
          value={d.expr}
          onChange={(v) => setData(block.id, { expr: v })}
        />
        <Field
          label="Label"
          value={d.label}
          onChange={(v) => setData(block.id, { label: v })}
        />
        <Field
          label="On text"
          value={d.onText}
          onChange={(v) => setData(block.id, { onText: v || undefined })}
          width={90}
        />
        <Field
          label="Off text"
          value={d.offText}
          onChange={(v) => setData(block.id, { offText: v || undefined })}
          width={90}
        />
        <ColorField
          value={d.color ?? "green"}
          onChange={(color) => setData(block.id, { color: color ?? "" })}
        />
      </Config>
    </div>
  );
}

// ── Clock ────────────────────────────────────────────────────────────────────

type ClockData = { zones?: string[] };

export function ClockBlock({ block }: { block: Block<ClockData> }) {
  const setData = useCanvas((s) => s.setData);
  const zones = block.data.zones?.length
    ? block.data.zones
    : ["UTC", Intl.DateTimeFormat().resolvedOptions().timeZone];
  const [edit, setEdit] = useEditing(block.id, false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const fmt = (tz: string) => {
    try {
      return {
        time: now.toLocaleTimeString("en-GB", { timeZone: tz, hour12: false }),
        date: now.toLocaleDateString("en-GB", {
          timeZone: tz,
          weekday: "short",
          day: "2-digit",
          month: "short",
        }),
      };
    } catch {
      return { time: "--:--:--", date: "bad zone" };
    }
  };
  return (
    <div className="blk-pad live-clock">
      <div className="clock-zones">
        {zones.map((z) => {
          const f = fmt(z);
          return (
            <div key={z} className="clock-zone">
              <div className="mono clock-time">{f.time}</div>
              <div className="mono muted">
                {z.split("/").pop()?.replace(/_/g, " ")} · {f.date}
              </div>
            </div>
          );
        })}
      </div>
      <Config open={edit} onClose={() => setEdit(false)}>
        <Field
          label="Time zones (comma separated, e.g. UTC, Europe/Amsterdam, Europe/Bucharest)"
          value={zones.join(", ")}
          onChange={(v) =>
            setData(block.id, {
              zones: v
                .split(",")
                .map((z) => z.trim())
                .filter(Boolean),
            })
          }
        />
      </Config>
    </div>
  );
}

// ── Timer / stopwatch ────────────────────────────────────────────────────────

type TimerData = {
  label?: string;
  mode?: "stopwatch" | "countdown";
  minutes?: number;
};

/** Runs locally in the window; the running state is not saved. */
export function TimerBlock({ block }: { block: Block<TimerData> }) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const mode = d.mode ?? "stopwatch";
  const total = (d.minutes ?? 5) * 60_000;
  const [edit, setEdit] = useEditing(block.id, false);
  const [running, setRunning] = useState(false);
  const [base, setBase] = useState(0); // accumulated ms
  const [since, setSince] = useState<number | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [running]);
  const elapsed = base + (since !== null ? Date.now() - since : 0);
  const shown = mode === "countdown" ? Math.max(0, total - elapsed) : elapsed;
  const done = mode === "countdown" && shown === 0 && elapsed > 0;
  useEffect(() => {
    if (done && running) {
      setRunning(false);
      setBase(total);
      setSince(null);
    }
  }, [done, running, total]);
  const toggle = () => {
    if (running) {
      setBase(elapsed);
      setSince(null);
    } else setSince(Date.now());
    setRunning(!running);
  };
  const reset = () => {
    setRunning(false);
    setBase(0);
    setSince(null);
  };
  const h = Math.floor(shown / 3_600_000);
  const m = Math.floor((shown % 3_600_000) / 60_000);
  const s = Math.floor((shown % 60_000) / 1000);
  const t = Math.floor((shown % 1000) / 100);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <div className={`blk-pad live-timer ${done ? "done" : ""}`}>
      <div className="live-head">
        <span className="live-label">
          {d.label ||
            (mode === "countdown"
              ? `Timer ${d.minutes ?? 5} min`
              : "Stopwatch")}
        </span>
      </div>
      <div className="timer-row">
        <div className="mono timer-time">
          {h ? `${h}:` : ""}
          {pad(m)}:{pad(s)}
          <span className="timer-tenth">.{t}</span>
        </div>
        <button
          className={`icon-btn ${running ? "on" : ""}`}
          onClick={toggle}
          title={running ? "Pause" : "Start"}
        >
          {running ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <button className="icon-btn" onClick={reset} title="Reset">
          <RotateCcw size={14} />
        </button>
      </div>
      <Config open={edit} onClose={() => setEdit(false)}>
        <label className="live-field" style={{ flex: "0 0 130px" }}>
          <span>Mode</span>
          <select
            className="input"
            defaultValue={mode}
            onChange={(e) => setData(block.id, { mode: e.target.value })}
          >
            <option value="stopwatch">stopwatch</option>
            <option value="countdown">countdown</option>
          </select>
        </label>
        <Field
          label="Minutes"
          type="number"
          value={d.minutes ?? 5}
          onChange={(v) =>
            setData(block.id, { minutes: Math.max(0.1, num(v) ?? 5) })
          }
          width={80}
        />
        <Field
          label="Label"
          value={d.label}
          onChange={(v) => setData(block.id, { label: v })}
        />
      </Config>
    </div>
  );
}

// ── Device tag table ─────────────────────────────────────────────────────────

type TagsData = { deviceId?: string };

export function TagsBlock({ block }: { block: Block<TagsData> }) {
  const setData = useCanvas((s) => s.setData);
  const { devices, status } = useDevices();
  const dev = devices.find((d) => d.id === block.data.deviceId) ?? devices[0];
  const st = dev ? status[dev.id] : undefined;
  return (
    <div className="blk-pad live-tags">
      <div className="live-head">
        <select
          className="input tags-dev"
          value={dev?.id ?? ""}
          onChange={(e) => setData(block.id, { deviceId: e.target.value })}
        >
          {devices.length === 0 && <option value="">no devices yet</option>}
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {dev && (
          <span
            className={`mono tags-state ${st?.ok ? "ok" : st ? "err" : ""}`}
            title={st?.error ?? undefined}
          >
            <span className={`status-dot ${st?.ok ? "ok" : ""}`} />
            {!dev.enabled
              ? "disabled"
              : !st
                ? "waiting"
                : st.ok
                  ? st.latencyMs
                    ? `${st.latencyMs.toFixed(0)} ms`
                    : "live"
                  : "error"}
          </span>
        )}
      </div>
      {dev && (
        <table className="tags-table mono">
          <tbody>
            {tagsByGroup(dev, dev.tags).flatMap(({ group, tags }) => [
              ...(group && tags.length
                ? [
                    <tr key={group.id} className="tags-group">
                      <td colSpan={3}>
                        <span className="tg-dot" style={{ background: colorCss(group.color ?? "grey") }} /> {group.name}
                      </td>
                    </tr>,
                  ]
                : []),
              ...tags.map((t: Tag) => (
              <tr key={t.id}>
                <td className="muted">
                  {tagColor(dev, t) && <span className="tg-dot" style={{ background: colorCss(tagColor(dev, t)) }} />}
                  {varName(dev, t)}
                </td>
                <td className="num">
                  {st?.values[t.id] !== undefined
                    ? t.type === "bool"
                      ? st.values[t.id]
                        ? "1 ●"
                        : "0 ○"
                      : fmtNum(st.values[t.id])
                    : "—"}
                </td>
                <td className="muted">{t.unit ?? ""}</td>
              </tr>
              )),
            ])}
          </tbody>
        </table>
      )}
    </div>
  );
}
