import { CoverArt } from "../CoverArt";
import { useFlip } from "@/lib/motion";
/**
 * Feed: pages as posts in one column, newest activity first unless the view sorts
 * otherwise. Each post shows its cover, title, when it changed, the shown properties
 * and the opening lines of its text.
 */
import { useEffect, useState, useRef } from "react";
import { Plus } from "lucide-react";
import { Icon } from "@/app/Icon";
import { listRecords, type RecordRow } from "@/lib/records";
import { dragItem } from "@/lib/dragItem";
import type { Ctx } from "../compute";
import { coverStyle } from "../Cover";
import { renderValue } from "../props/PropertyValue";
import { parentOf } from "../nesting";
import { UnderPage } from "./NestCell";
import { useDb } from "../store";
import type { Page, Property, View } from "../types";

interface Props {
  view: View;
  /** Visible properties, title excluded. */
  props: Property[];
  pages: Page[];
  ctx: Ctx;
  onOpen: (id: string) => void;
  /** Values a new page starts with, inside a group. */
  init?: Record<string, unknown>;
  /** Key of the group these pages are in, when they can be dragged to another. */
  dragFrom?: string;
  /** Hide "New", in groups a new page can't be put in. */
  noNew?: boolean;
}

type BlockRow = { type: string; data?: { html?: string } };

function plain(html: string): string {
  const d = document.createElement("div");
  d.innerHTML = html.replace(/<\/(p|h\d|li|blockquote|pre)>/g, "$& ");
  return (d.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** One read shared by the feeds that ask at the same moment: a grouped view has one feed per group. */
let reading: Promise<RecordRow<BlockRow>[]> | null = null;
const readBlocks = () => (reading ??= listRecords<BlockRow>("blocks").finally(() => (reading = null)));

/** The text on each page's canvas, loaded once per feed. */
function usePageTexts(): Map<string, string> {
  const [texts, setTexts] = useState(new Map<string, string>());
  const pages = useDb((s) => s.pages);
  const rev = pages.reduce((m, p) => (p.updatedAt > m ? p.updatedAt : m), "");
  useEffect(() => {
    let live = true;
    readBlocks().then((rows) => {
      const m = new Map<string, string>();
      for (const r of [...rows].sort((a, b) => a.position - b.position)) {
        if (r.data.type !== "text" || !r.parentId || !r.data.data?.html) continue;
        m.set(r.parentId, `${m.get(r.parentId) ?? ""} ${plain(r.data.data.html)}`.trim());
      }
      if (live) setTexts(m);
    });
    return () => {
      live = false;
    };
  }, [rev]);
  return texts;
}

function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function FeedView({ view, props, pages, ctx, onOpen, init, noNew, dragFrom }: Props) {
  const flipRef = useRef<HTMLDivElement>(null);
  useFlip(flipRef, pages.map((p) => p.id).join());
  const createPage = useDb((s) => s.createPage);
  const texts = usePageTexts();
  // Without a sort of its own, a feed shows the latest edits first.
  const list = view.sorts.length ? pages : [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div ref={flipRef} className="feed">
      {!noNew && (
        <button
          className="feed-new"
          onClick={async () => {
            const p = await createPage(view.databaseId, { props: init ?? {} });
            onOpen(p.id);
          }}
        >
          <Plus size={15} /> Write something new
        </button>
      )}
      {list.map((page) => {
        const text = texts.get(page.id);
        const shown = props.map((p) => ({ p, v: renderValue({ page, prop: p, ctx }) })).filter((x) => x.v);
        return (
          <article key={page.id} data-flip={page.id} {...dragItem("page", page.id, dragFrom)} className="feed-post" onClick={() => onOpen(page.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen(page.id)}>
            {page.cover && (
              <div className="feed-cover" style={coverStyle(page.cover)}>
                {page.cover.kind === "art" && <CoverArt id={page.cover.value} />}
              </div>
            )}
            <div className="feed-body">
              <div className="feed-head">
                <span className="feed-icon">
                  <Icon icon={page.icon} fallback="◈" />
                </span>
                <h3 className="feed-title">{page.title || <span className="placeholder">Untitled</span>}</h3>
                <UnderPage page={parentOf(page, ctx.pages)} />
                <span className="feed-time mono muted" title={new Date(page.updatedAt).toLocaleString()}>
                  {page.createdAt === page.updatedAt ? "created" : "edited"} {ago(page.updatedAt)}
                </span>
              </div>
              {text ? <p className="feed-text">{text}</p> : <p className="feed-text empty muted">Nothing written yet.</p>}
              {shown.length > 0 && (
                <div className="feed-props">
                  {shown.map(({ p, v }) => (
                    <span key={p.id} className={`feed-prop t-${p.type}`} title={p.name}>
                      {v}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
