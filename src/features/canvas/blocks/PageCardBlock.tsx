import { CoverArt } from "@/features/database/CoverArt";
import { useState } from "react";
import { ArrowUpRight, FileText, Image as ImageIcon, Repeat } from "lucide-react";
import type { Ctx } from "@/features/database/compute";
import { coverStyle } from "@/features/database/Cover";
import { renderValue } from "@/features/database/props/PropertyValue";
import type { Property } from "@/features/database/types";
import { useCanvas, type Block } from "../store";
import { useEditing } from "../editing";
import { Icon } from "@/app/Icon";

interface Data {
  pageId?: string;
  /** Property ids shown on the card, in this order. Unset: status, progress and the first date. */
  show?: string[];
  /** Show the page's cover image (default on). */
  cover?: boolean;
}

interface Props {
  block: Block<Data>;
  ctx: Ctx;
  /** Page the canvas lives on, excluded from the picker. */
  hostId: string;
  onOpenPage: (id: string) => void;
}

function defaultShown(props: Property[]): string[] {
  const status = props.find((p) => p.type === "status");
  const progress = props.find((p) => p.type === "number" && p.config.numberFormat === "progress");
  const date = props.find((p) => p.type === "date");
  return [status, progress, date].filter(Boolean).map((p) => p!.id);
}

/** Card linking to another page: cover, icon, title, and the properties you pick. */
export function PageCardBlock({ block, ctx, hostId, onOpenPage }: Props) {
  const setData = useCanvas((s) => s.setData);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useEditing(block.id);
  const [picking, setPicking] = useState(false);
  const page = ctx.pages.find((p) => p.id === block.data.pageId);

  if (!page || picking) {
    const candidates = ctx.pages
      .filter((p) => p.id !== hostId && (p.title || "Untitled").toLowerCase().includes(q.toLowerCase()))
      .slice(0, 30);
    return (
      <div className="blk-pad page-pick">
        <input
          className="input"
          autoFocus
          placeholder="Link a page…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && page && setPicking(false)}
        />
        <div className="menu-scroll">
          {candidates.length === 0 && <div className="menu-hint mono">No pages found</div>}
          {candidates.map((p) => (
            <button
              key={p.id}
              className="menu-item"
              onClick={() => {
                setData(block.id, { pageId: p.id, show: undefined });
                setPicking(false);
                setQ("");
              }}
            >
              <span className="mi-icon"><Icon icon={p.icon} fallback={<FileText size={13} />} /></span>
              <span className="mi-label">{p.title || "Untitled"}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const props = ctx.properties.filter((p) => p.databaseId === page.databaseId && p.type !== "title");
  const showIds = block.data.show ?? defaultShown(props);
  const shown = showIds
    .map((id) => props.find((p) => p.id === id))
    .filter((p): p is Property => !!p)
    .map((p) => ({ p, v: renderValue({ page, prop: p, ctx }) }));
  const withCover = !!page.cover && block.data.cover !== false;

  const toggle = (id: string) =>
    setData(block.id, { show: showIds.includes(id) ? showIds.filter((x) => x !== id) : [...showIds, id] });

  return (
    <div className="page-card-wrap">
      <div
        className={`page-card ${withCover ? "has-cover" : ""}`}
        role="link"
        tabIndex={0}
        onClick={() => onOpenPage(page.id)}
        onKeyDown={(e) => e.key === "Enter" && onOpenPage(page.id)}
      >
        {withCover && <div className="pc-cover" style={coverStyle(page.cover!)}>{page.cover!.kind === "art" && <CoverArt id={page.cover!.value} />}</div>}
        <div className="pc-body">
          <div className="pc-title">
            <span className="pc-icon"><Icon icon={page.icon} fallback={<FileText size={15} />} /></span>
            <span className="pc-name">{page.title || "Untitled"}</span>
            <ArrowUpRight size={14} className="pc-go" />
          </div>
          {shown.length > 0 && (
            <div className="pc-meta">
              {shown.map(({ p, v }) => (
                <div key={p.id} className="pc-prop">
                  <span className="pc-label">{p.name}</span>
                  <span className="pc-val">{v}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {editing && (
        <div className="pc-settings" onPointerDown={(e) => e.stopPropagation()}>
          <div className="pc-set-head">
            <span>Show on card</span>
            <button className="btn ghost small" onClick={() => setEditing(false)}>
              Done
            </button>
          </div>
          <div className="pc-set-list">
            {page.cover && (
              <label className="pc-set-row">
                <input type="checkbox" checked={withCover} onChange={() => setData(block.id, { cover: !withCover })} />
                <ImageIcon size={13} />
                <span>Cover image</span>
              </label>
            )}
            {props.map((p) => (
              <label key={p.id} className="pc-set-row">
                <input type="checkbox" checked={showIds.includes(p.id)} onChange={() => toggle(p.id)} />
                <span>{p.name}</span>
              </label>
            ))}
            {props.length === 0 && <div className="menu-hint mono">This page has no properties</div>}
          </div>
          <button className="btn small pc-relink" onClick={() => setPicking(true)}>
            <Repeat size={12} /> Link another page
          </button>
        </div>
      )}
    </div>
  );
}
