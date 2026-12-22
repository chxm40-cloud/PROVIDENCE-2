/**
 * Small drawings of the simulator blocks: the line icons drawn inside source and
 * nonlinear blocks, and the short glyphs shown next to every block in the picker.
 */
import type { SimKind } from "./engine";

/** Small line drawings for source and nonlinear blocks, in a unit box (0..1, y up). */
export const ICONS: Partial<Record<SimKind, string>> = {
  step: "0,0.2 0.45,0.2 0.45,0.8 1,0.8",
  saturation: "0,0.15 0.3,0.15 0.7,0.85 1,0.85",
  sine: Array.from({ length: 21 }, (_, i) => `${i / 20},${0.5 + 0.38 * Math.sin((i / 20) * 2 * Math.PI)}`).join(" "),
  ramp: "0,0.15 0.3,0.15 1,0.85",
  pulse: "0,0.15 0.15,0.15 0.15,0.85 0.4,0.85 0.4,0.15 0.6,0.15 0.6,0.85 0.85,0.85 0.85,0.15 1,0.15",
  deadzone: "0,0.1 0.35,0.5 0.65,0.5 1,0.9",
  relay: "0,0.2 0.65,0.2 0.65,0.8 1,0.8 0.35,0.8 0.35,0.2",
  friction: "0,0.1 0.5,0.34 0.5,0.66 1,0.9",
  lookup: "0,0.15 0.25,0.3 0.5,0.35 0.75,0.7 1,0.85",
};

/** Icons only the picker shows (on the diagram these blocks draw their own content). */
const PICKER_ICONS: Partial<Record<SimKind, string>> = {
  scope: "0,0.3 0.2,0.7 0.4,0.45 0.6,0.8 0.8,0.35 1,0.6",
  integrator: "0,0.15 0.5,0.5 1,0.85",
  mux: "0,0.85 0.45,0.5 0,0.15 0.45,0.5 1,0.5",
  demux: "0,0.5 0.55,0.5 1,0.85 0.55,0.5 1,0.15",
};

/** Short text glyph per block for the picker, for blocks without a line icon. */
const PICKER_GLYPHS: Partial<Record<SimKind, string>> = {
  const: "1",
  input: "x›",
  output: "›x",
  clock: "t",
  goto: "›[ ]",
  from: "[ ]›",
  gain: "×k",
  sum: "Σ",
  product: "×",
  fcn: "f(u)",
  derivative: "d/dt",
  delay: "z⁻¹",
  lag: "PT1",
  pid: "PID",
  tf: "N/D",
  relop: "≥",
  switch: "⇄",
  minmax: "max",
  ratelimit: "⟋",
  subsystem: "⧉",
  inport: "In",
  outport: "Out",
  math: "f",
};

/** What the picker draws for a catalog entry: a polyline in a unit box, or a short glyph. */
export function pickerIcon(kind: SimKind, p?: Record<string, string | number>, mathGlyph?: string): { line?: string; text?: string } {
  const line = ICONS[kind] ?? PICKER_ICONS[kind];
  if (line) return { line };
  if (kind === "math" && mathGlyph) return { text: mathGlyph };
  if (kind === "minmax" && p?.op === "min") return { text: "min" };
  if (kind === "integrator") return { text: "∫" };
  return { text: PICKER_GLYPHS[kind] ?? "·" };
}
