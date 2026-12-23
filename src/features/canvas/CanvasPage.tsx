import { askConfirm } from "../../app/Confirm";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutDashboard, LayoutGrid, Plus, Trash2, Cpu, Pin, PinOff, X } from "lucide-react";
import { PageHeader } from "@/app/ui";
import { useSubView } from "@/lib/nav";
import { Icon } from "@/app/Icon";
import { IconPopover } from "@/app/IconPicker";
import { useDb } from "@/features/database/store";
import type { Ctx } from "@/features/database/compute";
import { Lightbox } from "@/features/database/Lightbox";
import { allTags, useDashboards, type Dashboard, type DashboardPatch } from "@/features/dashboards/store";
import { DashboardsOverview } from "@/features/dashboards/DashboardsOverview";
import { TagEditor } from "@/features/dashboards/TagEditor";
import { DevicesPanel } from "@/features/devices/DevicesPanel";
import { useDevices } from "@/features/devices/store";
import { Canvas } from "./Canvas";
import { useCanvas } from "./store";

type Tab = "dashboards" | "devices";
/** Which dashboard (or "overview") was open last; restored on the next visit. */
const OPEN_KEY = "providence.dashboards.open";
const OVERVIEW = "overview";

export function CanvasPage() {
  const { dashboards, loaded, load, create, update, remove } = useDashboards();
  const { databases, properties, pages, load: loadDb, loaded: dbLoaded } = useDb();
  const devices = useDevices((s) => s.devices);
  const status = useDevices((s) => s.status);
  const [tab, setTab] = useState<Tab>("dashboards");
  const [openId, setOpenIdState] = useState<string>(() => localStorage.getItem(OPEN_KEY) ?? OVERVIEW);
  const [openPage, setOpenPage] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const iconBtn = useRef<HTMLButtonElement>(null);

  const setOpenId = (id: string) => {
    setOpenIdState(id);
    localStorage.setItem(OPEN_KEY, id);
  };
  // Back / forward (mouse side buttons, Alt + arrows) walk dashboards and the Devices tab.
  useSubView("canvas.dashboard", openId, setOpenId);
  useSubView("canvas.tab", tab, (t) => setTab(t as Tab));

  useEffect(() => {
    if (!loaded) load();
    if (!dbLoaded) loadDb();
  }, [loaded, load, dbLoaded, loadDb]);

  const active = openId === OVERVIEW ? undefined : dashboards.find((d) => d.id === openId);
  const showOverview = !active;
  const pinned = useMemo(() => dashboards.filter((d) => d.pinned).sort((a, b) => a.position - b.position), [dashboards]);
  const knownTags = useMemo(() => allTags(dashboards), [dashboards]);
  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);
  const live = devices.filter((d) => d.enabled && status[d.id]?.ok).length;

  const newDashboard = (init?: DashboardPatch) => create(undefined, init).then((d) => setOpenId(d.id));
  const del = (d: Dashboard) => {
    void askConfirm({ title: `Delete dashboard “${d.name}”?`, body: "All its blocks will be removed. This can't be undone." }).then((yes) => yes && remove(d.id).then(() => openId === d.id && setOpenId(OVERVIEW)));
  };
  const duplicate = async (id: string) => {
    const copy = await useDashboards.getState().duplicate(id);
    if (!copy) return;
    const canvas = useCanvas.getState();
    if (!canvas.byParent[id]) await canvas.load(id);
    const blocks = useCanvas.getState().byParent[id] ?? [];
    for (const b of blocks) await canvas.add(copy.id, b.type, b.layout, structuredClone(b.data ?? {}));
  };

  const tabBtn = (d: Dashboard, temp = false) => (
    <button
      key={d.id}
      className={`dash-tab ${active?.id === d.id ? "on" : ""} ${temp ? "temp" : ""}`}
      onClick={() => setOpenId(d.id)}
      title={temp ? "Not pinned: shown while open" : d.name}
    >
      {d.icon && <Icon icon={d.icon} />}
      <span>{d.name}</span>
    </button>
  );

  return (
    <div className="page wide dash-page">
      <PageHeader title="Dashboards" description="devices · live values from PLCs, sliders and scripts" />

      <div className="dash-bar">
        <div className="seg">
          <button className={tab === "dashboards" ? "on" : ""} onClick={() => setTab("dashboards")}>
            <LayoutDashboard size={14} /> Dashboards
          </button>
          <button className={tab === "devices" ? "on" : ""} onClick={() => setTab("devices")}>
            <Cpu size={14} /> Devices
            <span className="count">
              {live}/{devices.length}
            </span>
          </button>
        </div>
        {tab === "dashboards" && (
          <div className="dash-tabs">
            <button className={`dash-tab overview ${showOverview ? "on" : ""}`} onClick={() => setOpenId(OVERVIEW)} title="All dashboards">
              <LayoutGrid size={14} />
              <span>All</span>
              <span className="count mono">{dashboards.length}</span>
            </button>
            {(pinned.length > 0 || (active && !active.pinned)) && <span className="dash-tabs-sep" />}
            {pinned.map((d) => tabBtn(d))}
            {active && !active.pinned && tabBtn(active, true)}
            <button className="icon-btn" title="New dashboard" onClick={() => newDashboard()}>
              <Plus size={15} />
            </button>
          </div>
        )}
      </div>

      {tab === "devices" ? (
        <DevicesPanel />
      ) : !loaded ? null : dashboards.length === 0 ? (
        <div className="inbox-empty mono muted">
          No dashboards yet.{" "}
          <button className="link-btn" onClick={() => create("Plant overview", { pinned: true }).then((d) => setOpenId(d.id))}>
            Create one
          </button>
        </div>
      ) : showOverview ? (
        <DashboardsOverview onOpen={setOpenId} onCreate={newDashboard} onDuplicate={duplicate} onDelete={del} />
      ) : (
        <>
          <div className="dash-title">
            <button ref={iconBtn} className="dash-icon" title="Change icon" onClick={() => setPicking(true)}>
              <Icon icon={active.icon} fallback={<LayoutDashboard size={20} strokeWidth={1.6} />} />
            </button>
            <input
              key={active.id}
              className="dash-name"
              defaultValue={active.name}
              aria-label="Dashboard name"
              onBlur={(e) => e.target.value.trim() && e.target.value !== active.name && update(active.id, { name: e.target.value.trim() })}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            <button
              className={`icon-btn ${active.pinned ? "on" : ""}`}
              title={active.pinned ? "Unpin from tab bar" : "Pin to tab bar"}
              onClick={() => update(active.id, { pinned: !active.pinned })}
            >
              {active.pinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
            <button className="icon-btn" title="Delete dashboard" onClick={() => del(active)}>
              <Trash2 size={14} />
            </button>
            {!active.pinned && (
              <button className="icon-btn" title="Close (back to all dashboards)" onClick={() => setOpenId(OVERVIEW)}>
                <X size={14} />
              </button>
            )}
          </div>
          <div className="dash-meta">
            <TagEditor tags={active.tags} known={knownTags} onChange={(tags) => update(active.id, { tags })} />
            <input
              key={`${active.id}-desc`}
              className="dash-desc"
              placeholder="Add a description"
              defaultValue={active.description ?? ""}
              onBlur={(e) => e.target.value.trim() !== (active.description ?? "") && update(active.id, { description: e.target.value.trim() || undefined })}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </div>
          <IconPopover anchor={iconBtn} open={picking} onClose={() => setPicking(false)} value={active.icon} onPick={(icon) => update(active.id, { icon })} />
          <Canvas key={active.id} parentId={active.id} ctx={ctx} onOpenPage={setOpenPage} />
        </>
      )}

      {openPage && <Lightbox pageId={openPage} ctx={ctx} order={[openPage]} onNavigate={setOpenPage} onClose={() => setOpenPage(null)} />}
    </div>
  );
}
