import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarPlus } from "lucide-react";
import { statusOption } from "@/features/database/compute";
import { useDb } from "@/features/database/store";
import type { DateValue, Page, Property } from "@/features/database/types";
import { dayDate, fromDay, moveRange, span, todayDay, weekday } from "./dates";
import { Icon } from "@/app/Icon";

export type Zoom = "week" | "month" | "quarter";
const DAY_W: Record<Zoom, number> = { week: 36, month: 14, quarter: 5 };
const ROW_H = 38;

interface Props {
  pages: Page[];
  dateProp: Property;
  statusProp?: Property;
  progressProp?: Property;
  zoom: Zoom;
  onOpen: (id: string) => void;
}

type Drag = { id: string; mode: "move" | "start" | "end"; x0: number; delta: number };

const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });

export function GanttView({ pages, dateProp, statusProp, progressProp, zoom, onOpen }: Props) {
  const setValue = useDb((s) => s.setValue);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dw = DAY_W[zoom];
  const today = todayDay();

  const dated = pages.filter((p) => span(p.props[dateProp.id]));
  const undated = pages.filter((p) => !span(p.props[dateProp.id]));

  // Visible range: all bars plus margin, always including today, starting on a Monday.
  const [from, to] = useMemo(() => {
    let lo = today - 14;
    let hi = today + 60;
    for (const p of dated) {
      const s = span(p.props[dateProp.id])!;
      lo = Math.min(lo, s.start - 14);
      hi = Math.max(hi, s.end + 30);
    }
    lo -= weekday(lo);
    return [lo, hi];
  }, [dated, dateProp.id, today]);
  const days = to - from + 1;

  // Start scrolled so today sits a little right of the left edge.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = Math.max(0, (today - from - 7) * dw);
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Header: months on top, then days (week zoom) or week starts.
  const months: { start: number; len: number; label: string }[] = [];
  for (let d = from; d <= to; ) {
    const dt = dayDate(d);
    const next = Math.floor(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) / 86_400_000);
    const end = Math.min(next, to + 1);
    months.push({ start: d, len: end - d, label: monthFmt.format(dt) });
    d = end;
  }
  const ticks: { day: number; label: string }[] = [];
  for (let d = from; d <= to; d++) {
    if (zoom === "week") ticks.push({ day: d, label: String(dayDate(d).getUTCDate()) });
    else if (weekday(d) === 0 && zoom === "month") ticks.push({ day: d, label: String(dayDate(d).getUTCDate()) });
  }

  const onPointerDown = (e: React.PointerEvent, id: string, mode: Drag["mode"]) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id, mode, x0: e.clientX, delta: 0 });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const delta = Math.round((e.clientX - drag.x0) / dw);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const onPointerUp = () => {
    if (!drag) return;
    const page = pages.find((p) => p.id === drag.id);
    if (drag.delta === 0 && drag.mode === "move" && page) onOpen(page.id);
    else if (page && drag.delta !== 0) {
      const v = page.props[dateProp.id] as DateValue;
      const next =
        drag.mode === "move"
          ? moveRange(v, drag.delta, drag.delta)
          : drag.mode === "start"
            ? moveRange({ start: v.start, end: v.end ?? v.start }, drag.delta, 0)
            : moveRange({ start: v.start, end: v.end ?? v.start }, 0, drag.delta);
      setValue(page.id, dateProp.id, next);
    }
    setDrag(null);
  };

  const schedule = (p: Page) => setValue(p.id, dateProp.id, { start: fromDay(today), end: fromDay(today + 13) });

  return (
    <div className="gantt">
      <div className="g-names">
        <div className="g-head-spacer mono">Project</div>
        {dated.map((p) => (
          <button key={p.id} className="g-name" style={{ height: ROW_H }} onClick={() => onOpen(p.id)}>
            <Icon icon={p.icon} fallback="◈" />
            <span className="g-name-text">{p.title || "Untitled"}</span>
          </button>
        ))}
      </div>
      <div className="g-scroll" ref={scroller} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
        <div className="g-canvas" style={{ width: days * dw }}>
          <div className="g-header">
            <div className="g-months">
              {months.map((m) => (
                <div key={m.start} className="g-month mono" style={{ left: (m.start - from) * dw, width: m.len * dw }}>
                  {m.label}
                </div>
              ))}
            </div>
            <div className="g-ticks">
              {ticks.map((t) => (
                <div
                  key={t.day}
                  className={`g-tick mono ${t.day === today ? "today" : ""} ${weekday(t.day) >= 5 ? "weekend" : ""}`}
                  style={{ left: (t.day - from) * dw, width: zoom === "week" ? dw : dw * 7 }}
                >
                  {t.label}
                </div>
              ))}
            </div>
          </div>
          <div className="g-body" style={{ height: Math.max(dated.length * ROW_H, 120) }}>
            {zoom === "week" &&
              Array.from({ length: days }, (_, i) => from + i)
                .filter((d) => weekday(d) >= 5)
                .map((d) => <div key={d} className="g-weekend" style={{ left: (d - from) * dw, width: dw }} />)}
            {months.map((m) => (
              <div key={m.start} className="g-month-line" style={{ left: (m.start - from) * dw }} />
            ))}
            <div className="g-today" style={{ left: (today - from) * dw + dw / 2 }} title="Today" />
            {dated.map((p, row) => {
              let { start, end } = span(p.props[dateProp.id])!;
              if (drag?.id === p.id) {
                if (drag.mode !== "end") start += drag.delta;
                if (drag.mode !== "start") end += drag.delta;
                if (end < start) end = start;
              }
              const st = statusProp ? statusOption(statusProp, p.props[statusProp.id]) : undefined;
              const pct = progressProp ? Number(p.props[progressProp.id] ?? 0) : 0;
              const width = (end - start + 1) * dw;
              return (
                <div
                  key={p.id}
                  className={`g-bar c-${st?.color ?? "default"} ${drag?.id === p.id ? "dragging" : ""}`}
                  style={{ top: row * ROW_H + 7, left: (start - from) * dw, width }}
                  onPointerDown={(e) => onPointerDown(e, p.id, "move")}
                  title={`${p.title || "Untitled"} · ${fromDay(start)} → ${fromDay(end)}`}
                >
                  {pct > 0 && <span className="g-progress" style={{ width: `${Math.min(100, pct)}%` }} />}
                  <span className="g-handle l" onPointerDown={(e) => onPointerDown(e, p.id, "start")} />
                  <span className="g-label">{width > 60 ? p.title || "Untitled" : ""}</span>
                  <span className="g-handle r" onPointerDown={(e) => onPointerDown(e, p.id, "end")} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {undated.length > 0 && (
        <div className="g-undated">
          <div className="menu-label">No dates</div>
          {undated.map((p) => (
            <div key={p.id} className="g-undated-row">
              <button className="g-name" onClick={() => onOpen(p.id)}>
                <Icon icon={p.icon} fallback="◈" />
                <span className="g-name-text">{p.title || "Untitled"}</span>
              </button>
              <button className="btn ghost small" onClick={() => schedule(p)} title="Schedule two weeks from today">
                <CalendarPlus size={13} /> Schedule
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
