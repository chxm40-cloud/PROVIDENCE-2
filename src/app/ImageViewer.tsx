import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, X } from "lucide-react";
import { useWheel } from "@/lib/useWheel";

interface Props {
  src: string;
  caption?: string;
  onClose: () => void;
}

/**
 * Full-screen image viewer. Scroll to zoom around the pointer, drag to pan,
 * double-click to reset; Esc or a click on the dark backdrop closes it.
 */
export function ImageViewer({ src, caption, onClose }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [v, setV] = useState({ k: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  useEffect(() => {
    // Capture phase: keys stop here, so the page lightbox behind doesn't close or
    // flip pages while the viewer is open.
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useWheel(stage, (e) => {
    const r = stage.current!.getBoundingClientRect();
    // Pointer relative to the stage centre, where the image's transform origin sits.
    const px = e.clientX - r.left - r.width / 2;
    const py = e.clientY - r.top - r.height / 2;
    setV((o) => {
      const k = Math.min(20, Math.max(0.2, o.k * (e.deltaY > 0 ? 1 / 1.15 : 1.15)));
      const f = k / o.k;
      return { k, x: px - (px - o.x) * f, y: py - (py - o.y) * f };
    });
  });

  return createPortal(
    <div className="img-lb" role="dialog" aria-label={caption || "Image"}>
      <div
        ref={stage}
        className={`img-lb-stage ${drag.current ? "dragging" : ""}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
          if (d.moved) setV((o) => ({ ...o, x: d.vx + dx, y: d.vy + dy }));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          // A plain click outside the picture closes; a drag or a click on it doesn't.
          if (d && !d.moved && (e.target as HTMLElement).tagName !== "IMG") onClose();
        }}
        onDoubleClick={() => setV({ k: 1, x: 0, y: 0 })}
      >
        <img
          src={src}
          alt={caption ?? ""}
          draggable={false}
          style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})` }}
        />
      </div>
      <div className="img-lb-bar mono">
        {caption && <span className="img-lb-caption">{caption}</span>}
        <span className="muted">{Math.round(v.k * 100)}% · scroll to zoom · drag to pan · Esc closes</span>
        <button className="icon-btn" title="Reset zoom (double-click)" onClick={() => setV({ k: 1, x: 0, y: 0 })}>
          <RotateCcw size={13} />
        </button>
        <button className="icon-btn" title="Close (Esc)" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
