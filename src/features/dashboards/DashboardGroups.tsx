/** Dashboard groups: named sets that take turns on Home or in kiosk mode. */
import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, Home, LayoutDashboard, Layers, MonitorPlay, Plus, Trash2, X } from "lucide-react";
import { askConfirm } from "@/app/Confirm";
import { Icon } from "@/app/Icon";
import { Popover } from "@/app/Popover";
import { pinToHome } from "@/features/home/Ambient";
import { enterKiosk } from "@/features/home/Kiosk";
import { goTo } from "@/lib/nav";
import { groupItems, ROTATE_SECONDS, secondsLabel, useDashboards, type DashboardGroup } from "./store";

export function DashboardGroups() {
  const groups = useDashboards((s) => s.groups);
  const createGroup = useDashboards((s) => s.createGroup);
  /** The group just made here: its editor opens by itself. */
  const [fresh, setFresh] = useState<string | null>(null);
  return (
    <section className="dash-groups">
      <div className="section-label dash-group-label">Groups that rotate on Home</div>
      <div className="dash-groups-row">
        {groups.map((g) => (
          <GroupCard key={g.id} group={g} startOpen={fresh === g.id} />
        ))}
        <button className="dash-group-new" onClick={() => void createGroup().then((g) => setFresh(g.id))} title="A set of dashboards that take turns on Home">
          <Plus size={14} /> New group
        </button>
      </div>
    </section>
  );
}

function GroupCard({ group, startOpen }: { group: DashboardGroup; startOpen: boolean }) {
  const dashboards = useDashboards((s) => s.dashboards);
  const items = groupItems(group, dashboards);
  const btn = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(startOpen);
  const empty = items.length === 0;
  return (
    <div className="card dash-group-card">
      <button ref={btn} className="dash-group-open" onClick={() => setEditing(true)} title="Edit this group">
        <span className="dash-group-name">
          <Layers size={14} /> {group.name}
        </span>
        <span className="mono muted dash-group-sub">{empty ? "empty: click to add dashboards" : items.map((d) => d.name).join(" · ")}</span>
      </button>
      <button
        className="icon-btn"
        disabled={empty}
        title="Show on Home"
        onClick={() => {
          pinToHome({ kind: "group", id: group.id });
          goTo("home");
        }}
      >
        <Home size={14} />
      </button>
      <button className="icon-btn" disabled={empty} title="Play full screen (Esc leaves)" onClick={() => enterKiosk(group.id)}>
        <MonitorPlay size={14} />
      </button>
      <Popover anchor={btn} open={editing} onClose={() => setEditing(false)} width={320}>
        <GroupEditor group={group} />
      </Popover>
    </div>
  );
}

function GroupEditor({ group }: { group: DashboardGroup }) {
  const dashboards = useDashboards((s) => s.dashboards);
  const { updateGroup, removeGroup } = useDashboards.getState();
  const items = groupItems(group, dashboards);
  const ids = items.map((d) => d.id);
  const rest = dashboards.filter((d) => !ids.includes(d.id)).sort((a, b) => a.position - b.position);
  const save = (next: string[]) => void updateGroup(group.id, { items: next });
  const move = (i: number, by: number) => {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    save(next);
  };
  return (
    <div className="editor pad group-editor">
      <input
        className="input"
        autoFocus
        aria-label="Group name"
        value={group.name}
        onFocus={(e) => e.target.select()}
        onChange={(e) => void updateGroup(group.id, { name: e.target.value })}
        onBlur={(e) => !e.target.value.trim() && void updateGroup(group.id, { name: "New group" })}
      />
      <div className="menu-scroll">
        <div className="menu-label">In this group, in order</div>
        {items.length === 0 && <div className="menu-hint">Add dashboards from the list below.</div>}
        {items.map((d, i) => (
          <div className="group-item" key={d.id}>
            <Icon icon={d.icon} fallback={<LayoutDashboard size={14} />} />
            <span className="group-item-name">{d.name}</span>
            <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title="Earlier">
              <ChevronUp size={13} />
            </button>
            <button className="icon-btn" disabled={i === items.length - 1} onClick={() => move(i, 1)} title="Later">
              <ChevronDown size={13} />
            </button>
            <button className="icon-btn" onClick={() => save(ids.filter((x) => x !== d.id))} title="Take out of the group">
              <X size={13} />
            </button>
          </div>
        ))}
        {rest.length > 0 && <div className="menu-label">Other dashboards</div>}
        {rest.map((d) => (
          <button key={d.id} className="menu-item" onClick={() => save([...ids, d.id])} title="Add to the group">
            <span className="mi-icon">
              <Icon icon={d.icon} fallback={<LayoutDashboard size={14} />} />
            </span>
            <span className="mi-label">{d.name}</span>
            <span className="mi-right">
              <Plus size={13} />
            </span>
          </button>
        ))}
      </div>
      <div className="group-foot">
        <label className="mono muted">
          Each for{" "}
          <select className="input kiosk-secs" value={group.seconds} onChange={(e) => void updateGroup(group.id, { seconds: Number(e.target.value) })}>
            {ROTATE_SECONDS.map((s) => (
              <option key={s} value={s}>
                {secondsLabel(s)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn ghost small"
          onClick={() =>
            void askConfirm({ title: `Delete group “${group.name}”?`, body: "The dashboards in it stay." }).then((yes) => {
              if (yes) void removeGroup(group.id);
            })
          }
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    </div>
  );
}
