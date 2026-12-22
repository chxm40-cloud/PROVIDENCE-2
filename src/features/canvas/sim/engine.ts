/**
 * A very small Simulink-style block diagram solver.
 *
 * Every block has at most one output and a fixed number of inputs. Integrators and
 * first-order lags hold continuous state (PID too) and, like Delay blocks, break
 * feedback loops; any other loop is an algebraic loop and is reported instead of
 * solved. Each major step evaluates the blocks in topological order and advances the
 * states with fixed-step Euler or RK4.
 *
 * Pure TypeScript with no React, so it can be tested on its own.
 */
import { compileNumeric } from "@/lib/math";

export type SimKind =
  | "const"
  | "input"
  | "clock"
  | "gain"
  | "sum"
  | "product"
  | "fcn"
  | "integrator"
  | "derivative"
  | "scope"
  | "output"
  | "goto"
  | "from"
  | "math"
  | "minmax"
  | "saturation"
  | "step"
  | "sine"
  | "delay"
  | "lag"
  | "pid"
  | "relop"
  | "switch"
  | "ramp"
  | "pulse"
  | "ratelimit"
  | "deadzone"
  | "relay"
  | "lookup"
  | "tf"
  | "friction"
  | "mux"
  | "demux"
  | "subsystem"
  | "inport"
  | "outport";

/**
 * Who can see a variable a Variable out or Goto block publishes:
 * local: only this simulator; scoped: every block on this dashboard or page;
 * global: every dashboard (and the Global variables card).
 */
export type VarScope = "local" | "scoped" | "global";
export const SCOPES: { id: VarScope; label: string; hint: string }[] = [
  { id: "local", label: "Local", hint: "Only inside this simulator" },
  { id: "scoped", label: "Scoped", hint: "Every block on this dashboard or page" },
  { id: "global", label: "Global", hint: "Every dashboard, listed under Global variables" },
];
/** Scope of a publishing node. Goto blocks default to local (as in Simulink), Variable out to scoped. */
export const scopeOf = (n: SimNode): VarScope => {
  const s = n.p.scope;
  return s === "local" || s === "scoped" || s === "global" ? s : n.kind === "goto" ? "local" : "scoped";
};

/** Unary operations of the Math block: label in the picker, glyph on the block, function. */
export const MATH_OPS: Record<string, { label: string; glyph: string; f: (u: number) => number }> = {
  square: { label: "Square", glyph: "u²", f: (u) => u * u },
  sqrt: { label: "Square root", glyph: "√u", f: Math.sqrt },
  abs: { label: "Absolute value", glyph: "|u|", f: Math.abs },
  neg: { label: "Negate", glyph: "−u", f: (u) => -u },
  recip: { label: "Reciprocal", glyph: "1/u", f: (u) => 1 / u },
  exp: { label: "Exponential", glyph: "eᵘ", f: Math.exp },
  ln: { label: "Natural log", glyph: "ln u", f: Math.log },
  log10: { label: "Log base 10", glyph: "log₁₀ u", f: Math.log10 },
  pow10: { label: "Power of 10", glyph: "10ᵘ", f: (u) => 10 ** u },
  sin: { label: "Sine", glyph: "sin u", f: Math.sin },
  cos: { label: "Cosine", glyph: "cos u", f: Math.cos },
  tan: { label: "Tangent", glyph: "tan u", f: Math.tan },
  sign: { label: "Sign", glyph: "sgn u", f: Math.sign },
  floor: { label: "Floor", glyph: "⌊u⌋", f: Math.floor },
  ceil: { label: "Ceiling", glyph: "⌈u⌉", f: Math.ceil },
  round: { label: "Round", glyph: "round", f: Math.round },
};

export const REL_OPS = [">", ">=", "<", "<=", "==", "!="] as const;

export interface SimNode {
  id: string;
  kind: SimKind;
  x: number;
  y: number;
  /** Optional name shown under the block. */
  label?: string;
  /** Size set by resizing; the kind's natural size when unset. */
  w?: number;
  h?: number;
  /** Block parameters; see KINDS for the keys each kind uses. */
  p: Record<string, string | number>;
  /** Subsystem only: the diagram inside it. */
  sub?: Diagram;
}

export interface SimWire {
  id: string;
  /** Source node. */
  from: string;
  /** Output port of the source; only Demux has more than one (default 0). */
  fromPort?: number;
  /** Target node and input port index. */
  to: string;
  port: number;
  /**
   * Route set by dragging its segments, Simulink style: alternately the x of a vertical
   * segment and the y of a horizontal one, starting and ending with an x (odd length).
   * Unset: routed automatically.
   */
  v?: number[];
  /** Signal name shown on the wire (and in scope legends). */
  label?: string;
}

export interface Diagram {
  nodes: SimNode[];
  wires: SimWire[];
}

export type Solver = "euler" | "rk4";

interface KindMeta {
  label: string;
  hint: string;
  defaults: Record<string, string | number>;
  /** Output depends on the current input (false for blocks whose output comes from state or history). */
  feedthrough: boolean;
  hasOutput: boolean;
}

export const KINDS: Record<SimKind, KindMeta> = {
  const: { label: "Constant", hint: "A fixed value", defaults: { value: 1 }, feedthrough: true, hasOutput: true },
  input: {
    label: "Variable in",
    hint: "Reads a variable: a Variable out in this simulator, else the dashboard's, global or PLC variables. Uses the default while it doesn't exist.",
    defaults: { name: "a", fallback: 0 },
    feedthrough: true,
    hasOutput: true,
  },
  clock: { label: "Clock", hint: "Simulation time t", defaults: {}, feedthrough: true, hasOutput: true },
  gain: { label: "Gain", hint: "y = k · u", defaults: { k: 2 }, feedthrough: true, hasOutput: true },
  sum: { label: "Sum", hint: "Adds or subtracts its inputs, one sign per input", defaults: { signs: "++" }, feedthrough: true, hasOutput: true },
  product: {
    label: "Product",
    hint: "Multiplies or divides its inputs, one * or / per input",
    defaults: { ops: "**" },
    feedthrough: true,
    hasOutput: true,
  },
  fcn: {
    label: "Function",
    hint: "math.js expression in u (or u1, u2, …), t and canvas variables",
    defaults: { expr: "sin(u)", n: 1 },
    feedthrough: true,
    hasOutput: true,
  },
  integrator: { label: "Integrator", hint: "y = x₀ + ∫ u dt", defaults: { x0: 0 }, feedthrough: false, hasOutput: true },
  lag: {
    label: "First-order lag",
    hint: "PT1: τ·dy/dt + y = K·u, starting at y₀",
    defaults: { K: 1, tau: 1, y0: 0 },
    feedthrough: false,
    hasOutput: true,
  },
  pid: {
    label: "PID controller",
    hint: "y = Kp·e + Ki·∫e dt + Kd·de/dt, derivative filtered with coefficient N. Input is the error e",
    defaults: { kp: 1, ki: 0.5, kd: 0, N: 100 },
    feedthrough: true,
    hasOutput: true,
  },
  delay: {
    label: "Delay",
    hint: "y(t) = u(t − T); holds y₀ for the first T seconds. T = 0 delays by one step",
    defaults: { T: 1, y0: 0 },
    feedthrough: false,
    hasOutput: true,
  },
  derivative: { label: "Derivative", hint: "y ≈ du/dt", defaults: {}, feedthrough: true, hasOutput: true },
  scope: { label: "Scope", hint: "Plots its inputs over time", defaults: { n: 1 }, feedthrough: true, hasOutput: false },
  output: {
    label: "Variable out",
    hint: "Publishes its input as a variable, for gauges, trends, graphs and formulas. Scope: local, this dashboard, or global",
    defaults: { name: "y", scope: "scoped" },
    feedthrough: true,
    hasOutput: false,
  },
  goto: {
    label: "Goto",
    hint: "Sends its input to every From block with the same tag, without a wire. Scoped or global tags are also canvas variables",
    defaults: { tag: "A", scope: "local" },
    feedthrough: true,
    hasOutput: false,
  },
  from: {
    label: "From",
    hint: "Receives the signal of the Goto block with the same tag, or the scoped or global variable of that name",
    defaults: { tag: "A" },
    feedthrough: true,
    hasOutput: true,
  },
  math: { label: "Math", hint: "A function of one input: u², √u, |u|, eᵘ, ln, …", defaults: { op: "square" }, feedthrough: true, hasOutput: true },
  minmax: { label: "Min / Max", hint: "Smallest or largest of its inputs", defaults: { op: "max", n: 2 }, feedthrough: true, hasOutput: true },
  saturation: { label: "Saturation", hint: "Limits its input to [lower, upper]", defaults: { lo: -1, hi: 1 }, feedthrough: true, hasOutput: true },
  step: { label: "Step", hint: "Jumps from the initial to the final value at the step time", defaults: { t0: 1, from: 0, to: 1 }, feedthrough: true, hasOutput: true },
  sine: { label: "Sine wave", hint: "y = A·sin(2π·f·t + φ) + bias, f in Hz, φ in radians", defaults: { amp: 1, f: 0.5, phase: 0, bias: 0 }, feedthrough: true, hasOutput: true },
  relop: { label: "Compare", hint: "1 when u1 (top) op u2 (bottom) holds, else 0", defaults: { op: ">" }, feedthrough: true, hasOutput: true },
  switch: {
    label: "Switch",
    hint: "Passes the top input while the middle (control) input ≥ threshold, else the bottom input",
    defaults: { th: 0.5 },
    feedthrough: true,
    hasOutput: true,
  },
  ramp: {
    label: "Ramp",
    hint: "Starts at y₀ and rises with the slope (per second) from the start time on",
    defaults: { slope: 1, t0: 0, y0: 0 },
    feedthrough: true,
    hasOutput: true,
  },
  pulse: {
    label: "Pulse",
    hint: "Square pulses: amplitude A for width % of every period, after the delay",
    defaults: { amp: 1, period: 2, width: 50, delay: 0 },
    feedthrough: true,
    hasOutput: true,
  },
  ratelimit: {
    label: "Rate limiter",
    hint: "Follows its input, but rises at most `rise` and falls at most `fall` units per second (a setpoint ramp)",
    defaults: { rise: 1, fall: 1 },
    feedthrough: true,
    hasOutput: true,
  },
  deadzone: {
    label: "Dead zone",
    hint: "0 inside [start, end]; outside it, the input minus the nearest edge",
    defaults: { lo: -0.5, hi: 0.5 },
    feedthrough: true,
    hasOutput: true,
  },
  relay: {
    label: "Relay (hysteresis)",
    hint: "Switches on when u ≥ on-point, off when u ≤ off-point, and holds in between. Outputs the on or off value",
    defaults: { on: 1, off: 0, yOn: 1, yOff: 0 },
    feedthrough: true,
    hasOutput: true,
  },
  lookup: {
    label: "Lookup table",
    hint: "Interpolates its input in a table of breakpoints and values; clamps outside the table",
    defaults: { xs: "0 1 2", ys: "0 1 4" },
    feedthrough: true,
    hasOutput: true,
  },
  mux: {
    label: "Mux",
    hint: "Bundles its inputs into one wire: a Scope draws one trace per signal, a Demux splits them again",
    defaults: { n: 2 },
    feedthrough: true,
    hasOutput: true,
  },
  demux: {
    label: "Demux",
    hint: "Splits the signals of a Mux bundle onto separate outputs",
    defaults: { n: 2 },
    feedthrough: true,
    hasOutput: true,
  },
  subsystem: {
    label: "Subsystem",
    hint: "A group of blocks shown as one. Double-click to open it; In and Out port blocks inside become its ports",
    defaults: {},
    feedthrough: true,
    hasOutput: true,
  },
  inport: {
    label: "In port",
    hint: "An input of the subsystem it sits in, numbered top to bottom",
    defaults: {},
    feedthrough: true,
    hasOutput: true,
  },
  outport: {
    label: "Out port",
    hint: "An output of the subsystem it sits in, numbered top to bottom",
    defaults: {},
    feedthrough: true,
    hasOutput: true,
  },
  friction: {
    label: "Coulomb & viscous friction",
    hint: "Friction force of velocity u: Fc·sign(u) + b·u, smoothed in a small band around u = 0. Optional breakaway (stiction) force Fs",
    defaults: { Fc: 1, b: 0.5, Fs: 0, vs: 0.1, eps: 0.001 },
    feedthrough: true,
    hasOutput: true,
  },
  tf: {
    label: "Transfer function",
    hint: "Continuous transfer function num(s)/den(s), coefficients in descending powers of s, e.g. 1 / 1 2 1",
    defaults: { num: "1", den: "1 1" },
    feedthrough: false,
    hasOutput: true,
  },
};

/** Coefficient or table list from text: "1 2 3", "1, 2, 3" or "[1 2 3]". */
export function parseList(v: unknown): number[] | null {
  const parts = String(v ?? "")
    .replace(/[[\]]/g, " ")
    .split(/[\s,;]+/)
    .filter(Boolean);
  const xs = parts.map(Number);
  return xs.length && xs.every(Number.isFinite) ? xs : null;
}

/**
 * Transfer function in controllable canonical form. num and den are in descending
 * powers of s; den is normalised to a leading 1. Returns null when it's not proper.
 */
export function tfModel(numText: unknown, denText: unknown): { n: number; a: number[]; c: number[]; d: number } | string {
  const num = parseList(numText);
  let den = parseList(denText);
  if (!num || !den) return "Coefficients must be numbers, e.g. 1 2 1";
  while (den.length > 1 && den[0] === 0) den = den.slice(1);
  if (den[0] === 0) return "Denominator is zero";
  const n = den.length - 1;
  let b = [...num];
  while (b.length > 1 && b[0] === 0) b = b.slice(1);
  if (b.length - 1 > n) return "Numerator order is higher than the denominator's (not proper)";
  const a0 = den[0];
  const a = den.map((x) => x / a0); // a[0] = 1
  b = [...new Array(n + 1 - b.length).fill(0), ...b].map((x) => x / a0); // padded to n+1
  const d = b[0];
  // States x1..xn: x1' = x2, …, xn' = −a_n x1 − … − a_1 xn + u; y = Σ (b_k − a_k d) x_{n−k+1} + d u.
  const c = Array.from({ length: n }, (_, i) => b[n - i] - a[n - i] * d);
  return { n, a, c, d };
}

/** Whether a node's output depends directly on its current input (orders the evaluation). */
export function feedthroughOf(n: SimNode): boolean {
  if (n.kind === "tf") {
    const m = tfModel(n.p.num, n.p.den);
    return typeof m !== "string" && m.d !== 0;
  }
  return KINDS[n.kind].feedthrough;
}

const clampN = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v) || lo)));

/**
 * Parameters that can be switched to an input port, per kind (like Simulink's
 * Saturation Dynamic). The node lists the switched ones in `p.ext`, comma-separated;
 * their ports come after the block's own inputs, in this order.
 */
export const PORTABLE: Partial<Record<SimKind, { key: string; label: string }[]>> = {
  gain: [{ key: "k", label: "k" }],
  saturation: [
    { key: "hi", label: "up" },
    { key: "lo", label: "lo" },
  ],
  ratelimit: [
    { key: "rise", label: "rise" },
    { key: "fall", label: "fall" },
  ],
  deadzone: [
    { key: "lo", label: "start" },
    { key: "hi", label: "end" },
  ],
  relay: [
    { key: "on", label: "on" },
    { key: "off", label: "off" },
  ],
  switch: [{ key: "th", label: "th" }],
  step: [
    { key: "t0", label: "t" },
    { key: "from", label: "from" },
    { key: "to", label: "to" },
  ],
  ramp: [
    { key: "slope", label: "slope" },
    { key: "t0", label: "t" },
    { key: "y0", label: "y₀" },
  ],
  sine: [
    { key: "amp", label: "A" },
    { key: "f", label: "f" },
    { key: "bias", label: "bias" },
  ],
  pulse: [
    { key: "amp", label: "A" },
    { key: "period", label: "T" },
    { key: "width", label: "w%" },
  ],
  lag: [
    { key: "K", label: "K" },
    { key: "tau", label: "τ" },
  ],
  pid: [
    { key: "kp", label: "Kp" },
    { key: "ki", label: "Ki" },
    { key: "kd", label: "Kd" },
  ],
  friction: [
    { key: "Fc", label: "Fc" },
    { key: "b", label: "b" },
  ],
};

/** Parameters of this node that are fed by input ports, in port order. */
export function extParams(n: SimNode): string[] {
  const allowed = PORTABLE[n.kind];
  if (!allowed) return [];
  const on = new Set(String(n.p.ext ?? "").split(",").filter(Boolean));
  return allowed.filter((a) => on.has(a.key)).map((a) => a.key);
}

/** Most signal inputs of the blocks whose input count can grow. */
export const MAX_INPUTS: Partial<Record<SimKind, number>> = { sum: 12, product: 12, fcn: 8, scope: 8, minmax: 8, mux: 8 };

/** Number of output ports: one for most blocks, n for a Demux, none for sinks. */
export function outputCount(n: SimNode): number {
  if (n.kind === "demux") return clampN(n.p.n, 2, 8);
  if (n.kind === "subsystem") return subPorts(n, "outport").length;
  return KINDS[n.kind].hasOutput ? 1 : 0;
}

/**
 * The node with one more signal input, or null when it can't grow. A new Sum input
 * adds, a new Product input multiplies.
 */
export function growInputs(n: SimNode): SimNode | null {
  const max = MAX_INPUTS[n.kind];
  const base = baseInputs(n);
  if (!max || base >= max) return null;
  switch (n.kind) {
    case "sum":
      return { ...n, p: { ...n.p, signs: String(n.p.signs ?? "++").replace(/[^+-]/g, "") + "+" } };
    case "product":
      return { ...n, p: { ...n.p, ops: String(n.p.ops ?? "**").replace(/[^*/]/g, "") + "*" } };
    default:
      return { ...n, p: { ...n.p, n: base + 1 } };
  }
}

/** Number of input ports of a node: its own inputs plus parameter ports. */
export function inputCount(n: SimNode): number {
  return baseInputs(n) + extParams(n).length;
}

/** Number of the block's own (signal) inputs. */
export function baseInputs(n: SimNode): number {
  switch (n.kind) {
    case "sum":
      return Math.max(1, String(n.p.signs ?? "++").replace(/[^+-]/g, "").length);
    case "product":
      return Math.max(1, String(n.p.ops ?? "**").replace(/[^*/]/g, "").length);
    case "fcn":
    case "scope":
      return clampN(n.p.n, 1, MAX_INPUTS[n.kind]!);
    case "minmax":
      return clampN(n.p.n, 2, MAX_INPUTS.minmax!);
    case "mux":
      return clampN(n.p.n, 2, MAX_INPUTS.mux!);
    case "subsystem":
      return subPorts(n, "inport").length;
    case "outport":
      return 1;
    case "inport":
      // Fed from outside only once flattened into its parent (see flatten).
      return n.p.__fed ? 1 : 0;
    case "demux":
      return 1;
    case "relop":
      return 2;
    case "switch":
      return 3;
    case "gain":
    case "integrator":
    case "derivative":
    case "output":
    case "goto":
    case "math":
    case "saturation":
    case "delay":
    case "lag":
    case "pid":
    case "ratelimit":
    case "deadzone":
    case "relay":
    case "lookup":
    case "tf":
    case "friction":
      return 1;
    default:
      return 0;
  }
}

const num = (v: unknown, d = 0) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};

// ── Compilation ──────────────────────────────────────────────────────────────

type Eval = (u: number[], t: number, vars: Record<string, number>) => number;

/** Blocks with continuous state: output from state (and input), state derivatives. */
interface StateDef {
  init: number[];
  out: (x: number[], u: number[]) => number;
  deriv: (x: number[], u: number[]) => number[];
}

interface Stateful {
  node: SimNode;
  def: StateDef;
  /** Keys of its states in the simulator's state map. */
  keys: string[];
}

interface Plan {
  /** Nodes in evaluation order. */
  order: SimNode[];
  /** node id → source node id per input port (undefined: unconnected, reads 0). */
  inputs: Map<string, (string | undefined)[]>;
  fns: Map<string, Eval>;
  stateful: Map<string, Stateful>;
  delays: SimNode[];
  /** Per-node problems that don't stop the run (bad expression, open inputs). */
  warnings: Map<string, string>;
}

export interface Compiled {
  plan: Plan | null;
  /** Diagram-level error (algebraic loop); the simulation can't run. */
  error: string | null;
  /** Node ids involved in the error, to highlight. */
  errorNodes: string[];
}

function stateDef(n: SimNode): StateDef | null {
  const p = n.p;
  switch (n.kind) {
    case "integrator":
      return { init: [num(p.x0)], out: (x) => x[0], deriv: (_x, u) => [u[0]] };
    case "lag": {
      const K = num(p.K, 1);
      const tau = Math.max(1e-9, num(p.tau, 1));
      return { init: [num(p.y0)], out: (x) => x[0], deriv: (x, u) => [(K * u[0] - x[0]) / tau] };
    }
    case "pid": {
      const [kp, ki, kd, N] = [num(p.kp, 1), num(p.ki), num(p.kd), Math.max(0, num(p.N, 100))];
      // x[0]: ∫e dt; x[1]: derivative filter state. D term = N·(Kd·e − x[1]).
      const d = (x: number[], e: number) => N * (kd * e - x[1]);
      return { init: [0, 0], out: (x, u) => kp * u[0] + ki * x[0] + d(x, u[0]), deriv: (x, u) => [u[0], d(x, u[0])] };
    }
    case "tf": {
      const m = tfModel(p.num, p.den);
      if (typeof m === "string") return null;
      const { n: k, a, c, d } = m;
      if (k === 0) return null; // pure gain, handled by makeEval
      return {
        init: new Array(k).fill(0),
        out: (x, u) => c.reduce((s, ci, i) => s + ci * x[i], 0) + d * (u[0] ?? 0),
        deriv: (x, u) =>
          x.map((_, i) => (i < k - 1 ? x[i + 1] : (u[0] ?? 0) - x.reduce((s, xj, j) => s + a[k - j] * xj, 0))),
      };
    }
    default:
      return null;
  }
}

export function compile(d: Diagram): Compiled {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const inputs = new Map<string, (string | undefined)[]>();
  const warnings = new Map<string, string>();
  for (const n of d.nodes) inputs.set(n.id, new Array(inputCount(n)).fill(undefined));
  for (const w of d.wires) {
    const ins = inputs.get(w.to);
    const src = byId.get(w.from);
    const k = w.fromPort ?? 0;
    if (!ins || !src || k >= outputCount(src) || w.port >= ins.length) continue;
    ins[w.port] = k ? `${w.from}:${k}` : w.from;
  }

  // Mux and Demux are wiring only: a Mux bundle resolves to the signals that feed it,
  // a Demux output to one signal of the bundle on its input. Scopes take every signal
  // of a bundle (one trace each); any other block takes the first.
  const resolve = (key: string, seen: Set<string> = new Set()): (string | undefined)[] => {
    const [id, k] = key.split(":");
    const n = byId.get(id);
    if (!n || seen.has(id)) return [undefined];
    const next = new Set(seen).add(id);
    if (n.kind === "mux") return inputs.get(id)!.flatMap((src) => (src ? resolve(src, next) : [undefined]));
    if (n.kind === "demux") {
      const src = inputs.get(id)![0];
      return [src ? resolve(src, next)[Number(k) || 0] : undefined];
    }
    return [key];
  };
  const resolved = new Map<string, (string | undefined)[]>();
  for (const n of d.nodes) {
    const ins = inputs.get(n.id)!;
    if (n.kind === "mux" || n.kind === "demux") {
      if (n.kind === "demux" && ins[0]) {
        const width = resolve(ins[0]).length;
        const src = byId.get(ins[0].split(":")[0]);
        const outs = outputCount(n);
        if (src?.kind !== "mux" && src?.kind !== "demux") warnings.set(n.id, "A Demux splits a Mux bundle: wire a Mux to it");
        else if (width !== outs) warnings.set(n.id, `The bundle carries ${width} signals, this Demux has ${outs} outputs`);
      }
      resolved.set(n.id, []);
    } else if (n.kind === "scope") {
      resolved.set(n.id, ins.flatMap((src) => (src ? resolve(src) : [undefined])));
    } else {
      resolved.set(
        n.id,
        ins.map((src) => {
          if (!src) return undefined;
          const r = resolve(src);
          if (r.length > 1) warnings.set(n.id, `A Mux bundle of ${r.length} signals arrives here; only the first is used (use a Scope or Demux)`);
          return r[0];
        }),
      );
    }
  }

  // Goto/From: a From reads whatever feeds the Goto with its tag, as if wired to it.
  // Variable in reads a Variable out of the same name in this diagram the same way.
  // Without a match in this diagram, both read the canvas variable of that name.
  const sinksBy = (kind: SimKind, key: string) => {
    const m = new Map<string, SimNode[]>();
    for (const n of d.nodes) if (n.kind === kind) m.set(String(n.p[key]), [...(m.get(String(n.p[key])) ?? []), n]);
    return m;
  };
  const gotos = sinksBy("goto", "tag");
  const outs = sinksBy("output", "name");
  for (const [tag, gs] of gotos) if (gs.length > 1) for (const g of gs) warnings.set(g.id, `Tag “${tag}” is used by ${gs.length} Goto blocks`);
  for (const [name, os] of outs) if (os.length > 1) for (const o of os) warnings.set(o.id, `“${name}” is written by ${os.length} Variable out blocks`);
  const linked = new Map<string, (string | undefined)[]>();
  for (const n of d.nodes) {
    const src = n.kind === "from" ? gotos.get(String(n.p.tag))?.[0] : n.kind === "input" ? outs.get(String(n.p.name))?.[0] : undefined;
    if (src) linked.set(n.id, [resolved.get(src.id)![0]]);
  }

  const fns = new Map<string, Eval>();
  for (const n of d.nodes) {
    const f = evalOf(n);
    if (typeof f === "string") {
      warnings.set(n.id, f);
      fns.set(n.id, () => NaN);
    } else fns.set(n.id, f);
    const openPorts = inputs.get(n.id)!.flatMap((s, i) => (s ? [] : [i]));
    const open = openPorts.length;
    const base = baseInputs(n);
    const paramOpen = openPorts.filter((i) => i >= base).map((i) => PORTABLE[n.kind]?.find((a) => a.key === extParams(n)[i - base])?.label ?? "");
    if (open && !warnings.has(n.id))
      warnings.set(
        n.id,
        open === paramOpen.length
          ? `${paramOpen.map((l) => `“${l}”`).join(", ")} port${open > 1 ? "s" : ""} not connected (read${open > 1 ? "" : "s"} 0)`
          : open === 1 && inputCount(n) === 1
            ? "Input not connected (reads 0)"
            : `${open} input${open > 1 ? "s" : ""} not connected (read${open > 1 ? "" : "s"} 0)`,
      );
  }
  for (const [id, ins] of resolved) inputs.set(id, ins);
  for (const [id, ins] of linked) inputs.set(id, ins);

  // Topological order over direct-feedthrough dependencies (Kahn). Integrator outputs
  // depend only on their state, so edges into an integrator don't constrain the order.
  const deps = new Map<string, Set<string>>();
  for (const n of d.nodes) deps.set(n.id, new Set(feedthroughOf(n) ? (inputs.get(n.id)!.filter(Boolean) as string[]) : []));
  const order: SimNode[] = [];
  const done = new Set<string>();
  let progress = true;
  while (progress && order.length < d.nodes.length) {
    progress = false;
    for (const n of d.nodes) {
      if (done.has(n.id)) continue;
      if ([...deps.get(n.id)!].every((s) => done.has(s))) {
        done.add(n.id);
        order.push(n);
        progress = true;
      }
    }
  }
  if (order.length < d.nodes.length) {
    const stuck = d.nodes.filter((n) => !done.has(n.id)).map((n) => n.id);
    return {
      plan: null,
      error: "Algebraic loop: put an Integrator, First-order lag, Transfer function or Delay somewhere in the feedback loop",
      errorNodes: stuck,
    };
  }
  const stateful = new Map<string, Stateful>();
  for (const n of d.nodes) {
    const def = stateOf(n);
    if (def) stateful.set(n.id, { node: n, def, keys: def.init.map((_, i) => `${n.id}#${i}`) });
  }
  return {
    plan: { order, inputs, fns, stateful, delays: d.nodes.filter((n) => n.kind === "delay"), warnings },
    error: null,
    errorNodes: [],
  };
}

/** The node with its port-fed parameters replaced by the values on those ports. */
export function withPorts(n: SimNode, u: number[]): SimNode {
  const ext = extParams(n);
  if (!ext.length) return n;
  const base = baseInputs(n);
  const p = { ...n.p };
  ext.forEach((k, i) => (p[k] = u[base + i] ?? 0));
  return { ...n, p };
}

/** Output function, rebuilt whenever a port-fed parameter changes. */
function evalOf(n: SimNode): Eval | string {
  const ext = extParams(n);
  if (!ext.length) return makeEval(n);
  const base = baseInputs(n);
  let key: string | null = null;
  let f: Eval | string = () => NaN;
  return (u, t, vars) => {
    const k = ext.map((_, i) => u[base + i]).join(",");
    if (k !== key) (key = k), (f = makeEval(withPorts(n, u)));
    return typeof f === "string" ? NaN : f(u.slice(0, base), t, vars);
  };
}

/** Continuous-state definition, reading port-fed parameters from the inputs. */
function stateOf(n: SimNode): StateDef | null {
  const d0 = stateDef(n);
  if (!d0 || !extParams(n).length) return d0;
  const at = (u: number[]) => stateDef(withPorts(n, u)) ?? d0;
  return { init: d0.init, out: (x, u) => at(u).out(x, u), deriv: (x, u) => at(u).deriv(x, u) };
}

/**
 * Coulomb + viscous friction at velocity v: (Fc + (Fs − Fc)·e^−(v/vs)²)·sign(v) + b·v.
 * sign() is linear inside |v| < eps, so a fixed-step solver doesn't chatter around
 * v = 0. Fs ≤ Fc switches the breakaway (Stribeck) peak off.
 */
export function frictionForce(v: number, Fc: number, b: number, Fs = 0, vs = 0.1, eps = 0.001): number {
  const sgn = Math.max(-1, Math.min(1, v / eps));
  const peak = Fs > Fc ? (Fs - Fc) * Math.exp(-((v / vs) ** 2)) : 0;
  return (Fc + peak) * sgn + b * v;
}

function makeEval(n: SimNode): Eval | string {
  const p = n.p;
  switch (n.kind) {
    case "const": {
      const v = num(p.value);
      return () => v;
    }
    case "input": {
      const name = String(p.name ?? "");
      const fb = num(p.fallback);
      // Linked to a Variable out in this diagram: one input. Otherwise none.
      return (u, _t, vars) => (u.length ? u[0] : name in vars ? vars[name] : fb);
    }
    case "from": {
      const tag = String(p.tag ?? "");
      return (u, _t, vars) => (u.length ? u[0] : (vars[tag] ?? 0));
    }
    case "clock":
      return (_u, t) => t;
    case "inport":
    case "outport":
      return (u) => u[0] ?? 0;
    case "gain": {
      const k = num(p.k, 1);
      return (u) => k * u[0];
    }
    case "sum": {
      const s = String(p.signs ?? "++").replace(/[^+-]/g, "") || "+";
      return (u) => u.reduce((a, v, i) => (s[i] === "-" ? a - v : a + v), 0);
    }
    case "product": {
      const s = String(p.ops ?? "**").replace(/[^*/]/g, "") || "*";
      return (u) => u.reduce((a, v, i) => (s[i] === "/" ? a / v : a * v), 1);
    }
    case "fcn": {
      const f = compileNumeric(String(p.expr ?? "") || "0");
      if (typeof f !== "function") return f.error;
      return (u, t, vars) => {
        const scope: Record<string, unknown> = { ...vars, t, u: u[0] };
        u.forEach((v, i) => (scope[`u${i + 1}`] = v));
        try {
          return f(scope);
        } catch {
          return NaN;
        }
      };
    }
    case "math": {
      const op = MATH_OPS[String(p.op)];
      if (!op) return `Unknown operation “${p.op}”`;
      return (u) => op.f(u[0]);
    }
    case "minmax":
      return p.op === "min" ? (u) => Math.min(...u) : (u) => Math.max(...u);
    case "saturation": {
      const lo = num(p.lo, -Infinity);
      const hi = num(p.hi, Infinity);
      if (lo > hi) return "Lower limit is above the upper limit";
      return (u) => Math.min(hi, Math.max(lo, u[0]));
    }
    case "step": {
      const [t0, a, b] = [num(p.t0, 1), num(p.from), num(p.to, 1)];
      return (_u, t) => (t >= t0 ? b : a);
    }
    case "sine": {
      const [A, f, ph, bias] = [num(p.amp, 1), num(p.f, 0.5), num(p.phase), num(p.bias)];
      return (_u, t) => A * Math.sin(2 * Math.PI * f * t + ph) + bias;
    }
    case "relop": {
      const op = String(p.op);
      const cmp: Record<string, (a: number, b: number) => boolean> = {
        ">": (a, b) => a > b,
        ">=": (a, b) => a >= b,
        "<": (a, b) => a < b,
        "<=": (a, b) => a <= b,
        "==": (a, b) => a === b,
        "!=": (a, b) => a !== b,
      };
      const c = cmp[op];
      if (!c) return `Unknown comparison “${op}”`;
      return (u) => (c(u[0], u[1]) ? 1 : 0);
    }
    case "switch": {
      const th = num(p.th, 0.5);
      return (u) => (u[1] >= th ? u[0] : u[2]);
    }
    case "ramp": {
      const [k, t0, y0] = [num(p.slope, 1), num(p.t0), num(p.y0)];
      return (_u, t) => y0 + k * Math.max(0, t - t0);
    }
    case "pulse": {
      const [A, T, w, td] = [num(p.amp, 1), num(p.period, 2), num(p.width, 50), num(p.delay)];
      if (!(T > 0)) return "Period must be above 0";
      return (_u, t) => {
        if (t < td) return 0;
        const ph = ((t - td) % T) / T;
        return ph < Math.min(100, Math.max(0, w)) / 100 ? A : 0;
      };
    }
    case "deadzone": {
      const [lo, hi] = [num(p.lo, -0.5), num(p.hi, 0.5)];
      if (lo > hi) return "Start is above the end";
      return (u) => (u[0] > hi ? u[0] - hi : u[0] < lo ? u[0] - lo : 0);
    }
    case "lookup": {
      const xs = parseList(p.xs);
      const ys = parseList(p.ys);
      if (!xs || !ys) return "Breakpoints and values must be numbers";
      if (xs.length !== ys.length) return `${xs.length} breakpoints but ${ys.length} values`;
      if (xs.some((x, i) => i > 0 && x <= xs[i - 1])) return "Breakpoints must increase";
      return (u) => {
        const v = u[0];
        if (v <= xs[0]) return ys[0];
        const last = xs.length - 1;
        if (v >= xs[last]) return ys[last];
        let i = 1;
        while (xs[i] < v) i++;
        return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1]);
      };
    }
    case "friction": {
      const [Fc, b, Fs, vs, eps] = [num(p.Fc, 1), num(p.b, 0.5), num(p.Fs), Math.max(1e-9, num(p.vs, 0.1)), Math.max(1e-12, num(p.eps, 0.001))];
      return (u) => frictionForce(u[0], Fc, b, Fs, vs, eps);
    }
    case "tf": {
      const m = tfModel(p.num, p.den);
      if (typeof m === "string") return m;
      // Zero-order transfer function: a plain gain.
      return (u) => m.d * u[0];
    }
    // Stateful blocks, delay and derivative are handled by the simulator; scope, output and goto have no output.
    default:
      return () => 0;
  }
}

// ── Subsystems ───────────────────────────────────────────────────────────────

/**
 * Older diagrams brought up to date. The Motion profile block is gone: each one becomes
 * a "Motion profile" subsystem built from basic blocks, with the same output:
 * velocity v = sat(acc·(t − t0), 0, v̂) − sat(dec·(t − t1), 0, v̂), with t1 where the
 * deceleration starts; position s = ∫ v dt; acceleration a = dv/dt. Pure and
 * deterministic (ids derive from the block's id), so it can run on every load.
 */
export function upgrade(d: Diagram): Diagram {
  if (!d.nodes.some((n) => (n.kind as string) === "motion" || n.sub)) return d;
  let changed = false;
  const gone = new Set<string>();
  const nodes = d.nodes.map((n) => {
    if ((n.kind as string) === "motion") {
      changed = true;
      // Parameter ports of the old block have no counterpart: their wires go.
      gone.add(n.id);
      return motionSubsystem(n);
    }
    if (n.sub) {
      const sub = upgrade(n.sub);
      if (sub !== n.sub) return (changed = true), { ...n, sub };
    }
    return n;
  });
  if (!changed) return d;
  return { nodes, wires: d.wires.filter((w) => !gone.has(w.to)) };
}

function motionSubsystem(n: SimNode): SimNode {
  const p = n.p;
  const D = num(p.dist, 10);
  const [vm, acc, dec, t0] = [Math.abs(num(p.vmax, 1)), Math.abs(num(p.acc, 0.5)), Math.abs(num(p.dec, 0.5)), num(p.t0)];
  const sg = Math.sign(D) || 1;
  const L = Math.abs(D);
  const ok = vm > 0 && acc > 0 && dec > 0;
  // Peak velocity: v max, or lower when the move is too short to reach it (triangle).
  const vp = !ok ? 0 : (vm * vm) / (2 * acc) + (vm * vm) / (2 * dec) > L ? Math.sqrt((2 * L * acc * dec) / (acc + dec)) : vm;
  const ta = vp > 0 ? vp / acc : 0;
  const tc = vp > 0 ? Math.max(0, (L - (vp * vp) / (2 * acc) - (vp * vp) / (2 * dec)) / vp) : 0;
  const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
  const [lo, hi] = [r6(Math.min(0, sg * vp)), r6(Math.max(0, sg * vp))];
  const out = p.out === "v" || p.out === "a" ? p.out : "s";
  const id = (k: string) => `${n.id}_${k}`;
  const nodes: SimNode[] = [
    { id: id("r1"), kind: "ramp", x: 0, y: 0, p: { slope: r6(sg * acc), t0, y0: 0 }, label: "accelerate" },
    { id: id("s1"), kind: "saturation", x: 120, y: 0, p: { lo, hi } },
    { id: id("r2"), kind: "ramp", x: 0, y: 80, p: { slope: r6(sg * dec), t0: r6(t0 + ta + tc), y0: 0 }, label: "decelerate" },
    { id: id("s2"), kind: "saturation", x: 120, y: 80, p: { lo, hi } },
    { id: id("v"), kind: "sum", x: 240, y: 30, p: { signs: "+-" }, label: "velocity" },
    { id: id("o"), kind: "outport", x: 470, y: 35, p: {} },
  ];
  const wires: SimWire[] = [
    { id: id("w1"), from: id("r1"), to: id("s1"), port: 0 },
    { id: id("w2"), from: id("r2"), to: id("s2"), port: 0 },
    { id: id("w3"), from: id("s1"), to: id("v"), port: 0 },
    { id: id("w4"), from: id("s2"), to: id("v"), port: 1 },
  ];
  if (out === "v") wires.push({ id: id("w5"), from: id("v"), to: id("o"), port: 0 });
  else {
    const k = out === "s" ? "integrator" : "derivative";
    nodes.push({ id: id(out), kind: k, x: 350, y: 30, p: k === "integrator" ? { x0: 0 } : {}, label: out === "s" ? "position" : "acceleration" });
    wires.push({ id: id("w5"), from: id("v"), to: id(out), port: 0 }, { id: id("w6"), from: id(out), to: id("o"), port: 0 });
  }
  const { w: _w, h: _h, ...rest } = n;
  return { ...rest, kind: "subsystem", p: {}, label: n.label || `Motion profile (${out === "s" ? "position" : out === "v" ? "velocity" : "acceleration"})`, sub: { nodes, wires } };
}

/** A subsystem's In or Out port blocks, in port order (top to bottom). */
export function subPorts(n: SimNode, kind: "inport" | "outport"): SimNode[] {
  return (n.sub?.nodes ?? []).filter((x) => x.kind === kind).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Separator between a subsystem's id and the ids inside it, in flattened diagrams. */
export const SUB_SEP = "/";

/**
 * The diagram with every subsystem replaced by its contents. Inner ids get the
 * subsystem's id as a prefix (`sub/inner`); In and Out port blocks stay as pass-through
 * blocks, so wires into port k of a subsystem feed its k-th In port, and wires from its
 * output k come from its k-th Out port.
 */
export function flatten(d: Diagram, prefix = ""): Diagram {
  const nodes: SimNode[] = [];
  const wires: SimWire[] = [];
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  for (const n of d.nodes) {
    if (n.kind === "subsystem") {
      const inner = flatten(n.sub ?? { nodes: [], wires: [] }, `${prefix}${n.id}${SUB_SEP}`);
      nodes.push(...inner.nodes);
      wires.push(...inner.wires);
    } else {
      const { sub: _s, ...rest } = n;
      nodes.push({ ...rest, id: prefix + n.id, ...(n.kind === "inport" && prefix ? { p: { ...n.p, __fed: 1 } } : {}) });
    }
  }
  for (const w of d.wires) {
    const a = byId.get(w.from);
    const b = byId.get(w.to);
    if (!a || !b) continue;
    let from = prefix + w.from;
    let fromPort = w.fromPort;
    if (a.kind === "subsystem") {
      const o = subPorts(a, "outport")[w.fromPort ?? 0];
      if (!o) continue;
      from = `${prefix}${a.id}${SUB_SEP}${o.id}`;
      fromPort = undefined;
    }
    let to = prefix + w.to;
    let port = w.port;
    if (b.kind === "subsystem") {
      const i = subPorts(b, "inport")[w.port];
      if (!i) continue;
      to = `${prefix}${b.id}${SUB_SEP}${i.id}`;
      port = 0;
    }
    wires.push({ ...w, id: prefix + w.id, from, fromPort, to, port });
  }
  return { nodes, wires };
}

/** The diagram inside the subsystem at `path` (ids from the top), or null. */
export function diagramAt(d: Diagram, path: string[]): Diagram | null {
  let cur: Diagram | null = d;
  for (const id of path) {
    const n: SimNode | undefined = cur?.nodes.find((x) => x.id === id && x.kind === "subsystem");
    if (!n) return null;
    cur = n.sub ?? { nodes: [], wires: [] };
  }
  return cur;
}

/** `d` with the diagram at `path` replaced. */
export function replaceAt(d: Diagram, path: string[], next: Diagram): Diagram {
  if (!path.length) return next;
  const [id, ...rest] = path;
  return {
    ...d,
    nodes: d.nodes.map((n) => (n.id === id ? { ...n, sub: replaceAt(n.sub ?? { nodes: [], wires: [] }, rest, next) } : n)),
  };
}

// ── Simulation ───────────────────────────────────────────────────────────────

export interface Trace {
  t: number[];
  /** One array per scope input. */
  v: number[][];
}

/** Longest scope history kept; older samples are thinned out, not dropped. */
const MAX_SAMPLES = 2400;

export class Simulator {
  t = 0;
  steps = 0;
  /** Latest output of every node, plus the latest input of sinks (scope, output). */
  y = new Map<string, number>();
  /** Inputs of sink nodes, for scopes and outputs. */
  sinks = new Map<string, number[]>();
  traces = new Map<string, Trace>();
  plan: Plan | null = null;
  /** Continuous states, keyed `${node id}#${index}`. */
  private state = new Map<string, number>();
  /** Derivative blocks: input and time at the last major step. */
  private dmem = new Map<string, { u: number; t: number; y: number }>();
  /** Rate limiters and relays: output and time at the last major step. */
  private mem = new Map<string, { t: number; y: number }>();
  /** Delay blocks: input history at major steps. */
  private hist = new Map<string, { t: number[]; u: number[] }>();
  private every = 1;

  constructor(plan: Plan | null) {
    this.setPlan(plan);
  }

  /** Swap in a recompiled diagram, keeping the states of blocks that still exist. */
  setPlan(plan: Plan | null) {
    this.plan = plan;
    if (!plan) return;
    for (const s of plan.stateful.values()) s.keys.forEach((k, i) => this.state.has(k) || this.state.set(k, s.def.init[i]));
  }

  reset() {
    this.t = 0;
    this.steps = 0;
    this.state.clear();
    this.dmem.clear();
    this.mem.clear();
    this.hist.clear();
    this.y.clear();
    this.sinks.clear();
    this.traces.clear();
    this.every = 1;
    this.setPlan(this.plan);
  }

  /** Output of a delay block at time t: its input T seconds ago, linearly interpolated. */
  private delayed(n: SimNode, t: number): number {
    const h = this.hist.get(n.id);
    const y0 = num(n.p.y0);
    if (!h || !h.t.length) return y0;
    const T = Math.max(0, num(n.p.T, 1));
    // T = 0: one-step delay (the last recorded input before t).
    if (T === 0) {
      for (let i = h.t.length - 1; i >= 0; i--) if (h.t[i] < t - 1e-12) return h.u[i];
      return y0;
    }
    const at = t - T;
    if (at < h.t[0] - 1e-12) return y0;
    let i = h.t.length - 1;
    if (at >= h.t[i]) return h.u[i];
    while (i > 0 && h.t[i - 1] > at) i--;
    if (i === 0) return h.u[0];
    const [ta, tb] = [h.t[i - 1], h.t[i]];
    return h.u[i - 1] + ((h.u[i] - h.u[i - 1]) * (at - ta)) / (tb - ta || 1);
  }

  /** Rate limiter and relay output: moves on from the output at the last major step. */
  private remembered(n: SimNode, u: number, t: number): number {
    const m = this.mem.get(n.id);
    if (n.kind === "relay") {
      const [on, off, yOn, yOff] = [num(n.p.on, 1), num(n.p.off), num(n.p.yOn, 1), num(n.p.yOff)];
      const wasOn = m ? m.y === yOn && yOn !== yOff : false;
      return u >= on ? yOn : u <= off ? yOff : wasOn ? yOn : yOff;
    }
    if (!m || !Number.isFinite(m.y)) return u;
    const h = t - m.t;
    if (h <= 0) return m.y;
    const rise = Math.abs(num(n.p.rise, 1));
    const fall = Math.abs(num(n.p.fall, 1));
    return m.y + Math.min(rise * h, Math.max(-fall * h, u - m.y));
  }

  /** Evaluate every block at time t with states x. Returns the state derivatives. */
  private evaluate(t: number, x: Map<string, number>, vars: Record<string, number>, major: boolean): Map<string, number> {
    const plan = this.plan!;
    const y = major ? this.y : new Map<string, number>();
    const ins = (id: string) => plan.inputs.get(id)!.map((s) => (s ? (y.get(s) ?? 0) : 0));
    for (const n of plan.order) {
      const u = ins(n.id);
      const st = plan.stateful.get(n.id);
      let out: number;
      if (st) out = st.def.out(st.keys.map((k) => x.get(k) ?? 0), u);
      else if (n.kind === "delay") out = this.delayed(n, t);
      else if (n.kind === "derivative") {
        const m = this.dmem.get(n.id);
        out = !m ? 0 : t > m.t ? (u[0] - m.u) / (t - m.t) : m.y;
        if (major) this.dmem.set(n.id, { u: u[0], t, y: out });
      } else if (n.kind === "ratelimit" || n.kind === "relay") {
        out = this.remembered(withPorts(n, u), u[0], t);
        if (major) this.mem.set(n.id, { t, y: out });
      } else out = plan.fns.get(n.id)!(u, t, vars);
      if (KINDS[n.kind].hasOutput) y.set(n.id, out);
      else if (major) this.sinks.set(n.id, u);
    }
    // Inputs of non-feedthrough blocks are only final once everything has been evaluated.
    if (major)
      for (const n of plan.delays) {
        const h = this.hist.get(n.id) ?? { t: [], u: [] };
        const u = ins(n.id)[0];
        if (h.t.length && h.t[h.t.length - 1] >= t - 1e-12) h.u[h.u.length - 1] = u;
        else h.t.push(t), h.u.push(u);
        // Keep a little more than T seconds of history.
        const keep = t - Math.max(0, num(n.p.T, 1)) - 1;
        let drop = 0;
        while (drop < h.t.length - 2 && h.t[drop + 1] < keep) drop++;
        if (drop) h.t.splice(0, drop), h.u.splice(0, drop);
        this.hist.set(n.id, h);
      }
    const dx = new Map<string, number>();
    for (const st of plan.stateful.values()) {
      const d = st.def.deriv(
        st.keys.map((k) => x.get(k) ?? 0),
        ins(st.node.id),
      );
      st.keys.forEach((k, i) => dx.set(k, d[i]));
    }
    return dx;
  }

  /** Outputs at the current time, without advancing (for t = 0 and after edits). */
  refresh(vars: Record<string, number>) {
    if (!this.plan) return;
    this.evaluate(this.t, this.state, vars, true);
    if (this.steps === 0 && !this.traces.size) this.record();
  }

  /** Advance one fixed step of size h. Canvas variables are held for the whole step. */
  step(h: number, solver: Solver, vars: Record<string, number>) {
    if (!this.plan) return;
    const t = this.t;
    const x = this.state;
    const add = (a: Map<string, number>, k: Map<string, number>, f: number) => {
      const r = new Map(a);
      for (const [id, v] of k) r.set(id, (a.get(id) ?? 0) + f * v);
      return r;
    };
    // Every step evaluates at its start, which also refreshes derivative and delay memory.
    const k1 = this.evaluate(t, x, vars, true);
    let next: Map<string, number>;
    if (solver === "euler" || !this.plan.stateful.size) next = add(x, k1, h);
    else {
      const k2 = this.evaluate(t + h / 2, add(x, k1, h / 2), vars, false);
      const k3 = this.evaluate(t + h / 2, add(x, k2, h / 2), vars, false);
      const k4 = this.evaluate(t + h, add(x, k3, h), vars, false);
      next = new Map(x);
      for (const id of x.keys())
        next.set(id, x.get(id)! + (h / 6) * ((k1.get(id) ?? 0) + 2 * (k2.get(id) ?? 0) + 2 * (k3.get(id) ?? 0) + (k4.get(id) ?? 0)));
    }
    this.state = next;
    this.t = t + h;
    this.steps++;
    // Outputs at the new time, so displays and scopes show the end of the step.
    this.evaluate(this.t, this.state, vars, true);
    if (this.steps % this.every === 0) this.record();
  }

  private record() {
    for (const [id, u] of this.sinks) {
      const node = this.plan?.order.find((n) => n.id === id);
      if (node?.kind !== "scope") continue;
      let tr = this.traces.get(id);
      if (!tr || tr.v.length !== u.length) this.traces.set(id, (tr = { t: [], v: u.map(() => []) }));
      tr.t.push(this.t);
      u.forEach((v, i) => tr!.v[i].push(v));
    }
    // Thin out: keep every other sample and record half as often from now on.
    const longest = Math.max(0, ...[...this.traces.values()].map((tr) => tr.t.length));
    if (longest > MAX_SAMPLES) {
      for (const tr of this.traces.values()) {
        tr.t = tr.t.filter((_, i) => i % 2 === 0);
        tr.v = tr.v.map((a) => a.filter((_, i) => i % 2 === 0));
      }
      this.every *= 2;
    }
  }
}
