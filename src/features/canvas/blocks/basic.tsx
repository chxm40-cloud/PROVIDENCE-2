import { useRef, useState } from "react";
import { useEditing } from "../editing";
import { Check, ExternalLink, Globe, ImagePlus, Link2, PenLine, Plus, Trash2, X } from "lucide-react";
import { openExternal } from "@/lib/backend";
import { shortId, uuidv7 } from "@/lib/ids";
import { assetUrl, saveAsset } from "@/lib/records";
import { useCanvas, type Block } from "../store";
import type { OptionColor } from "@/features/database/types";
import { Icon } from "@/app/Icon";
import { IconPopover } from "@/app/IconPicker";
import { ImageViewer } from "@/app/ImageViewer";
import { MarkedImage, type Mark } from "./ImageMarks";

// ── Progress tracker ─────────────────────────────────────────────────────────

interface Item {
  id: string;
  text: string;
  done: boolean;
}

export function ProgressBlock({ block }: { block: Block<{ title?: string; items?: Item[] }> }) {
  const setData = useCanvas((s) => s.setData);
  const items = block.data.items ?? [];
  const [draft, setDraft] = useState("");
  const done = items.filter((i) => i.done).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const setItems = (next: Item[]) => setData(block.id, { items: next });

  return (
    <div className="blk-pad progress-block">
      <div className="pb-head">
        <input
          className="blk-title"
          placeholder="Progress"
          defaultValue={block.data.title ?? ""}
          onBlur={(e) => setData(block.id, { title: e.target.value })}
        />
        <span className="mono muted">
          {done}/{items.length} · {pct}%
        </span>
      </div>
      <div className={`pb-bar ${pct === 100 ? "full" : ""}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="pb-items">
        {items.map((it) => (
          <div className={`pb-item ${it.done ? "done" : ""}`} key={it.id}>
            <button
              className={`checkbox ${it.done ? "on" : ""}`}
              onClick={() => setItems(items.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)))}
              aria-label={it.done ? "Mark not done" : "Mark done"}
            >
              {it.done && <Check size={11} strokeWidth={3} />}
            </button>
            <input
              defaultValue={it.text}
              onBlur={(e) => e.target.value !== it.text && setItems(items.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)))}
            />
            <button className="icon-btn tiny" onClick={() => setItems(items.filter((x) => x.id !== it.id))} title="Remove">
              <X size={11} />
            </button>
          </div>
        ))}
        <div className="pb-item add">
          <Plus size={13} className="muted" />
          <input
            placeholder="Add a step"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && draft.trim()) {
                setItems([...items, { id: shortId(), text: draft.trim(), done: false }]);
                setDraft("");
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}

// ── Status bars ──────────────────────────────────────────────────────────────

interface Bar {
  id: string;
  label: string;
  value: number;
  color: OptionColor;
}

const BAR_COLORS: OptionColor[] = ["blue", "green", "orange", "purple", "pink", "yellow", "red"];

export function StatusBarsBlock({ block }: { block: Block<{ title?: string; bars?: Bar[] }> }) {
  const setData = useCanvas((s) => s.setData);
  const bars = block.data.bars ?? [];
  const setBars = (next: Bar[], debounce = false) => setData(block.id, { bars: next }, debounce);
  const avg = bars.length ? Math.round(bars.reduce((a, b) => a + b.value, 0) / bars.length) : 0;

  return (
    <div className="blk-pad status-block">
      <div className="pb-head">
        <input
          className="blk-title"
          placeholder="Status"
          defaultValue={block.data.title ?? ""}
          onBlur={(e) => setData(block.id, { title: e.target.value })}
        />
        <span className="mono muted">avg {avg}%</span>
      </div>
      {bars.map((b) => (
        <div className="sb-row" key={b.id}>
          <input
            className="sb-label"
            defaultValue={b.label}
            onBlur={(e) => setBars(bars.map((x) => (x.id === b.id ? { ...x, label: e.target.value } : x)))}
          />
          <div className={`sb-track c-${b.color}`} title="Drag to set">
            <span style={{ width: `${b.value}%` }} />
            <input
              type="range"
              min={0}
              max={100}
              value={b.value}
              aria-label={`${b.label} progress`}
              onChange={(e) => setBars(bars.map((x) => (x.id === b.id ? { ...x, value: Number(e.target.value) } : x)), true)}
            />
          </div>
          <span className="mono sb-val">{b.value}%</span>
          <button className="icon-btn tiny" onClick={() => setBars(bars.filter((x) => x.id !== b.id))} title="Remove">
            <X size={11} />
          </button>
        </div>
      ))}
      <button
        className="btn ghost small"
        onClick={() =>
          setBars([...bars, { id: shortId(), label: `Phase ${bars.length + 1}`, value: 0, color: BAR_COLORS[bars.length % BAR_COLORS.length] }])
        }
      >
        <Plus size={13} /> Add bar
      </button>
    </div>
  );
}

// ── Callout ──────────────────────────────────────────────────────────────────

const CALLOUT_COLORS: OptionColor[] = ["default", "yellow", "blue", "green", "red", "purple"];

export function CalloutBlock({ block }: { block: Block<{ icon?: string; text?: string; color?: OptionColor }> }) {
  const setData = useCanvas((s) => s.setData);
  const iconBtn = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const icon = block.data.icon ?? "💡";
  const color = block.data.color ?? "default";
  return (
    <div className={`callout c-${color}`}>
      <button ref={iconBtn} className="callout-icon" title="Change icon" onClick={() => setPicking(true)}>
        <Icon icon={icon} />
      </button>
      <IconPopover anchor={iconBtn} open={picking} onClose={() => setPicking(false)} value={icon} required onPick={(i) => i && setData(block.id, { icon: i })} />
      <textarea
        placeholder="Callout text"
        defaultValue={block.data.text ?? ""}
        onChange={(e) => setData(block.id, { text: e.target.value }, true)}
      />
      <button
        className="callout-color"
        title="Change colour"
        onClick={() => setData(block.id, { color: CALLOUT_COLORS[(CALLOUT_COLORS.indexOf(color) + 1) % CALLOUT_COLORS.length] })}
      />
    </div>
  );
}

// ── Image ────────────────────────────────────────────────────────────────────

export function ImageBlock({ block }: { block: Block<{ src?: string; caption?: string; fit?: "cover" | "contain"; marks?: Mark[] }> }) {
  const setData = useCanvas((s) => s.setData);
  const file = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [full, setFull] = useState(false);
  const [marking, setMarking] = useState(false);
  const { src, fit = "cover" } = block.data;

  if (!src) {
    return (
      <div className="blk-empty">
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setData(block.id, { src: await saveAsset(f, uuidv7()) });
          }}
        />
        <button className="btn small" onClick={() => file.current?.click()}>
          <ImagePlus size={13} /> Upload image
        </button>
        <div className="option-add">
          <Link2 size={13} className="muted" />
          <input
            className="input"
            placeholder="or paste an image or a link"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onPaste={async (e) => {
              const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
              if (!f) return;
              e.preventDefault();
              setData(block.id, { src: await saveAsset(f, uuidv7()) });
            }}
            onKeyDown={(e) => e.key === "Enter" && /^https?:\/\//.test(url) && setData(block.id, { src: url })}
          />
        </div>
      </div>
    );
  }
  return (
    <figure className="image-block">
      <MarkedImage
        src={assetUrl(src)}
        alt={block.data.caption ?? ""}
        fit={fit}
        marks={block.data.marks ?? []}
        editing={marking}
        onChange={(marks) => setData(block.id, { marks })}
        onDone={() => setMarking(false)}
        onOpen={() => setFull(true)}
      />
      {full && <ImageViewer src={assetUrl(src)} caption={block.data.caption} onClose={() => setFull(false)} />}
      <figcaption>
        <input
          placeholder="Caption"
          defaultValue={block.data.caption ?? ""}
          onBlur={(e) => setData(block.id, { caption: e.target.value })}
        />
        <button className={`icon-btn tiny ${marking ? "on" : ""}`} title="Draw arrows, circles and labels on the image" aria-pressed={marking} onClick={() => setMarking(!marking)}>
          <PenLine size={11} />
        </button>
        <button className="icon-btn tiny" title={fit === "cover" ? "Fit whole image" : "Fill block"} onClick={() => setData(block.id, { fit: fit === "cover" ? "contain" : "cover" })}>
          {fit === "cover" ? "◱" : "▣"}
        </button>
        <button className="icon-btn tiny" title="Remove image" onClick={() => setData(block.id, { src: undefined })}>
          <Trash2 size={11} />
        </button>
      </figcaption>
    </figure>
  );
}

// ── Bookmark ─────────────────────────────────────────────────────────────────

export function BookmarkBlock({ block }: { block: Block<{ url?: string; title?: string }> }) {
  const setData = useCanvas((s) => s.setData);
  const { url } = block.data;
  const [draft, setDraft] = useState(url ?? "");
  const [editing, setEditing] = useEditing(block.id);
  if (!url || editing) {
    return (
      <div className="blk-empty">
        <div className="option-add">
          <Globe size={14} className="muted" />
          <input
            className="input"
            autoFocus
            placeholder="Paste a link and press Enter"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && draft.trim()) {
                const u = /^[a-z]+:/i.test(draft.trim()) ? draft.trim() : `https://${draft.trim()}`;
                setData(block.id, { url: u });
                setEditing(false);
              }
              if (e.key === "Escape" && url) setEditing(false);
            }}
          />
        </div>
      </div>
    );
  }
  let host = url;
  try {
    host = new URL(url).hostname;
  } catch {
    /* keep raw */
  }
  return (
    <div className="bookmark">
      <div className="bm-icon">
        <Globe size={18} />
      </div>
      <div className="bm-body">
        <input
          className="bm-title"
          placeholder={host}
          defaultValue={block.data.title ?? ""}
          onBlur={(e) => setData(block.id, { title: e.target.value })}
        />
        <div className="mono muted bm-url">{url}</div>
      </div>
      <button className="icon-btn" onClick={() => openExternal(url)} title="Open link">
        <ExternalLink size={14} />
      </button>
    </div>
  );
}

export function DividerBlock() {
  return (
    <div className="divider-block">
      <hr />
    </div>
  );
}
