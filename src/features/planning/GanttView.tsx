import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CalendarPlus } from "lucide-react";
import { statusOption } from "@/features/database/compute";
import { useDb } from "@/features/database/store";
import type { DateValue, Page, Property } from "@/features/database/types";
import { dayDate, fromDay, moveRange, span, todayDay, weekday } from "./dates";
import { askConfirm } from "@/app/Confirm";
import { Icon } from "@/app/Icon";
import { blockersOf, canBeBlockedBy, isDone } from "@/features/database/dependencies";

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

/** A dependency being drawn from the end of a bar; x and y are in the chart. */
type Link = { from: string; x: number; y: number; over?: string };

/** From the end of one bar to the start of another, round the bars when the second starts too soon. */
function arrow(x1: number, y1: number, x2: number, y2: number): string {
  const gap = 9;
  if (x2 - x1 >= gap * 2) return `M${x1} ${y1}H${x1 + gap}V${y2}H${x2}`;
  const between = y2 + (y2 > y1 ? -ROW_H / 2 : ROW_H / 2);
  return `M${x1} ${y1}H${x1 + gap}V${between}H${x2 - gap}V${y2}H${x2}`;
}

const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });

export function GanttView({ pages, dateProp, statusProp, progressProp, zoom, onOpen }: Props) {
  const setValue = useDb((s) => s.setValue);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const updatePage = useDb((s) => s.updatePage);
  const body = useRef<HTMLDivElement>(null);
  const [link, setLink] = useState<Link | null>(null);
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
  const startLink = (e: React.PointerEvent, from: string) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setLink({ from, ...inBody(e) });
  };
  const inBody = (e: React.PointerEvent) => {
    const r = body.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (link) {
      const at = inBody(e);
      // Anywhere on a project's row will do; its bar can be a few pixels wide.
      const target = dated[Math.floor(at.y / ROW_H)];
      const by = pages.find((p) => p.id === link.from);
      setLink({ from: link.from, ...at, over: target && by && canBeBlockedBy(target, by, pages) ? target.id : undefined });
      return;
    }
    if (!drag) return;
    const delta = Math.round((e.clientX - drag.x0) / dw);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
  };
  const onPointerUp = () => {
    if (link) {
      const target = pages.find((p) => p.id === link.over);
      if (target) void updatePage(target.id, { blockedBy: [...(target.blockedBy ?? []), link.from] });
      setLink(null);
      return;
    }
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

  /** The days a bar covers now, a drag included. */
  const shown = (p: Page) => {
    let { start, end } = span(p.props[dateProp.id])!;
    if (drag?.id === p.id) {
      if (drag.mode !== "end") start += drag.delta;
      if (drag.mode !== "start") end += drag.delta;
      if (end < start) end = start;
    }
    return { start, end };
  };
  const rowOf = new Map(dated.map((p, i) => [p.id, i]));
  const midOf = (id: string) => rowOf.get(id)! * ROW_H + ROW_H / 2;
  const arrows = dated.flatMap((p) =>
    blockersOf(p, pages)
      .filter((by) => rowOf.has(by.id))
      .map((by) => {
        const a = shown(by);
        const b = shown(p);
        return {
          key: `${by.id}>${p.id}`,
          by,
          p,
          late: b.start < a.end && !isDone(by, statusProp) && !isDone(p, statusProp),
          d: arrow((a.end + 1 - from) * dw, midOf(by.id), (b.start - from) * dw, midOf(p.id)),
        };
      }),
  );
  const removeLink = async (p: Page, by: Page) => {
    const yes = await askConfirm({
      title: "Remove this dependency?",
      body: `“${p.title || "Untitled"}” will no longer wait for “${by.title || "Untitled"}”.`,
      ok: "Remove",
    });
    if (yes) void updatePage(p.id, { blockedBy: p.blockedBy?.filter((id) => id !== by.id) });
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
      <div className="g-scroll" ref={scroller} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => (setDrag(null), setLink(null))}>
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
          <div ref={body} className="g-body" style={{ height: Math.max(dated.length * ROW_H, 120) }}>
            {zoom === "week" &&
              Array.from({ length: days }, (_, i) => from + i)
                .filter((d) => weekday(d) >= 5)
                .map((d) => <div key={d} className="g-weekend" style={{ left: (d - from) * dw, width: dw }} />)}
            {months.map((m) => (
              <div key={m.start} className="g-month-line" style={{ left: (m.start - from) * dw }} />
            ))}
            <div className="g-today" style={{ left: (today - from) * dw + dw / 2 }} title="Today" />
            <svg className="g-links" width={days * dw} height={dated.length * ROW_H}>
              <defs>
                {["", "late"].map((k) => (
                  <marker key={k} id={`g-arrow${k}`} className={`g-arrow ${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
                    <path d="M0 0L8 4L0 8z" />
                  </marker>
                ))}
              </defs>
              {arrows.map((a) => (
                <g key={a.key} className={`g-link ${a.late ? "late" : ""}`} onClick={() => void removeLink(a.p, a.by)}>
                  <title>{`${a.p.title || "Untitled"} waits for ${a.by.title || "Untitled"}${a.late ? ", but starts before it ends" : ""}. Click to remove.`}</title>
                  <path className="hit" d={a.d} />
                  <path className="line" d={a.d} markerEnd={`url(#g-arrow${a.late ? "late" : ""})`} />
                </g>
              ))}
            </svg>
            {link && (
              <svg className="g-links drawing" width={days * dw} height={dated.length * ROW_H}>
                <path className="line" d={`M${(shown(pages.find((p) => p.id === link.from)!).end + 1 - from) * dw} ${midOf(link.from)}L${link.x} ${link.y}`} />
              </svg>
            )}
            {dated.map((p, row) => {
              const { start, end } = shown(p);
              const st = statusProp ? statusOption(statusProp, p.props[statusProp.id]) : undefined;
              const pct = progressProp ? Number(p.props[progressProp.id] ?? 0) : 0;
              const width = (end - start + 1) * dw;
              return (
                <Fragment key={p.id}>
                  <div
                    className={`g-bar c-${st?.color ?? "default"} ${drag?.id === p.id ? "dragging" : ""} ${link?.over === p.id ? "link-to" : ""}`}
                    style={{ top: row * ROW_H + 7, left: (start - from) * dw, width }}
                    onPointerDown={(e) => onPointerDown(e, p.id, "move")}
                    title={`${p.title || "Untitled"} · ${fromDay(start)} → ${fromDay(end)}`}
                  >
                    {pct > 0 && <span className="g-progress" style={{ width: `${Math.min(100, pct)}%` }} />}
                    <span className="g-handle l" onPointerDown={(e) => onPointerDown(e, p.id, "start")} />
                    <span className="g-label">{width > 60 ? p.title || "Untitled" : ""}</span>
                    <span className="g-handle r" onPointerDown={(e) => onPointerDown(e, p.id, "end")} />
                  </div>
                  <span
                    className="g-dot"
                    style={{ top: row * ROW_H + ROW_H / 2, left: (start - from) * dw + width + 6 }}
                    title="Drag to the project that has to wait for this one"
                    onPointerDown={(e) => startLink(e, p.id)}
                  />
                </Fragment>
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
