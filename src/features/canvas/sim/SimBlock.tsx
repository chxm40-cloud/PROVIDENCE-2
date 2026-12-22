import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Group, Maximize, Pause, Play, Plus, RotateCcw, Settings2, StepForward, Trash2 } from "lucide-react";
import { shortId } from "@/lib/ids";
import { IDENT } from "@/lib/math";
import { useCanvas, type Block } from "../store";
import { GLOBAL_VARS, useSignals, visibleVars } from "../signals";
import {
  compile,
  inputCount,
  KINDS,
  MATH_OPS,
  REL_OPS,
  SCOPES,
  scopeOf,
  Simulator,
  baseInputs,
  growInputs,
  outputCount,
  flatten,
  upgrade,
  diagramAt,
  replaceAt,
  subPorts,
  SUB_SEP,
  extParams,
  parseList,
  PORTABLE,
  type Diagram,
  type SimNode,
  type SimWire,
  type Solver,
} from "./engine";
import { BlockPicker, type CatalogItem } from "./BlockPicker";
import { ScopeLightbox, TRACE_COLORS } from "./ScopeLightbox";
import { SimPopover } from "./SimPopover";
import { ICONS } from "./icons";
import { autoRoute, isForward, branchDots, branchRoute, dragSegment, pathOf, routePoints, segAxis, shiftRoute, validRoute, onSegment, labelAt, type Pt, type Rect } from "./wires";

interface SimData {
  nodes?: SimNode[];
  wires?: SimWire[];
  /** Fixed step in seconds. */
  dt?: number;
  /** Stop time in seconds; 0 runs until paused. */
  tEnd?: number;
  solver?: Solver;
  /** Pace simulation time to wall-clock time; off runs as fast as possible. */
  realtime?: boolean;
  view?: { x: number; y: number; k: number };
}

/** The example from the user's formula: x = ∫ ω·R₁ dt. */
export const SIM_TEMPLATE = (): SimData => ({
  nodes: [
    { id: "w", kind: "input", x: 20, y: 30, p: { name: "w", fallback: 2 } },
    { id: "r", kind: "input", x: 20, y: 100, p: { name: "R", fallback: 0.5 } },
    { id: "m", kind: "product", x: 170, y: 52, p: { ops: "**" } },
    { id: "i", kind: "integrator", x: 280, y: 52, p: { x0: 0 } },
    { id: "s", kind: "scope", x: 410, y: 10, p: { n: 1 } },
    { id: "o", kind: "output", x: 410, y: 150, p: { name: "pos" }, label: "position" },
  ],
  wires: [
    { id: "a", from: "w", to: "m", port: 0 },
    { id: "b", from: "r", to: "m", port: 1 },
    { id: "c", from: "m", to: "i", port: 0 },
    { id: "d", from: "i", to: "s", port: 0 },
    { id: "e", from: "i", to: "o", port: 0 },
  ],
  dt: 0.01,
  tEnd: 10,
  solver: "rk4",
  realtime: true,
});

const MAX_STEPS_PER_FRAME = 4000;

const fmt = (v: number | undefined) => {
  if (v === undefined) return "";
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(2);
  return String(Math.round(v * 1000) / 1000);
};

// ── Geometry ─────────────────────────────────────────────────────────────────

const SCOPE_MIN = { w: 120, h: 70 };

/** Polynomial in s from descending coefficients, for the Transfer function block. */
function tfText(v: unknown): string {
  const c = parseList(v);
  if (!c) return "?";
  const n = c.length - 1;
  const terms = c
    .map((k, i) => {
      const pow = n - i;
      if (k === 0) return "";
      const s = pow === 0 ? "" : pow === 1 ? "s" : `s${"⁰¹²³⁴⁵⁶⁷⁸⁹"[pow] ?? `^${pow}`}`;
      const mag = Math.abs(k) === 1 && pow > 0 ? "" : fmt(Math.abs(k));
      return `${k < 0 ? "−" : "+"}${mag}${s}`;
    })
    .filter(Boolean);
  if (!terms.length) return "0";
  const out = terms.join(" ").replace(/ ([+−])/g, " $1 ");
  return out.startsWith("+") ? out.slice(1) : "−" + out.slice(1);
}

/** Width of the port-name column on blocks with parameter ports. */
const portPad = (n: SimNode) => (extParams(n).length ? 22 : 0);

/** Smallest size a block can be resized to: room for its ports, a little text. */
function minSize(n: SimNode): { w: number; h: number } {
  const ports = Math.max(inputCount(n), outputCount(n));
  if (n.kind === "scope") return { w: 60, h: Math.max(40, ports * 12) };
  if (n.kind === "mux" || n.kind === "demux") return { w: 6, h: Math.max(20, ports * 10) };
  return { w: 20 + portPad(n), h: Math.max(16, ports * 10) };
}

/** A block's size: set by resizing, else the kind's natural size. */
function size(n: SimNode): { w: number; h: number } {
  // Scopes kept their size in p.w / p.h before every block could be resized.
  const W = n.w ?? (n.kind === "scope" ? Number(n.p.w) || undefined : undefined);
  const H = n.h ?? (n.kind === "scope" ? Number(n.p.h) || undefined : undefined);
  const nat = naturalSize(n);
  if (W === undefined && H === undefined) return nat;
  const m = minSize(n);
  return { w: Math.max(m.w, W ?? nat.w), h: Math.max(m.h, H ?? nat.h) };
}

function naturalSize(n: SimNode): { w: number; h: number } {
  const s = baseSize(n);
  if (!extParams(n).length) return s;
  // Parameter ports: room for their names on the left and 18 px per port.
  return { w: s.w + portPad(n), h: Math.max(s.h, inputCount(n) * 18 + 8) };
}

function baseSize(n: SimNode): { w: number; h: number } {
  const ins = inputCount(n);
  switch (n.kind) {
    case "scope":
      return { w: 200, h: Math.max(SCOPE_MIN.h, ins * 22 + 10, 110) };
    case "input":
    case "output":
    case "goto":
    case "from":
      return { w: 92, h: 30 };
    case "const":
      return { w: 60, h: 30 };
    case "clock":
      return { w: 36, h: 36 };
    case "gain":
      return { w: 50, h: 44 };
    case "sum": {
      // Round, like Simulink's round sum; grows with many inputs.
      const d = Math.max(36, ins * 14);
      return { w: d, h: d };
    }
    case "switch":
      return { w: 70, h: 70 };
    case "integrator":
    case "derivative":
      return { w: 50, h: 40 };
    case "delay":
    case "lag":
    case "math":
    case "relay":
    case "lookup":
    case "ratelimit":
    case "friction":
      return { w: 76, h: 40 };
    case "tf":
      return { w: Math.max(76, 14 + 7 * Math.max(tfText(n.p.num).length, tfText(n.p.den).length)), h: 46 };
    case "fcn":
      return { w: 110, h: Math.max(40, ins * 20 + 8) };
    case "mux":
      return { w: 8, h: Math.max(40, ins * 20 + 8) };
    case "subsystem":
      return { w: 100, h: Math.max(46, Math.max(ins, outputCount(n)) * 20 + 8) };
    case "inport":
    case "outport":
      return { w: 56, h: 30 };
    case "demux":
      return { w: 8, h: Math.max(40, outputCount(n) * 20 + 8) };
    default:
      return { w: 60, h: Math.max(40, ins * 20 + 8) };
  }
}

/** A round Sum's inputs sit on the left half of its outline, spread top to bottom. */
const roundSum = (n: SimNode) => n.kind === "sum" && !extParams(n).length;

const inPort = (n: SimNode, i: number) => {
  const s = size(n);
  const ins = inputCount(n);
  if (roundSum(n)) {
    const span = Math.min((5 * Math.PI) / 6, (ins - 1) * (Math.PI / 3.2));
    const a = ins > 1 ? -span / 2 + (span * i) / (ins - 1) : 0;
    return { x: n.x + s.w / 2 - (s.w / 2) * Math.cos(a), y: n.y + s.h / 2 + (s.h / 2) * Math.sin(a) };
  }
  return { x: n.x, y: n.y + ((i + 1) * s.h) / (ins + 1) };
};
const outPort = (n: SimNode, k = 0) => {
  const s = size(n);
  return { x: n.x + s.w, y: n.y + ((k + 1) * s.h) / (outputCount(n) + 1) };
};
/** The rubber-band ghost while dragging a new wire: right angles, like the wires. */
const ghostPath = (a: Pt, b: Pt) => pathOf(routePoints(a, b, autoRoute(a, b)));
const rectOf = (n: SimNode): Rect => ({ x: n.x, y: n.y, ...size(n) });

/** Text drawn inside a block. */
function glyph(n: SimNode): string {
  const p = n.p;
  switch (n.kind) {
    case "const":
      return fmt(Number(p.value));
    case "input":
      return `${p.name} ›`;
    case "output":
      return `› ${p.name}`;
    case "clock":
      return "t";
    case "goto":
      return `› [${p.tag}]`;
    case "from":
      return `[${p.tag}] ›`;
    case "gain":
      return fmt(Number(p.k));
    case "sum":
      return "Σ";
    case "product":
      return String(p.ops ?? "").includes("/") ? "÷" : "×";
    case "fcn":
      return String(p.expr ?? "");
    case "integrator":
      return "1/s";
    case "derivative":
      return "du/dt";
    case "math":
      return MATH_OPS[String(p.op)]?.glyph ?? "?";
    case "minmax":
      return p.op === "min" ? "min" : "max";
    case "relop":
      return String(p.op ?? "").replace(">=", "≥").replace("<=", "≤").replace("!=", "≠");
    case "delay":
      return Number(p.T) > 0 ? `⧗ ${fmt(Number(p.T))} s` : "z⁻¹";
    case "lag":
      return "1/(τs+1)";
    case "pid":
      return "PID";
    case "switch":
      return `≥ ${fmt(Number(p.th))}`;
    case "ratelimit":
      return "rate ⟋";
    case "subsystem":
      return "⧉";
    default:
      return "";
  }
}

const iconOf = (n: SimNode) => ICONS[n.kind];

/** One end of a wire: an input port index, or "out" with the output index (Demux has several). */
type End = { node: string; port: number | "out"; out?: number };

type Drag =
  | { kind: "pan"; x: number; y: number; vx: number; vy: number }
  /** Moves every selected block by (dx, dy), snapped to 5. */
  | { kind: "move"; ids: string[]; x: number; y: number; dx: number; dy: number; moved: boolean }
  /** A new wire; `at` and `v` when it branches off an existing wire (start point, route). */
  | { kind: "wire"; from: End; at?: Pt; v?: number[] }
  /** Dragging one segment of a wire; `nv` is the route so far. */
  | { kind: "seg"; wire: string; seg: number; x: number; y: number; v: number[]; nv: number[]; moved: boolean }
  /** Rubber-band selection in world coordinates; `add` keeps the previous selection (Shift). */
  | { kind: "box"; x0: number; y0: number; x1: number; y1: number; add: string[] }
  /** Resizing a block from one of its corners; `nr` is the new outline. */
  | { kind: "resize"; id: string; corner: Corner; x: number; y: number; r: Rect; nr: Rect };

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

/** Selected blocks, or one selected wire. */
type Sel = { nodes: string[]; wire: string | null };
const NO_SEL: Sel = { nodes: [], wire: null };

/** Copied blocks and the wires between them, shared by every simulator on the page. */
let clipboard: { nodes: SimNode[]; wires: SimWire[] } | null = null;

/** Copies of blocks with new ids, offset, and the wires that ran between them. */
function cloneSet(nodes: SimNode[], wires: SimWire[], off: number) {
  const ids = new Map(nodes.map((n) => [n.id, shortId()]));
  return {
    nodes: nodes.map((n) => ({ ...structuredClone(n), id: ids.get(n.id)!, x: n.x + off, y: n.y + off })),
    wires: wires.filter((w) => ids.has(w.from) && ids.has(w.to)).map((w) => ({ ...w, id: shortId(), from: ids.get(w.from)!, to: ids.get(w.to)! })),
  };
}

/**
 * A small Simulink-style simulator: blocks wired into a diagram, solved with a fixed
 * step (Euler or RK4). "Variable in" blocks read canvas variables live, "Variable out"
 * blocks publish results to the canvas, so gauges, trends and formulas can show them.
 * Simulation state lives in memory only; the diagram and settings are saved.
 */
export function SimBlock({ block, canvasId }: { block: Block<SimData>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const { publish, retract, release, forget } = useSignals();
  const d = block.data;
  /** The whole diagram; `diagram` below is the level being edited (inside subsystems along `path`). */
  // Older diagrams are upgraded in memory (no Motion profile block any more); the
  // upgraded form is what the next edit saves.
  const root: Diagram = useMemo(() => upgrade({ nodes: d.nodes ?? [], wires: d.wires ?? [] }), [d.nodes, d.wires]);
  const [path, setPath] = useState<string[]>([]);
  const here = useMemo(() => diagramAt(root, path), [root, path]);
  useEffect(() => {
    if (!here) setPath([]); // the subsystem was deleted (or undone) elsewhere
  }, [here]);
  const diagram: Diagram = here ?? root;
  /** Prefix of this level's ids in the flattened diagram the engine runs. */
  const prefix = path.map((id) => id + SUB_SEP).join("");
  const flat = useMemo(() => flatten(root), [root]);
  const flatById = useMemo(() => new Map(flat.nodes.map((n) => [n.id, n])), [flat]);
  const dt = d.dt && d.dt > 0 ? d.dt : 0.01;
  const tEnd = d.tEnd ?? 10;
  const solver: Solver = d.solver ?? "rk4";
  const realtime = d.realtime ?? true;

  const compiled = useMemo(() => compile(flat), [flat]);
  const sim = useRef<Simulator>(null as unknown as Simulator);
  if (!sim.current) sim.current = new Simulator(compiled.plan);
  const [running, setRunning] = useState(false);
  const [, setFrame] = useState(0);
  const redraw = () => setFrame((f) => f + 1);

  const [view, setView] = useState(d.view ?? { x: 10, y: 10, k: 1 });
  const [sel, setSel] = useState<Sel>(NO_SEL);
  const selectNodes = (nodes: string[]) => setSel({ nodes, wire: null });
  /** Space held: left-drag pans, like in drawing tools. */
  const space = useRef(false);
  /** Scope opened in the lightbox. */
  const [zoomed, setZoomed] = useState<string | null>(null);
  /** Block whose settings popover is open. */
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState({ w: 600, h: 300 });

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const save = (patch: Partial<SimData>) => setData(block.id, patch as Record<string, unknown>);
  /** Store this level's nodes and wires back into the whole diagram. */
  const commit = (nodes: SimNode[], wires: SimWire[], debounce = false) => {
    const r = replaceAt(root, path, { nodes, wires });
    setData(block.id, { nodes: r.nodes, wires: r.wires }, debounce);
  };
  const setDiagram = (nodes: SimNode[], wires: SimWire[]) => commit(nodes, wires);

  // ── Engine ──
  // A Variable in or From that matches a block in this diagram is linked by the engine,
  // so reading back this block's own published values is harmless.
  const readVars = () => visibleVars(useSignals.getState(), canvasId);

  // Variable out blocks and Goto tags become canvas variables, unless they're local.
  const outputs = useMemo(
    () => flat.nodes.filter((n) => (n.kind === "output" || n.kind === "goto") && scopeOf(n) !== "local" && IDENT.test(pubName(n))),
    [flat],
  );
  const scopedKey = outputs.filter((n) => scopeOf(n) === "scoped").map(pubName).join(",");
  const globalKey = outputs.filter((n) => scopeOf(n) === "global").map(pubName).join(",");
  const publishOutputs = () => {
    const vals: Record<string, number> = {};
    const globals: Record<string, number> = {};
    for (const n of outputs) {
      const v = sim.current.sinks.get(n.id)?.[0];
      if (v !== undefined && Number.isFinite(v)) (scopeOf(n) === "global" ? globals : vals)[pubName(n)] = v;
    }
    if (Object.keys(vals).length) publish(canvasId, block.id, vals);
    if (Object.keys(globals).length) publish(GLOBAL_VARS, block.id, globals);
  };
  // Renamed or removed outputs: drop the old names from the canvas.
  useEffect(() => () => retract(canvasId, block.id), [canvasId, block.id, scopedKey, retract]);
  // Global variables keep their last value when the dashboard closes; names this block
  // no longer publishes (renamed, made local, removed) are dropped.
  useEffect(() => {
    const own = useSignals.getState().owners[GLOBAL_VARS] ?? {};
    const keep = new Set(globalKey.split(","));
    const gone = Object.keys(own).filter((k) => own[k] === block.id && !keep.has(k));
    if (gone.length) forget(GLOBAL_VARS, gone);
    publishOutputs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globalKey]);
  useEffect(() => () => release(GLOBAL_VARS, block.id), [block.id, release]);

  useEffect(() => {
    sim.current.setPlan(compiled.plan);
    sim.current.refresh(readVars());
    publishOutputs();
    redraw();
    if (!compiled.plan) setRunning(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compiled]);

  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let acc = 0;
    const timer = setInterval(() => {
      const s = sim.current;
      const now = performance.now();
      const wall = Math.min(0.25, (now - last) / 1000);
      last = now;
      const vars = readVars();
      const atEnd = () => tEnd > 0 && s.t >= tEnd - dt * 1e-6;
      let n = 0;
      if (realtime) {
        acc += wall;
        while (acc >= dt && n < MAX_STEPS_PER_FRAME && !atEnd()) {
          s.step(dt, solver, vars);
          acc -= dt;
          n++;
        }
        if (n >= MAX_STEPS_PER_FRAME) acc = 0; // can't keep up: slow down rather than spiral
      } else while (n < MAX_STEPS_PER_FRAME && !atEnd()) s.step(dt, solver, vars), n++;
      if (atEnd()) setRunning(false);
      publishOutputs();
      redraw();
    }, 1000 / 30);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, dt, tEnd, solver, realtime, compiled]);

  const play = () => {
    if (!compiled.plan) return;
    if (tEnd > 0 && sim.current.t >= tEnd - dt * 1e-6) reset();
    setRunning(!running);
  };
  const reset = () => {
    sim.current.reset();
    sim.current.refresh(readVars());
    publishOutputs();
    redraw();
  };
  const stepOnce = () => {
    if (!compiled.plan) return;
    setRunning(false);
    sim.current.step(dt, solver, readVars());
    publishOutputs();
    redraw();
  };

  // ── Editing ──
  const byId = useMemo(() => new Map(diagram.nodes.map((n) => [n.id, n])), [diagram]);
  const posOf = (n: SimNode): SimNode =>
    drag?.kind === "move" && drag.ids.includes(n.id)
      ? { ...n, x: n.x + drag.dx, y: n.y + drag.dy }
      : drag?.kind === "resize" && drag.id === n.id
        ? { ...n, ...drag.nr }
        : n;

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
  };

  const saveView = useRef<ReturnType<typeof setTimeout>>(undefined);
  const updateView = (v: typeof view) => {
    setView(v);
    clearTimeout(saveView.current);
    saveView.current = setTimeout(() => save({ view: v }), 500);
  };

  /** Open block picker: where it shows (px in the svg), where the block goes (world), and a wire to finish. */
  const [picker, setPicker] = useState<{ cx: number; cy: number; at: { x: number; y: number }; wire?: End; route?: number[] } | null>(null);

  const addNode = (item: CatalogItem, at?: { x: number; y: number }, wire?: End, route?: number[]) => {
    const n: SimNode = { id: shortId(), kind: item.kind, x: 0, y: 0, p: { ...KINDS[item.kind].defaults, ...item.p } };
    const sz = size(n);
    const c = at ?? { x: (box.w / 2 - view.x) / view.k, y: (box.h / 2 - view.y) / view.k };
    // Dropped from a wire: put the new block's matching port under the pointer.
    const dx = wire ? (wire.port === "out" ? 0 : -sz.w) : -sz.w / 2;
    n.x = Math.round((c.x + dx) / 5) * 5;
    n.y = Math.round((c.y - sz.h / 2) / 5) * 5;
    let wires = diagram.wires;
    if (wire?.port === "out" && inputCount(n) > 0)
      wires = [...wires, { id: shortId(), from: wire.node, fromPort: wire.out || undefined, to: n.id, port: 0, ...(route ? { v: route } : {}) }];
    else if (wire && wire.port !== "out" && KINDS[n.kind].hasOutput)
      wires = [...wires.filter((w) => !(w.to === wire.node && w.port === wire.port)), { id: shortId(), from: n.id, to: wire.node, port: wire.port }];
    setDiagram([...diagram.nodes, n], wires);
    selectNodes([n.id]);
  };

  const openPicker = (e: { clientX: number; clientY: number } | null, wire?: End, route?: number[]) => {
    const r = svg.current!.getBoundingClientRect();
    const cx = e ? e.clientX : r.left + box.w / 2;
    const cy = e ? e.clientY : r.top + box.h / 2;
    const [sx, sy] = [cx - r.left, cy - r.top];
    setPicker({ cx, cy, at: { x: (sx - view.x) / view.k, y: (sy - view.y) / view.k }, wire, route });
  };

  const selected = () => diagram.nodes.filter((n) => sel.nodes.includes(n.id));

  /** Paste blocks (with the wires between them) and select the copies. */
  const insert = (set: { nodes: SimNode[]; wires: SimWire[] }) => {
    setDiagram([...diagram.nodes, ...set.nodes], [...diagram.wires, ...set.wires]);
    selectNodes(set.nodes.map((n) => n.id));
  };
  /** Ctrl/⌘+D: copy the selected blocks next to them, keeping the wires between them. */
  /** In / Out port blocks of this level, numbered 1… top to bottom (the subsystem's port order). */
  const portNo = useMemo(() => {
    const m = new Map<string, number>();
    const fake = { id: "", kind: "subsystem", x: 0, y: 0, p: {}, sub: diagram } as SimNode;
    subPorts(fake, "inport").forEach((n, i) => m.set(n.id, i + 1));
    subPorts(fake, "outport").forEach((n, i) => m.set(n.id, i + 1));
    return m;
  }, [diagram]);

  /**
   * Replace the selected blocks with a subsystem holding them. Wires that crossed the
   * selection's edge go through new In / Out port blocks: one In port per outside
   * source, one Out port per inside source that feeds something outside.
   */
  const groupSel = () => {
    const ids = new Set(sel.nodes);
    const inside = diagram.nodes.filter((n) => ids.has(n.id));
    if (inside.length < 1) return;
    const xs = inside.flatMap((n) => [n.x, n.x + size(n).w]);
    const ys = inside.flatMap((n) => [n.y, n.y + size(n).h]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const key = (w: SimWire) => `${w.from}:${w.fromPort ?? 0}`;
    const incoming = diagram.wires.filter((w) => !ids.has(w.from) && ids.has(w.to));
    const outgoing = diagram.wires.filter((w) => ids.has(w.from) && !ids.has(w.to));
    const inSrc = [...new Map(incoming.map((w) => [key(w), w])).values()].sort((a, b) => inPort(byId.get(a.to)!, a.port).y - inPort(byId.get(b.to)!, b.port).y);
    const outSrc = [...new Map(outgoing.map((w) => [key(w), w])).values()].sort((a, b) => outPort(byId.get(a.from)!, a.fromPort).y - outPort(byId.get(b.from)!, b.fromPort).y);
    // Port blocks 45 px apart, centred on the selection.
    const step = (i: number, n: number) => Math.round(((y0 + y1) / 2 + (i - (n - 1) / 2) * 45 - 15) / 5) * 5;
    const ins: SimNode[] = inSrc.map((_, i) => ({ id: shortId(), kind: "inport", x: x0 - 110, y: step(i, inSrc.length), p: {} }));
    const outs: SimNode[] = outSrc.map((_, i) => ({ id: shortId(), kind: "outport", x: x1 + 60, y: step(i, outSrc.length), p: {} }));
    const inner: SimWire[] = [
      ...diagram.wires.filter((w) => ids.has(w.from) && ids.has(w.to)),
      ...incoming.map((w) => ({ ...w, id: shortId(), from: ins[inSrc.findIndex((s) => key(s) === key(w))].id, fromPort: undefined })),
      ...outSrc.map((w, i) => ({ id: shortId(), from: w.from, fromPort: w.fromPort, to: outs[i].id, port: 0 })),
    ];
    const sub: SimNode = {
      id: shortId(),
      kind: "subsystem",
      x: Math.round(((x0 + x1) / 2 - 50) / 5) * 5,
      y: Math.round(((y0 + y1) / 2 - 23) / 5) * 5,
      p: {},
      sub: { nodes: [...inside, ...ins, ...outs], wires: inner },
    };
    const outer: SimWire[] = [
      ...diagram.wires.filter((w) => !ids.has(w.from) && !ids.has(w.to)),
      ...inSrc.map((w, i) => ({ id: shortId(), from: w.from, fromPort: w.fromPort, to: sub.id, port: i })),
      ...outgoing.map((w) => ({ ...w, id: shortId(), from: sub.id, fromPort: outSrc.findIndex((s) => key(s) === key(w)) || undefined })),
    ];
    setDiagram([...diagram.nodes.filter((n) => !ids.has(n.id)), sub], outer);
    selectNodes([sub.id]);
  };

  const duplicateSel = () => sel.nodes.length && insert(cloneSet(selected(), diagram.wires, 20));
  const copySel = () => {
    if (sel.nodes.length) clipboard = structuredClone({ nodes: selected(), wires: diagram.wires.filter((w) => sel.nodes.includes(w.from) && sel.nodes.includes(w.to)) });
  };
  const paste = () => {
    if (!clipboard) return;
    // Pasted into the same diagram: offset, so the copies don't hide the originals.
    const here = clipboard.nodes.some((n) => byId.has(n.id));
    insert(cloneSet(clipboard.nodes, clipboard.wires, here ? 20 : 0));
  };

  const removeSel = () => {
    if (sel.wire) setDiagram(diagram.nodes, diagram.wires.filter((w) => w.id !== sel.wire));
    else if (sel.nodes.length) {
      const gone = new Set(sel.nodes);
      setDiagram(
        diagram.nodes.filter((n) => !gone.has(n.id)),
        diagram.wires.filter((w) => !gone.has(w.from) && !gone.has(w.to)),
      );
    }
    setSel(NO_SEL);
  };

  const setParams = (id: string, p: Record<string, string | number>) => {
    const nodes = diagram.nodes.map((n) => (n.id === id ? { ...n, p: { ...n.p, ...p } } : n));
    // Ports may have disappeared (fewer signs, fewer inputs): drop their wires.
    const counts = new Map(nodes.map((n) => [n.id, inputCount(n)]));
    const outs = new Map(nodes.map((n) => [n.id, outputCount(n)]));
    commit(nodes, diagram.wires.filter((w) => w.port < (counts.get(w.to) ?? 0) && (w.fromPort ?? 0) < (outs.get(w.from) ?? 0)), true);
  };

  /** Switch a parameter between a fixed value and an input port, keeping the other port wires. */
  const toggleExt = (id: string, key: string) => {
    const n = byId.get(id);
    if (!n) return;
    const old = extParams(n);
    const next: SimNode = { ...n, p: { ...n.p, ext: (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]).join(",") } };
    const now = extParams(next);
    const base = baseInputs(n);
    const wires = diagram.wires.flatMap((w) => {
      if (w.to !== id || w.port < base) return [w];
      const j = now.indexOf(old[w.port - base]);
      return j < 0 ? [] : [{ ...w, port: base + j }];
    });
    commit(diagram.nodes.map((x) => (x.id === id ? next : x)), wires, true);
  };

  const setLabel = (id: string, label: string) =>
    commit(diagram.nodes.map((n) => (n.id === id ? { ...n, label: label || undefined } : n)), diagram.wires, true);

  /** Wire an output to an input (either order); `route` keeps a branch's shared path. */
  const connect = (a: End, b: End, route?: number[]) => {
    const [src, dst] = a.port === "out" ? [a, b] : [b, a];
    if (src.port !== "out" || dst.port === "out" || src.node === dst.node) return;
    const wires = diagram.wires.filter((w) => !(w.to === dst.node && w.port === dst.port));
    setDiagram(diagram.nodes, [
      ...wires,
      { id: shortId(), from: src.node, fromPort: src.out || undefined, to: dst.node, port: dst.port, ...(route && validRoute(route) ? { v: route } : {}) },
    ]);
  };

  /** Patch one wire (its route or label). */
  const setWire = (id: string, patch: Partial<SimWire>) =>
    commit(
      diagram.nodes,
      diagram.wires.map((w) => {
        if (w.id !== id) return w;
        const next = { ...w, ...patch };
        if (!next.v) delete next.v;
        if (!next.label) delete next.label;
        return next;
      }),
      true,
    );

  /**
   * One more input on a Sum, Product, Fcn, Scope or Min/Max; optionally wired from
   * `from` at once. Parameter-port wires move down one place with their ports.
   */
  const addInput = (id: string, from?: End, route?: number[]) => {
    const n = byId.get(id);
    const grown = n && growInputs(n);
    if (!n || !grown) return false;
    const base = baseInputs(n);
    const wires = diagram.wires.map((w) => (w.to === id && w.port >= base ? { ...w, port: w.port + 1 } : w));
    if (from?.port === "out" && from.node !== id)
      wires.push({ id: shortId(), from: from.node, fromPort: from.out || undefined, to: id, port: base, ...(route ? { v: route } : {}) });
    setDiagram(
      diagram.nodes.map((x) => (x.id === id ? grown : x)),
      wires,
    );
    return true;
  };

  /** A wire dropped on a block's body: its first free input, or a new one if it can grow. */
  const connectToBlock = (from: End, id: string, route?: number[]) => {
    const n = byId.get(id);
    if (!n || from.port !== "out" || from.node === id) return;
    const used = new Set(diagram.wires.filter((w) => w.to === id).map((w) => w.port));
    const free = Array.from({ length: baseInputs(n) }, (_, i) => i).find((i) => !used.has(i));
    if (free !== undefined) connect(from, { node: id, port: free }, route);
    else addInput(id, from, route);
  };

  const fit = () => {
    if (!diagram.nodes.length) return updateView({ x: 10, y: 10, k: 1 });
    const xs = diagram.nodes.flatMap((n) => [n.x, n.x + size(n).w]);
    const ys = diagram.nodes.flatMap((n) => [n.y, n.y + size(n).h + 14]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(2, Math.max(0.3, Math.min((box.w - 40) / (x1 - x0), (box.h - 30) / (y1 - y0))));
    updateView({ x: (box.w - (x1 - x0) * k) / 2 - x0 * k, y: (box.h - (y1 - y0) * k) / 2 - y0 * k, k });
  };

  // Wheel zoom around the pointer; non-passive so the page doesn't scroll as well.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setView((v) => {
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        const k = Math.min(3, Math.max(0.25, v.k * (e.deltaY > 0 ? 1 / 1.12 : 1.12)));
        const nv = { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
        clearTimeout(saveView.current);
        saveView.current = setTimeout(() => save({ view: nv }), 500);
        return nv;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    // Middle or right button, or Space + left: pan. Left on empty space: rubber-band selection.
    const pan = e.button === 1 || e.button === 2 || (e.button === 0 && space.current);
    if (!pan && e.button !== 0) return;
    const t = e.target as Element;
    svg.current!.setPointerCapture(e.pointerId);
    svg.current!.focus();
    if (pan) {
      e.preventDefault();
      setDrag({ kind: "pan", x: e.clientX, y: e.clientY, vx: view.x, vy: view.y });
      return;
    }
    const add = t.closest("[data-add]");
    if (add) {
      addInput(add.getAttribute("data-add")!);
      return;
    }
    if (t.closest("[data-play]")) {
      play();
      return;
    }
    const port = t.closest("[data-port]");
    const resize = t.closest("[data-resize]");
    const node = t.closest("[data-node]");
    const wire = t.closest("[data-wire]");
    const toggle = e.shiftKey || e.ctrlKey || e.metaKey;
    const w = toWorld(e);
    if (port) {
      const p = port.getAttribute("data-port")!;
      setDrag({ kind: "wire", from: { node: port.getAttribute("data-of")!, port: p === "out" ? "out" : Number(p), out: Number(port.getAttribute("data-out")) || 0 } });
      setGhost(w);
    } else if (resize) {
      const n = byId.get(resize.getAttribute("data-resize")!)!;
      const r = rectOf(n);
      setDrag({ kind: "resize", id: n.id, corner: resize.getAttribute("data-corner") as Corner, x: w.x, y: w.y, r, nr: r });
    } else if (wire && t.closest("[data-seg]")) {
      const id = wire.getAttribute("data-wire")!;
      const seg = Number(t.closest("[data-seg]")!.getAttribute("data-seg"));
      const rt = routes.get(id);
      const src = diagram.wires.find((x) => x.id === id);
      if (!rt || !src) return;
      if (e.ctrlKey || e.metaKey || e.altKey) {
        // Ctrl / Alt + drag on a wire: a branch of the same signal, from that point.
        const c = onSegment(rt.pts, seg, w);
        setDrag({ kind: "wire", from: { node: src.from, port: "out", out: src.fromPort ?? 0 }, at: c, v: branchRoute(rt.v, seg, c, rt.b.y) });
        setGhost(w);
      } else {
        setSel({ nodes: [], wire: id });
        setDrag({ kind: "seg", wire: id, seg, x: w.x, y: w.y, v: rt.v, nv: rt.v, moved: false });
      }
    } else if (node) {
      const id = node.getAttribute("data-node")!;
      let ids = sel.nodes;
      if (toggle) ids = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      else if (!ids.includes(id)) ids = [id];
      selectNodes(ids);
      // Drag moves the whole selection; a Shift-click that deselects moves nothing.
      if (ids.includes(id)) setDrag({ kind: "move", ids, x: w.x, y: w.y, dx: 0, dy: 0, moved: false });
    } else if (wire) {
      setSel({ nodes: [], wire: wire.getAttribute("data-wire")! });
    } else {
      if (!toggle) setSel(NO_SEL);
      setDrag({ kind: "box", x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: toggle ? sel.nodes : [] });
    }
  };
  /** Blocks touched by a rubber band. */
  const inBox = (b: { x0: number; y0: number; x1: number; y1: number }) => {
    const [x0, x1, y0, y1] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
    return diagram.nodes
      .filter((n) => {
        const sz = size(n);
        return n.x < x1 && n.x + sz.w > x0 && n.y < y1 && n.y + sz.h > y0;
      })
      .map((n) => n.id);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const w = toWorld(e);
    if (drag.kind === "pan") setView({ ...view, x: drag.vx + e.clientX - drag.x, y: drag.vy + e.clientY - drag.y });
    else if (drag.kind === "move") {
      const [dx, dy] = [Math.round((w.x - drag.x) / 5) * 5, Math.round((w.y - drag.y) / 5) * 5];
      if (dx !== drag.dx || dy !== drag.dy) setDrag({ ...drag, dx, dy, moved: true });
    } else if (drag.kind === "box") {
      const next = { ...drag, x1: w.x, y1: w.y };
      setDrag(next);
      selectNodes([...new Set([...drag.add, ...inBox(next)])]);
    } else if (drag.kind === "resize") {
      const n = byId.get(drag.id);
      if (!n) return;
      const m = minSize(n);
      const [dx, dy] = [Math.round((w.x - drag.x) / 5) * 5, Math.round((w.y - drag.y) / 5) * 5];
      const { r, corner } = drag;
      const west = corner.endsWith("w");
      const north = corner.startsWith("n");
      // Shift keeps the proportions.
      let nw = Math.max(m.w, r.w + (west ? -dx : dx));
      let nh = Math.max(m.h, r.h + (north ? -dy : dy));
      if (e.shiftKey) {
        const k = Math.max(nw / r.w, nh / r.h);
        [nw, nh] = [Math.max(m.w, Math.round((r.w * k) / 5) * 5), Math.max(m.h, Math.round((r.h * k) / 5) * 5)];
      }
      const nr = { x: west ? r.x + r.w - nw : r.x, y: north ? r.y + r.h - nh : r.y, w: nw, h: nh };
      if (nr.x !== drag.nr.x || nr.y !== drag.nr.y || nr.w !== drag.nr.w || nr.h !== drag.nr.h) setDrag({ ...drag, nr });
    } else if (drag.kind === "seg") {
      const rt = routes.get(drag.wire);
      if (!rt) return;
      const [dx, dy] = [w.x - drag.x, w.y - drag.y];
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      setDrag({ ...drag, nv: dragSegment(rt.a, rt.b, drag.v, drag.seg, dx, dy), moved: true });
    } else setGhost(w);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag?.kind === "pan") updateView(view);
    else if (drag?.kind === "move" && drag.moved && (drag.dx || drag.dy)) {
      const moved = new Set(drag.ids);
      setDiagram(
        diagram.nodes.map((n) => (moved.has(n.id) ? { ...n, x: n.x + drag.dx, y: n.y + drag.dy } : n)),
        // Wires between two moved blocks keep their shape and move along.
        diagram.wires.map((w) => (w.v && moved.has(w.from) && moved.has(w.to) ? { ...w, v: shiftRoute(w.v, drag.dx, drag.dy) } : w)),
      );
    } else if (drag?.kind === "resize" && (drag.nr.w !== drag.r.w || drag.nr.h !== drag.r.h || drag.nr.x !== drag.r.x || drag.nr.y !== drag.r.y))
      setDiagram(
        diagram.nodes.map((n) => {
          if (n.id !== drag.id) return n;
          const { w: _w, h: _h, ...p } = n.p; // scopes' old size keys
          return { ...n, ...drag.nr, p: n.kind === "scope" ? p : n.p };
        }),
        diagram.wires,
      );
    else if (drag?.kind === "seg" && drag.moved) setWire(drag.wire, { v: drag.nv });
    else if (drag?.kind === "wire") {
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const port = under?.closest("[data-port]");
      const add = under?.closest("[data-add]");
      const body = under?.closest("[data-node]");
      const onWire = under?.closest("[data-wire]");
      const seg = under?.closest("[data-seg]");
      if (port) {
        const p = port.getAttribute("data-port")!;
        connect(drag.from, { node: port.getAttribute("data-of")!, port: p === "out" ? "out" : Number(p), out: Number(port.getAttribute("data-out")) || 0 }, drag.v);
      } else if (add) {
        if (drag.from.port === "out") addInput(add.getAttribute("data-add")!, drag.from, drag.v);
      } else if (body) {
        connectToBlock(drag.from, body.getAttribute("data-node")!, drag.v);
      } else if (onWire && seg && drag.from.port !== "out") {
        // From an input dropped on a wire: a branch of that wire's signal, as in Simulink.
        const src = diagram.wires.find((x) => x.id === onWire.getAttribute("data-wire"));
        const rt = src && routes.get(src.id);
        const n = byId.get(drag.from.node);
        if (src && rt && n) {
          const i = Number(seg.getAttribute("data-seg"));
          const c = onSegment(rt.pts, i, toWorld(e));
          connect({ node: src.from, port: "out", out: src.fromPort ?? 0 }, drag.from, branchRoute(rt.v, i, c, inPort(n, drag.from.port).y));
        }
      } else if (ghost) {
        // Dropped on empty canvas: pick a block to create and connect.
        const n = byId.get(drag.from.node);
        const p = drag.at ?? (n && (drag.from.port === "out" ? outPort(n, drag.from.out) : inPort(n, drag.from.port)));
        if (p && Math.hypot(ghost.x - p.x, ghost.y - p.y) > 15) openPicker(e, drag.from, drag.v);
      }
    }
    setDrag(null);
    setGhost(null);
  };

  // ── Render ──
  const s = sim.current;
  const warnings = compiled.plan?.warnings;
  const owners = useSignals((st) => st.owners[canvasId]);
  const globalOwners = useSignals((st) => st.owners[GLOBAL_VARS]);
  const clash = (n: SimNode) => {
    const o = (scopeOf(n) === "global" ? globalOwners : owners)?.[pubName(n)];
    return !!o && o !== block.id;
  };
  const selNode = sel.nodes.length === 1 ? byId.get(sel.nodes[0]) : undefined;
  const selWire = sel.wire ? diagram.wires.find((w) => w.id === sel.wire) : undefined;
  const zoomNode = zoomed ? byId.get(zoomed) : undefined;
  const editNode = editing ? byId.get(editing) : undefined;
  /** Name of each scope input: the label (or glyph) of the block wired to it. */
  const traceNames = (n: SimNode) =>
    (compiled.plan?.inputs.get(prefix + n.id) ?? Array.from({ length: inputCount(n) }, () => undefined)).map((key, i) => {
      // A named wire names its signal; signals through a Mux bundle are named after
      // the block that feeds the Mux.
      const named = key && flat.wires.find((w) => w.label && (w.fromPort ? `${w.from}:${w.fromPort}` : w.from) === key)?.label;
      if (named) return named;
      const src = flatById.get(key?.split(":")[0] ?? "");
      return src ? src.label || glyph(src) || KINDS[src.kind].label : `u${i + 1}`;
    });
  const nodes = diagram.nodes.map(posOf);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Wire routes. Wires from one output share a trunk (the leftmost turn of their
  // automatic routes) and get dots where they split, like Simulink's branch lines.
  const routes = new Map<string, { a: Pt; b: Pt; v: number[]; pts: Pt[]; auto: boolean }>();
  const bySource = new Map<string, SimWire[]>();
  for (const w of diagram.wires) {
    const a = nodeById.get(w.from);
    const b = nodeById.get(w.to);
    if (!a || !b || w.port >= inputCount(b) || (w.fromPort ?? 0) >= outputCount(a)) continue;
    const k = `${w.from}:${w.fromPort ?? 0}`;
    bySource.set(k, [...(bySource.get(k) ?? []), w]);
  }
  const md = drag?.kind === "move" ? drag : null;
  for (const group of bySource.values()) {
    const src = nodeById.get(group[0].from)!;
    const a = outPort(src, group[0].fromPort);
    const ends = group.map((w) => inPort(nodeById.get(w.to)!, w.port));
    const mids = group.flatMap((w, i) => (!validRoute(w.v) && isForward(a, ends[i]) ? [Math.round((a.x + ends[i].x) / 10) * 5] : []));
    const trunk = mids.length > 1 ? Math.max(Math.round((a.x + 10) / 5) * 5, Math.min(...mids)) : undefined;
    group.forEach((w, i) => {
      const b = ends[i];
      let v: number[];
      const auto = !validRoute(w.v);
      if (drag?.kind === "seg" && drag.wire === w.id && drag.moved) v = drag.nv;
      else if (!auto) v = md && md.ids.includes(w.from) && md.ids.includes(w.to) ? shiftRoute(w.v!, md.dx, md.dy) : w.v!;
      else v = autoRoute(a, b, rectOf(src), rectOf(nodeById.get(w.to)!), trunk);
      routes.set(w.id, { a, b, v, pts: routePoints(a, b, v), auto });
    });
  }
  const dots = [...bySource.values()].flatMap((g) => branchDots(g.flatMap((w) => (routes.has(w.id) ? [routes.get(w.id)!.pts] : []))));
  const outWired = new Set([...bySource.keys()]);

  return (
    <div className="sim-block">
      <div className="sim-bar">
        <button className={`icon-btn tiny ${running ? "on" : ""}`} onClick={play} disabled={!compiled.plan} title={running ? "Pause" : "Run"}>
          {running ? <Pause size={12} /> : <Play size={12} />}
        </button>
        <button className="icon-btn tiny" onClick={stepOnce} disabled={!compiled.plan} title="One step">
          <StepForward size={12} />
        </button>
        <button className="icon-btn tiny" onClick={reset} title="Reset to t = 0">
          <RotateCcw size={11} />
        </button>
        {path.length > 0 && (
          <span className="sim-crumbs mono">
            <button className="btn ghost small mono" onClick={() => setPath([])} title="Back to the top level">
              top
            </button>
            {path.map((id, i) => {
              const n = diagramAt(root, path.slice(0, i))?.nodes.find((x) => x.id === id);
              return (
                <span key={id} className="sim-crumb">
                  <ChevronRight size={11} className="muted" />
                  <button className="btn ghost small mono" disabled={i === path.length - 1} onClick={() => setPath(path.slice(0, i + 1))}>
                    {n?.label || "Subsystem"}
                  </button>
                </span>
              );
            })}
          </span>
        )}
        <span className="sim-time mono">
          t = {s.t.toFixed(Math.max(2, Math.min(4, -Math.floor(Math.log10(dt)))))} s{tEnd > 0 ? ` / ${tEnd}` : ""}
        </span>
        <span className="sim-sep" />
        <button className="btn ghost small mono sim-add" onClick={() => openPicker(null)} title="Add a block (or double-click the diagram)">
          <Plus size={11} /> Block
        </button>
        <label className="sim-field mono" title="Fixed step size (s)">
          dt
          <input type="number" min={0} step="any" defaultValue={dt} onBlur={(e) => Number(e.target.value) > 0 && save({ dt: Number(e.target.value) })} />
        </label>
        <label className="sim-field mono" title="Stop time (s); 0 runs until paused">
          stop
          <input type="number" min={0} step="any" defaultValue={tEnd} onBlur={(e) => save({ tEnd: Math.max(0, Number(e.target.value) || 0) })} />
        </label>
        <select className="sim-select mono" value={solver} onChange={(e) => save({ solver: e.target.value as Solver })} title="Fixed-step solver">
          <option value="rk4">RK4</option>
          <option value="euler">Euler</option>
        </select>
        <button className={`btn ghost small mono sim-pace ${realtime ? "on" : ""}`} onClick={() => save({ realtime: !realtime })} title="Real time, or as fast as possible">
          {realtime ? "1×" : "max"}
        </button>
        <button className="icon-btn tiny" onClick={fit} title="Fit diagram">
          <Maximize size={11} />
        </button>
      </div>

      <svg
        ref={svg}
        className={`sim-canvas ${drag?.kind === "pan" ? "panning" : ""}`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
        onDoubleClick={(e) => {
          // The diagram captures the pointer, so the event targets it: look up what's under the pointer.
          const t = document.elementFromPoint(e.clientX, e.clientY) ?? (e.target as Element);
          // Double-click a block: its settings (a scope's has "Open large").
          const node = t.closest("[data-node]")?.getAttribute("data-node");
          if (node && byId.get(node)?.kind === "subsystem") {
            setSel(NO_SEL);
            return setPath([...path, node]);
          }
          if (node) {
            selectNodes([node]);
            return setEditing(node);
          }
          const wire = t.closest("[data-wire]")?.getAttribute("data-wire");
          if (wire) {
            setSel({ nodes: [], wire });
            // Name the signal: focus the name field in the bar below.
            setTimeout(() => (svg.current?.parentElement?.querySelector(".sim-inspector input") as HTMLInputElement | null)?.focus(), 0);
            return;
          }
          // Double-click on empty diagram: block picker, like Simulink's quick insert.
          if (t.closest("[data-node], [data-port], [data-wire], [data-resize], [data-play]")) return;
          openPicker(e);
        }}
        onKeyDown={(e) => {
          const mod = e.ctrlKey || e.metaKey;
          const k = e.key.toLowerCase();
          if (e.key === " ") {
            e.preventDefault();
            space.current = true;
          } else if ((e.key === "Delete" || e.key === "Backspace") && (sel.nodes.length || sel.wire)) {
            e.preventDefault();
            removeSel();
          } else if (e.key === "Escape") setSel(NO_SEL);
          else if (mod && (k === "z" || k === "y")) {
            // The whole canvas keeps the history; diagram edits are steps in it.
            e.preventDefault();
            e.stopPropagation();
            const c = useCanvas.getState();
            if (k === "z" && !e.shiftKey) c.undo(block.parentId);
            else c.redo(block.parentId);
          } else if (mod && k === "g") {
            e.preventDefault();
            groupSel();
          } else if (mod && k === "d") {
            e.preventDefault();
            duplicateSel();
          } else if (mod && k === "a") {
            e.preventDefault();
            selectNodes(diagram.nodes.map((n) => n.id));
          } else if (mod && k === "c") copySel();
          else if (mod && k === "x") {
            copySel();
            removeSel();
          } else if (mod && k === "v") {
            e.preventDefault();
            paste();
          }
        }}
        onKeyUp={(e) => e.key === " " && (space.current = false)}
        onBlur={() => (space.current = false)}
      >
        <defs>
          <marker id={`arr-${block.id}`} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" className="sim-arrow" />
          </marker>
          <pattern id={`dots-${block.id}`} width={20 * view.k} height={20 * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
            <circle cx={1} cy={1} r={1} className="sim-dot" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#dots-${block.id})`} />
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {diagram.wires.map((w) => {
            const rt = routes.get(w.id);
            if (!rt) return null;
            const path = pathOf(rt.pts);
            const k = rt.v.length;
            const lp = w.label ? labelAt(rt.pts) : null;
            return (
              <g key={w.id} data-wire={w.id} className={`sim-wire ${sel.wire === w.id ? "sel" : ""} ${drag?.kind === "seg" && drag.wire === w.id ? "dragging" : ""}`}>
                <path d={path} className="line" markerEnd={`url(#arr-${block.id})`} />
                {rt.pts.slice(0, -1).map((p, j) => {
                  const q = rt.pts[j + 1];
                  if (Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01) return null;
                  return <line key={j} data-seg={j} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={`hit ${segAxis(j, k)}`} />;
                })}
                {lp && (
                  <text x={lp.x} y={lp.y - 5} className="sim-wire-lbl">
                    {w.label}
                  </text>
                )}
              </g>
            );
          })}
          {dots.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={3} className="sim-branch" />
          ))}
          {drag?.kind === "wire" && ghost && (() => {
            const n = nodeById.get(drag.from.node);
            if (!n) return null;
            const p = drag.at ?? (drag.from.port === "out" ? outPort(n, drag.from.out) : inPort(n, drag.from.port));
            return <path d={drag.from.port === "out" ? ghostPath(p, ghost) : ghostPath(ghost, p)} className="sim-ghost" />;
          })()}
          {nodes.map((n) => (
            <SimNodeView
              key={n.id}
              n={n}
              sim={s}
              tEnd={tEnd}
              selected={sel.nodes.includes(n.id)}
              resizable={sel.nodes.length === 1 && sel.nodes[0] === n.id && (!drag || drag.kind === "resize")}
              running={running}
              canAdd={!!growInputs(n) && ((sel.nodes.length === 1 && sel.nodes[0] === n.id) || (drag?.kind === "wire" && drag.from.port === "out" && drag.from.node !== n.id))}
              sid={prefix + n.id}
              num={portNo.get(n.id)}
              error={compiled.errorNodes.includes(prefix + n.id) || (n.kind === "subsystem" && compiled.errorNodes.some((e) => e.startsWith(prefix + n.id + SUB_SEP)))}
              warning={
                warnings?.get(prefix + n.id) ??
                ((n.kind === "output" || n.kind === "goto") && scopeOf(n) !== "local" && clash(n)
                  ? scopeOf(n) === "global"
                    ? "Another block already publishes this global variable"
                    : "Name already used on this canvas"
                  : undefined)
              }
              connected={new Set(diagram.wires.filter((w) => w.to === n.id).map((w) => w.port))}
              outConnected={new Set(Array.from({ length: outputCount(n) }, (_, k) => k).filter((k) => outWired.has(`${n.id}:${k}`)))}
            />
          ))}
          {drag?.kind === "box" && (
            <rect
              className="sim-marquee"
              x={Math.min(drag.x0, drag.x1)}
              y={Math.min(drag.y0, drag.y1)}
              width={Math.abs(drag.x1 - drag.x0)}
              height={Math.abs(drag.y1 - drag.y0)}
              style={{ strokeWidth: 1 / view.k }}
            />
          )}
        </g>
        {!diagram.nodes.length && (
          <text x="50%" y="50%" textAnchor="middle" className="sim-empty">
            Double-click to add a block, then drag from an output to an input to wire them
          </text>
        )}
      </svg>
      {picker && (
        <BlockPicker
          x={picker.cx}
          y={picker.cy}
          filter={
            picker.wire
              ? (it) => (picker.wire!.port === "out" ? inputCount({ id: "", kind: it.kind, x: 0, y: 0, p: { ...KINDS[it.kind].defaults, ...it.p } }) > 0 : KINDS[it.kind].hasOutput)
              : undefined
          }
          onPick={(it) => {
            addNode(it, picker.at, picker.wire, picker.route);
            setPicker(null);
            svg.current?.focus();
          }}
          onClose={() => {
            setPicker(null);
            svg.current?.focus();
          }}
        />
      )}

      <div className="sim-inspector">
        {compiled.error ? (
          <span className="sim-err">{compiled.error}</span>
        ) : selNode ? (
          <>
            <span className="sim-kind">{KINDS[selNode.kind].label}</span>
            {warnings?.get(prefix + selNode.id) ? <span className="sim-warn">{warnings.get(prefix + selNode.id)}</span> : <span className="muted sim-hint">{KINDS[selNode.kind].hint}</span>}
            <span className="sim-sep grow" />
            {selNode.kind === "scope" && (
              <button className="btn ghost small mono" onClick={() => setZoomed(selNode.id)} title="Open the scope large">
                <Maximize size={11} /> Open large
              </button>
            )}
            <button className="btn ghost small mono" onClick={() => setEditing(selNode.id)} title="Block settings (or double-click the block)">
              <Settings2 size={11} /> Settings
            </button>
            <button className="icon-btn tiny" onClick={removeSel} title="Delete block (Del)">
              <Trash2 size={11} />
            </button>
          </>
        ) : sel.nodes.length > 1 ? (
          <>
            <span className="sim-kind">{sel.nodes.length} blocks</span>
            <span className="muted">Drag one to move them all. Ctrl+C / Ctrl+V copies, Ctrl+D duplicates, Ctrl+G groups, Del removes.</span>
            <span className="sim-sep grow" />
            <button className="btn ghost small mono" onClick={groupSel} title="Group into a subsystem (Ctrl+G)">
              <Group size={11} /> Subsystem
            </button>
            <button className="icon-btn tiny" onClick={removeSel} title="Delete blocks (Del)">
              <Trash2 size={11} />
            </button>
          </>
        ) : selWire ? (
          <>
            <span className="sim-kind">Signal</span>
            <label className="sim-field mono" title="Signal name, shown on the wire and in scope legends">
              name
              <input key={selWire.id} type="text" className="wide" defaultValue={selWire.label ?? ""} onChange={(e) => setWire(selWire.id, { label: e.target.value.trim() || undefined })} />
            </label>
            <span className="muted sim-hint">Drag a segment to move it; Ctrl + drag (or drop an input on it) to branch.</span>
            <span className="sim-sep grow" />
            {selWire.v && (
              <button className="btn ghost small mono" onClick={() => setWire(selWire.id, { v: undefined })} title="Forget the dragged route and route automatically again">
                Auto route
              </button>
            )}
            <button className="icon-btn tiny" onClick={removeSel} title="Delete wire (Del)">
              <Trash2 size={11} />
            </button>
          </>
        ) : (
          <span className="muted">
            Double-click to add a block. Drag from an output (right edge) to an input (left edge) to wire; drop a wire on empty space to add a
            connected block, or on a block to use its next free input. Drag a wire's segment to reroute it; Ctrl + drag a wire to branch it.
            Select a block and drag its corners to resize (Shift keeps the shape). Drag on empty space to select several. Pan with the right or
            middle mouse button, or Space + drag. Double-click a block for its settings, a wire to name it.
          </span>
        )}
      </div>
      {editNode &&
        (() => {
          const r = svg.current!.getBoundingClientRect();
          const sz = size(editNode);
          return (
            <SimPopover
              key={editNode.id}
              anchor={{
                left: r.left + view.x + editNode.x * view.k,
                right: r.left + view.x + (editNode.x + sz.w) * view.k,
                top: r.top + view.y + editNode.y * view.k,
              }}
              title={KINDS[editNode.kind].label}
              hint={KINDS[editNode.kind].hint}
              onClose={() => {
                setEditing(null);
                svg.current?.focus();
              }}
            >
              {editNode.kind === "scope" && (
                <button
                  className="btn small wide sim-open-large"
                  onClick={() => {
                    setEditing(null);
                    setZoomed(editNode.id);
                  }}
                >
                  <Maximize size={12} /> Open large
                </button>
              )}
              <Inspector
                n={editNode}
                tags={[...new Set(diagram.nodes.filter((x) => x.kind === "goto").map((x) => String(x.p.tag)))]}
                traces={editNode.kind === "scope" ? traceNames(editNode) : []}
                warning={warnings?.get(prefix + editNode.id)}
                onChange={(p) => setParams(editNode.id, p)}
                onToggleExt={(key) => toggleExt(editNode.id, key)}
                onLabel={(label) => setLabel(editNode.id, label)}
                onDelete={() => {
                  setEditing(null);
                  removeSel();
                }}
              />
            </SimPopover>
          );
        })()}
      {zoomNode && (
        <ScopeLightbox
          title={zoomNode.label || "Scope"}
          names={traceNames(zoomNode)}
          trace={s.traces.get(prefix + zoomNode.id)}
          colors={traceColors(zoomNode, Math.max(s.traces.get(prefix + zoomNode.id)?.v.length ?? 0, traceNames(zoomNode).length))}
          onColor={(i, c) => setParams(zoomNode.id, { colors: setColor(zoomNode, traceNames(zoomNode).length, i, c) })}
          tEnd={tEnd}
          t={s.t}
          running={running}
          canRun={!!compiled.plan}
          onPlay={play}
          onStep={stepOnce}
          onReset={reset}
          onClose={() => {
            setZoomed(null);
            svg.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** A fraction drawn in a block: numerator, bar, denominator. */
function Frac({ x, y, w, h, num, den, fs }: { x: number; y: number; w: number; h: number; num: string; den: string; fs: number }) {
  const cy = y + h / 2;
  const half = Math.max(num.length, den.length) * fs * 0.33 + 4;
  return (
    <>
      <text x={x + w / 2} y={cy - fs * 0.72} className="glyph small" style={{ fontSize: fs }}>
        {num}
      </text>
      <line x1={x + w / 2 - Math.min(half, w / 2 - 5)} x2={x + w / 2 + Math.min(half, w / 2 - 5)} y1={cy} y2={cy} className="frac" />
      <text x={x + w / 2} y={cy + fs * 0.78} className="glyph small" style={{ fontSize: fs }}>
        {den}
      </text>
    </>
  );
}

/** The block's outline, shaped per kind as in Simulink: a triangle Gain, a round Sum, flag-shaped Goto and From. */
function Outline({ n, w, h }: { n: SimNode; w: number; h: number }) {
  const { x, y } = n;
  const c = Math.min(10, h / 2, w / 3);
  switch (n.kind) {
    case "gain":
      return <polygon points={`${x},${y} ${x + w},${y + h / 2} ${x},${y + h}`} className="body" />;
    case "sum":
      if (roundSum(n)) return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} className="body" />;
      break;
    case "goto":
      return <polygon points={`${x},${y} ${x + w - c},${y} ${x + w},${y + h / 2} ${x + w - c},${y + h} ${x},${y + h}`} className="body" />;
    case "from":
      return <polygon points={`${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h} ${x + c},${y + h / 2}`} className="body" />;
    case "mux":
    case "demux":
      return <rect x={x} y={y} width={w} height={h} rx={1.5} className="body bar" />;
  }
  const pill = ["input", "output", "inport", "outport"].includes(n.kind);
  return <rect x={x} y={y} width={w} height={h} rx={pill ? Math.min(h / 2, 12) : 3} className="body" />;
}

function SimNodeView({
  n,
  sim,
  tEnd,
  selected,
  resizable,
  running,
  canAdd,
  error,
  warning,
  connected,
  outConnected,
  sid,
  num,
}: {
  n: SimNode;
  /** Id of the node in the flattened diagram the simulator runs. */
  sid: string;
  /** In / Out port blocks: their port number. */
  num?: number;
  sim: Simulator;
  tEnd: number;
  selected: boolean;
  /** Show the corner handles. */
  resizable: boolean;
  running: boolean;
  canAdd: boolean;
  error: boolean;
  warning?: string;
  connected: Set<number>;
  /** Output ports with a wire. */
  outConnected: Set<number>;
}) {
  const { w, h } = size(n);
  const ins = inputCount(n);
  const meta = KINDS[n.kind];
  const value = n.kind === "subsystem" ? undefined : meta.hasOutput ? sim.y.get(sid) : n.kind === "output" || n.kind === "goto" ? sim.sinks.get(sid)?.[0] : undefined;
  const showValue = value !== undefined && n.kind !== "const" && n.kind !== "mux" && n.kind !== "demux";
  // Blocks with parameter ports get a column of port names on the left.
  const ext = extParams(n);
  const ox = portPad(n);
  const cx = n.x + ox + (w - ox) / 2;
  const icon = iconOf(n);
  const base = baseInputs(n);
  // Text grows and shrinks with the block.
  const nat = naturalSize(n);
  const sc = Math.min(2.5, Math.max(0.6, Math.min(w / nat.w, h / nat.h)));
  const fs = 12 * sc;
  const portNames = ext.length
    ? Array.from({ length: ins }, (_, i) =>
        i >= base
          ? (PORTABLE[n.kind]?.find((a) => a.key === ext[i - base])?.label ?? "")
          : n.kind === "switch"
            ? ["1", "c", "0"][i]
            : base > 1
              ? `u${i + 1}`
              : "u",
      )
    : null;
  let content: React.ReactNode;
  if (n.kind === "scope") content = <ScopePlot n={n} sid={sid} sim={sim} w={w} h={h} tEnd={tEnd} />;
  else if (n.kind === "tf") content = <Frac x={n.x} y={n.y} w={w} h={h} num={tfText(n.p.num)} den={tfText(n.p.den)} fs={10.5 * sc} />;
  else if (n.kind === "integrator") content = <Frac x={n.x} y={n.y} w={w} h={h} num="1" den="s" fs={11 * sc} />;
  else if (n.kind === "derivative") content = <Frac x={n.x} y={n.y} w={w} h={h} num="du" den="dt" fs={10.5 * sc} />;
  else if (n.kind === "lag") content = <Frac x={n.x + ox} y={n.y} w={w - ox} h={h} num={fmt(Number(n.p.K ?? 1))} den={`${fmt(Number(n.p.tau ?? 1))}s+1`} fs={10.5 * sc} />;
  else if (n.kind === "sum" && roundSum(n))
    content = String(n.p.signs ?? "")
      .replace(/[^+-]/g, "")
      .split("")
      .map((c, i) => {
        const p = inPort(n, i);
        return (
          <text key={i} x={p.x + 4 + 3 * sc} y={p.y} className="sign" style={{ fontSize: 10 * sc }}>
            {c === "-" ? "−" : "+"}
          </text>
        );
      });
  else if (n.kind === "sum")
    content = (
      <>
        <text x={cx} y={n.y + h / 2} className="glyph big" style={{ fontSize: 17 * sc }}>
          Σ
        </text>
        {!portNames &&
          String(n.p.signs ?? "")
            .replace(/[^+-]/g, "")
            .split("")
            .map((c, i) => (
              <text key={i} x={n.x + 9} y={inPort(n, i).y} className="sign">
                {c === "-" ? "−" : "+"}
              </text>
            ))}
      </>
    );
  else if (n.kind === "gain")
    content = (
      <text x={n.x + ox + (w - ox) * 0.36} y={n.y + h / 2} className="glyph" style={{ fontSize: fs }}>
        {clip(glyph(n), Math.max(2, Math.floor((w - ox) / (fs * 0.75))))}
      </text>
    );
  else if (n.kind === "clock") {
    const r = Math.min(w, h) * 0.32;
    const [kx, ky] = [n.x + w / 2, n.y + h / 2];
    content = (
      <g className="clock">
        <circle cx={kx} cy={ky} r={r} />
        <path d={`M${kx},${ky - r * 0.7} L${kx},${ky} L${kx + r * 0.55},${ky}`} />
      </g>
    );
  } else if (icon) {
    const px = Math.max(4, Math.min(10, (w - ox) * 0.13));
    const py = Math.max(4, Math.min(8, h * 0.2));
    content = (
      <polyline
        className="icon"
        points={icon
          .split(" ")
          .map((pt) => {
            const [a, b] = pt.split(",").map(Number);
            return `${(n.x + ox + px + a * (w - ox - 2 * px)).toFixed(1)},${(n.y + h - py - b * (h - 2 * py)).toFixed(1)}`;
          })
          .join(" ")}
      />
    );
  } else if (n.kind !== "mux" && n.kind !== "demux") {
    const text = n.kind === "inport" ? `In ${num ?? "?"}` : n.kind === "outport" ? `Out ${num ?? "?"}` : glyph(n);
    const big = n.kind === "product" || n.kind === "relop";
    const size1 = big ? 17 * sc : fs;
    const room = Math.max(2, Math.floor((w - ox - (n.kind === "from" || n.kind === "goto" ? 12 : 4)) / (size1 * 0.62)));
    content = (
      <text x={n.kind === "from" ? cx + 4 : n.kind === "goto" ? cx - 4 : cx} y={n.y + h / 2} className={`glyph ${big ? "big" : ""}`} style={{ fontSize: size1 }}>
        {clip(text, room)}
      </text>
    );
  }
  return (
    <g className={`sim-node k-${n.kind} ${selected ? "sel" : ""} ${error ? "err" : ""} ${warning ? "warn" : ""}`}>
      <g data-node={n.id}>
        <title>{warning ? `${meta.label}: ${warning}` : `${meta.label}: ${meta.hint}`}</title>
        <Outline n={n} w={w} h={h} />
        {content}
        {portNames?.map((c, i) => (
          <text key={i} x={n.x + 6} y={inPort(n, i).y} className={`sign port-name ${i >= base ? "param" : ""}`}>
            {c}
          </text>
        ))}
        {n.kind === "switch" &&
          !portNames &&
          ["1", "c", "0"].map((c, i) => (
            <text key={i} x={n.x + 9} y={inPort(n, i).y} className="sign">
              {c}
            </text>
          ))}
        {(n.kind === "output" || n.kind === "goto") && scopeOf(n) !== "scoped" && (
          <g className={`scope-badge ${scopeOf(n)}`}>
            <circle cx={n.x + w - (n.kind === "goto" ? 10 : 3)} cy={n.y + 3} r={6.5} />
            <text x={n.x + w - (n.kind === "goto" ? 10 : 3)} y={n.y + 3.5}>
              {scopeOf(n) === "global" ? "G" : "L"}
            </text>
          </g>
        )}
        {showValue && (
          <text x={n.x + w / 2} y={n.y + h + 11} className="val">
            {fmt(value)}
          </text>
        )}
        {n.label && (
          <text x={n.x + w / 2} y={n.y + h + (showValue ? 23 : 12)} className="lbl">
            {n.label}
          </text>
        )}
      </g>
      {n.kind === "scope" && (
        <g data-play={n.id} className={`sim-scope-play ${running ? "on" : ""}`}>
          <title>{running ? "Pause the simulation" : "Run the simulation"}</title>
          <circle cx={n.x + w - 12} cy={n.y + 9} r={7} />
          {running ? (
            <path d={`M${n.x + w - 14.5},${n.y + 6} v6 M${n.x + w - 9.5},${n.y + 6} v6`} className="glyph-line" />
          ) : (
            <path d={`M${n.x + w - 14},${n.y + 5.5} L${n.x + w - 8.5},${n.y + 9} L${n.x + w - 14},${n.y + 12.5} z`} className="glyph-fill" />
          )}
        </g>
      )}
      {Array.from({ length: ins }, (_, i) => {
        const p = inPort(n, i);
        return (
          <g key={i} data-port={i} data-of={n.id} className={`sim-port in ${connected.has(i) ? "" : "open"}`}>
            <circle cx={p.x} cy={p.y} r={8} className="hit" />
            <path d={`M${p.x - 6},${p.y - 4} L${p.x - 1},${p.y} L${p.x - 6},${p.y + 4}`} className="chev" />
          </g>
        );
      })}
      {canAdd && (
        <g data-add={n.id} className="sim-add-input">
          <title>Add an input (or drop a wire here)</title>
          <circle cx={n.x} cy={n.y + h + 10} r={8} className="hit" />
          <circle cx={n.x} cy={n.y + h + 10} r={5.5} className="dot" />
          <path d={`M${n.x - 3},${n.y + h + 10} h6 M${n.x},${n.y + h + 7} v6`} />
        </g>
      )}
      {Array.from({ length: n.kind === "outport" ? 0 : outputCount(n) }, (_, k) => {
        const o = outPort(n, k);
        return (
          <g key={`o${k}`} data-port="out" data-out={k} data-of={n.id} className={`sim-port out ${outConnected.has(k) ? "wired" : ""}`}>
            <circle cx={o.x} cy={o.y} r={8} className="hit" />
            <path d={`M${o.x + 1},${o.y - 4} L${o.x + 6},${o.y} L${o.x + 1},${o.y + 4}`} className="chev" />
          </g>
        );
      })}
      {resizable &&
        CORNERS.map((c) => {
          const hx = c.endsWith("w") ? n.x : n.x + w;
          const hy = c.startsWith("n") ? n.y : n.y + h;
          return (
            <g key={c} data-resize={n.id} data-corner={c} className={`sim-resize ${c}`}>
              <rect x={hx - 6} y={hy - 6} width={12} height={12} className="hit" />
              <rect x={hx - 3} y={hy - 3} width={6} height={6} className="knob" />
            </g>
          );
        })}
    </g>
  );
}

/** Canvas variable a sink publishes: the name of a Variable out, the tag of a Goto. */
const pubName = (n: SimNode) => String(n.kind === "goto" ? n.p.tag : n.p.name);

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Colour of each scope trace: the user's choice (p.colors, comma-separated) or the palette. */
export function traceColors(n: SimNode, count: number): string[] {
  const set = String(n.p.colors ?? "").split(",");
  return Array.from({ length: count }, (_, i) => (/^#[0-9a-f]{3,8}$/i.test(set[i] ?? "") ? set[i] : TRACE_COLORS[i % TRACE_COLORS.length]));
}
/** p.colors with trace i set to `c`. */
function setColor(n: SimNode, count: number, i: number, c: string): string {
  const set = String(n.p.colors ?? "").split(",");
  const out = Array.from({ length: Math.max(count, set.length) }, (_, j) => (j === i ? c : set[j] ?? ""));
  return out.join(",").replace(/,+$/, "");
}
/** A hex value for a colour input; theme colours (CSS variables) are resolved first. */
function hexOf(c: string): string {
  if (c.startsWith("#")) return c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c.slice(0, 7);
  const v = getComputedStyle(document.documentElement).getPropertyValue(c.slice(4, -1)).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : "#d4a72c";
}

/** Scope: the recorded traces, autoscaled, with the y range in the corners. The time axis spans the stop time. */
function ScopePlot({ n, sid, sim, w, h, tEnd }: { n: SimNode; sid: string; sim: Simulator; w: number; h: number; tEnd: number }) {
  const tr = sim.traces.get(sid);
  const colors = traceColors(n, tr?.v.length ?? 0);
  const pad = { l: 8, r: 8, t: 18, b: 14 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  if (!tr || tr.t.length < 1)
    return (
      <text x={n.x + w / 2} y={n.y + h / 2} className="glyph faint">
        scope
      </text>
    );
  let lo = Infinity;
  let hi = -Infinity;
  for (const a of tr.v) for (const v of a) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  if (!Number.isFinite(lo)) (lo = -1), (hi = 1);
  if (hi - lo < 1e-9) (lo -= 1), (hi += 1);
  const tMax = Math.max(tr.t[tr.t.length - 1], tEnd, 1e-9);
  const X = (t: number) => n.x + pad.l + (t / tMax) * pw;
  const Y = (v: number) => n.y + pad.t + ph - ((v - lo) / (hi - lo)) * ph;
  return (
    <>
      <rect x={n.x + pad.l} y={n.y + pad.t} width={pw} height={ph} className="scope-bg" />
      {lo < 0 && hi > 0 && <line x1={n.x + pad.l} x2={n.x + pad.l + pw} y1={Y(0)} y2={Y(0)} className="scope-zero" />}
      {tr.v.map((a, i) => (
        <polyline
          key={i}
          className="scope-line"
          style={{ stroke: colors[i] }}
          points={a.map((v, j) => (Number.isFinite(v) ? `${X(tr.t[j]).toFixed(1)},${Y(v).toFixed(1)}` : "")).join(" ")}
        />
      ))}
      <text x={n.x + pad.l} y={n.y + 10} className="scope-lbl">
        {fmt(hi)}
      </text>
      <text x={n.x + pad.l} y={n.y + h - 4} className="scope-lbl">
        {fmt(lo)}
      </text>
      <text x={n.x + w - pad.r} y={n.y + h - 4} className="scope-lbl end">
        {fmt(tMax)} s
      </text>
    </>
  );
}

/** Parameters of the selected block. Edits apply live, also while running. */
function Inspector({
  n,
  tags,
  traces,
  warning,
  onChange,
  onToggleExt,
  onLabel,
  onDelete,
}: {
  n: SimNode;
  /** Goto tags in this diagram, offered to From blocks. */
  tags: string[];
  /** Scopes: the name of each trace, for the colour pickers. */
  traces: string[];
  warning?: string;
  onChange: (p: Record<string, string | number>) => void;
  /** Switch a parameter between a value and an input port. */
  onToggleExt: (key: string) => void;
  onLabel: (label: string) => void;
  onDelete: () => void;
}) {
  const listId = `tags-${n.id}`;
  const ext = extParams(n);
  const field = (key: string, label: string, type: "number" | "text" | "name", title?: string, list?: string) => {
    const portable = PORTABLE[n.kind]?.some((a) => a.key === key);
    const isPort = ext.includes(key);
    return (
      <div className={`sim-field-row ${isPort ? "is-port" : ""}`} key={key}>
        <label className="sim-field mono" title={title}>
          {label}
          {isPort ? (
            <span className="sim-port-note">from input port</span>
          ) : (
            <input
              type={type === "number" ? "number" : "text"}
              step="any"
              className={type === "number" ? "" : "wide"}
              list={list}
              defaultValue={String(n.p[key] ?? "")}
        onChange={(e) => {
          const v = e.target.value;
          if (type === "number") {
            if (v.trim() !== "" && Number.isFinite(Number(v))) onChange({ [key]: Number(v) });
          } else if (type === "name") {
            if (IDENT.test(v)) onChange({ [key]: v });
          } else onChange({ [key]: v });
        }}
            />
          )}
        </label>
        {portable && (
          <button
            className={`sim-port-toggle mono ${isPort ? "on" : ""}`}
            onClick={() => onToggleExt(key)}
            title={isPort ? "Use a fixed value again" : "Feed this parameter from an extra input port, so a signal can change it while running"}
          >
            {isPort ? "port ✓" : "+ port"}
          </button>
        )}
      </div>
    );
  };
  const select = (key: string, label: string, options: (readonly [string, string])[], title?: string, value?: string) => (
    <label className="sim-field mono" title={title}>
      {label}
      <select className="sim-select mono" value={value ?? String(n.p[key] ?? "")} onChange={(e) => onChange({ [key]: e.target.value })}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      {n.kind === "const" && field("value", "value", "number")}
      {n.kind === "input" && (
        <>
          {field("name", "var", "name", "Canvas variable to read")}
          {field("fallback", "default", "number", "Used while the variable doesn't exist")}
        </>
      )}
      {n.kind === "output" && field("name", "var", "name", "Canvas variable to publish")}
      {n.kind === "gain" && field("k", "k", "number")}
      {n.kind === "sum" && field("signs", "signs", "text", "One + or − per input, e.g. +-+")}
      {n.kind === "product" && field("ops", "ops", "text", "One * or / per input, e.g. */")}
      {n.kind === "fcn" && (
        <>
          {field("expr", "f =", "text", "math.js: u or u1…u8, t, canvas variables")}
          {field("n", "inputs", "number")}
        </>
      )}
      {n.kind === "integrator" && field("x0", "x₀", "number", "Initial condition")}
      {n.kind === "scope" && field("n", "inputs", "number", "1 to 8 inputs; a Mux on an input adds one trace per signal")}
      {n.kind === "mux" && field("n", "inputs", "number", "2 to 8 signals in the bundle")}
      {n.kind === "demux" && field("n", "outputs", "number", "2 to 8: one per signal of the bundle")}
      {n.kind === "goto" && field("tag", "tag", "name", "From blocks with this tag receive the signal")}
      {n.kind === "math" &&
        select(
          "op",
          "f",
          Object.entries(MATH_OPS).map(([k, o]) => [k, `${o.glyph}  ${o.label}`]),
        )}
      {n.kind === "minmax" && (
        <>
          {select("op", "", [
            ["min", "min"],
            ["max", "max"],
          ])}
          {field("n", "inputs", "number", "2 to 8")}
        </>
      )}
      {n.kind === "saturation" && (
        <>
          {field("lo", "lower", "number")}
          {field("hi", "upper", "number")}
        </>
      )}
      {n.kind === "step" && (
        <>
          {field("t0", "at t =", "number", "Step time (s)")}
          {field("from", "from", "number", "Initial value")}
          {field("to", "to", "number", "Final value")}
        </>
      )}
      {n.kind === "sine" && (
        <>
          {field("amp", "A", "number", "Amplitude")}
          {field("f", "f", "number", "Frequency (Hz)")}
          {field("phase", "φ", "number", "Phase (rad)")}
          {field("bias", "bias", "number")}
        </>
      )}
      {n.kind === "delay" && (
        <>
          {field("T", "T", "number", "Delay (s); 0 delays by one step")}
          {field("y0", "y₀", "number", "Output before the first T seconds")}
        </>
      )}
      {n.kind === "lag" && (
        <>
          {field("K", "K", "number", "Gain")}
          {field("tau", "τ", "number", "Time constant (s)")}
          {field("y0", "y₀", "number", "Initial output")}
        </>
      )}
      {n.kind === "pid" && (
        <>
          {field("kp", "Kp", "number")}
          {field("ki", "Ki", "number")}
          {field("kd", "Kd", "number")}
          {field("N", "N", "number", "Derivative filter coefficient")}
        </>
      )}
      {n.kind === "relop" &&
        select(
          "op",
          "u1",
          REL_OPS.map((o) => [o, o]),
          "Compares the top input with the bottom one",
        )}
      {n.kind === "switch" && field("th", "threshold", "number", "Top input passes while the control input ≥ threshold")}
      {n.kind === "ramp" && (
        <>
          {field("slope", "slope", "number", "Rise per second (negative falls)")}
          {field("t0", "from t =", "number", "Start time (s)")}
          {field("y0", "y₀", "number", "Value before the start time")}
        </>
      )}
      {n.kind === "pulse" && (
        <>
          {field("amp", "A", "number", "Amplitude")}
          {field("period", "period", "number", "Period (s)")}
          {field("width", "width %", "number", "Pulse width, % of the period")}
          {field("delay", "delay", "number", "Starts after (s)")}
        </>
      )}
      {n.kind === "ratelimit" && (
        <>
          {field("rise", "rise", "number", "Largest rise per second")}
          {field("fall", "fall", "number", "Largest fall per second")}
        </>
      )}
      {n.kind === "deadzone" && (
        <>
          {field("lo", "start", "number")}
          {field("hi", "end", "number")}
        </>
      )}
      {n.kind === "relay" && (
        <>
          {field("on", "on at u ≥", "number", "Switches on at or above this input")}
          {field("off", "off at u ≤", "number", "Switches off at or below this input")}
          {field("yOn", "on =", "number", "Output while on")}
          {field("yOff", "off =", "number", "Output while off")}
        </>
      )}
      {n.kind === "lookup" && (
        <>
          {field("xs", "u", "text", "Breakpoints, increasing, e.g. 0 10 50 100")}
          {field("ys", "y", "text", "Output at each breakpoint")}
        </>
      )}
      {n.kind === "friction" && (
        <>
          {field("Fc", "Fc", "number", "Coulomb friction force, opposing the motion")}
          {field("b", "b", "number", "Viscous friction coefficient: force per unit of velocity")}
          {field("Fs", "Fs", "number", "Breakaway (static) force; at or below Fc there is no breakaway peak")}
          {field("vs", "v Stribeck", "number", "Velocity over which the breakaway force falls to Fc")}
          {field("eps", "smoothing", "number", "Velocity band around 0 where sign(u) is linear, so the solver doesn't chatter")}
        </>
      )}
      {n.kind === "scope" && traces.length > 0 && (
        <div className="sim-colors">
          <span className="sim-colors-lbl mono">colours</span>
          {traces.map((name, i) => (
            <label key={i} className="sim-color mono" title={`Colour of ${name}`}>
              <input type="color" value={hexOf(traceColors(n, traces.length)[i])} onChange={(e) => onChange({ colors: setColor(n, traces.length, i, e.target.value) })} />
              <span>{name}</span>
            </label>
          ))}
          {String(n.p.colors ?? "").replace(/,/g, "") && (
            <button className="btn ghost small mono" onClick={() => onChange({ colors: "" })} title="Back to the default colours">
              reset
            </button>
          )}
        </div>
      )}
      {n.kind === "tf" && (
        <>
          {field("num", "num", "text", "Numerator coefficients, highest power of s first, e.g. 1 or 2 1")}
          {field("den", "den", "text", "Denominator coefficients, highest power of s first, e.g. 1 0.8 1 for s² + 0.8s + 1")}
        </>
      )}
      {(n.kind === "output" || n.kind === "goto") &&
        select(
          "scope",
          "scope",
          SCOPES.map((sc) => [sc.id, sc.label]),
          SCOPES.map((sc) => `${sc.label}: ${sc.hint}`).join("\n"),
          scopeOf(n),
        )}
      {n.kind === "from" && (
        <>
          {field("tag", "tag", "name", "Tag of the Goto block to read", listId)}
          <datalist id={listId}>
            {tags.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </>
      )}
      <label className="sim-field mono" title="Shown under the block">
        label
        <input type="text" className="wide" defaultValue={n.label ?? ""} onChange={(e) => onLabel(e.target.value)} />
      </label>
      {warning && <span className="sim-warn">{warning}</span>}
      <div className="sim-pop-foot">
        <button className="btn ghost small mono" onClick={onDelete} title="Delete block (Del)">
          <Trash2 size={11} /> Delete
        </button>
      </div>
    </>
  );
}
