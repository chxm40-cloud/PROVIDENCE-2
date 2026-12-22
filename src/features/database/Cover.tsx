import { COVER_ART, CoverArt } from "./CoverArt";
import { useRef, useState } from "react";
import { Image, Link2, Move, Trash2, Upload } from "lucide-react";
import { Popover } from "@/app/Popover";
import { uuidv7 } from "@/lib/ids";
import { assetUrl, saveAsset } from "@/lib/records";
import type { Cover } from "./types";

export const GRADIENTS: Record<string, string> = {
  dusk: "linear-gradient(135deg, #1f1c2c 0%, #928dab 100%)",
  ember: "linear-gradient(135deg, #3a1c0b 0%, #d4a72c 100%)",
  steel: "linear-gradient(135deg, #232526 0%, #6b7a8f 100%)",
  ocean: "linear-gradient(135deg, #0f2027 0%, #2c5364 60%, #4ca1af 100%)",
  forest: "linear-gradient(135deg, #0b3d2e 0%, #5a9e6f 100%)",
  sand: "linear-gradient(135deg, #e9dcc4 0%, #c8a96a 100%)",
  cobalt: "linear-gradient(135deg, #0b1d51 0%, #2563eb 100%)",
  rose: "linear-gradient(135deg, #42275a 0%, #c06c84 100%)",
  grid: "repeating-linear-gradient(0deg, transparent 0 23px, rgba(255,255,255,.08) 23px 24px), repeating-linear-gradient(90deg, transparent 0 23px, rgba(255,255,255,.08) 23px 24px), linear-gradient(135deg, #14161a, #2a2f38)",
  blueprint:
    "repeating-linear-gradient(0deg, transparent 0 19px, rgba(255,255,255,.12) 19px 20px), repeating-linear-gradient(90deg, transparent 0 19px, rgba(255,255,255,.12) 19px 20px), linear-gradient(135deg, #0d3b78, #1c5fae)",
};

export function coverStyle(cover: Cover): React.CSSProperties {
  // Drawings: a themed backdrop here, the lines come from <CoverArt> inside the cover.
  if (cover.kind === "art")
    return { position: "relative", overflow: "hidden", background: "radial-gradient(ellipse at 72% 55%, var(--accent-soft), transparent 70%), var(--bg-sunken)" };
  if (cover.kind === "gradient") return { background: GRADIENTS[cover.value] ?? GRADIENTS.steel };
  return {
    backgroundImage: `url("${assetUrl(cover.value)}")`,
    backgroundSize: "cover",
    backgroundPosition: `center ${cover.y}%`,
  };
}

/** Cover picker: gradients, upload or link. */
export function CoverPicker({ onPick }: { onPick: (c: Cover) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  return (
    <div className="editor pad">
      <div className="menu-label">Gradients</div>
      <div className="cover-grid">
        {Object.entries(GRADIENTS).map(([id, bg]) => (
          <button key={id} className="cover-swatch" style={{ background: bg }} title={id} onClick={() => onPick({ kind: "gradient", value: id, y: 50 })} />
        ))}
      </div>
      <div className="menu-label">Drawings · follow the theme and accent</div>
      <div className="cover-grid art">
        {COVER_ART.map((a) => (
          <button key={a.id} className="cover-swatch" style={coverStyle({ kind: "art", value: a.id, y: 50 })} title={a.name} onClick={() => onPick({ kind: "art", value: a.id, y: 50 })}>
            <CoverArt id={a.id} />
          </button>
        ))}
      </div>
      <div className="menu-label">Image</div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) onPick({ kind: "image", value: await saveAsset(f, uuidv7()), y: 50 });
        }}
      />
      <button className="btn wide" onClick={() => file.current?.click()}>
        <Upload size={14} /> Upload image
      </button>
      <div className="option-add">
        <Link2 size={14} className="muted" />
        <input
          className="input"
          placeholder="Paste an image link"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && /^https?:\/\//.test(url) && onPick({ kind: "image", value: url, y: 50 })}
        />
      </div>
    </div>
  );
}

interface Props {
  cover: Cover;
  onChange: (c: Cover | undefined) => void;
}

/** Page cover with change / reposition / remove, like Notion. */
export function CoverBanner({ cover, onChange }: Props) {
  const changeBtn = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const [repositioning, setRepositioning] = useState(false);
  const [y, setY] = useState(cover.y);
  const drag = useRef<{ startY: number; startPct: number; h: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!repositioning) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startPct: y, h: e.currentTarget.clientHeight };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    // Dragging the image down reveals its top, i.e. lowers the focus percentage.
    const delta = ((e.clientY - drag.current.startY) / drag.current.h) * 100;
    setY(Math.max(0, Math.min(100, drag.current.startPct - delta)));
  };
  const onPointerUp = () => (drag.current = null);

  const style = { ...coverStyle(cover), ...(cover.kind === "image" ? { backgroundPosition: `center ${y}%` } : {}) };

  return (
    <div
      className={`cover ${repositioning ? "repositioning" : ""}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {cover.kind === "art" && <CoverArt id={cover.value} />}
      {repositioning && <div className="cover-hint mono">Drag image to reposition</div>}
      <div className="cover-actions">
        {repositioning ? (
          <>
            <button
              className="btn small"
              onClick={() => {
                onChange({ ...cover, y: Math.round(y * 10) / 10 });
                setRepositioning(false);
              }}
            >
              Save position
            </button>
            <button
              className="btn small"
              onClick={() => {
                setY(cover.y);
                setRepositioning(false);
              }}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button ref={changeBtn} className="btn small" onClick={() => setPicking(true)}>
              <Image size={13} /> Change cover
            </button>
            {cover.kind === "image" && (
              <button className="btn small" onClick={() => setRepositioning(true)}>
                <Move size={13} /> Reposition
              </button>
            )}
            <button className="btn small" onClick={() => onChange(undefined)} title="Remove cover">
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>
      <Popover anchor={changeBtn} open={picking} onClose={() => setPicking(false)} width={320} align="end">
        <CoverPicker
          onPick={(c) => {
            setY(c.y);
            onChange(c);
            setPicking(false);
          }}
        />
      </Popover>
    </div>
  );
}
