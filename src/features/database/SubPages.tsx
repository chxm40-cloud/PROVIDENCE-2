/** The parent and sub-projects of a page, among its properties. */
import { useRef, useState } from "react";
import { Check, CornerLeftUp, ListTree, Plus, X } from "lucide-react";
import { Icon } from "@/app/Icon";
import { MenuItem, Popover } from "@/app/Popover";
import type { Ctx } from "./compute";
import { childrenOf, parentChoices, parentOf, subNoun } from "./nesting";
import { renderValue } from "./props/PropertyValue";
import { useDb } from "./store";
import type { Page } from "./types";

export function SubPages({ page, ctx, onOpen }: { page: Page; ctx: Ctx; onOpen: (id: string) => void }) {
  const { createPage, updatePage } = useDb();
  const btn = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const noun = subNoun(ctx.databases.find((d) => d.id === page.databaseId));
  const parent = parentOf(page, ctx.pages);
  const kids = childrenOf(page, ctx.pages);
  const props = ctx.properties.filter((p) => p.databaseId === page.databaseId);
  const shown = [props.find((p) => p.type === "status"), props.find((p) => p.type === "number" && p.config.numberFormat === "progress")].filter((p) => !!p);

  const addChild = async () => onOpen((await createPage(page.databaseId, { parent: page.id })).id);

  return (
    <>
      <div className="prop-row">
        <span className="prop-name static">
          <CornerLeftUp size={14} />
          <span>Parent {noun}</span>
        </span>
        <div className="prop-value sub-parent">
          <button ref={btn} className="sub-pick" onClick={() => setPicking(true)} title={`Choose the parent ${noun}`}>
            {parent ? (
              <>
                <Icon icon={parent.icon} fallback="◈" /> {parent.title || "Untitled"}
              </>
            ) : (
              <span className="placeholder">None</span>
            )}
          </button>
          {parent && (
            <button className="btn ghost small" onClick={() => onOpen(parent.id)}>
              Open
            </button>
          )}
        </div>
        <Popover anchor={btn} open={picking} onClose={() => setPicking(false)} width={300}>
          <PagePicker
            none
            choices={parentChoices(page, ctx.pages)}
            current={parent?.id}
            onPick={(id) => {
              void updatePage(page.id, { parent: id });
              setPicking(false);
            }}
          />
        </Popover>
      </div>
      <div className="prop-row">
        <span className="prop-name static">
          <ListTree size={14} />
          <span>Sub-{noun}s</span>
        </span>
        <div className="prop-value sub-list">
          {kids.map((k) => (
            <button key={k.id} className="sub-row" onClick={() => onOpen(k.id)}>
              <Icon icon={k.icon} fallback="◈" />
              <span className="sub-title">{k.title || <span className="placeholder">Untitled</span>}</span>
              {shown.map((p) => (
                <span key={p.id} className={`sub-prop t-${p.type}`}>
                  {renderValue({ page: k, prop: p, ctx })}
                </span>
              ))}
            </button>
          ))}
          <button className="btn ghost small" onClick={() => void addChild()}>
            <Plus size={13} /> Add sub-{noun}
          </button>
        </div>
      </div>
    </>
  );
}

/** Searchable list of pages. `none` adds a line that picks no page. */
export function PagePicker({ choices, current, none, onPick }: { choices: Page[]; current?: string; none?: boolean; onPick: (id: string | undefined) => void }) {
  const [q, setQ] = useState("");
  const found = choices.filter((p) => p.title.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="editor">
      <input
        autoFocus
        className="search"
        placeholder="Search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && q.trim() && found[0] && onPick(found[0].id)}
      />
      <div className="menu-scroll">
        {none && !q && (
          <MenuItem icon={<X size={14} />} right={!current && <Check size={13} />} onClick={() => onPick(undefined)}>
            None
          </MenuItem>
        )}
        {found.map((p) => (
          <MenuItem key={p.id} icon={<Icon icon={p.icon} fallback="◈" />} right={p.id === current && <Check size={13} />} onClick={() => onPick(p.id)}>
            {p.title || "Untitled"}
          </MenuItem>
        ))}
        {found.length === 0 && <div className="menu-hint mono">Nothing found</div>}
      </div>
    </div>
  );
}
