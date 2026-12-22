/**
 * A slowly rotating globe drawn as a grid of square pixels. Each screen cell is
 * projected back onto the sphere (orthographic) and sampled against a 1° land
 * mask. Purely decorative: it pauses when the window is hidden or the globe is
 * scrolled out of view, and redraws at ~20 fps to stay cheap.
 */
import { useEffect, useRef } from "react";
import { LAND_B64, LAND_H, LAND_W } from "./landmask";

const MASK = (() => {
  const bin = atob(LAND_B64);
  const out = new Uint8Array(LAND_W * LAND_H);
  for (let i = 0; i < out.length; i++) out[i] = (bin.charCodeAt(i >> 3) >> (i & 7)) & 1;
  return out;
})();

const DEG = Math.PI / 180;
const TILT = -18 * DEG; // tip the north pole towards the viewer
const SPEED = 7; // degrees per second
const FRAME_MS = 50;

export function isLand(lat: number, lon: number): boolean {
  let x = Math.floor(lon + 180) % 360;
  if (x < 0) x += 360;
  const y = Math.min(LAND_H - 1, Math.max(0, Math.floor(90 - lat)));
  return MASK[y * LAND_W + x] === 1;
}

export function readColor(el: Element, name: string): [number, number, number] {
  const raw = getComputedStyle(el).getPropertyValue(name).trim();
  const probe = document.createElement("canvas").getContext("2d")!;
  probe.fillStyle = raw || "#888";
  const hex = probe.fillStyle as string; // normalised to #rrggbb or rgba()
  if (hex.startsWith("#")) return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const m = hex.match(/[\d.]+/g) ?? ["136", "136", "136"];
  return [Number(m[0]), Number(m[1]), Number(m[2])];
}

export function PixelGlobe({ size = 260, cell = 5, marker, paused = false }: { size?: number; cell?: number; paused?: boolean; marker?: { lat: number; lon: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const still = useRef(paused);
  still.current = paused;

  useEffect(() => {
    const canvas = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const g = canvas.getContext("2d")!;
    g.scale(dpr, dpr);

    const n = Math.floor(size / cell);
    const r = n / 2;
    let accent = readColor(canvas, "--accent");
    let faint = readColor(canvas, "--text-faint");
    let lon0 = marker ? marker.lon : 0;
    let last = performance.now();
    let visible = true;
    let timer = 0;

    const themeObs = new MutationObserver(() => {
      accent = readColor(canvas, "--accent");
      faint = readColor(canvas, "--text-faint");
    });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const cosT = Math.cos(TILT);
    const sinT = Math.sin(TILT);

    const draw = () => {
      g.clearRect(0, 0, size, size);
      const gap = cell > 3 ? 1 : 0;
      for (let j = 0; j < n; j++) {
        const y = (r - j - 0.5) / r;
        for (let i = 0; i < n; i++) {
          const x = (i + 0.5 - r) / r;
          const d2 = x * x + y * y;
          if (d2 > 1) continue;
          const z = Math.sqrt(1 - d2);
          // undo the tilt (rotation about the x axis)
          const y1 = y * cosT - z * sinT;
          const z1 = y * sinT + z * cosT;
          const lat = Math.asin(Math.max(-1, Math.min(1, y1))) / DEG;
          const lon = Math.atan2(x, z1) / DEG + lon0;
          const shade = 0.35 + 0.65 * z;
          let c: [number, number, number];
          let a: number;
          if (isLand(lat, lon)) {
            c = accent;
            a = shade;
          } else {
            c = faint;
            a = 0.18 * shade;
          }
          g.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;
          g.fillRect(i * cell, j * cell, cell - gap, cell - gap);
        }
      }
      if (marker) {
        // project the marker forward: rotate by -lon0, then tilt
        const la = marker.lat * DEG;
        const lo = (marker.lon - lon0) * DEG;
        const mx = Math.cos(la) * Math.sin(lo);
        const my = Math.sin(la);
        const mz = Math.cos(la) * Math.cos(lo);
        const y2 = my * cosT + mz * sinT;
        const z2 = -my * sinT + mz * cosT;
        if (z2 > 0) {
          const px = Math.floor(r + mx * r) * cell;
          const py = Math.floor(r - y2 * r) * cell;
          g.fillStyle = "rgba(255,255,255,0.95)";
          g.fillRect(px - cell, py - cell, cell * 3 - 1, cell * 3 - 1);
          g.fillStyle = `rgb(${accent[0]},${accent[1]},${accent[2]})`;
          g.fillRect(px, py, cell - 1, cell - 1);
        }
      }
    };

    const tick = () => {
      const now = performance.now();
      if (still.current) {
        last = now;
        return;
      }
      lon0 = (lon0 - ((now - last) / 1000) * SPEED) % 360;
      last = now;
      draw();
    };
    const start = () => {
      if (timer || !visible || document.hidden) return;
      last = performance.now();
      timer = window.setInterval(tick, FRAME_MS);
    };
    const stop = () => {
      clearInterval(timer);
      timer = 0;
    };
    const onVis = () => (document.hidden ? stop() : start());
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
      else stop();
    });
    io.observe(canvas);
    document.addEventListener("visibilitychange", onVis);
    draw();
    start();
    return () => {
      stop();
      io.disconnect();
      themeObs.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [size, cell, marker?.lat, marker?.lon]);

  return <canvas ref={ref} className="pixel-globe" style={{ width: size, height: size }} aria-hidden />;
}
