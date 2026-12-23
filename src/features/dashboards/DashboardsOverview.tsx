/** All dashboards as cards: search, filter by tag, group, pin to the tab bar. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Layers, LayoutDashboard, MoreHorizontal, Pin, PinOff, Plus, Search, Trash2, X } from "lucide-react";
import { GroupSection, toggleKey } from "@/app/GroupSection";
import { Icon } from "@/app/Icon";
import { IconPopover } from "@/app/IconPicker";
import { MenuItem, Popover } from "@/app/Popover";
import { periodName, periodOf } from "@/features/database/groups";
import { Tag } from "@/features/database/props/meta";
import { dragItem } from "@/lib/dragItem";
import { uuidTime } from "@/lib/ids";
import { useCanvas, type Block } from "@/features/canvas/store";
import { allTags, tagColor, useDashboards, type Dashboard, type DashboardPatch } from "./store";
import { DashboardGroups } from "./DashboardGroups";
import { GlobalVariables } from "./GlobalVariables";

type Sort = "manual" | "name" | "newest";
/** What a dashboard has to group by. Not the named groups that rotate on Home (DashboardGroups). */
type GroupBy = "none" | "tag" | "pinned" | "created";
interface Prefs {
  sort: Sort;
  groupBy: GroupBy;
  /** Folded groups, as "<groupBy>:<key>". */
  folded: string[];
  globals: boolean;
}
const PREFS_KEY = "providence.dashboards.overview";

interface Props {
  onOpen: (id: string) => void;
  onCreate: (init?: DashboardPatch) => void;
  onDuplicate: (id: string) => void;
  onDelete: (d: Dashboard) => void;
}

function readPrefs(): Prefs {
  const base: Prefs = { sort: "manual", groupBy: "none", folded: [], globals: true };
  try {
    // `group` was the "Group by tag" checkbox before there was a choice.
    const { group, ...saved } = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return { ...base, ...(group ? { groupBy: "tag" } : {}), ...saved };
  } catch {
    return base;
  }
}

interface Group {
  key: string;
  name: string;
  tag?: string;
  items: Dashboard[];
  /** What a dashboard made in this group starts with; absent when it can't be put there. */
  init?: DashboardPatch;
}

function groupDashboards(list: Dashboard[], by: GroupBy, tags: string[]): Group[] {
  let groups: Group[] = [];
  if (by === "tag")
    groups = [
      ...tags.map((t) => ({ key: t, name: t, tag: t, items: list.filter((d) => d.tags.includes(t)), init: { tags: [t] } })),
      { key: "", name: "No tag", items: list.filter((d) => d.tags.length === 0), init: {} },
    ];
  if (by === "pinned")
    groups = [
      { key: "pinned", name: "Pinned", items: list.filter((d) => d.pinned), init: { pinned: true } },
      { key: "", name: "Not pinned", items: list.filter((d) => !d.pinned), init: {} },
    ];
  if (by === "created") {
    const months = new Map<string, Dashboard[]>();
    for (const d of list) {
      const key = periodOf(new Date(uuidTime(d.id)).toISOString(), "month");
      months.set(key, [...(months.get(key) ?? []), d]);
    }
    groups = [...months].sort(([a], [b]) => b.localeCompare(a)).map(([key, items]) => ({ key, name: periodName(key, "month"), items }));
  }
  return groups.filter((g) => g.items.length);
}

export function DashboardsOverview({ onOpen, onCreate, onDuplicate, onDelete }: Props) {
  const dashboards = useDashboards((s) => s.dashboards);
  const update = useDashboards((s) => s.update);
  const byParent = useCanvas((s) => s.byParent);
  const loadBlocks = useCanvas((s) => s.load);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<string[]>([]);
  const [prefs, setPrefs] = useState(readPrefs);
  const tags = useMemo(() => allTags(dashboards), [dashboards]);

  useEffect(() => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)), [prefs]);
  // Block layouts feed the card thumbnails.
  useEffect(() => {
    for (const d of dashboards) if (!byParent[d.id]) loadBlocks(d.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboards.length]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = dashboards.filter(
      (d) =>
        filter.every((t) => d.tags.includes(t)) &&
        (!needle || [d.name, d.description ?? "", ...d.tags].some((s) => s.toLowerCase().includes(needle))),
    );
    return list.sort((a, b) =>
      prefs.sort === "name"
        ? a.name.localeCompare(b.name)
        : prefs.sort === "newest"
          ? b.id.localeCompare(a.id) // uuidv7: ids sort by creation time
          : a.position - b.position,
    );
  }, [dashboards, q, filter, prefs.sort]);

  const groups = groupDashboards(shown, prefs.groupBy, filter.length ? tags.filter((t) => filter.includes(t)) : tags);
  const canAdd = !q && !filter.length;

  const move = (id: string, from: string, to: Group) => {
    const d = dashboards.find((x) => x.id === id);
    if (!d || from === to.key) return;
    if (prefs.groupBy === "pinned") return void update(id, { pinned: to.key === "pinned" });
    // Only the tag it was dragged out of goes; the others stay.
    const rest = d.tags.filter((t) => t !== from && t !== to.key);
    void update(id, { tags: to.tag ? [...rest, to.tag] : rest });
  };

  const grid = (items: Dashboard[], withNew: boolean, init?: DashboardPatch, dragFrom?: string) => (
    <div className="gallery dash-gallery">
      {items.map((d) => (
        <DashCard
          key={d.id}
          d={d}
          dragFrom={dragFrom}
          blocks={byParent[d.id]}
          onOpen={() => onOpen(d.id)}
          onDuplicate={() => onDuplicate(d.id)}
          onDelete={() => onDelete(d)}
          onTag={(t) => setFilter((f) => (f.includes(t) ? f : [...f, t]))}
        />
      ))}
      {withNew && (
        <button className="g-card g-new dash-new" onClick={() => onCreate(init)}>
          <Plus size={18} /> New dashboard
        </button>
      )}
    </div>
  );

  return (
    <div className="dash-overview">
      <div className="dash-ov-bar">
        <label className="ip-search dash-search">
          <Search size={13} />
          <input placeholder="Search dashboards…" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button className="icon-btn" onClick={() => setQ("")} aria-label="Clear search">
              <X size={12} />
            </button>
          )}
        </label>
        <div className="seg small">
          {(["manual", "name", "newest"] as Sort[]).map((s) => (
            <button key={s} className={prefs.sort === s ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, sort: s }))}>
              {s === "manual" ? "Manual" : s === "name" ? "A–Z" : "Newest"}
            </button>
          ))}
        </div>
        <label className="dash-groupby mono muted">
          Group by
          <select className="input" value={prefs.groupBy} onChange={(e) => setPrefs((p) => ({ ...p, groupBy: e.target.value as GroupBy }))}>
            <option value="none">None</option>
            <option value="tag">Tag</option>
            <option value="pinned">Pinned</option>
            <option value="created">Month created</option>
          </select>
        </label>
        <span className="mono muted dash-count">
          {shown.length}/{dashboards.length}
        </span>
      </div>

      {tags.length > 0 && (
        <div className="dash-tag-filter">
          {tags.map((t) => (
            <button
              key={t}
              className={`tag-chip ${filter.includes(t) ? "on" : ""}`}
              onClick={() => setFilter((f) => (f.includes(t) ? f.filter((x) => x !== t) : [...f, t]))}
            >
              <Tag color={tagColor(t)}>{t}</Tag>
            </button>
          ))}
          {filter.length > 0 && (
            <button className="link-btn mono" onClick={() => setFilter([])}>
              clear
            </button>
          )}
        </div>
      )}

      <DashboardGroups />

      <GlobalVariables
        dashboards={dashboards}
        byParent={byParent}
        open={prefs.globals}
        onToggle={() => setPrefs((p) => ({ ...p, globals: !p.globals }))}
        onOpen={onOpen}
      />

      {shown.length === 0 && dashboards.length > 0 && <div className="inbox-empty mono muted">No dashboards match.</div>}

      {groups.map((g) => {
        const id = `${prefs.groupBy}:${g.key}`;
        return (
          <GroupSection
            key={id}
            name={g.name}
            label={g.tag ? <Tag color={tagColor(g.tag)}>{g.tag}</Tag> : <span className="grp-name">{g.name}</span>}
            count={g.items.length}
            folded={prefs.folded.includes(id)}
            onFold={() => setPrefs((p) => ({ ...p, folded: toggleKey(p.folded, id) }))}
            onAdd={canAdd && g.init ? () => onCreate(g.init) : undefined}
            drop={g.init && { kind: "dashboard", onDrop: (did, from) => move(did, from, g) }}
          >
            {grid(g.items, canAdd && !!g.init, g.init, g.init && g.key)}
          </GroupSection>
        );
      })}
      {(prefs.groupBy === "none" || groups.length === 0) && grid(shown, canAdd || dashboards.length === 0)}
      {prefs.groupBy === "created" && groups.length > 0 && canAdd && (
        <button className="btn ghost dash-new-row" onClick={() => onCreate()}>
          <Plus size={14} /> New dashboard
        </button>
      )}
    </div>
  );
}

function DashCard({
  d,
  dragFrom,
  blocks,
  onOpen,
  onDuplicate,
  onDelete,
  onTag,
}: {
  d: Dashboard;
  /** Key of the group the card is in, when it can be dragged to another. */
  dragFrom?: string;
  blocks?: Block[];
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onTag: (t: string) => void;
}) {
  const update = useDashboards((s) => s.update);
  const groups = useDashboards((s) => s.groups);
  const { createGroup, updateGroup } = useDashboards.getState();
  const more = useRef<HTMLButtonElement>(null);
  const iconBtn = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);

  return (
    <div
      className={`g-card dash-card ${d.pinned ? "pinned" : ""}`}
      {...dragItem("dashboard", d.id, dragFrom)}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && onOpen()}
    >
      <div className="g-cover dash-thumb">
        <Thumb blocks={blocks} icon={d.icon} />
        <div className="dash-card-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className={`icon-btn ${d.pinned ? "on" : ""}`}
            title={d.pinned ? "Unpin from tab bar" : "Pin to tab bar"}
            onClick={() => update(d.id, { pinned: !d.pinned })}
          >
            {d.pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
          <button ref={more} className="icon-btn" title="More" onClick={() => setMenu(true)}>
            <MoreHorizontal size={14} />
          </button>
        </div>
      </div>
      <div className="g-body">
        <div className="g-title dash-card-title">
          <button
            ref={iconBtn}
            className="dash-card-icon"
            title="Change icon"
            onClick={(e) => {
              e.stopPropagation();
              setPicking(true);
            }}
          >
            <Icon icon={d.icon} fallback={<LayoutDashboard size={15} />} />
          </button>
          <span className="dash-card-name">{d.name}</span>
        </div>
        {d.description && <div className="dash-card-desc muted">{d.description}</div>}
        <div className="tags">
          {d.tags.map((t) => (
            <button
              key={t}
              className="tag-chip"
              onClick={(e) => {
                e.stopPropagation();
                onTag(t);
              }}
              title={`Filter by ${t}`}
            >
              <Tag color={tagColor(t)}>{t}</Tag>
            </button>
          ))}
        </div>
        <div className="mono muted dash-card-meta">{blocks ? `${blocks.length} block${blocks.length === 1 ? "" : "s"}` : "…"}
          {d.pinned && (
            <span className="dash-pinned">
              <Pin size={10} /> pinned
            </span>
          )}</div>
      </div>

      <div onClick={(e) => e.stopPropagation()}>
        <IconPopover anchor={iconBtn} open={picking} onClose={() => setPicking(false)} value={d.icon} onPick={(icon) => update(d.id, { icon })} />
        <Popover anchor={more} open={menu} onClose={() => setMenu(false)} width={200} align="end">
          <div className="editor">
            <MenuItem icon={d.pinned ? <PinOff size={14} /> : <Pin size={14} />} onClick={() => (update(d.id, { pinned: !d.pinned }), setMenu(false))}>
              {d.pinned ? "Unpin from tabs" : "Pin to tabs"}
            </MenuItem>
            <MenuItem icon={<Copy size={14} />} onClick={() => (onDuplicate(), setMenu(false))}>
              Duplicate
            </MenuItem>
            <div className="menu-label">Groups</div>
            {groups.map((g) => {
              const on = g.items.includes(d.id);
              return (
                <MenuItem
                  key={g.id}
                  icon={<Layers size={14} />}
                  right={on && <Check size={13} />}
                  onClick={() => void updateGroup(g.id, { items: on ? g.items.filter((x) => x !== d.id) : [...g.items, d.id] })}
                >
                  {g.name}
                </MenuItem>
              );
            })}
            <MenuItem icon={<Plus size={14} />} onClick={() => (void createGroup([d.id]), setMenu(false))}>
              New group with this
            </MenuItem>
            <div className="menu-sep" />
            <MenuItem icon={<Trash2 size={14} />} danger onClick={() => (onDelete(), setMenu(false))}>
              Delete
            </MenuItem>
          </div>
        </Popover>
      </div>
    </div>
  );
}

/** A miniature of the dashboard's block layout. */
function Thumb({ blocks, icon }: { blocks?: Block[]; icon?: string }) {
  if (!blocks || blocks.length === 0)
    return (
      <span className="g-cover-icon">
        <Icon icon={icon} fallback={<LayoutDashboard size={30} strokeWidth={1.4} />} />
      </span>
    );
  const rows = Math.max(8, ...blocks.map((b) => b.layout.y + b.layout.h));
  return (
    <div className="dash-mini">
      {blocks.map((b) => (
        <span
          key={b.id}
          className={`dash-mini-b k-${kind(b.type)}`}
          style={{
            left: `${(b.layout.x / 12) * 100}%`,
            width: `${(b.layout.w / 12) * 100}%`,
            top: `${(b.layout.y / rows) * 100}%`,
            height: `${(b.layout.h / rows) * 100}%`,
          }}
        />
      ))}
      {icon && (
        <span className="dash-mini-icon">
          <Icon icon={icon} />
        </span>
      )}
    </div>
  );
}

function kind(t: Block["type"]): "live" | "math" | "text" | "other" {
  if (["value", "gauge", "trend", "lamp", "slider", "timer", "clock"].includes(t)) return "live";
  if (["graph", "latex", "lua"].includes(t)) return "math";
  if (["text", "callout"].includes(t)) return "text";
  return "other";
}
