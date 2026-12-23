/**
 * A topographic map as a backdrop: thin, faint contour lines close together, with survey
 * crosses and dashed grid lines over them. It follows the theme, and stands still: it is
 * drawn once per size or theme change. The hills don't repeat, however wide the screen.
 */
import { useEffect, useRef } from "react";
import { readColor } from "./PixelGlobe";

/** Grid step for the height field, in px; lines are interpolated between grid points. */
const STEP = 4;
/** Height between two contour lines (the field runs roughly 0 to 1). */
const LEVEL = 0.033;
/** Every so many lines one is drawn a little stronger. */
const MAJOR = 4;
/** Distance between survey marks, in px. Every third row and column is a dashed line instead. */
const GRID = 134;
const GRID_AT = { x: 45, y: 35 };
const CROSS = 8;

/** Stable pseudo-random value in [0, 1) for a lattice point. */
const lattice = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263 + 1013) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = smooth(x - x0);
  const v = smooth(y - y0);
  const top = lattice(x0, y0) * (1 - u) + lattice(x0 + 1, y0) * u;
  const bottom = lattice(x0, y0 + 1) * (1 - u) + lattice(x0 + 1, y0 + 1) * u;
  return top * (1 - v) + bottom * v;
}
/**
 * Hills, smaller ones on top, and a fine grain that makes the lines a bit rugged. Turned and
 * bent a little, so the noise's own square grid doesn't show.
 */
const height = (x: number, y: number) => {
  const a = x * 0.83 - y * 0.56 + 5000;
  const b = x * 0.56 + y * 0.83 + 5000;
  const bend = 70 * noise(a / 160 + 80, b / 160);
  return 0.78 * noise((a + bend) / 165, (b - bend) / 135) + 0.2 * noise(a / 62 + 40, b / 55 + 40) + 0.02 * noise(a / 11, b / 11);
};

export function ContoursBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext("2d")!;

    const draw = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ink = readColor(canvas, "--text-muted").join(",");

      const cols = Math.ceil(w / STEP) + 1;
      const rows = Math.ceil(h / STEP) + 1;
      const field = new Float32Array(cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) field[j * cols + i] = height(i * STEP, j * STEP);

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      // The lines: marching squares, joining where a level crosses each cell's edges.
      const minor = new Path2D();
      const major = new Path2D();
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols - 1; i++) {
          const k = j * cols + i;
          const a = field[k];
          const b = field[k + 1];
          const c = field[k + cols + 1];
          const d = field[k + cols];
          const from = Math.floor(Math.min(a, b, c, d) / LEVEL) + 1;
          const to = Math.floor(Math.max(a, b, c, d) / LEVEL);
          for (let n = from; n <= to; n++) {
            const l = n * LEVEL;
            const pts: number[] = [];
            if (a < l !== b < l) pts.push(i + (l - a) / (b - a), j);
            if (b < l !== c < l) pts.push(i + 1, j + (l - b) / (c - b));
            if (d < l !== c < l) pts.push(i + (l - d) / (c - d), j + 1);
            if (a < l !== d < l) pts.push(i, j + (l - a) / (d - a));
            const path = n % MAJOR === 0 ? major : minor;
            for (let p = 0; p + 3 < pts.length; p += 4) {
              path.moveTo(pts[p] * STEP, pts[p + 1] * STEP);
              path.lineTo(pts[p + 2] * STEP, pts[p + 3] * STEP);
            }
          }
        }
      }
      g.lineWidth = 0.8;
      g.strokeStyle = `rgba(${ink},0.13)`;
      g.stroke(minor);
      g.strokeStyle = `rgba(${ink},0.24)`;
      g.stroke(major);

      // The survey grid: dashed lines, and crosses where the other rows and columns meet.
      const dashed = new Path2D();
      const crosses = new Path2D();
      const isLine = (n: number) => n % 3 === 2;
      for (let c = 0, x = GRID_AT.x + 0.5; x < w; c++, x += GRID) {
        if (isLine(c)) {
          dashed.moveTo(x, 0);
          dashed.lineTo(x, h);
          continue;
        }
        for (let r = 0, y = GRID_AT.y + 0.5; y < h; r++, y += GRID) {
          if (isLine(r)) continue;
          crosses.moveTo(x - CROSS, y);
          crosses.lineTo(x + CROSS, y);
          crosses.moveTo(x, y - CROSS);
          crosses.lineTo(x, y + CROSS);
        }
      }
      for (let y = GRID_AT.y + 0.5 + 2 * GRID; y < h; y += 3 * GRID) {
        dashed.moveTo(0, y);
        dashed.lineTo(w, y);
      }
      g.lineWidth = 1;
      g.strokeStyle = `rgba(${ink},0.36)`;
      g.stroke(crosses);
      g.setLineDash([6, 4]);
      g.strokeStyle = `rgba(${ink},0.26)`;
      g.stroke(dashed);
      g.setLineDash([]);
    };

    // Wait for a resize to settle, so dragging the window edge stays smooth.
    let timer = 0;
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(draw, 80);
    };
    const themeObs = new MutationObserver(later);
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    let first = true;
    const ro = new ResizeObserver(() => {
      if (!first) later();
      first = false;
    });
    ro.observe(canvas);
    draw();
    return () => {
      clearTimeout(timer);
      ro.disconnect();
      themeObs.disconnect();
    };
  }, []);

  return <canvas ref={ref} className="horizon-globe" aria-hidden />;
}
