/**
 * Small motion helpers: the lightbox grows out of the card you clicked, and lists slide
 * items to their new place when the order changes (FLIP). Both respect the Motion setting.
 */
import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionOn } from "./appearance";

/** Where the last press landed on something card-like, so a lightbox can open from there. */
let origin: { rect: DOMRect; at: number } | null = null;
const ORIGIN_SEL = ".g-card, .dblist-row, .feed-post, .tr, .board-card, .task-row, .home-row, [data-zoom-origin]";

if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      const el = (e.target as Element | null)?.closest?.(ORIGIN_SEL);
      origin = el ? { rect: el.getBoundingClientRect(), at: performance.now() } : null;
    },
    true,
  );
}

/** Animates `el` from the last pressed card to where it is now. Returns false when there was none. */
export function zoomFromOrigin(el: HTMLElement | null): boolean {
  const o = origin;
  origin = null;
  if (!el || !o || performance.now() - o.at > 1500 || !motionOn()) return false;
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height) return false;
  const sx = o.rect.width / to.width;
  const sy = o.rect.height / to.height;
  el.style.animation = "none";
  el.style.transformOrigin = "0 0";
  el.animate(
    [
      { transform: `translate(${o.rect.left - to.left}px, ${o.rect.top - to.top}px) scale(${sx}, ${sy})`, opacity: 0.35, borderRadius: "10px" },
      { transform: "none", opacity: 1 },
    ],
    { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" },
  );
  return true;
}

/**
 * Slides the children marked `data-flip="<id>"` from their old to their new spot whenever
 * `key` (usually the ids in order) changes.
 */
export function useFlip(ref: RefObject<HTMLElement | null>, key: string) {
  const last = useRef<Map<string, DOMRect>>(new Map());
  const lastKey = useRef(key);
  // Measured after every render, so a later reorder starts from where things really were.
  useLayoutEffect(() => {
    const changed = lastKey.current !== key;
    lastKey.current = key;
    const root = ref.current;
    if (!root) return;
    const now = new Map<string, DOMRect>();
    const els = root.querySelectorAll<HTMLElement>("[data-flip]");
    // Too many to animate smoothly: just remember where they are.
    const animate = changed && motionOn() && els.length <= 200 && last.current.size > 0;
    els.forEach((el) => {
      const id = el.dataset.flip!;
      const r = el.getBoundingClientRect();
      now.set(id, r);
      const was = last.current.get(id);
      if (!animate || !was) return;
      const dx = was.left - r.left;
      const dy = was.top - r.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
    last.current = now;
  });
}
