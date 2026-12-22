import { useEffect, useRef, type RefObject } from "react";

/**
 * Wheel handler that keeps the page from scrolling while the pointer is over `ref`.
 * React's own `onWheel` is passive, so it can't call preventDefault; this attaches a
 * native, non-passive listener instead. The latest `handler` is always used.
 */
export function useWheel<T extends HTMLElement | SVGElement>(ref: RefObject<T | null>, handler: (e: WheelEvent) => void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      latest.current(e);
    };
    el.addEventListener("wheel", onWheel as EventListener, { passive: false });
    return () => el.removeEventListener("wheel", onWheel as EventListener);
  }, [ref]);
}
