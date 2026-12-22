import { CoverArt } from "@/features/database/CoverArt";
import { useMemo, useState } from "react";
import { FileText, Shuffle, Trophy } from "lucide-react";
import type { Ctx } from "@/features/database/compute";
import { statusOption } from "@/features/database/compute";
import { coverStyle } from "@/features/database/Cover";
import { formatDate } from "@/features/database/props/PropertyValue";
import type { Page } from "@/features/database/types";
import type { RecordRow } from "@/lib/records";
import { Icon } from "@/app/Icon";

export type BlockRow = RecordRow<{ type: string; layout?: { y: number }; data?: Record<string, unknown> }>;

export function since(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  const d = Math.round(s / 86400);
  return d < 30 ? `${d}d ago` : formatDate(iso);
}

/** Last time a page or anything on its canvas changed. */
export function useLastEdits(pages: Page[], blocks: BlockRow[] | null): Map<string, string> {
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const p of pages) m.set(p.id, p.updatedAt);
    for (const b of blocks ?? []) {
      if (!b.parentId) continue;
      const cur = m.get(b.parentId);
      if (cur !== undefined && b.updatedAt > cur) m.set(b.parentId, b.updatedAt);
    }
    return m;
  }, [pages, blocks]);
}

const dbName = (ctx: Ctx, p: Page) => ctx.databases.find((d) => d.id === p.databaseId)?.name ?? "";

/** Pages edited most recently, newest first. */
export function RecentChanges({ ctx, edits, onOpen, limit = 7 }: { ctx: Ctx; edits: Map<string, string>; onOpen: (id: string, order: string[]) => void; limit?: number }) {
  const list = useMemo(
    () =>
      ctx.pages
        .map((p) => ({ p, at: edits.get(p.id) ?? p.updatedAt }))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, limit),
    [ctx.pages, edits, limit],
  );
  const order = list.map((x) => x.p.id);
  return (
    <div className="card home-list">
      {list.length === 0 && <div className="mono muted home-empty">Nothing yet. Pages you edit show up here.</div>}
      {list.map(({ p, at }) => (
        <button className="row home-row" key={p.id} onClick={() => onOpen(p.id, order)}>
          <div className="home-row-title">
            <span className="home-row-icon"><Icon icon={p.icon} fallback={<FileText size={13} />} /></span>
            <span className="row-label">{p.title || "Untitled"}</span>
            <span className="home-row-db mono">{dbName(ctx, p)}</span>
          </div>
          <span className="mono muted">{p.createdAt === at ? "created" : "edited"} {since(at)}</span>
        </button>
      ))}
    </div>
  );
}

/** Projects that reached 100 % or a complete status, most recent first. */
export function Milestones({ ctx, projectsId, edits, onOpen }: { ctx: Ctx; projectsId: string | null; edits: Map<string, string>; onOpen: (id: string, order: string[]) => void }) {
  const list = useMemo(() => {
    const props = ctx.properties.filter((p) => p.databaseId === projectsId);
    const status = props.find((p) => p.type === "status");
    const progress = props.find((p) => p.type === "number" && p.config.numberFormat === "progress");
    return ctx.pages
      .filter((p) => p.databaseId === projectsId)
      .filter((p) => (progress && Number(p.props[progress.id]) >= 100) || (status && statusOption(status, p.props[status.id])?.group === "complete"))
      .map((p) => ({ p, at: edits.get(p.id) ?? p.updatedAt }))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 6);
  }, [ctx, projectsId, edits]);
  const order = list.map((x) => x.p.id);
  return (
    <div className="card home-list">
      {list.length === 0 && <div className="mono muted home-empty">No finished projects yet. They land here when they hit 100 %.</div>}
      {list.map(({ p, at }) => (
        <button className="row home-row" key={p.id} onClick={() => onOpen(p.id, order)}>
          <div className="home-row-title">
            <span className="home-row-icon trophy"><Trophy size={13} /></span>
            <span className="row-label">{p.title || "Untitled"}</span>
          </div>
          <span className="mono muted">finished · {since(at)}</span>
        </button>
      ))}
    </div>
  );
}

function textOf(html: unknown): string {
  if (typeof html !== "string") return "";
  const d = document.createElement("div");
  d.innerHTML = html;
  return (d.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A random page to look back at. The pick holds for the day; the shuffle button picks another. */
export function Highlight({ ctx, blocks, onOpen }: { ctx: Ctx; blocks: BlockRow[] | null; onOpen: (id: string, order: string[]) => void }) {
  const [salt, setSalt] = useState(0);
  const pool = useMemo(() => {
    const rich = ctx.pages.filter((p) => p.title.trim() && (p.cover || p.icon));
    return rich.length >= 3 ? rich : ctx.pages.filter((p) => p.title.trim());
  }, [ctx.pages]);
  const page = useMemo(() => {
    if (!pool.length) return null;
    const day = Math.floor(Date.now() / 86_400_000);
    const sorted = [...pool].sort((a, b) => a.id.localeCompare(b.id));
    const h = Math.abs(Math.imul(day + salt * 7919, 2654435761)) >>> 0;
    return sorted[h % sorted.length];
  }, [pool, salt]);
  const excerpt = useMemo(() => {
    if (!page || !blocks) return "";
    const text = blocks
      .filter((b) => b.parentId === page.id && b.data.type === "text")
      .sort((a, b) => (a.data.layout?.y ?? 0) - (b.data.layout?.y ?? 0))
      .map((b) => textOf(b.data.data?.html))
      .join(" ");
    return text.length > 220 ? `${text.slice(0, 220).trimEnd()}…` : text;
  }, [page, blocks]);

  if (!page) {
    return (
      <div className="card home-highlight empty">
        <div className="mono muted home-empty">Write a few pages and one of them shows up here each day.</div>
      </div>
    );
  }
  return (
    <div className="card home-highlight">
      {page.cover && <div className="hh-cover" style={coverStyle(page.cover)}>{page.cover.kind === "art" && <CoverArt id={page.cover.value} />}</div>}
      <div className="hh-body">
        <div className="hh-head">
          <span className="home-row-icon"><Icon icon={page.icon} fallback={<FileText size={13} />} /></span>
          <button className="hh-title" onClick={() => onOpen(page.id, [page.id])}>
            {page.title}
          </button>
          {pool.length > 1 && (
            <button className="icon-btn tiny" title="Show another page" onClick={() => setSalt((s) => s + 1)}>
              <Shuffle size={13} />
            </button>
          )}
        </div>
        <div className="hh-meta mono muted">
          {dbName(ctx, page)} · created {formatDate(page.createdAt)}
        </div>
        {excerpt && <p className="hh-text">{excerpt}</p>}
      </div>
    </div>
  );
}
