import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import type { BlockType } from "./store";

export interface MenuEntry {
  id: string;
  label: string;
  icon: LucideIcon;
  hint?: string;
  /** Extra words the search matches (e.g. "latex" for Equation). */
  keywords?: string;
  /** Block type, for dragging the entry onto a canvas. */
  type?: BlockType;
  /** Block data on top of the type's defaults, e.g. a Control's style. */
  data?: Record<string, unknown>;
}

/**
 * The block picker: a searchable list that opens where the user is (double-click on the
 * canvas, "/" while typing, or the "+ Add" button). ↑ ↓ Enter pick, Esc closes. Entries
 * with a block type can also be dragged onto a canvas.
 */
export function BlockMenu({
  x,
  y,
  entries,
  onPick,
  onClose,
  onDragStart,
}: {
  x: number;
  y: number;
  entries: MenuEntry[];
  onPick: (e: MenuEntry) => void;
  onClose: () => void;
  onDragStart?: (e: MenuEntry, ev: React.DragEvent) => void;
}) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return entries;
    const starts = entries.filter((e) => e.label.toLowerCase().startsWith(s));
    const rest = entries.filter((e) => !starts.includes(e) && `${e.label} ${e.keywords ?? ""} ${e.hint ?? ""}`.toLowerCase().includes(s));
    return [...starts, ...rest];
  }, [q, entries]);

  useEffect(() => setI(0), [q]);

  // Keep the menu on screen: flip above the point when there's no room below.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    const top = y + h + 8 > window.innerHeight ? Math.max(8, y - h - 4) : y;
    const left = Math.max(8, Math.min(x, window.innerWidth - w - 8));
    setPos({ left, top });
  }, [x, y]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [onClose]);

  useEffect(() => {
    list.current?.querySelector(".bm-item.on")?.scrollIntoView({ block: "nearest" });
  }, [i]);

  return createPortal(
    <div ref={ref} className="popover block-menu" style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Add a block">
      <input
        className="bm-search"
        autoFocus
        placeholder="Search blocks…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setI((n) => Math.min(shown.length - 1, n + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setI((n) => Math.max(0, n - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (shown[i]) onPick(shown[i]);
          } else if (e.key === "Escape" || (e.key === "Backspace" && !q)) {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <div ref={list} className="bm-list" role="listbox">
        {shown.length === 0 && <div className="bm-empty mono muted">No block matches “{q}”</div>}
        {shown.map((e, n) => (
          <button
            key={e.id}
            role="option"
            aria-selected={n === i}
            className={`bm-item ${n === i ? "on" : ""}`}
            draggable={!!e.type && !!onDragStart}
            onDragStart={(ev) => onDragStart?.(e, ev)}
            onMouseEnter={() => setI(n)}
            onClick={() => onPick(e)}
          >
            <span className="bm-icon">
              <e.icon size={15} />
            </span>
            <span className="bm-text">
              <span className="bm-label">{e.label}</span>
              {e.hint && <span className="bm-hint">{e.hint}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
