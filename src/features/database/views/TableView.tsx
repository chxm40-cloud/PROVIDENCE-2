import { useFlip } from "@/lib/motion";
import { askConfirm } from "../../../app/Confirm";
import { useRef, useState } from "react";
import { GripVertical, Maximize2, Plus, Trash2 } from "lucide-react";
import { Popover } from "@/app/Popover";
import { dragItem } from "@/lib/dragItem";
import type { Ctx } from "../compute";
import { AddPropertyMenu, PropertyMenu } from "../props/PropertyMenu";
import { PropertyValue } from "../props/PropertyValue";
import { TableCalcs } from "../calc";
import { TYPE_ICON } from "../props/meta";
import { canNest, childrenOf, deleteBody, nest, subNoun } from "../nesting";
import { useDb } from "../store";
import { FoldPages, UnderPage } from "./NestCell";
import type { Page, Property, View } from "../types";
import { Icon } from "@/app/Icon";

interface Props {
  view: View;
  columns: Property[];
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

const DEFAULT_W: Partial<Record<Property["type"], number>> = {
  title: 280,
  checkbox: 90,
  number: 130,
  status: 150,
  date: 230,
  multi_select: 220,
  unique_id: 110,
};

export function TableView({ view, columns, pages, ctx, onOpen, init, noNew, dragFrom }: Props) {
  const rows = nest(pages, ctx.pages, view.foldedPages);
  const database = ctx.databases.find((d) => d.id === view.databaseId);
  const flipRef = useRef<HTMLDivElement>(null);
  useFlip(flipRef, rows.map((r) => r.page.id).join());
  const { createPage, deletePage, addProperty, updateView } = useDb();
  const addBtn = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  /** Width of the column being dragged; the saved ones live on the view, shared by all its groups. */
  const [dragged, setDragged] = useState<Record<string, number>>({});
  const width = (p: Property) => dragged[p.id] ?? view.widths[p.id] ?? DEFAULT_W[p.type] ?? 180;

  const startResize = (e: React.PointerEvent, p: Property) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const start = width(p);
    let latest = start;
    const move = (ev: PointerEvent) => {
      latest = Math.max(80, start + ev.clientX - startX);
      setDragged({ [p.id]: latest });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragged({});
      updateView({ ...view, widths: { ...view.widths, [p.id]: latest } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const template = `${dragFrom === undefined ? 28 : 44}px ${columns.map((c) => `${width(c)}px`).join(" ")} 44px`;

  return (
    <div className="table-wrap">
      <div ref={flipRef} className="table" role="table">
        <div className="tr th" style={{ gridTemplateColumns: template }} role="row">
          <div />
          {columns.map((c) => (
            <HeaderCell key={c.id} prop={c} view={view} onResize={(e) => startResize(e, c)} />
          ))}
          <button ref={addBtn} className="th-add" onClick={() => setAdding(true)} title="Add a property">
            <Plus size={15} />
          </button>
        </div>
        {rows.map(({ page, ...row }) => (
          <div className="tr" key={page.id} data-flip={page.id} style={{ gridTemplateColumns: template }} role="row">
            <div className="row-actions">
              {dragFrom !== undefined && (
                <span
                  className="row-grip"
                  title="Drag to another group"
                  {...dragItem("page", page.id, dragFrom)}
                >
                  <GripVertical size={13} />
                </span>
              )}
              <button className="icon-btn tiny" title="Delete" onClick={async () => {
                  const name = page.title.trim() || "Untitled";
                  if (await askConfirm({ title: `Delete “${name}”?`, body: deleteBody(childrenOf(page, ctx.pages).length) })) deletePage(page.id);
                }}>
                <Trash2 size={12} />
              </button>
            </div>
            {columns.map((c) => (
              <div className={`td ${c.type === "title" ? "title-cell" : ""}`} key={c.id} role="cell">
                {c.type === "title" && <FoldPages view={view} page={page} row={row} />}
                {c.type === "title" && page.icon && <span className="row-icon"><Icon icon={page.icon} /></span>}
                <PropertyValue page={page} prop={c} ctx={ctx} variant="cell" />
                {c.type === "title" && <UnderPage page={row.under} />}
                {c.type === "title" && canNest(database) && (
                  <button
                    className="open-btn add-sub"
                    title={`Add a sub-${subNoun(database)}`}
                    aria-label={`Add a sub-${subNoun(database)} to ${page.title || "Untitled"}`}
                    onClick={() => {
                      if (row.folded) void updateView({ ...view, foldedPages: view.foldedPages?.filter((id) => id !== page.id) });
                      // In a group the new one gets the group's value too, so it appears right here.
                      void createPage(view.databaseId, { parent: page.id, props: init ?? {} });
                    }}
                  >
                    <Plus size={11} />
                  </button>
                )}
                {c.type === "title" && (
                  <button className="open-btn" onClick={() => onOpen(page.id)}>
                    <Maximize2 size={11} /> OPEN
                  </button>
                )}
              </div>
            ))}
            <div />
          </div>
        ))}
        {!noNew && (
          <button className="tr new-row" onClick={() => createPage(view.databaseId, { props: init ?? {} })}>
            <Plus size={14} /> New
          </button>
        )}
        <TableCalcs view={view} columns={columns} pages={pages} ctx={ctx} template={template} />
        {/* A group has its count in its header. */}
        {dragFrom === undefined && !noNew && (
          <div className="table-foot mono muted">
            {pages.length} {rowNoun(database?.name, pages.length)}
          </div>
        )}
      </div>
      <Popover anchor={addBtn} open={adding} onClose={() => setAdding(false)} width={240} align="end">
        <AddPropertyMenu
          onPick={(t) => {
            addProperty(view.databaseId, t);
            setAdding(false);
          }}
        />
      </Popover>
    </div>
  );
}

function HeaderCell({ prop, view, onResize }: { prop: Property; view: View; onResize: (e: React.PointerEvent) => void }) {
  const updateView = useDb((s) => s.updateView);
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const Icon = TYPE_ICON[prop.type];
  return (
    <div ref={anchor} className="th-cell" role="columnheader" onClick={() => setOpen(true)}>
      <Icon size={13} />
      <span className="th-name">{prop.name}</span>
      <span className="resize" onPointerDown={onResize} onClick={(e) => e.stopPropagation()} />
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280}>
        <PropertyMenu
          prop={prop}
          onClose={() => setOpen(false)}
          onHide={() => updateView({ ...view, hidden: [...view.hidden, prop.id] })}
        />
      </Popover>
    </div>
  );
}

/** "3 projects", "1 page", "12 parts". */
function rowNoun(dbName: string | undefined, n: number): string {
  const [one, many] = dbName === "Projects" ? ["project", "projects"] : dbName === "Components" ? ["part", "parts"] : ["page", "pages"];
  return n === 1 ? one : many;
}
