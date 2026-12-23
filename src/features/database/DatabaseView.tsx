import { NewButton } from "@/features/templates/TemplateUi";
import { useTemplates } from "@/features/templates/store";
import { EmptyState } from "@/app/EmptyState";
import { GroupSection, toggleKey } from "@/app/GroupSection";
import { Icon } from "@/app/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSubView } from "@/lib/nav";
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
  Star,
  Table2,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { MenuItem, Popover } from "@/app/Popover";
import { shortId } from "@/lib/ids";
import { takeStartPage } from "@/lib/windows";
import { applyView, type Ctx } from "./compute";
import { GroupTotal, GroupTotalPicker, groupTotalOf } from "./calc";
import { canGroupBy, groupPages, hasOptions, isDateLike, movedValue, optionsOf, valueColor, viewColorProp, viewGroupProp, type PageGroup } from "./groups";
import { Lightbox } from "./Lightbox";
import { AutomationsPanel } from "./AutomationsPanel";
import { automationsOf } from "./automations";
import { StatusTag, Tag, TYPE_ICON } from "./props/meta";
import { nest } from "./nesting";
import { NEW_COLORS } from "./props/PropertyValue";
import { useDb } from "./store";
import type { FilterOp, GroupDateBy, OptionColor, Page, Property, StatusOption, View, ViewType } from "./types";
import { GalleryView } from "./views/GalleryView";
import { FeedView } from "./views/FeedView";
import { ListView } from "./views/ListView";
import { BoardView } from "@/features/planning/BoardView";
import { TableView } from "./views/TableView";

const VIEW_ICON: Record<ViewType, typeof Table2> = {
  table: Table2,
  gallery: GalleryVerticalEnd,
  list: List,
  feed: Newspaper,
  board: Kanban,
};
const VIEW_NAME: Record<ViewType, string> = { table: "Table", gallery: "Gallery", list: "List", feed: "Feed", board: "Board" };
const VIEW_HINT: Record<ViewType, string> = {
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

/** A database rendered through one of its views, with toolbar and page lightbox. */
export function DatabaseView({ databaseId }: { databaseId: string }) {
  const { databases, properties, views, pages, updateView, createPage, setValue } = useDb();
  const ctx: Ctx = useMemo(
    () => ({ databases, properties, pages }),
    [databases, properties, pages],
  );
  const dbProps = useMemo(
    () =>
      properties
        .filter((p) => p.databaseId === databaseId)
        .sort((a, b) => a.position - b.position),
    [properties, databaseId],
  );
  const dbViews = useMemo(
    () =>
      views
        .filter((v) => v.databaseId === databaseId)
        .sort((a, b) => a.position - b.position),
    [views, databaseId],
  );
  const [viewId, setViewId] = useState<string | null>(null);
  const view =
    dbViews.find((v) => v.id === viewId) ??
    dbViews.find((v) => v.isDefault) ??
    dbViews[0];
  useSubView(`db.${databaseId}.view`, view?.id ?? "", setViewId);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  // A window opened on a page shows it straight away, once its database has loaded.
  useEffect(() => {
    const id = takeStartPage((pid) => pages.some((p) => p.id === pid && p.databaseId === databaseId));
    if (id) setOpenId(id);
  }, [pages, databaseId]);

  const rows = useMemo(() => {
    if (!view) return [];
    const dbPages = pages.filter((p) => p.databaseId === databaseId);
    return applyView(dbPages, view, dbProps, ctx, search);
  }, [pages, databaseId, view, dbProps, ctx, search]);

  const groupBy = view && viewGroupProp(view, dbProps);
  const groups = useMemo(() => (view && groupBy ? groupPages(rows, view, groupBy, ctx) : null), [rows, view, groupBy, ctx]);
  // The lightbox steps through pages in the order they are on screen; one in two groups counts once.
  const order = useMemo(() => {
    const nested = view?.type === "table" || view?.type === "list";
    const lists = groups ? groups.map((g) => g.pages) : [rows];
    return [...new Set(lists.flatMap((l) => (nested ? nest(l, pages).map((r) => r.page) : l)).map((p) => p.id))];
  }, [groups, rows, pages, view?.type]);

  if (!view) return null;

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

  /** The view's own layout, for all pages or for those of one group. */
  const body = (list: Page[], group?: PageGroup) => {
    // Pages can be added to a group, or dragged out of it, when its value can be set.
    const inGroup = group && { init: group.init, noNew: !group.init, dragFrom: group.init && group.key };
    const shared = { view, pages: list, ctx, onOpen: setOpenId, ...inGroup };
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
          <BoardView pages={list} statusProp={g} cardProps={cardProps.filter((p) => p.id !== g.id)} ctx={ctx} onOpen={setOpenId} tint={tint} />
        ) : (
          <div className="mono muted dbv-empty">A board needs a Status or Select property to make its columns. Add one with + Add a property on any page.</div>
        );
      }
      default:
        return <GalleryView {...shared} props={cardProps} tint={tint} />;
    }
  };

  return (
    <div className="dbv">
      <Toolbar
        views={dbViews}
        view={view}
        props={dbProps}
        onView={setViewId}
        search={search}
        onSearch={setSearch}
        newButton={<NewButton databaseId={databaseId} onCreated={setOpenId} />}
      />
      {groups && groupBy
        ? groups.map((g) => (
            <GroupSection
              key={g.key}
              name={g.name}
              label={<GroupLabel prop={groupBy} name={g.name} color={g.color} />}
              count={g.pages.length}
              folded={!!view.folded?.includes(g.key)}
              onFold={() => updateView({ ...view, folded: toggleKey(view.folded ?? [], g.key) })}
              onAdd={g.init && (() => void createPage(databaseId, { props: g.init }).then((p) => setOpenId(p.id)))}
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
          onClearSearch={() => setSearch("")}
          onCreated={setOpenId}
        />
      )}
      {openId && (
        <Lightbox
          pageId={openId}
          ctx={ctx}
          order={order}
          onNavigate={setOpenId}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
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

interface ToolbarProps {
  views: View[];
  view: View;
  props: Property[];
  onView: (id: string) => void;
  search: string;
  onSearch: (s: string) => void;
  newButton: React.ReactNode;
}

function Toolbar({
  views,
  view,
  props,
  onView,
  search,
  onSearch,
  newButton,
}: ToolbarProps) {
  const { addView, updateView, deleteView } = useDb();
  const addRef = useRef<HTMLButtonElement>(null);
  const filterRef = useRef<HTMLButtonElement>(null);
  const sortRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLButtonElement>(null);
  const propsRef = useRef<HTMLButtonElement>(null);
  const autoRef = useRef<HTMLButtonElement>(null);
  const autoCount = useDb((s) => automationsOf(s.databases.find((d) => d.id === view.databaseId)).filter((r) => r.enabled).length);
  const [menu, setMenu] = useState<"add" | "filter" | "sort" | "group" | "props" | "auto" | null>(
    null,
  );
  const grouped = viewGroupProp(view, props);
  const [searchOpen, setSearchOpen] = useState(!!search);
  const close = () => setMenu(null);

  useEffect(() => {
    if (!searchOpen) onSearch("");
  }, [searchOpen, onSearch]);

  return (
    <div className="db-toolbar">
      <div className="view-tabs" role="tablist">
        {views.map((v) => (
          <ViewTab
            key={v.id}
            view={v}
            active={v.id === view.id}
            onClick={() => onView(v.id)}
            canDelete={views.length > 1}
            onDelete={() => deleteView(v.id)}
            isDefault={
              views.some((x) => x.isDefault)
                ? !!v.isDefault
                : v.id === views[0]?.id
            }
            onMakeDefault={() =>
              views.forEach(
                (x) =>
                  !!x.isDefault !== (x.id === v.id) &&
                  updateView({ ...x, isDefault: x.id === v.id }),
              )
            }
          />
        ))}
        <button
          ref={addRef}
          className="icon-btn"
          onClick={() => setMenu("add")}
          title="Add a view"
        >
          <Plus size={15} />
        </button>
      </div>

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
        <button ref={autoRef} className={`tool-btn ${autoCount ? "on" : ""}`} onClick={() => setMenu("auto")} title="Automations">
          <Zap size={14} />
          {autoCount ? ` ${autoCount}` : ""}
        </button>
        {newButton}
      </div>

      <Popover anchor={autoRef} open={menu === "auto"} onClose={close} width={480} align="end">
        <AutomationsPanel databaseId={view.databaseId} />
      </Popover>

      <Popover
        anchor={addRef}
        open={menu === "add"}
        onClose={close}
        width={300}
      >
        {(["table", "gallery", "list", "feed", "board"] as ViewType[]).map((t) => {
          const Icon = VIEW_ICON[t];
          return (
            <MenuItem
              key={t}
              icon={<Icon size={14} />}
              onClick={async () => {
                let v = await addView(view.databaseId, t, VIEW_NAME[t]);
                // A feed already says when each post changed; the date columns would repeat it.
                if (t === "feed") {
                  v = { ...v, hidden: props.filter((p) => p.type === "created_time" || p.type === "last_edited_time").map((p) => p.id) };
                  await updateView(v);
                }
                onView(v.id);
                close();
              }}
            >
              {VIEW_NAME[t]} <span className="mono muted view-hint">{VIEW_HINT[t]}</span>
            </MenuItem>
          );
        })}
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
    </div>
  );
}

function ViewTab({
  view,
  active,
  onClick,
  canDelete,
  onDelete,
  isDefault,
  onMakeDefault,
}: {
  view: View;
  active: boolean;
  onClick: () => void;
  canDelete: boolean;
  onDelete: () => void;
  isDefault: boolean;
  onMakeDefault: () => void;
}) {
  const updateView = useDb((s) => s.updateView);
  const ref = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [name, setName] = useState(view.name);
  const Icon = VIEW_ICON[view.type];
  return (
    <>
      <button
        ref={ref}
        role="tab"
        aria-selected={active}
        className={`view-tab ${active ? "active" : ""}`}
        onClick={() => (active ? setMenu(true) : onClick())}
        title={active ? "View options" : view.name}
      >
        <Icon size={14} /> {view.name}
        {isDefault && (
          <Star size={11} className="view-default" aria-label="Default view" />
        )}
      </button>
      <Popover
        anchor={ref}
        open={menu}
        onClose={() => setMenu(false)}
        width={240}
      >
        <div className="prop-menu-head">
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() =>
              name.trim() && updateView({ ...view, name: name.trim() })
            }
            onKeyDown={(e) =>
              e.key === "Enter" && (e.target as HTMLInputElement).blur()
            }
          />
        </div>
        <MenuItem
          icon={<Star size={14} />}
          onClick={() => {
            setMenu(false);
            if (!isDefault) onMakeDefault();
          }}
        >
          {isDefault ? "Default view" : "Make default view"}
        </MenuItem>
        {canDelete && (
          <MenuItem
            icon={<Trash2 size={14} />}
            danger
            onClick={() => {
              setMenu(false);
              onDelete();
            }}
          >
            Delete view
          </MenuItem>
        )}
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
