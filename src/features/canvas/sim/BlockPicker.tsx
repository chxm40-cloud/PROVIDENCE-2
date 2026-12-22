/**
 * Quick-insert menu for the simulator, like Simulink's: double-click the diagram (or
 * drop a wire on empty space), type to search, Enter or click to place the block.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import { KINDS, MATH_OPS, type SimKind } from "./engine";
import { pickerIcon } from "./icons";

export interface CatalogItem {
  /** Unique key in the catalog. */
  key: string;
  kind: SimKind;
  label: string;
  group: string;
  /** Parameters that override the kind's defaults (e.g. which Math operation). */
  p?: Record<string, string | number>;
  /** Extra search words. */
  words?: string;
}

const item = (kind: SimKind, group: string, words = "", label = KINDS[kind].label, p?: Record<string, string | number>): CatalogItem => ({
  key: p ? `${kind}:${Object.values(p).join(",")}` : kind,
  kind,
  label,
  group,
  p,
  words,
});

export const CATALOG: CatalogItem[] = [
  item("const", "Sources", "value number"),
  item("step", "Sources", "jump heaviside"),
  item("sine", "Sources", "wave sinus oscillator"),
  item("ramp", "Sources", "slope linear rise"),
  item("pulse", "Sources", "square pwm generator on off"),
  item("clock", "Sources", "time t"),
  item("input", "Sources", "variable read slider tag global"),
  item("from", "Sources", "tag receive"),
  item("gain", "Math", "multiply scale k"),
  item("sum", "Math", "add subtract plus minus"),
  item("product", "Math", "multiply divide times"),
  ...Object.entries(MATH_OPS).map(([op, o]) => item("math", "Math", `${o.glyph} ${op} math function`, o.label, { op })),
  item("minmax", "Math", "minimum", "Min", { op: "min" }),
  item("minmax", "Math", "maximum", "Max", { op: "max" }),
  item("fcn", "Math", "expression formula mathjs custom"),
  item("integrator", "Continuous", "integral"),
  item("derivative", "Continuous", "differentiate rate"),
  item("lag", "Continuous", "pt1 filter low pass transfer function first order"),
  item("pid", "Continuous", "controller regulator pi"),
  item("delay", "Continuous", "transport dead time unit memory z"),
  item("tf", "Continuous", "transfer function laplace s polynomial second order plant num den"),
  item("saturation", "Nonlinear", "saturate limit clamp bound min max"),
  item("ratelimit", "Nonlinear", "ramp slew rate limit setpoint"),
  item("deadzone", "Nonlinear", "dead band zone"),
  item("relay", "Nonlinear", "hysteresis on off bang thermostat schmitt"),
  item("friction", "Nonlinear", "coulomb viscous friction damping stiction stribeck breakaway drag force"),
  item("lookup", "Nonlinear", "table interpolate curve characteristic map"),
  item("relop", "Logic", "relational compare greater less equal"),
  item("mux", "Signals", "bundle vector combine bus multiplex"),
  item("demux", "Signals", "split vector unbundle bus demultiplex"),
  item("subsystem", "Signals", "group nest hierarchy"),
  item("inport", "Signals", "subsystem input in port"),
  item("outport", "Signals", "subsystem output out port"),
  item("switch", "Logic", "if select choose"),
  item("scope", "Sinks", "plot chart graph"),
  item("output", "Sinks", "variable publish write global"),
  item("goto", "Sinks", "tag send"),
];

interface Props {
  /** Viewport position of the pointer. */
  x: number;
  y: number;
  /** Hide entries that can't be used (e.g. blocks without an input when a wire is waiting). */
  filter?: (it: CatalogItem) => boolean;
  onPick: (it: CatalogItem) => void;
  onClose: () => void;
}

const W = 250;
const H = 320;

export function BlockPicker({ x, y, filter, onPick, onClose }: Props) {
  const [q, setQ] = useState("");
  const [cur, setCur] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return CATALOG.filter(
      (it) =>
        (!filter || filter(it)) &&
        words.every((w) => `${it.label} ${it.group} ${it.words ?? ""} ${KINDS[it.kind].label}`.toLowerCase().includes(w)),
    );
  }, [q, filter]);

  useEffect(() => setCur(0), [q]);
  useLayoutEffect(() => {
    list.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [cur]);

  // Close on any press outside the menu. Capture phase, so the diagram (which captures
  // the pointer) or another block can't swallow it; the latest onClose via a ref, so
  // re-renders of the simulator don't re-arm the listener.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close.current();
    // Next tick, so the pointer event that opened the picker doesn't close it.
    const t = setTimeout(() => window.addEventListener("pointerdown", onDown, true), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, []);

  const left = Math.max(8, Math.min(x, window.innerWidth - W - 8));
  const top = y + H + 8 > window.innerHeight ? Math.max(8, y - H) : y;

  let lastGroup = "";
  return createPortal(
    <div ref={ref} className="sim-picker" style={{ left, top, width: W, maxHeight: H }} onPointerDown={(e) => e.stopPropagation()}>
      <label className="sim-picker-search">
        <Search size={12} />
        <input
          autoFocus
          placeholder="Search blocks…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") e.preventDefault(), setCur((c) => Math.min(shown.length - 1, c + 1));
            else if (e.key === "ArrowUp") e.preventDefault(), setCur((c) => Math.max(0, c - 1));
            else if (e.key === "Enter" && shown[cur]) onPick(shown[cur]);
            else if (e.key === "Escape") onClose();
          }}
        />
      </label>
      <div ref={list} className="sim-picker-list">
        {shown.length === 0 && <div className="sim-picker-empty mono muted">No blocks match</div>}
        {shown.map((it, i) => {
          const head = it.group !== lastGroup ? (lastGroup = it.group) : null;
          return (
            <div key={it.key}>
              {head && <div className="sim-picker-group mono">{head}</div>}
              <button className={`sim-picker-item ${i === cur ? "on" : ""}`} onMouseEnter={() => setCur(i)} onClick={() => onPick(it)} title={KINDS[it.kind].hint}>
                <PickerIcon it={it} />
                <span className="sim-picker-label">{it.label}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

/** A small block-shaped badge with the block's line icon or glyph. */
function PickerIcon({ it }: { it: CatalogItem }) {
  const ic = pickerIcon(it.kind, it.p, it.kind === "math" ? MATH_OPS[String(it.p?.op)]?.glyph : undefined);
  return (
    <svg className="sim-picker-icon" width={26} height={16} viewBox="0 0 26 16" aria-hidden>
      <rect x={0.5} y={0.5} width={25} height={15} rx={3.5} />
      {ic.line ? (
        <polyline
          points={ic.line
            .split(" ")
            .map((pt) => {
              const [a, b] = pt.split(",").map(Number);
              return `${(4 + a * 18).toFixed(1)},${(13 - b * 10).toFixed(1)}`;
            })
            .join(" ")}
        />
      ) : (
        <text x={13} y={8.5}>
          {ic.text}
        </text>
      )}
    </svg>
  );
}
