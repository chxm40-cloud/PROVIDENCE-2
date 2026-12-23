import { useRef } from "react";
import { useFlip } from "@/lib/motion";
/** List: one compact line per page, title on the left and the shown properties on the right. */
import { Plus } from "lucide-react";
import { Icon } from "@/app/Icon";
import { dragItem } from "@/lib/dragItem";
import type { Ctx } from "../compute";
import { renderValue } from "../props/PropertyValue";
import { nest } from "../nesting";
import { useDb } from "../store";
import { FoldPages, UnderPage } from "./NestCell";
import type { Page, Property, View } from "../types";

interface Props {
  view: View;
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

export function ListView({ view, props, pages, ctx, onOpen, init, noNew, dragFrom }: Props) {
  const rows = nest(pages, ctx.pages, view.foldedPages);
  const flipRef = useRef<HTMLDivElement>(null);
  useFlip(flipRef, rows.map((r) => r.page.id).join());
  const createPage = useDb((s) => s.createPage);
  return (
    <div ref={flipRef} className="dblist">
      {rows.map(({ page, ...row }) => (
        <button key={page.id} data-flip={page.id} {...dragItem("page", page.id, dragFrom)} className="dblist-row" onClick={() => onOpen(page.id)}>
          <FoldPages view={view} page={page} row={row} />
          <span className="dblist-icon">
            <Icon icon={page.icon} fallback="◈" />
          </span>
          <span className="dblist-title">{page.title || <span className="placeholder">Untitled</span>} <UnderPage page={row.under} /></span>
          <span className="dblist-props">
            {props.map((p) => {
              const v = renderValue({ page, prop: p, ctx });
              return v ? (
                <span key={p.id} className={`dblist-prop t-${p.type}`} title={p.name}>
                  {v}
                </span>
              ) : null;
            })}
          </span>
        </button>
      ))}
      {!noNew && (
        <button
          className="dblist-row dblist-new"
          onClick={async () => {
            const p = await createPage(view.databaseId, { props: init ?? {} });
            onOpen(p.id);
          }}
        >
          <Plus size={14} /> New
        </button>
      )}
    </div>
  );
}
