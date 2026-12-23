import { useState } from "react";
import { Plus } from "lucide-react";
import type { Ctx } from "@/features/database/compute";
import { renderValue } from "@/features/database/props/PropertyValue";
import { StatusTag, Tag, tintClass } from "@/features/database/props/meta";
import { parentOf } from "@/features/database/nesting";
import { UnderPage } from "@/features/database/views/NestCell";
import { useDb } from "@/features/database/store";
import type { OptionColor, Page, Property, StatusGroup } from "@/features/database/types";
import { Icon } from "@/app/Icon";

interface Props {
  pages: Page[];
  statusProp: Property;
  /** Properties shown on cards (besides title and status). */
  cardProps: Property[];
  ctx: Ctx;
  onOpen: (id: string) => void;
  /** Values a new page starts with, besides its column. */
  init?: Record<string, unknown>;
  /** Card colour, when the view colours its cards. */
  tint?: (page: Page) => OptionColor | undefined;
}

const GROUP_ORDER: StatusGroup[] = ["todo", "in_progress", "complete"];

/** Kanban board grouped by a status (or select) property. Drag cards between columns. */
export function BoardView({ pages, statusProp, cardProps, ctx, onOpen, init, tint }: Props) {
  const { setValue, createPage } = useDb();
  const [over, setOver] = useState<string | null>(null);
  const isStatus = statusProp.type === "status";
  const options = isStatus
    ? [...(statusProp.config.statusOptions ?? [])].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
    : (statusProp.config.options ?? []);
  const columns = [{ id: "", name: `No ${isStatus ? "status" : statusProp.name.toLowerCase()}`, color: "default" as const }, ...options];

  return (
    <div className="board">
      {columns.map((col) => {
        const cards = pages.filter((p) => ((p.props[statusProp.id] as string | undefined) ?? "") === col.id);
        if (col.id === "" && cards.length === 0) return null;
        return (
          <div
            key={col.id || "none"}
            className={`b-col ${over === col.id ? "over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(col.id);
            }}
            onDragLeave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = e.dataTransfer.getData("application/x-providence-page");
              if (id) setValue(id, statusProp.id, col.id || undefined);
            }}
          >
            <div className="b-col-head">
              {col.id ? (
                isStatus ? (
                  <StatusTag color={col.color}>{col.name}</StatusTag>
                ) : (
                  <Tag color={col.color}>{col.name}</Tag>
                )
              ) : (
                <span className="mono muted">{col.name}</span>
              )}
              <span className="mono muted">{cards.length}</span>
            </div>
            <div className="b-cards">
              {cards.map((p) => (
                <div
                  key={p.id}
                  className={`b-card ${tintClass(tint?.(p))}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-providence-page", p.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={() => onOpen(p.id)}
                >
                  <div className="b-title">
                    <Icon icon={p.icon} fallback="◈" />
                    {p.title || <span className="placeholder">Untitled</span>}
                  </div>
                  <UnderPage page={parentOf(p, ctx.pages)} />
                  {cardProps.map((prop) => {
                    const v = renderValue({ page: p, prop, ctx });
                    return v ? (
                      <div key={prop.id} className="b-prop" title={prop.name}>
                        {v}
                      </div>
                    ) : null;
                  })}
                </div>
              ))}
              <button
                className="b-new"
                onClick={async () => {
                  const p = await createPage(statusProp.databaseId, { props: { ...init, [statusProp.id]: col.id || undefined } });
                  onOpen(p.id);
                }}
              >
                <Plus size={13} /> New
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
