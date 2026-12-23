import { useEffect, useMemo, useState } from "react";
import { CalendarDays, ChartGantt, Columns3, Factory, Star } from "lucide-react";
import { PageHeader } from "@/app/ui";
import type { Ctx } from "@/features/database/compute";
import { Lightbox } from "@/features/database/Lightbox";
import { useDb } from "@/features/database/store";
import { PLANNING_OPEN_KEY, useSubView } from "@/lib/nav";
import { BoardView } from "./BoardView";
import { CalendarView } from "./CalendarView";
import { GanttView, type Zoom } from "./GanttView";
import { useApp } from "@/lib/store";
import { TrackingView } from "./tracking/TrackingView";

type Mode = "gantt" | "board" | "calendar" | "tracking";
const MODES: { id: Mode; label: string; icon: typeof ChartGantt }[] = [
  { id: "gantt", label: "Gantt", icon: ChartGantt },
  { id: "board", label: "Board", icon: Columns3 },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "tracking", label: "Tracking", icon: Factory },
];
const LS = "providence.planning";
/** The view Planning opens in; when unset, the last one used. */
const LS_DEFAULT = "providence.planning.default";

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Gantt, Board and Calendar across all projects. */
export function PlanningPage() {
  const { ensureProjects, databases, properties, pages } = useDb();
  const business = useApp((s) => s.settings.businessFeatures);
  const [dbId, setDbId] = useState<string | null>(null);
  const saved = readJson<{ mode?: Mode; zoom?: Zoom }>(LS, {});
  const [def, setDef] = useState(() => readJson<{ mode: Mode; zoom: Zoom } | null>(LS_DEFAULT, null));
  const [mode, setMode] = useState<Mode>(() => {
    // An alert can ask Planning to open on a specific view, once.
    const asked = localStorage.getItem(PLANNING_OPEN_KEY) as Mode | null;
    localStorage.removeItem(PLANNING_OPEN_KEY);
    return (asked && MODES.some((m) => m.id === asked) ? asked : null) ?? def?.mode ?? saved.mode ?? "gantt";
  });
  // Personal edition: Tracking is greyed out, so fall back to the Gantt.
  useEffect(() => {
    if (!business && mode === "tracking") setMode("gantt");
  }, [business, mode]);
  useSubView("planning.mode", mode, (m) => setMode(m as Mode));
  const [zoom, setZoom] = useState<Zoom>(def?.zoom ?? saved.zoom ?? "month");
  const isDefault =
    def?.mode === mode && (mode !== "gantt" || def.zoom === zoom);
  const makeDefault = () => {
    const next = isDefault ? null : { mode, zoom };
    if (next) localStorage.setItem(LS_DEFAULT, JSON.stringify(next));
    else localStorage.removeItem(LS_DEFAULT);
    setDef(next);
  };
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    ensureProjects().then((db) => setDbId(db.id));
  }, [ensureProjects]);
  useEffect(
    () => localStorage.setItem(LS, JSON.stringify({ mode, zoom })),
    [mode, zoom],
  );

  const ctx: Ctx = useMemo(
    () => ({ databases, properties, pages }),
    [databases, properties, pages],
  );
  const dbProps = useMemo(
    () =>
      properties
        .filter((p) => p.databaseId === dbId)
        .sort((a, b) => a.position - b.position),
    [properties, dbId],
  );
  const rows = useMemo(
    () =>
      pages
        .filter((p) => p.databaseId === dbId)
        .sort((a, b) => a.position - b.position),
    [pages, dbId],
  );
  const dateProp = dbProps.find((p) => p.type === "date");
  const statusProp = dbProps.find((p) => p.type === "status");
  const progressProp = dbProps.find(
    (p) => p.type === "number" && p.config.numberFormat === "progress",
  );
  const cardProps = dbProps
    .filter(
      (p) =>
        ["select", "person", "date"].includes(p.type) || p === progressProp,
    )
    .slice(0, 4);

  return (
    <div className="page wide">
      <PageHeader
        title="Planning"
        description={mode === "tracking" ? "production orders from Business Central, via Claude" : "gantt · board · calendar across all projects"}
        actions={
          <div className="plan-actions">
            <button
              className={`icon-btn ${isDefault ? "on" : ""}`}
              onClick={makeDefault}
              title={
                isDefault
                  ? "This is the default view (click to clear)"
                  : "Open Planning in this view by default"
              }
              aria-pressed={isDefault}
            >
              <Star size={15} fill={isDefault ? "currentColor" : "none"} />
            </button>
            <div className="seg">
              {MODES.map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    className={mode === m.id ? "on" : ""}
                    onClick={() => setMode(m.id)}
                    disabled={m.id === "tracking" && !business}
                    title={m.id === "tracking" && !business ? "Business features are off (Settings)" : undefined}
                  >
                    <Icon size={14} /> {m.label}
                  </button>
                );
              })}
            </div>
          </div>
        }
      />
      {mode === "gantt" && (
        <div className="plan-tools">
          <span className="mono muted">
            Drag bars to move, drag the ends to change dates, click to open. Drag the dot behind a bar to a project that waits for it.
          </span>
          <div className="seg small">
            {(["week", "month", "quarter"] as Zoom[]).map((z) => (
              <button
                key={z}
                className={zoom === z ? "on" : ""}
                onClick={() => setZoom(z)}
              >
                {z[0].toUpperCase() + z.slice(1)}
              </button>
            ))}
          </div>
        </div>
      )}
      {dbId && !dateProp && (mode === "gantt" || mode === "calendar") && (
        <p className="mono muted">
          Add a Date property to Projects to plan on a timeline.
        </p>
      )}
      {dbId && !statusProp && mode === "board" && (
        <p className="mono muted">
          Add a Status property to Projects to use the board.
        </p>
      )}
      {dbId && mode === "gantt" && dateProp && (
        <GanttView
          pages={rows}
          dateProp={dateProp}
          statusProp={statusProp}
          progressProp={progressProp}
          zoom={zoom}
          onOpen={setOpenId}
        />
      )}
      {dbId && mode === "board" && statusProp && (
        <BoardView
          pages={rows}
          statusProp={statusProp}
          cardProps={cardProps}
          ctx={ctx}
          onOpen={setOpenId}
        />
      )}
      {dbId && mode === "calendar" && dateProp && (
        <CalendarView
          pages={rows}
          dateProp={dateProp}
          statusProp={statusProp}
          onOpen={setOpenId}
        />
      )}
      {mode === "tracking" && business && <TrackingView />}
      {openId && (
        <Lightbox
          pageId={openId}
          ctx={ctx}
          order={rows.map((r) => r.id)}
          onNavigate={setOpenId}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
