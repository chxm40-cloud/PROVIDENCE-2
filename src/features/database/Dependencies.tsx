/** What a project waits for and what waits for it, among its properties. */
import { useRef, useState } from "react";
import { CircleArrowRight, Hourglass, Plus, TriangleAlert, X } from "lucide-react";
import { Icon } from "@/app/Icon";
import { Popover } from "@/app/Popover";
import type { Ctx } from "./compute";
import { blockedOf, blockersOf, canBeBlockedBy, startsTooEarly } from "./dependencies";
import { renderValue } from "./props/PropertyValue";
import { useDb } from "./store";
import { PagePicker } from "./SubPages";
import type { Page } from "./types";

export function Dependencies({ page, ctx, onOpen }: { page: Page; ctx: Ctx; onOpen: (id: string) => void }) {
  const updatePage = useDb((s) => s.updatePage);
  const props = ctx.properties.filter((p) => p.databaseId === page.databaseId).sort((a, b) => a.position - b.position);
  const status = props.find((p) => p.type === "status");
  const date = props.find((p) => p.type === "date");
  const link = (p: Page, by: Page) => void updatePage(p.id, { blockedBy: [...(p.blockedBy ?? []), by.id] });
  const unlink = (p: Page, by: Page) => void updatePage(p.id, { blockedBy: p.blockedBy?.filter((id) => id !== by.id) });
  const shared = { ctx, status, onOpen };
  return (
    <>
      <LinkRow
        {...shared}
        name="Blocked by"
        icon={<Hourglass size={14} />}
        items={blockersOf(page, ctx.pages)}
        warn={(by) => (startsTooEarly(page, by, date, status) ? "This project starts before that one ends" : undefined)}
        choices={() => ctx.pages.filter((p) => canBeBlockedBy(page, p, ctx.pages))}
        onAdd={(p) => link(page, p)}
        onRemove={(p) => unlink(page, p)}
      />
      <LinkRow
        {...shared}
        name="Blocks"
        icon={<CircleArrowRight size={14} />}
        items={blockedOf(page, ctx.pages)}
        warn={(p) => (startsTooEarly(p, page, date, status) ? "That project starts before this one ends" : undefined)}
        choices={() => ctx.pages.filter((p) => canBeBlockedBy(p, page, ctx.pages))}
        onAdd={(p) => link(p, page)}
        onRemove={(p) => unlink(p, page)}
      />
    </>
  );
}

function LinkRow(props: {
  name: string;
  icon: React.ReactNode;
  items: Page[];
  ctx: Ctx;
  status?: import("./types").Property;
  warn: (p: Page) => string | undefined;
  /** Worked out when the list opens: it follows every chain of links. */
  choices: () => Page[];
  onAdd: (p: Page) => void;
  onRemove: (p: Page) => void;
  onOpen: (id: string) => void;
}) {
  const { name, icon, items, ctx, status, warn, choices, onAdd, onRemove, onOpen } = props;
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="prop-row">
      <span className="prop-name static">
        {icon}
        <span>{name}</span>
      </span>
      <div className="prop-value sub-list">
        {items.map((p) => {
          const problem = warn(p);
          return (
            <div key={p.id} className="dep-row">
              <button className="sub-row" onClick={() => onOpen(p.id)}>
                <Icon icon={p.icon} fallback="◈" />
                <span className="sub-title">{p.title || <span className="placeholder">Untitled</span>}</span>
                {problem && (
                  <span className="dep-warn" title={problem}>
                    <TriangleAlert size={13} /> dates overlap
                  </span>
                )}
                {status && <span className="sub-prop">{renderValue({ page: p, prop: status, ctx })}</span>}
              </button>
              <button className="icon-btn tiny" title="Remove the link" aria-label={`Remove ${p.title || "Untitled"} from ${name}`} onClick={() => onRemove(p)}>
                <X size={12} />
              </button>
            </div>
          );
        })}
        <button ref={btn} className="btn ghost small" aria-label={`Add to ${name}`} onClick={() => setOpen(true)}>
          <Plus size={13} /> Add
        </button>
        <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={300}>
          <PagePicker
            choices={open ? choices() : []}
            onPick={(id) => {
              const p = ctx.pages.find((x) => x.id === id);
              if (p) onAdd(p);
              setOpen(false);
            }}
          />
        </Popover>
      </div>
    </div>
  );
}
