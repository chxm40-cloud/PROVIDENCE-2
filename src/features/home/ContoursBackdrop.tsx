/**
 * A topographic map as a backdrop: the "Contours" cover drawn across the whole screen, with
 * the bands between the lines in a few faint tones, like camouflage. It follows the theme
 * and accent, and stands still: it is drawn once per size or theme change.
 */
import { useEffect, useRef } from "react";
import { readColor } from "./PixelGlobe";

/** Grid step for the height field, in px; lines are interpolated between grid points. */
const STEP = 5;
/** How far the map is zoomed out: higher shows more, smaller hills. */
const ZOOM = 2.4;
/** Height between two contour lines (the field runs roughly 0 to 1). */
const LEVEL = 0.07;
/** Every so many lines one is drawn stronger, in the accent. */
const MAJOR = 4;
/** Fill strength per band, repeating: the camouflage. */
const TONES = [0, 0.07, 0.025, 0.11];

/** Stable pseudo-random value in [0, 1) for a lattice point. */
const lattice = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263 + 1013) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function noise(x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = smooth(x - x0);
  const v = smooth(y - y0);
  const top = lattice(x0, y0) * (1 - u) + lattice(x0 + 1, y0) * u;
  const bottom = lattice(x0, y0 + 1) * (1 - u) + lattice(x0 + 1, y0 + 1) * u;
  return top * (1 - v) + bottom * v;
}
/** Turned and bent a little, so the noise's own square grid doesn't show in the lines. */
const height = (x: number, y: number) => {
  const a = x * 0.83 - y * 0.56 + 1000;
  const b = x * 0.56 + y * 0.83 + 1000;
  const bend = 90 * noise(a / 210 + 80, b / 210);
  return 0.74 * noise((a + bend) / 300, (b - bend) / 240) + 0.26 * noise(a / 130 + 40, b / 110 + 40);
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
      const accent = readColor(canvas, "--accent");
      const faint = readColor(canvas, "--text-faint");

      const cols = Math.ceil(w / STEP) + 1;
      const rows = Math.ceil(h / STEP) + 1;
      const field = new Float32Array(cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) field[j * cols + i] = height(i * STEP * ZOOM, j * STEP * ZOOM);

      // The bands, one pixel at a time from the interpolated field.
      const img = new ImageData(w, h);
      for (let y = 0; y < h; y++) {
        const j = Math.floor(y / STEP);
        const v = y / STEP - j;
        for (let x = 0; x < w; x++) {
          const i = Math.floor(x / STEP);
          const u = x / STEP - i;
          const k = j * cols + i;
          const f = (field[k] * (1 - u) + field[k + 1] * u) * (1 - v) + (field[k + cols] * (1 - u) + field[k + cols + 1] * u) * v;
          const band = Math.floor(f / LEVEL) % TONES.length;
          const c = band === 3 ? accent : faint;
          const o = (y * w + x) * 4;
          img.data[o] = c[0];
          img.data[o + 1] = c[1];
          img.data[o + 2] = c[2];
          img.data[o + 3] = TONES[band] * 255;
        }
      }
      const bands = document.createElement("canvas");
      bands.width = w;
      bands.height = h;
      bands.getContext("2d")!.putImageData(img, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.drawImage(bands, 0, 0, w, h);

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
      g.lineCap = "round";
      g.strokeStyle = `rgba(${faint.join(",")},0.45)`;
      g.lineWidth = 1;
      g.stroke(minor);
      g.strokeStyle = `rgba(${accent.join(",")},0.55)`;
      g.lineWidth = 1.2;
      g.stroke(major);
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
