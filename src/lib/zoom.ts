/**
 * App-wide zoom: Ctrl + scroll wheel (or Ctrl + = / Ctrl + -) zooms the whole window,
 * Ctrl + 0 resets to 100%. Uses the webview's own zoom, so layout, hit-testing and
 * every block scale together exactly as browser zoom does; nothing is scaled per component.
 *
 * In a plain browser (`pnpm dev`) the browser's built-in zoom already does this, so we
 * leave those keys alone there. The level is kept in localStorage and shared by all
 * PROVIDENCE windows (main, sidebar, panel).
 */
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isTauri } from "./backend";

const LS_KEY = "providence.zoom";
/** The same stops browsers use, so each notch feels familiar. */
const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

let level = 1;

const read = () => {
  const n = Number(localStorage.getItem(LS_KEY));
  return Number.isFinite(n) && n >= STEPS[0] && n <= STEPS[STEPS.length - 1] ? n : 1;
};

/** The next stop up (dir 1) or down (dir -1) from the current level. */
export function nextZoom(cur: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > cur + 1e-3) ?? STEPS[STEPS.length - 1];
  return [...STEPS].reverse().find((s) => s < cur - 1e-3) ?? STEPS[0];
}

function apply(z: number, announce: boolean) {
  level = z;
  getCurrentWebview()
    .setZoom(z)
    .catch((e) => console.warn("zoom unavailable", e));
  if (announce) showBadge(z);
}

function set(z: number) {
  if (Math.abs(z - level) < 1e-3) return showBadge(z);
  if (z === 1) localStorage.removeItem(LS_KEY);
  else localStorage.setItem(LS_KEY, String(z));
  apply(z, true);
}

// A small "110%" badge so the user sees what happened; fades after a moment.
let badge: HTMLDivElement | null = null;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
function showBadge(z: number) {
  if (!badge) {
    badge = document.createElement("div");
    badge.className = "zoom-badge";
    badge.setAttribute("role", "status");
    badge.title = "Ctrl + 0 resets";
    document.body.appendChild(badge);
  }
  badge.textContent = `${Math.round(z * 100)}%`;
  badge.classList.add("on");
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => badge?.classList.remove("on"), 1200);
}

/** Install the zoom shortcuts once, at startup. */
export function installZoom() {
  if (!isTauri) return;
  level = read();
  if (level !== 1) apply(level, false);

  // Capture phase on window, so Ctrl + wheel over the simulator or a graph zooms the
  // app rather than also zooming that block's own view.
  let acc = 0;
  window.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      // Trackpads send many small deltas; step once per ~100px of travel.
      acc += e.deltaMode === 0 ? e.deltaY : e.deltaY * 40;
      if (Math.abs(acc) < 50) return;
      const dir = acc > 0 ? -1 : 1;
      acc = 0;
      set(nextZoom(level, dir));
    },
    { passive: false, capture: true },
  );

  window.addEventListener(
    "keydown",
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === "0" || e.code === "Numpad0") set(1);
      else if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") set(nextZoom(level, 1));
      else if (e.key === "-" || e.code === "NumpadSubtract") set(nextZoom(level, -1));
      else return;
      e.preventDefault();
    },
    { capture: true },
  );

  // Another PROVIDENCE window changed the level.
  window.addEventListener("storage", (e) => {
    if (e.key === LS_KEY) apply(read(), false);
  });
}
