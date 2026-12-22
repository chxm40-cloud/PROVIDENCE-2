/**
 * The Earth seen from low orbit, drawn in the same square pixels as PixelGlobe: a huge
 * globe whose limb curves across the screen, a sunrise just behind it, an atmosphere
 * glow along the horizon, stars above, and city lights (in the accent) on the night side.
 *
 * Latitude, base longitude and sunlight are fixed per screen cell, so they are worked
 * out once per resize; each frame only turns the globe (a longitude offset) and looks
 * the land mask up again. Pauses when hidden, like PixelGlobe.
 */
import { useEffect, useRef } from "react";
import { isLand, readColor } from "./PixelGlobe";

const DEG = Math.PI / 180;
const CELL = 5;
const FRAME_MS = 100;
const SPEED = 0.8; // degrees per second: a slow drift, not a spin
const TILT = 52 * DEG; // how far the view looks "down" onto the globe
/** Direction of the sun in view space (x right, y up, z towards the viewer): just behind the limb. */
const SUN = (() => {
  const v = [0.05, 0.45, -0.89];
  const l = Math.hypot(...v);
  return v.map((c) => c / l) as [number, number, number];
})();

/** Cheap stable hash in [0, 1) for a grid cell, so city lights don't move about. */
const hash = (a: number, b: number) => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

interface Cell {
  px: number;
  py: number;
  lat: number;
  lon: number;
  /** Sunlight, −1 (midnight) to 1 (noon). */
  sun: number;
  /** 0 at the limb, 1 facing the viewer: fades cells near the horizon into the atmosphere. */
  facing: number;
}

/** `paused` holds the picture still, for while something covers it. */
export function HorizonGlobe({ paused = false }: { paused?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const still = useRef(paused);
  still.current = paused;

  useEffect(() => {
    const canvas = ref.current!;
    const g = canvas.getContext("2d")!;
    let accent = readColor(canvas, "--accent");
    let faint = readColor(canvas, "--text-faint");
    const themeObs = new MutationObserver(() => {
      accent = readColor(canvas, "--accent");
      faint = readColor(canvas, "--text-faint");
    });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });

    let w = 0;
    let h = 0;
    let cx = 0;
    let cy = 0;
    let R = 0;
    let cells: Cell[] = [];
    let stars: { x: number; y: number; s: number; p: number }[] = [];
    let lon0 = -20;
    let last = performance.now();
    let timer = 0;

    const layout = () => {
      const dpr = window.devicePixelRatio || 1;
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      // A globe much wider than the screen, its top edge a little above the middle.
      R = Math.max(w, h) * 1.15;
      cx = w / 2;
      cy = h * 0.44 + R;
      const cosT = Math.cos(TILT);
      const sinT = Math.sin(TILT);
      cells = [];
      for (let py = 0; py < h; py += CELL) {
        for (let px = 0; px < w; px += CELL) {
          const x = (px + CELL / 2 - cx) / R;
          const y = (cy - py - CELL / 2) / R;
          const d2 = x * x + y * y;
          if (d2 > 1) continue;
          const z = Math.sqrt(1 - d2);
          // Undo the tilt (rotation about the x axis) to get globe coordinates.
          const y1 = y * cosT - z * sinT;
          const z1 = y * sinT + z * cosT;
          cells.push({
            px,
            py,
            lat: Math.asin(Math.max(-1, Math.min(1, y1))) / DEG,
            lon: Math.atan2(x, z1) / DEG,
            sun: x * SUN[0] + y * SUN[1] + z * SUN[2],
            facing: z,
          });
        }
      }
      stars = Array.from({ length: Math.round((w * h) / 9000) }, (_, i) => {
        const x = hash(i, 7) * w;
        const y = hash(i, 13) * h * 0.5;
        return { x, y, s: hash(i, 3) < 0.15 ? 2 : 1, p: hash(i, 29) * Math.PI * 2 };
      }).filter((s) => Math.hypot(s.x - cx, s.y - cy) > R + 6);
    };

    const sunX = () => cx + w * 0.04;
    const sunY = () => cy - Math.sqrt(Math.max(0, R * R - (sunX() - cx) ** 2)) - 4;

    const draw = (t: number) => {
      g.clearRect(0, 0, w, h);
      // Stars, twinkling slowly.
      for (const s of stars) {
        const a = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t / 900 + s.p));
        g.fillStyle = `rgba(255,255,255,${a.toFixed(2)})`;
        g.fillRect(Math.round(s.x), Math.round(s.y), s.s, s.s);
      }
      // Atmosphere: a glow above the limb (outside the globe only)...
      g.save();
      g.beginPath();
      g.rect(0, 0, w, h);
      g.arc(cx, cy, R, 0, Math.PI * 2);
      g.clip("evenodd");
      const atm = g.createRadialGradient(cx, cy, R, cx, cy, R + h * 0.12);
      atm.addColorStop(0, `rgba(${accent[0]},${accent[1]},${accent[2]},0.38)`);
      atm.addColorStop(0.25, `rgba(${accent[0]},${accent[1]},${accent[2]},0.12)`);
      atm.addColorStop(1, `rgba(${accent[0]},${accent[1]},${accent[2]},0)`);
      g.fillStyle = atm;
      g.fillRect(0, 0, w, h);
      g.restore();
      // ...and a thin haze just inside it, where the day side meets the horizon.
      const haze = g.createRadialGradient(cx, cy, R - h * 0.09, cx, cy, R);
      haze.addColorStop(0, `rgba(${accent[0]},${accent[1]},${accent[2]},0)`);
      haze.addColorStop(1, `rgba(${accent[0]},${accent[1]},${accent[2]},0.22)`);
      g.save();
      g.beginPath();
      g.arc(cx, cy, R, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = haze;
      g.fillRect(0, 0, w, h);
      g.restore();

      // The surface: lit land in the accent, oceans faint, the night side dark with city lights.
      const gap = 1;
      for (const c of cells) {
        const land = isLand(c.lat, c.lon + lon0);
        const day = Math.max(0, Math.min(1, (c.sun + 0.02) / 0.35));
        const edge = Math.min(1, c.facing * 5);
        let col: [number, number, number] = faint;
        let a: number;
        if (land) {
          col = accent;
          a = (0.12 + 0.78 * day) * edge;
          if (day < 0.35) {
            // City lights: a few land cells stay lit on the night side, in the globe's own colour.
            const lit = hash(Math.round(c.lat * 3), Math.round((c.lon + lon0) * 3)) < 0.07;
            if (lit) {
              const flick = 0.75 + 0.25 * Math.sin(t / 700 + c.px * 0.13);
              g.fillStyle = `rgba(${accent[0]},${accent[1]},${accent[2]},${((0.9 - day * 2) * flick * edge).toFixed(3)})`;
              g.fillRect(c.px, c.py, CELL - gap, CELL - gap);
              continue;
            }
          }
        } else {
          a = (0.05 + 0.2 * day) * edge;
        }
        if (a < 0.02) continue;
        g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${a.toFixed(3)})`;
        g.fillRect(c.px, c.py, CELL - gap, CELL - gap);
      }

      // A thin bright rim right on the horizon.
      g.save();
      g.beginPath();
      g.arc(cx, cy, R, Math.PI * 1.05, Math.PI * 1.95);
      g.strokeStyle = `rgba(${Math.min(255, accent[0] + 60)},${Math.min(255, accent[1] + 60)},${Math.min(255, accent[2] + 60)},0.7)`;
      g.lineWidth = 1.5;
      g.shadowColor = `rgb(${accent[0]},${accent[1]},${accent[2]})`;
      g.shadowBlur = 18;
      g.stroke();
      g.restore();

      // The sun, just rising over the limb, with a few slow rays.
      const sx = sunX();
      const sy = sunY();
      const glow = g.createRadialGradient(sx, sy, 0, sx, sy, Math.min(w, h) * 0.35);
      glow.addColorStop(0, "rgba(255,255,255,0.95)");
      glow.addColorStop(0.03, "rgba(255,240,200,0.9)");
      glow.addColorStop(0.12, `rgba(${accent[0]},${accent[1]},${accent[2]},0.35)`);
      glow.addColorStop(1, `rgba(${accent[0]},${accent[1]},${accent[2]},0)`);
      g.fillStyle = glow;
      g.fillRect(0, 0, w, h);
      g.save();
      g.translate(sx, sy);
      g.rotate(t / 60000);
      for (let i = 0; i < 12; i++) {
        g.rotate(Math.PI / 6);
        const len = Math.min(w, h) * (i % 2 ? 0.12 : 0.22);
        const ray = g.createLinearGradient(0, 0, len, 0);
        ray.addColorStop(0, "rgba(255,245,220,0.35)");
        ray.addColorStop(1, "rgba(255,245,220,0)");
        g.fillStyle = ray;
        g.fillRect(0, -0.6, len, 1.2);
      }
      g.restore();
    };

    const tick = () => {
      const now = performance.now();
      if (still.current) {
        last = now;
        return;
      }
      lon0 = (lon0 - ((now - last) / 1000) * SPEED) % 360;
      last = now;
      draw(now);
    };
    const start = () => {
      if (timer || document.hidden) return;
      last = performance.now();
      timer = window.setInterval(tick, FRAME_MS);
    };
    const stop = () => {
      clearInterval(timer);
      timer = 0;
    };
    const onVis = () => (document.hidden ? stop() : start());
    const ro = new ResizeObserver(() => {
      layout();
      draw(performance.now());
    });
    ro.observe(canvas);
    document.addEventListener("visibilitychange", onVis);
    layout();
    draw(performance.now());
    start();
    return () => {
      stop();
      ro.disconnect();
      themeObs.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return <canvas ref={ref} className="horizon-globe" aria-hidden />;
}
