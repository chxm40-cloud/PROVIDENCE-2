/**
 * Floating settings panel for one simulator block, opened by double-clicking it. Sits
 * beside the block (or under it when there's no room), follows it while the diagram
 * pans or zooms, and closes on Escape or any press outside it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface Props {
  /** Block edges in viewport pixels. */
  anchor: { left: number; right: number; top: number };
  title: string;
  hint: string;
  onClose: () => void;
  children: ReactNode;
}

const W = 280;
const GAP = 10;

export function SimPopover({ anchor, title, hint, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(200);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close.current();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), close.current());
    // Next tick, so the double-click that opened it doesn't close it.
    const t = setTimeout(() => window.addEventListener("pointerdown", onDown, true), 0);
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (ref.current) setH(ref.current.offsetHeight);
  });

  // Right of the block if it fits, else left of it; kept inside the window.
  const left = anchor.right + GAP + W < window.innerWidth - 8 ? anchor.right + GAP : Math.max(8, anchor.left - GAP - W);
  const top = Math.max(8, Math.min(anchor.top, window.innerHeight - h - 8));

  return createPortal(
    <div ref={ref} className="sim-pop" style={{ left, top, width: W }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="sim-pop-head">
        <span className="sim-kind">{title}</span>
        <button className="icon-btn tiny" onClick={onClose} title="Close (Esc)">
          <X size={12} />
        </button>
      </div>
      <div className="sim-pop-hint muted">{hint}</div>
      <div className="sim-pop-body">{children}</div>
    </div>,
    document.body,
  );
}
