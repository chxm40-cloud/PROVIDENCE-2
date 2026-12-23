import { CoverArt } from "../CoverArt";
import { useRef } from "react";
import { useFlip } from "@/lib/motion";
import { Plus } from "lucide-react";
import { dragItem } from "@/lib/dragItem";
import type { Ctx } from "../compute";
import { coverStyle } from "../Cover";
import { tintClass } from "../props/meta";
import { renderValue } from "../props/PropertyValue";
import { parentOf } from "../nesting";
import { UnderPage } from "./NestCell";
import { useDb } from "../store";
import type { OptionColor, Page, Property, View } from "../types";
import { Icon } from "@/app/Icon";

interface Props {
  view: View;
  /** Visible properties, title excluded. */
  props: Property[];
  pages: Page[];
  ctx: Ctx;
  onOpen: (id: string) => void;
  /** Values a new page starts with, inside a group. */
  init?: Record<string, unknown>;
  /** Card colour, when the view colours its cards. */
  tint?: (page: Page) => OptionColor | undefined;
  /** Key of the group these pages are in, when they can be dragged to another. */
  dragFrom?: string;
  /** Hide "New", in groups a new page can't be put in. */
  noNew?: boolean;
}

const SIZE = { small: 200, medium: 260, large: 340 };

export function GalleryView({ view, props, pages, ctx, onOpen, init, noNew, dragFrom, tint }: Props) {
  const flipRef = useRef<HTMLDivElement>(null);
  useFlip(flipRef, pages.map((p) => p.id).join());
  const createPage = useDb((s) => s.createPage);
  const min = SIZE[view.cardSize ?? "medium"];
  return (
    <div ref={flipRef} className="gallery" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>
      {pages.map((page) => (
        <button key={page.id} data-flip={page.id} {...dragItem("page", page.id, dragFrom)} className={`g-card ${tintClass(tint?.(page))}`} onClick={() => onOpen(page.id)}>
          <div className="g-cover" style={page.cover ? coverStyle(page.cover) : undefined}>
            {page.cover?.kind === "art" && <CoverArt id={page.cover.value} />}
            {!page.cover && <span className="g-cover-icon"><Icon icon={page.icon} fallback="◈" /></span>}
          </div>
          <div className="g-body">
            <div className="g-title">
              {page.icon && page.cover && <Icon icon={page.icon} />}
              {page.title || <span className="placeholder">Untitled</span>}
            </div>
            <UnderPage page={parentOf(page, ctx.pages)} />
            {props.map((p) => {
              const content = renderValue({ page, prop: p, ctx });
              return content ? (
                <div className={`g-prop t-${p.type}`} key={p.id} title={p.name}>
                  {content}
                </div>
              ) : null;
            })}
          </div>
        </button>
      ))}
      {!noNew && (
        <button
          className="g-card g-new"
          onClick={async () => {
            const p = await createPage(view.databaseId, { props: init ?? {} });
            onOpen(p.id);
          }}
        >
          <Plus size={18} /> New
        </button>
      )}
    </div>
  );
}
