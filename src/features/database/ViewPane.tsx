/** What a view shows and the tools that change it, for a section's database and for the Database block. */
import { useTemplates } from "@/features/templates/store";
import { EmptyState } from "@/app/EmptyState";
import { GroupSection, toggleKey } from "@/app/GroupSection";
import { Icon } from "@/app/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  Check,
  Eye,
  EyeOff,
  Filter,
  GalleryVerticalEnd,
  Kanban,
  Layers2,
  LayoutTemplate,
  List,
  Newspaper,
  Plus,
  Search,
  Table2,
  X,
  Zap,
} from "lucide-react";
import { MenuItem, Popover } from "@/app/Popover";
import { shortId } from "@/lib/ids";
import { applyView, type Ctx } from "./compute";
import { GroupTotal, GroupTotalPicker, groupTotalOf } from "./calc";
import { canGroupBy, groupPages, hasOptions, isDateLike, movedValue, optionsOf, valueColor, viewColorProp, viewGroupProp, type PageGroup } from "./groups";
import { AutomationsPanel } from "./AutomationsPanel";
import { automationsOf } from "./automations";
import { StatusTag, Tag, TYPE_ICON } from "./props/meta";
import { NEW_COLORS } from "./props/PropertyValue";
import { useDb } from "./store";
import type { FilterOp, GroupDateBy, OptionColor, Page, Property, StatusOption, View, ViewType } from "./types";
import { GalleryView } from "./views/GalleryView";
import { FeedView } from "./views/FeedView";
import { ListView } from "./views/ListView";
import { BoardView } from "@/features/planning/BoardView";
import { TableView } from "./views/TableView";

export const VIEW_TYPES: ViewType[] = ["table", "gallery", "list", "feed", "board"];
export const VIEW_ICON: Record<ViewType, typeof Table2> = {
  table: Table2,
  gallery: GalleryVerticalEnd,
  list: List,
  feed: Newspaper,
  board: Kanban,
};
export const VIEW_NAME: Record<ViewType, string> = { table: "Table", gallery: "Gallery", list: "List", feed: "Feed", board: "Board" };
export const VIEW_HINT: Record<ViewType, string> = {
  table: "rows and columns",
  gallery: "cards with covers",
  list: "one line per page",
  feed: "posts with their text",
  board: "columns by status or select",
};

/** The property a board groups by: its own choice, else the first status, else the first select. */
const groupProp = (view: View, props: Property[]) =>
  props.find((p) => p.id === view.groupBy && (p.type === "status" || p.type === "select")) ??
  props.find((p) => p.type === "status") ??
  props.find((p) => p.type === "select");

/** A view's rows and groups, worked out from its settings. */
export function useViewData(databaseId: string, view: View | undefined, search: string) {
  const { databases, properties, pages } = useDb();
  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);
  const dbProps = useMemo(() => properties.filter((p) => p.databaseId === databaseId).sort((a, b) => a.position - b.position), [properties, databaseId]);
  const rows = useMemo(() => {
    if (!view) return [];
    return applyView(pages.filter((p) => p.databaseId === databaseId), view, dbProps, ctx, search);
  }, [pages, databaseId, view, dbProps, ctx, search]);
  const groupBy = view && viewGroupProp(view, dbProps);
  const groups = useMemo(() => (view && groupBy ? groupPages(rows, view, groupBy, ctx) : null), [rows, view, groupBy, ctx]);
  return { ctx, dbProps, rows, groupBy, groups };
}

/** Values that make a new page match the view's filters, so it doesn't vanish as soon as it is made. */
function filterInit(view: View, props: Property[]): Record<string, unknown> {
  const init: Record<string, unknown> = {};
  for (const f of view.filters) {
    const prop = props.find((p) => p.id === f.propertyId);
    if (!prop) continue;
    if (prop.type === "checkbox" && f.op === "checked") init[prop.id] = true;
    const id = hasOptions(prop) && f.op === "equals" && optionsOf(prop).find((o) => o.name.toLowerCase() === f.value?.toLowerCase())?.id;
    if (id) init[prop.id] = prop.type === "multi_select" ? [id] : id;
  }
  return init;
}

interface ViewBodyProps {
  view: View;
  data: ReturnType<typeof useViewData>;
  search: string;
  onClearSearch: () => void;
  onOpen: (pageId: string) => void;
}

/** The pages of a view in its layout, grouped or not. */
export function ViewBody({ view, data, search, onClearSearch, onOpen }: ViewBodyProps) {
  const { databaseId } = view;
  const { ctx, dbProps, rows, groupBy, groups } = data;
  const { databases, pages } = ctx;
  const { updateView, createPage, setValue } = useDb();

  const visible = dbProps.filter(
    (p) => p.type === "title" || !view.hidden.includes(p.id),
  );
  // Title column first, like Notion.
  const columns = [
    ...visible.filter((p) => p.type === "title"),
    ...visible.filter((p) => p.type !== "title"),
  ];

  const cardProps = columns.filter((p) => p.type !== "title");

  const colorProp = viewColorProp(view, dbProps);
  const tint = colorProp && ((p: Page) => valueColor(p, colorProp));

  const total = groupTotalOf(view, dbProps);
  const move = (pageId: string, from: string, to: PageGroup) => {
    const page = pages.find((p) => p.id === pageId && p.databaseId === databaseId);
    if (!page || !groupBy) return;
    const value = movedValue(page, groupBy, view, from, to);
    if (value !== page.props[groupBy.id]) void setValue(pageId, groupBy.id, value);
  };

  const preset = filterInit(view, dbProps);
  /** The view's own layout, for all pages or for those of one group. */
  const body = (list: Page[], group?: PageGroup) => {
    // Pages can be added to a group, or dragged out of it, when its value can be set.
    const inGroup = group && { noNew: !group.init, dragFrom: group.init && group.key };
    const shared = { view, pages: list, ctx, onOpen, ...inGroup, init: { ...preset, ...group?.init } };
    switch (view.type) {
      case "table":
        return <TableView {...shared} columns={columns} />;
      case "list":
        return <ListView {...shared} props={cardProps} />;
      case "feed":
        return <FeedView {...shared} props={cardProps} />;
      case "board": {
        const g = groupProp(view, dbProps);
        return g ? (
          <BoardView pages={list} statusProp={g} cardProps={cardProps.filter((p) => p.id !== g.id)} ctx={ctx} onOpen={onOpen} init={preset} tint={tint} />
        ) : (
          <div className="mono muted dbv-empty">A board needs a Status or Select property to make its columns. Add one with + Add a property on any page.</div>
        );
      }
      default:
        return <GalleryView {...shared} props={cardProps} tint={tint} />;
    }
  };

  return (
    <>
      {groups && groupBy
        ? groups.map((g) => (
            <GroupSection
              key={g.key}
              name={g.name}
              label={<GroupLabel prop={groupBy} name={g.name} color={g.color} />}
              count={g.pages.length}
              folded={!!view.folded?.includes(g.key)}
              onFold={() => updateView({ ...view, folded: toggleKey(view.folded ?? [], g.key) })}
              onAdd={g.init && (() => void createPage(databaseId, { props: { ...preset, ...g.init } }).then((p) => onOpen(p.id)))}
              total={total && <GroupTotal total={total} pages={g.pages} ctx={ctx} />}
              drop={g.init && { kind: "page", onDrop: (id, from) => move(id, from, g) }}
            >
              {body(g.pages, g)}
            </GroupSection>
          ))
        : body(rows)}
      {groupBy && hasOptions(groupBy) && <NewGroup key={groupBy.id} view={view} prop={groupBy} />}
      {rows.length === 0 && (
        <DbEmpty
          databaseId={databaseId}
          name={databases.find((d) => d.id === databaseId)?.name ?? ""}
          hasPages={pages.some((p) => p.databaseId === databaseId)}
          search={search}
          view={view}
          onClearSearch={onClearSearch}
          onCreated={onOpen}
        />
      )}
    </>
  );
}

/** A group's name the way its value looks on a page: options as their tag. */
function GroupLabel({ prop, name, color }: { prop: Property; name: string; color?: OptionColor }) {
  if (!color) return <span className="grp-name">{name}</span>;
  return prop.type === "status" ? <StatusTag color={color}>{name}</StatusTag> : <Tag color={color}>{name}</Tag>;
}

/** Adds an option to the property a view is grouped by, and shows its group straight away. */
function NewGroup({ view, prop }: { view: View; prop: Property }) {
  const { updateProperty, updateView } = useDb();
  const [name, setName] = useState<string | null>(null);
  const add = async () => {
    const text = name?.trim();
    setName(null);
    if (!text) return;
    const opts = optionsOf(prop);
    let id = opts.find((o) => o.name.toLowerCase() === text.toLowerCase())?.id;
    if (!id) {
      id = shortId();
      const o = { id, name: text, color: NEW_COLORS[opts.length % NEW_COLORS.length] };
      const config =
        prop.type === "status" ? { statusOptions: [...opts, { ...o, group: "todo" }] as StatusOption[] } : { options: [...opts, o] };
      await updateProperty({ ...prop, config: { ...prop.config, ...config } });
    }
    await updateView({ ...view, keptGroups: [...new Set([...(view.keptGroups ?? []), id])], folded: view.folded?.filter((k) => k !== id) });
  };
  if (name === null)
    return (
      <button className="btn ghost grp-new" title={`Add an option to ${prop.name}`} onClick={() => setName("")}>
        <Plus size={14} /> New group
      </button>
    );
  return (
    <input
      className="input grp-new-name"
      autoFocus
      aria-label="Group name"
      placeholder={`New ${prop.name} option`}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => void add()}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setName(null);
      }}
    />
  );
}

/** What an empty view shows: starters when the database is new, a way out when a filter hides everything. */
function DbEmpty(props: {
  databaseId: string;
  name: string;
  hasPages: boolean;
  search: string;
  view: View;
  onClearSearch: () => void;
  onCreated: (id: string) => void;
}) {
  const { databaseId, name, hasPages, search, view, onClearSearch, onCreated } = props;
  const updateView = useDb((s) => s.updateView);
  const { forDb, createFrom } = useTemplates();
  useTemplates((s) => s.saved);
  if (hasPages)
    return (
      <EmptyState art="search" title="Nothing matches" body={search ? `No titles contain “${search}”.` : "The filters on this view hide every page."}>
        {search && (
          <button className="btn" onClick={onClearSearch}>
            Clear search
          </button>
        )}
        {view.filters.length > 0 && (
          <button className="btn" onClick={() => updateView({ ...view, filters: [] })}>
            Clear filters
          </button>
        )}
      </EmptyState>
    );
  const thing = name === "Projects" ? "project" : name === "Pages" ? "page" : "entry";
  const make = async (t: Parameters<typeof createFrom>[1]) => onCreated((await createFrom(databaseId, t)).id);
  return (
    <EmptyState art="database" title={`No ${thing}s yet`} body={`Start with an empty ${thing}, or from one of your templates.`}>
      <button className="btn primary" onClick={() => make(null)}>
        <Plus size={14} /> New {thing}
      </button>
      {forDb(databaseId)
        .slice(0, 4)
        .map((t) => (
          <button key={t.id} className="btn" onClick={() => make(t)}>
            <Icon icon={t.data.icon} fallback={<LayoutTemplate size={14} />} /> {t.data.name}
          </button>
        ))}
    </EmptyState>
  );
}

export interface ViewToolsProps {
  view: View;
  props: Property[];
  search: string;
  onSearch: (s: string) => void;
  newButton?: React.ReactNode;
}

/** Search, filter, sort, group and properties of a view. */
export function ViewTools({ view, props, search, onSearch, newButton }: ViewToolsProps) {
  const updateView = useDb((s) => s.updateView);
  const filterRef = useRef<HTMLButtonElement>(null);
  const sortRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLButtonElement>(null);
  const propsRef = useRef<HTMLButtonElement>(null);
  const autoRef = useRef<HTMLButtonElement>(null);
  const autoCount = useDb((s) => automationsOf(s.databases.find((d) => d.id === view.databaseId)).filter((r) => r.enabled).length);
  const [menu, setMenu] = useState<"filter" | "sort" | "group" | "props" | "auto" | null>(null);
  const grouped = viewGroupProp(view, props);
  const [searchOpen, setSearchOpen] = useState(!!search);
  const close = () => setMenu(null);

  useEffect(() => {
    if (!searchOpen) onSearch("");
  }, [searchOpen, onSearch]);

  return (
    <>
      <div className="db-tools">
        {searchOpen ? (
          <div className="search-box">
            <Search size={14} />
            <input
              autoFocus
              value={search}
              placeholder="Search titles"
              onChange={(e) => onSearch(e.target.value)}
            />
            <button
              className="icon-btn tiny"
              onClick={() => setSearchOpen(false)}
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <button
            className="icon-btn"
            onClick={() => setSearchOpen(true)}
            title="Search"
          >
            <Search size={15} />
          </button>
        )}
        <button
          ref={filterRef}
          className={`tool-btn ${view.filters.length ? "on" : ""}`}
          onClick={() => setMenu("filter")}
        >
          <Filter size={14} /> Filter
          {view.filters.length ? ` · ${view.filters.length}` : ""}
        </button>
        <button
          ref={sortRef}
          className={`tool-btn ${view.sorts.length ? "on" : ""}`}
          onClick={() => setMenu("sort")}
        >
          <ArrowDownUp size={14} /> Sort
          {view.sorts.length ? ` · ${view.sorts.length}` : ""}
        </button>
        {view.type !== "board" && (
          <button ref={groupRef} className={`tool-btn ${grouped ? "on" : ""}`} onClick={() => setMenu("group")}>
            <Layers2 size={14} /> Group
            {grouped ? ` · ${grouped.name}` : ""}
          </button>
        )}
        <button
          ref={propsRef}
          className="tool-btn"
          onClick={() => setMenu("props")}
        >
          <Eye size={14} /> Properties
        </button>
        {!view.blockId && (
          <button ref={autoRef} className={`tool-btn ${autoCount ? "on" : ""}`} onClick={() => setMenu("auto")} title="Automations">
            <Zap size={14} />
            {autoCount ? ` ${autoCount}` : ""}
          </button>
        )}
        {newButton}
      </div>

      <Popover anchor={autoRef} open={menu === "auto"} onClose={close} width={480} align="end">
        <AutomationsPanel databaseId={view.databaseId} />
      </Popover>

      <Popover
        anchor={filterRef}
        open={menu === "filter"}
        onClose={close}
        width={420}
        align="end"
      >
        <FilterMenu view={view} props={props} />
      </Popover>
      <Popover
        anchor={sortRef}
        open={menu === "sort"}
        onClose={close}
        width={340}
        align="end"
      >
        <SortMenu view={view} props={props} />
      </Popover>
      <Popover anchor={groupRef} open={menu === "group"} onClose={close} width={260} align="end">
        <GroupMenu view={view} props={props} />
      </Popover>
      <Popover
        anchor={propsRef}
        open={menu === "props"}
        onClose={close}
        width={260}
        align="end"
      >
        <div className="menu-scroll">
          {view.type === "board" && (
            <div className="config-row">
              <span className="mono muted">Columns from</span>
              <select className="input" value={groupProp(view, props)?.id ?? ""} onChange={(e) => updateView({ ...view, groupBy: e.target.value })}>
                {props
                  .filter((p) => p.type === "status" || p.type === "select")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {view.type === "gallery" && (
            <div className="config-row">
              <span className="mono muted">Card size</span>
              <select
                className="input"
                value={view.cardSize ?? "medium"}
                onChange={(e) =>
                  updateView({
                    ...view,
                    cardSize: e.target.value as View["cardSize"],
                  })
                }
              >
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </select>
            </div>
          )}
          {(view.type === "gallery" || view.type === "board") && (
            <div className="config-row">
              <span className="mono muted">Card colour</span>
              <select
                className="input"
                aria-label="Card colour"
                value={viewColorProp(view, props)?.id ?? ""}
                onChange={(e) => updateView({ ...view, colorBy: e.target.value || undefined })}
              >
                <option value="">None</option>
                {props.filter(hasOptions).map((p) => (
                  <option key={p.id} value={p.id}>
                    By {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="menu-label">Shown in this view</div>
          {props
            .filter((p) => p.type !== "title")
            .map((p) => {
              const hidden = view.hidden.includes(p.id);
              const Icon = TYPE_ICON[p.type];
              return (
                <MenuItem
                  key={p.id}
                  icon={<Icon size={14} />}
                  onClick={() =>
                    updateView({
                      ...view,
                      hidden: hidden
                        ? view.hidden.filter((h) => h !== p.id)
                        : [...view.hidden, p.id],
                    })
                  }
                  right={
                    hidden ? (
                      <EyeOff size={14} className="muted" />
                    ) : (
                      <Eye size={14} />
                    )
                  }
                >
                  <span className={hidden ? "muted" : ""}>{p.name}</span>
                </MenuItem>
              );
            })}
        </div>
      </Popover>
    </>
  );
}

const OPS: { op: FilterOp; label: string; needsValue: boolean }[] = [
  { op: "contains", label: "contains", needsValue: true },
  { op: "equals", label: "is", needsValue: true },
  { op: "not_equals", label: "is not", needsValue: true },
  { op: "is_empty", label: "is empty", needsValue: false },
  { op: "is_not_empty", label: "is not empty", needsValue: false },
  { op: "checked", label: "is checked", needsValue: false },
  { op: "unchecked", label: "is unchecked", needsValue: false },
];

function FilterMenu({ view, props }: { view: View; props: Property[] }) {
  const updateView = useDb((s) => s.updateView);
  const set = (filters: View["filters"]) => updateView({ ...view, filters });
  return (
    <div className="editor pad">
      {view.filters.length === 0 && (
        <div className="menu-hint mono">
          No filters. Rows must match every filter.
        </div>
      )}
      {view.filters.map((f) => {
        const prop = props.find((p) => p.id === f.propertyId);
        const opts =
          prop?.type === "status"
            ? prop.config.statusOptions
            : prop?.config.options;
        const op = OPS.find((o) => o.op === f.op);
        const patch = (p: Partial<typeof f>) =>
          set(view.filters.map((x) => (x.id === f.id ? { ...x, ...p } : x)));
        return (
          <div className="filter-row" key={f.id}>
            <select
              className="input"
              value={f.propertyId}
              onChange={(e) => patch({ propertyId: e.target.value, value: "" })}
            >
              {props.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              className="input"
              value={f.op}
              onChange={(e) => patch({ op: e.target.value as FilterOp })}
            >
              {OPS.filter((o) =>
                prop?.type === "checkbox"
                  ? !o.needsValue
                  : !["checked", "unchecked"].includes(o.op),
              ).map((o) => (
                <option key={o.op} value={o.op}>
                  {o.label}
                </option>
              ))}
            </select>
            {op?.needsValue &&
              (opts && f.op !== "contains" ? (
                <select
                  className="input"
                  value={f.value ?? ""}
                  onChange={(e) => patch({ value: e.target.value })}
                >
                  <option value="">…</option>
                  {opts.map((o) => (
                    <option key={o.id} value={o.name.toLowerCase()}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="input"
                  value={f.value ?? ""}
                  placeholder="Value"
                  onChange={(e) => patch({ value: e.target.value })}
                />
              ))}
            <button
              className="icon-btn tiny"
              onClick={() => set(view.filters.filter((x) => x.id !== f.id))}
              title="Remove"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
      <button
        className="btn ghost small"
        onClick={() =>
          set([
            ...view.filters,
            {
              id: shortId(),
              propertyId:
                props.find((p) => p.type === "status")?.id ?? props[0].id,
              op: "equals",
              value: "",
            },
          ])
        }
      >
        <Plus size={13} /> Add filter
      </button>
    </div>
  );
}

function SortMenu({ view, props }: { view: View; props: Property[] }) {
  const updateView = useDb((s) => s.updateView);
  const set = (sorts: View["sorts"]) => updateView({ ...view, sorts });
  const unused = props.filter(
    (p) => !view.sorts.some((s) => s.propertyId === p.id),
  );
  return (
    <div className="editor pad">
      {view.sorts.length === 0 && (
        <div className="menu-hint mono">
          No sorts. Rows keep their manual order.
        </div>
      )}
      {view.sorts.map((s, i) => (
        <div className="filter-row" key={s.propertyId}>
          <select
            className="input"
            value={s.propertyId}
            onChange={(e) =>
              set(
                view.sorts.map((x, j) =>
                  j === i ? { ...x, propertyId: e.target.value } : x,
                ),
              )
            }
          >
            {props
              .filter((p) => p.id === s.propertyId || unused.includes(p))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <select
            className="input"
            value={s.dir}
            onChange={(e) =>
              set(
                view.sorts.map((x, j) =>
                  j === i ? { ...x, dir: e.target.value as "asc" | "desc" } : x,
                ),
              )
            }
          >
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
          <button
            className="icon-btn tiny"
            onClick={() => set(view.sorts.filter((_, j) => j !== i))}
            title="Remove"
          >
            <X size={12} />
          </button>
        </div>
      ))}
      {unused.length > 0 && (
        <button
          className="btn ghost small"
          onClick={() =>
            set([...view.sorts, { propertyId: unused[0].id, dir: "asc" }])
          }
        >
          <Plus size={13} /> Add sort
        </button>
      )}
    </div>
  );
}

function GroupMenu({ view, props }: { view: View; props: Property[] }) {
  const updateView = useDb((s) => s.updateView);
  const current = viewGroupProp(view, props);
  // Times read best newest first. Folded groups belong to the property they were folded under.
  const pick = (p?: Property) =>
    p?.id !== current?.id &&
    updateView({ ...view, groupBy: p?.id, folded: [], keptGroups: [], groupDesc: p?.type === "created_time" || p?.type === "last_edited_time" });
  return (
    <div className="menu-scroll">
      {current && (
        <>
          {isDateLike(current) && (
            <div className="config-row">
              <span className="mono muted">Per</span>
              <select
                className="input"
                aria-label="Group dates per"
                value={view.groupDate ?? "month"}
                onChange={(e) => updateView({ ...view, groupDate: e.target.value as GroupDateBy, folded: [] })}
              >
                <option value="day">Day</option>
                <option value="week">Week</option>
                <option value="month">Month</option>
                <option value="year">Year</option>
              </select>
            </div>
          )}
          <MenuItem icon={<ArrowDownUp size={14} />} right={view.groupDesc && <Check size={13} />} onClick={() => updateView({ ...view, groupDesc: !view.groupDesc })}>
            Reverse order
          </MenuItem>
          {["status", "select", "multi_select", "checkbox"].includes(current.type) && (
            <MenuItem icon={<Eye size={14} />} right={view.showEmptyGroups && <Check size={13} />} onClick={() => updateView({ ...view, showEmptyGroups: !view.showEmptyGroups })}>
              Show empty groups
            </MenuItem>
          )}
          <GroupTotalPicker view={view} props={props} />
          <div className="menu-sep" />
        </>
      )}
      <div className="menu-label">Group by</div>
      <MenuItem icon={<X size={14} />} right={!current && <Check size={13} />} onClick={() => pick()}>
        None
      </MenuItem>
      {props.filter(canGroupBy).map((p) => {
        const Icon = TYPE_ICON[p.type];
        return (
          <MenuItem key={p.id} icon={<Icon size={14} />} right={p.id === current?.id && <Check size={13} />} onClick={() => pick(p)}>
            {p.name}
          </MenuItem>
        );
      })}
    </div>
  );
}
