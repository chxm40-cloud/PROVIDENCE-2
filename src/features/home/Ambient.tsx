/**
 * Home's "ambient" layout: the globe fills the background behind glass cards, the clock
 * card shrinks, and a page or dashboard of your choice is embedded under it. Meant for a
 * screen on the wall (kiosk); the usual Home continues below when you scroll.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutDashboard, Pencil, Search, X } from "lucide-react";
import { Icon } from "@/app/Icon";
import { Popover } from "@/app/Popover";
import { Canvas } from "@/features/canvas/Canvas";
import { useDashboards } from "@/features/dashboards/store";
import type { Ctx } from "@/features/database/compute";
import { PixelGlobe } from "./PixelGlobe";
import { HorizonGlobe } from "./HorizonGlobe";

export type HomeLayout = "classic" | "ambient";
const LAYOUT_KEY = "providence.home.layout";
const EMBED_KEY = "providence.home.embed";

/** Sets Home's layout from anywhere (e.g. Ctrl+K); an open Home follows. */
export function setHomeLayout(l: HomeLayout) {
  localStorage.setItem(LAYOUT_KEY, l);
  window.dispatchEvent(new Event("providence:home-layout"));
}
export const homeLayout = (): HomeLayout => (localStorage.getItem(LAYOUT_KEY) as HomeLayout) || "classic";

export function useHomeLayout(): [HomeLayout, () => void] {
  const [layout, setLayout] = useState<HomeLayout>(homeLayout);
  useEffect(() => {
    const on = () => setLayout(homeLayout());
    window.addEventListener("providence:home-layout", on);
    return () => window.removeEventListener("providence:home-layout", on);
  }, []);
  const toggle = () =>
    setLayout((l) => {
      const next = l === "classic" ? "ambient" : "classic";
      localStorage.setItem(LAYOUT_KEY, next);
      return next;
    });
  return [layout, toggle];
}

export type Backdrop = "horizon" | "globe";
const BACKDROP_KEY = "providence.home.backdrop";
export function useBackdrop(): [Backdrop, () => void] {
  const [b, setB] = useState<Backdrop>(() => (localStorage.getItem(BACKDROP_KEY) as Backdrop) || "horizon");
  const toggle = () =>
    setB((x) => {
      const next = x === "horizon" ? "globe" : "horizon";
      localStorage.setItem(BACKDROP_KEY, next);
      return next;
    });
  return [b, toggle];
}

/** The globe as a fixed backdrop over the whole content area (not under the sidebar). */
export function AmbientBackground({ backdrop = "horizon" }: { backdrop?: Backdrop }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ left: 0, size: 600 });
  useEffect(() => {
    const scroller = ref.current?.closest(".content") ?? document.body;
    const measure = () => {
      const r = scroller.getBoundingClientRect();
      // Slightly larger than the shorter side, so the globe reads as scenery rather than a widget.
      setBox({ left: r.left, size: Math.round(Math.min(r.width * 0.9, r.height * 1.05) / 6) * 6 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={`home-bg ${backdrop}`} style={{ left: box.left }} aria-hidden>
      {backdrop === "horizon" ? (
        <HorizonGlobe />
      ) : (
        <>
          <div className="home-bg-glow" />
          <div className="home-bg-globe">
            <PixelGlobe size={box.size} cell={6} />
          </div>
        </>
      )}
    </div>
  );
}

type Embed = { kind: "dashboard" | "page"; id: string };
const readEmbed = (): Embed | null => {
  try {
    return JSON.parse(localStorage.getItem(EMBED_KEY) ?? "null");
  } catch {
    return null;
  }
};

/** A page or dashboard canvas shown on Home, picked by the user. */
export function HomeEmbed({ ctx, onOpenPage }: { ctx: Ctx; onOpenPage: (id: string) => void }) {
  const [embed, setEmbed] = useState<Embed | null>(readEmbed);
  const save = (e: Embed | null) => {
    if (e) localStorage.setItem(EMBED_KEY, JSON.stringify(e));
    else localStorage.removeItem(EMBED_KEY);
    setEmbed(e);
  };
  const { dashboards, loaded, load } = useDashboards();
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const btn = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);

  const dash = embed?.kind === "dashboard" ? dashboards.find((d) => d.id === embed.id) : undefined;
  const page = embed?.kind === "page" ? ctx.pages.find((p) => p.id === embed.id) : undefined;
  const gone = embed && !dash && !page && (embed.kind === "page" || loaded);
  const name = dash?.name ?? page?.title ?? "";

  return (
    <section className="home-embed card">
      <div className="home-embed-bar">
        {embed && !gone ? (
          <span className="home-embed-name">
            {dash ? <LayoutDashboard size={14} /> : <Icon icon={page?.icon} fallback="◈" />}
            {name || "Untitled"}
          </span>
        ) : (
          <span className="mono muted">Pin a page or dashboard here</span>
        )}
        <span className="home-embed-spacer" />
        <button ref={btn} className="btn ghost small" onClick={() => setPicking(true)}>
          <Pencil size={12} /> {embed ? "Change" : "Choose"}
        </button>
        {embed && (
          <button className="icon-btn" onClick={() => save(null)} title="Remove from Home">
            <X size={14} />
          </button>
        )}
      </div>
      {embed && !gone ? (
        <div className="home-embed-body">
          <Canvas key={embed.id} parentId={embed.id} ctx={ctx} onOpenPage={onOpenPage} mode={embed.kind === "page" ? "page" : "dashboard"} />
        </div>
      ) : (
        <button className="home-embed-empty" onClick={() => setPicking(true)}>
          {gone ? "The page or dashboard that was here is gone. Choose another one." : "Choose a dashboard (gauges, graphs, live values) or a page to keep on Home."}
        </button>
      )}
      <Popover anchor={btn} open={picking} onClose={() => setPicking(false)} width={320} align="end">
        <EmbedPicker
          ctx={ctx}
          dashboards={dashboards}
          onPick={(e) => {
            save(e);
            setPicking(false);
          }}
        />
      </Popover>
    </section>
  );
}

function EmbedPicker({ ctx, dashboards, onPick }: { ctx: Ctx; dashboards: { id: string; name: string }[]; onPick: (e: Embed) => void }) {
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const db = new Map(ctx.databases.map((d) => [d.id, d.name]));
    const all = [
      ...dashboards.map((d) => ({ kind: "dashboard" as const, id: d.id, name: d.name, where: "Dashboard", icon: undefined as string | undefined })),
      ...ctx.pages.map((p) => ({ kind: "page" as const, id: p.id, name: p.title || "Untitled", where: db.get(p.databaseId) ?? "Page", icon: p.icon })),
    ];
    return (s ? all.filter((x) => x.name.toLowerCase().includes(s)) : all).slice(0, 40);
  }, [q, ctx, dashboards]);
  return (
    <div className="embed-pick">
      <div className="embed-search">
        <Search size={13} className="muted" />
        <input className="input" autoFocus placeholder="Find a dashboard or page" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu-scroll">
        {items.length === 0 && <div className="menu-hint">Nothing matches.</div>}
        {items.map((x) => (
          <button key={`${x.kind}-${x.id}`} className="menu-item" onClick={() => onPick({ kind: x.kind, id: x.id })}>
            {x.kind === "dashboard" ? <LayoutDashboard size={14} /> : <Icon icon={x.icon} fallback="◈" />}
            <span className="embed-pick-name">{x.name}</span>
            <span className="mono muted embed-pick-where">{x.where}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
