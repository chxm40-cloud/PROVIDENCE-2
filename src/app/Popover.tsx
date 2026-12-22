import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

interface Props {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  align?: "start" | "end";
  className?: string;
}

/** Floating panel anchored below an element. Closes on outside click and Escape. */
export function Popover({ anchor, open, onClose, children, width = 260, align = "start", className = "" }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = align === "end" ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, vw - width - 8));
    let top = r.bottom + 4;
    const below = vh - top - 8;
    if (below < 220 && r.top > below) top = Math.max(8, r.top - Math.min(420, r.top - 8) - 4);
    setPos({ left, top, maxH: Math.max(160, vh - top - 8) });
  }, [open, anchor, width, align]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      // Clicks inside a nested popover (rendered in its own portal) must not close us.
      if ((t as Element).closest?.(".popover")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Outer layers (lightbox, overlay panel) skip events that are already handled.
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose, anchor]);

  if (!open || !pos) return null;
  return createPortal(
    <div
      ref={ref}
      className={`popover ${className}`}
      style={{ left: pos.left, top: pos.top, width, maxHeight: pos.maxH }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger,
  active,
  right,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  active?: boolean;
  right?: ReactNode;
}) {
  return (
    <button className={`menu-item ${danger ? "danger" : ""} ${active ? "active" : ""}`} onClick={onClick}>
      {icon && <span className="mi-icon">{icon}</span>}
      <span className="mi-label">{children}</span>
      {right && <span className="mi-right">{right}</span>}
    </button>
  );
}
