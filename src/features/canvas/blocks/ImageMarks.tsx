import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Circle, MoveUpRight, Square, Type, Undo2, Trash2 } from "lucide-react";
import { shortId } from "@/lib/ids";

/** One annotation, in fractions of the image's own width and height (so it stays put when the block resizes). */
export interface Mark {
  id: string;
  kind: "arrow" | "circle" | "box" | "text";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  text?: string;
}

type Tool = Mark["kind"];
const COLORS = ["#e5484d", "#f5b82e", "#3b82f6", "#22c55e", "#ffffff", "#111111"];
const TOOLS: { id: Tool; label: string; icon: typeof Circle }[] = [
  { id: "arrow", label: "Arrow", icon: MoveUpRight },
  { id: "circle", label: "Circle", icon: Circle },
  { id: "box", label: "Box", icon: Square },
  { id: "text", label: "Label", icon: Type },
];

/** Where the image actually sits inside its box, for object-fit cover or contain. */
function placement(box: { w: number; h: number }, nat: { w: number; h: number }, fit: "cover" | "contain") {
  if (!nat.w || !nat.h || !box.w || !box.h) return { s: 0, ox: 0, oy: 0, w: 0, h: 0 };
  const s = fit === "cover" ? Math.max(box.w / nat.w, box.h / nat.h) : Math.min(box.w / nat.w, box.h / nat.h);
  const w = nat.w * s;
  const h = nat.h * s;
  return { s, ox: (box.w - w) / 2, oy: (box.h - h) / 2, w, h };
}

/**
 * The image with its annotations drawn over it. With `editing` on, drag to draw the
 * chosen shape, click to place a label; the toolbar has colour, undo and done.
 */
export function MarkedImage({
  src,
  alt,
  fit,
  marks,
  editing,
  onChange,
  onDone,
  onOpen,
}: {
  src: string;
  alt: string;
  fit: "cover" | "contain";
  marks: Mark[];
  editing: boolean;
  onChange: (m: Mark[]) => void;
  onDone: () => void;
  onOpen: () => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [nat, setNat] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState(COLORS[0]);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [labeling, setLabeling] = useState<Mark | null>(null);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!editing) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !labeling) {
        e.preventDefault();
        e.stopPropagation();
        onDone();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [editing, labeling, onDone]);

  const p = placement(box, nat, fit);
  const toPx = (fx: number, fy: number) => ({ x: p.ox + fx * p.w, y: p.oy + fy * p.h });
  const toFrac = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - p.ox) / (p.w || 1), y: (e.clientY - r.top - p.oy) / (p.h || 1) };
  };

  const down = (e: React.PointerEvent) => {
    if (!editing || e.button !== 0) return;
    e.stopPropagation();
    // Keep focus where it lands (the label input) instead of the default focus change.
    e.preventDefault();
    const f = toFrac(e);
    if (tool === "text") {
      setLabeling({ id: shortId(), kind: "text", x1: f.x, y1: f.y, x2: f.x, y2: f.y, color, text: "" });
      return;
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDraft({ id: shortId(), kind: tool, x1: f.x, y1: f.y, x2: f.x, y2: f.y, color });
  };
  const move = (e: React.PointerEvent) => {
    if (!draft) return;
    const f = toFrac(e);
    setDraft({ ...draft, x2: f.x, y2: f.y });
  };
  const up = () => {
    if (!draft) return;
    const a = toPx(draft.x1, draft.y1);
    const b = toPx(draft.x2, draft.y2);
    if (Math.hypot(b.x - a.x, b.y - a.y) > 6) onChange([...marks, draft]);
    setDraft(null);
  };
  const commitLabel = (text: string) => {
    if (labeling && text.trim()) onChange([...marks, { ...labeling, text: text.trim() }]);
    setLabeling(null);
  };

  const draw = (m: Mark) => {
    const a = toPx(m.x1, m.y1);
    const b = toPx(m.x2, m.y2);
    const common = { stroke: m.color, strokeWidth: 2.5, fill: "none", strokeLinecap: "round" as const };
    switch (m.kind) {
      case "arrow": {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const len = 12;
        const h1 = { x: b.x - len * Math.cos(ang - 0.45), y: b.y - len * Math.sin(ang - 0.45) };
        const h2 = { x: b.x - len * Math.cos(ang + 0.45), y: b.y - len * Math.sin(ang + 0.45) };
        return (
          <g key={m.id}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} {...common} />
            <polyline points={`${h1.x},${h1.y} ${b.x},${b.y} ${h2.x},${h2.y}`} {...common} strokeLinejoin="round" />
          </g>
        );
      }
      case "circle":
        return <ellipse key={m.id} cx={(a.x + b.x) / 2} cy={(a.y + b.y) / 2} rx={Math.abs(b.x - a.x) / 2} ry={Math.abs(b.y - a.y) / 2} {...common} />;
      case "box":
        return <rect key={m.id} x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} rx={3} {...common} />;
      case "text":
        return (
          <text key={m.id} x={a.x} y={a.y} fill={m.color} className="mark-label" dominantBaseline="middle">
            {m.text}
          </text>
        );
    }
  };

  const lp = labeling && toPx(labeling.x1, labeling.y1);

  return (
    <div ref={wrap} className={`marked-img ${editing ? "editing" : ""}`}>
      <img
        src={src}
        alt={alt}
        style={{ objectFit: fit }}
        draggable={false}
        title={editing ? undefined : "Double-click for full screen"}
        onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        onDoubleClick={() => !editing && onOpen()}
      />
      {(marks.length > 0 || editing) && (
        <svg className="marks" width={box.w} height={box.h} onPointerDown={down} onPointerMove={move} onPointerUp={up} aria-label="Annotations">
          {marks.map(draw)}
          {draft && draw(draft)}
        </svg>
      )}
      {lp && (
        <input
          className="mark-input"
          autoFocus
          style={{ left: lp.x, top: lp.y, color: labeling!.color }}
          placeholder="Label"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commitLabel(e.currentTarget.value);
            if (e.key === "Escape") setLabeling(null);
          }}
          onBlur={(e) => commitLabel(e.target.value)}
        />
      )}
      {editing && (
        <div className="marks-bar" onPointerDown={(e) => e.stopPropagation()}>
          {TOOLS.map((t) => (
            <button key={t.id} className={`icon-btn tiny ${tool === t.id ? "on" : ""}`} title={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
              <t.icon size={12} />
            </button>
          ))}
          <span className="marks-sep" />
          {COLORS.map((c) => (
            <button key={c} className={`mark-swatch ${color === c ? "on" : ""}`} style={{ background: c }} title="Colour" aria-label={`Colour ${c}`} onClick={() => setColor(c)} />
          ))}
          <span className="marks-sep" />
          <button className="icon-btn tiny" title="Undo last" disabled={!marks.length} onClick={() => onChange(marks.slice(0, -1))}>
            <Undo2 size={12} />
          </button>
          <button className="icon-btn tiny" title="Clear all" disabled={!marks.length} onClick={() => onChange([])}>
            <Trash2 size={12} />
          </button>
          <button className="icon-btn tiny on" title="Done (Esc)" onClick={onDone}>
            <Check size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
