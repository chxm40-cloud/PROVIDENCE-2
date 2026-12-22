import { useRef, useState } from "react";

/**
 * A height the user drags with a grip under the element, remembered per device under
 * `key`. Spread `grip` on the handle; double-click it to go back to the default.
 */
export function useDragHeight(key: string, initial: number, min = 120) {
  const [height, setHeight] = useState(() => Math.max(min, Number(localStorage.getItem(key)) || initial));
  const drag = useRef<{ y: number; h: number } | null>(null);
  const clamp = (h: number) => Math.round(Math.max(min, h));
  const keep = (h: number) => {
    setHeight(h);
    localStorage.setItem(key, String(h));
  };
  const grip = {
    role: "separator",
    "aria-orientation": "horizontal" as const,
    "aria-valuenow": height,
    "aria-valuemin": min,
    tabIndex: 0,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { y: e.clientY, h: height };
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag.current) setHeight(clamp(drag.current.h + e.clientY - drag.current.y));
    },
    onPointerUp: (e: React.PointerEvent) => {
      if (drag.current) keep(clamp(drag.current.h + e.clientY - drag.current.y));
      drag.current = null;
    },
    onPointerCancel: () => (drag.current = null),
    onDoubleClick: () => keep(initial),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      keep(clamp(height + (e.key === "ArrowDown" ? 24 : -24)));
    },
  };
  return { height, grip };
}
