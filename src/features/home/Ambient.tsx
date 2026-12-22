/**
 * Home's "ambient" layout: the globe fills the background behind glass cards, the clock
 * card shrinks, and a page or dashboard of your choice is embedded under it. Meant for a
 * screen on the wall (kiosk); the usual Home continues below when you scroll.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Layers, LayoutDashboard, Pause, Pencil, Play, Search, X } from "lucide-react";
import { Icon } from "@/app/Icon";
import { Popover } from "@/app/Popover";
import { Canvas } from "@/features/canvas/Canvas";
import { useCanvas } from "@/features/canvas/store";
import { groupItems, useDashboards } from "@/features/dashboards/store";
import type { Ctx } from "@/features/database/compute";
import { PixelGlobe } from "./PixelGlobe";
import { HorizonGlobe } from "./HorizonGlobe";
import { ContoursBackdrop } from "./ContoursBackdrop";
import { useBackdrops, type Backdrop } from "@/app/backdrop";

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

/**
 * A moving or drawn background behind the content. For a section it is fixed over the whole
 * content area (not under the sidebar); with `inPage` it fills the page lightbox it sits in,
 * and the section's own holds still behind it.
 */
export function AmbientBackground({ backdrop = "horizon", inPage = false }: { backdrop?: Backdrop; inPage?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ left: 0, size: 600 });
  const covered = useBackdrops((s) => s.covered > 0);
  const paused = covered && !inPage;
  useEffect(() => {
    if (!inPage) return;
    useBackdrops.setState((s) => ({ covered: s.covered + 1 }));
    return () => useBackdrops.setState((s) => ({ covered: s.covered - 1 }));
  }, [inPage]);
  useEffect(() => {
    const scroller = (inPage ? ref.current?.parentElement : ref.current?.closest(".content")) ?? document.body;
    const measure = () => {
      const r = scroller.getBoundingClientRect();
      // Slightly larger than the shorter side, so the globe reads as scenery rather than a widget.
      setBox({ left: r.left, size: Math.round(Math.min(r.width * 0.9, r.height * 1.05) / 6) * 6 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [inPage]);
  return (
    <div ref={ref} className={`home-bg ${backdrop} ${inPage ? "in-page" : ""}`} style={{ left: inPage ? 0 : box.left }} aria-hidden>
      {backdrop === "horizon" ? (
        <HorizonGlobe paused={paused} />
      ) : backdrop === "contours" ? (
        <ContoursBackdrop />
      ) : (
        <>
          <div className="home-bg-glow" />
          <div className="home-bg-globe">
            <PixelGlobe size={box.size} cell={6} paused={paused} />
          </div>
        </>
      )}
    </div>
  );
}

type Embed = { kind: "dashboard" | "page" | "group"; id: string };
const readEmbed = (): Embed | null => {
  try {
    return JSON.parse(localStorage.getItem(EMBED_KEY) ?? "null");
  } catch {
    return null;
  }
};
const saveEmbed = (e: Embed | null) => {
  if (e) localStorage.setItem(EMBED_KEY, JSON.stringify(e));
  else localStorage.removeItem(EMBED_KEY);
};
/** Puts something on Home from another section, in the ambient view that can show it. */
export function pinToHome(e: Embed) {
  saveEmbed(e);
  setHomeLayout("ambient");
}

const IN_USE_MS = 30_000;

/** Steps through `count` slides, one every `seconds`, and waits while `held`. */
function useRotation(count: number, seconds: number, held: boolean): [number, (step: number) => void] {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (held || count < 2) return;
    const t = setInterval(() => !document.hidden && setI((n) => (n + 1) % count), seconds * 1000);
    return () => clearInterval(t);
  }, [held, count, seconds, i]);
  const at = count ? i % count : 0;
  return [at, (step) => count && setI((at + step + count) % count)];
}

/** A page, a dashboard or a group of dashboards shown on Home, picked by the user. */
export function HomeEmbed({ ctx, onOpenPage }: { ctx: Ctx; onOpenPage: (id: string) => void }) {
  const [embed, setEmbed] = useState<Embed | null>(readEmbed);
  const save = (e: Embed | null) => {
    saveEmbed(e);
    setEmbed(e);
  };
  const { dashboards, groups, loaded, load } = useDashboards();
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState(false);

  const group = embed?.kind === "group" ? groups.find((g) => g.id === embed.id) : undefined;
  const slides = useMemo(() => (group ? groupItems(group, dashboards) : []), [group, dashboards]);
  const [paused, setPaused] = useState(false);
  // Someone is using the dashboard: don't switch it away from under them. Ends a while after
  // the last movement, so a mouse left on it doesn't stop the rotation for good.
  const [inUse, setInUse] = useState(false);
  const useTimer = useRef(0);
  const touch = () => {
    setInUse(true);
    clearTimeout(useTimer.current);
    useTimer.current = window.setTimeout(() => setInUse(false), IN_USE_MS);
  };
  useEffect(() => () => clearTimeout(useTimer.current), []);
  const [at, step] = useRotation(slides.length, group?.seconds ?? 30, paused || inUse);

  const dash = group ? slides[at] : embed?.kind === "dashboard" ? dashboards.find((d) => d.id === embed.id) : undefined;
  const page = embed?.kind === "page" ? ctx.pages.find((p) => p.id === embed.id) : undefined;
  const gone = embed && !dash && !page && !group && (embed.kind === "page" || loaded);
  const shown = dash ?? page;
  const name = dash?.name ?? page?.title ?? "";

  // Have every slide's blocks ready, so a switch doesn't show an empty canvas first.
  const slideIds = slides.map((d) => d.id).join();
  useEffect(() => {
    const canvas = useCanvas.getState();
    for (const id of slideIds.split(",")) if (id && !canvas.byParent[id]) void canvas.load(id);
  }, [slideIds]);

  // Keep the height of the tallest slide so far, so the rest of Home doesn't jump.
  const [tallest, setTallest] = useState(0);
  useEffect(() => setTallest(0), [embed?.id, slideIds]);
  useEffect(() => {
    const el = body.current?.firstElementChild;
    if (!group || !el) return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      const h = (el as HTMLElement).offsetHeight;
      const resized = el.clientWidth !== width;
      width = el.clientWidth;
      setTallest((t) => (resized ? h : Math.max(t, h)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [group?.id, shown?.id]);

  return (
    <section className="home-embed card">
      <div className="home-embed-bar">
        {embed && !gone ? (
          <span className="home-embed-name">
            {group ? <Layers size={14} /> : dash ? <LayoutDashboard size={14} /> : <Icon icon={page?.icon} fallback="◈" />}
            {group && (
              <>
                {group.name} {name && <span className="muted">/</span>}
              </>
            )}
            {name || (group ? "" : "Untitled")}
          </span>
        ) : (
          <span className="mono muted">Pin a page, dashboard or group here</span>
        )}
        <span className="home-embed-spacer" />
        {slides.length > 1 && (
          <span className="home-embed-turns">
            <button className="icon-btn" title="Previous" onClick={() => step(-1)}>
              <ChevronLeft size={14} />
            </button>
            <span className="kiosk-dots">
              {slides.map((d, n) => (
                <button key={d.id} className={n === at ? "on" : ""} title={d.name} aria-label={d.name} onClick={() => step(n - at)} />
              ))}
            </span>
            <button className="icon-btn" title="Next" onClick={() => step(1)}>
              <ChevronRight size={14} />
            </button>
            <button className="icon-btn" title={paused ? "Keep switching" : "Stay on this one"} aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
              {paused ? <Play size={13} /> : <Pause size={13} />}
            </button>
          </span>
        )}
        <button ref={btn} className="btn ghost small" onClick={() => setPicking(true)}>
          <Pencil size={12} /> {embed ? "Change" : "Choose"}
        </button>
        {embed && (
          <button className="icon-btn" onClick={() => save(null)} title="Remove from Home">
            <X size={14} />
          </button>
        )}
      </div>
      {embed && !gone && (shown || !group) ? (
        <div
          ref={body}
          className="home-embed-body"
          style={tallest ? { minHeight: tallest + 20 } : undefined}
          onPointerMove={touch}
          onPointerDown={touch}
          onKeyDown={touch}
        >
          <div key={shown?.id ?? embed.id} className={group ? "kiosk-slide" : undefined}>
            <Canvas parentId={shown?.id ?? embed.id} ctx={ctx} onOpenPage={onOpenPage} mode={embed.kind === "page" ? "page" : "dashboard"} />
          </div>
        </div>
      ) : group ? (
        <div className="home-embed-empty">This group has no dashboards yet. Add some in Dashboards.</div>
      ) : (
        <button className="home-embed-empty" onClick={() => setPicking(true)}>
          {gone
            ? "What was here is gone. Choose something else."
            : "Choose a dashboard (gauges, graphs, live values), a group of dashboards that take turns, or a page to keep on Home."}
        </button>
      )}
      <Popover anchor={btn} open={picking} onClose={() => setPicking(false)} width={320} align="end">
        <EmbedPicker
          ctx={ctx}
          dashboards={dashboards}
          groups={groups}
          onPick={(e) => {
            save(e);
            setPicking(false);
          }}
        />
      </Popover>
    </section>
  );
}

function EmbedPicker({ ctx, dashboards, groups, onPick }: { ctx: Ctx; dashboards: { id: string; name: string }[]; groups: { id: string; name: string }[]; onPick: (e: Embed) => void }) {
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const db = new Map(ctx.databases.map((d) => [d.id, d.name]));
    const all = [
      ...groups.map((g) => ({ kind: "group" as const, id: g.id, name: g.name, where: "Group", icon: undefined as string | undefined })),
      ...dashboards.map((d) => ({ kind: "dashboard" as const, id: d.id, name: d.name, where: "Dashboard", icon: undefined as string | undefined })),
      ...ctx.pages.map((p) => ({ kind: "page" as const, id: p.id, name: p.title || "Untitled", where: db.get(p.databaseId) ?? "Page", icon: p.icon })),
    ];
    return (s ? all.filter((x) => x.name.toLowerCase().includes(s)) : all).slice(0, 40);
  }, [q, ctx, dashboards, groups]);
  return (
    <div className="embed-pick">
      <div className="embed-search">
        <Search size={13} className="muted" />
        <input className="input" autoFocus placeholder="Find a dashboard, group or page" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="menu-scroll">
        {items.length === 0 && <div className="menu-hint">Nothing matches.</div>}
        {items.map((x) => (
          <button key={`${x.kind}-${x.id}`} className="menu-item" onClick={() => onPick({ kind: x.kind, id: x.id })}>
            {x.kind === "group" ? <Layers size={14} /> : x.kind === "dashboard" ? <LayoutDashboard size={14} /> : <Icon icon={x.icon} fallback="◈" />}
            <span className="embed-pick-name">{x.name}</span>
            <span className="mono muted embed-pick-where">{x.where}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
