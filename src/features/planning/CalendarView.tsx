import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useTasks } from "@/features/tasks/store";
import { statusOption } from "@/features/database/compute";
import { useDb } from "@/features/database/store";
import type { DateValue, Page, Property } from "@/features/database/types";
import { fromDay, moveRange, span, todayDay, toDay, weekday } from "./dates";
import { Icon } from "@/app/Icon";

interface Props {
  pages: Page[];
  dateProp: Property;
  statusProp?: Property;
  onOpen: (id: string) => void;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const titleFmt = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

/** Month calendar. Multi-day projects appear on every day they cover. Drag to reschedule. */
export function CalendarView({ pages, dateProp, statusProp, onOpen }: Props) {
  const setValue = useDb((s) => s.setValue);
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [over, setOver] = useState<number | null>(null);
  const today = todayDay();
  // Tasks of the shown projects sit on their due day; drag one to move its due date.
  const { tasks, loaded: tasksLoaded, load: loadTasks, update: updateTask } = useTasks();
  useEffect(() => {
    if (!tasksLoaded) void loadTasks();
  }, [tasksLoaded, loadTasks]);
  const dueTasks = useMemo(() => {
    const shown = new Set(pages.map((p) => p.id));
    return tasks.filter((t) => t.due && shown.has(t.projectId)).map((t) => ({ t, day: toDay(t.due!) }));
  }, [tasks, pages]);
  const openTask = (projectId: string) => {
    localStorage.setItem("providence.lightbox.tab", "tasks");
    onOpen(projectId);
  };

  const first = toDay(`${ym.y}-${String(ym.m + 1).padStart(2, "0")}-01`);
  const gridStart = first - weekday(first);
  const cells = Array.from({ length: 42 }, (_, i) => gridStart + i);
  const spans = pages.map((p) => ({ p, s: span(p.props[dateProp.id]) })).filter((x) => x.s) as { p: Page; s: { start: number; end: number } }[];
  spans.sort((a, b) => a.s.start - b.s.start || a.s.end - b.s.end);

  const shift = (dm: number) =>
    setYm(({ y, m }) => {
      const d = new Date(y, m + dm, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  return (
    <div className="calendar">
      <div className="cal-bar">
        <h3>{titleFmt.format(new Date(ym.y, ym.m, 1))}</h3>
        <button className="icon-btn" onClick={() => shift(-1)} title="Previous month">
          <ChevronLeft size={16} />
        </button>
        <button className="btn small" onClick={() => setYm({ y: now.getFullYear(), m: now.getMonth() })}>
          Today
        </button>
        <button className="icon-btn" onClick={() => shift(1)} title="Next month">
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="cal-grid">
        {WEEKDAYS.map((d) => (
          <div key={d} className="cal-wd mono">
            {d}
          </div>
        ))}
        {cells.map((day) => {
          const inMonth = day >= first && fromDay(day).slice(5, 7) === String(ym.m + 1).padStart(2, "0");
          const items = spans.filter(({ s }) => s.start <= day && day <= s.end);
          return (
            <div
              key={day}
              className={`cal-cell ${inMonth ? "" : "out"} ${day === today ? "today" : ""} ${over === day ? "over" : ""} ${weekday(day) >= 5 ? "weekend" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(day);
              }}
              onDragLeave={() => setOver((o) => (o === day ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const taskId = e.dataTransfer.getData("application/x-providence-task");
                if (taskId) return updateTask(taskId, { due: fromDay(day) });
                const [id, grabbed] = e.dataTransfer.getData("application/x-providence-cal").split("|");
                const page = pages.find((p) => p.id === id);
                if (!page) return;
                // Keep the grab offset: dropping the 3rd day of a range on Friday moves that day to Friday.
                const delta = day - Number(grabbed);
                if (delta) setValue(id, dateProp.id, moveRange(page.props[dateProp.id] as DateValue, delta, delta));
              }}
            >
              <div className="cal-date mono">{Number(fromDay(day).slice(8, 10))}</div>
              {items.slice(0, 4).map(({ p, s }) => {
                const st = statusProp ? statusOption(statusProp, p.props[statusProp.id]) : undefined;
                const startsHere = s.start === day || weekday(day) === 0;
                return (
                  <div
                    key={p.id}
                    className={`cal-item c-${st?.color ?? "default"} ${s.start < day ? "cont-l" : ""} ${s.end > day ? "cont-r" : ""}`}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("application/x-providence-cal", `${p.id}|${day}`)}
                    onClick={() => onOpen(p.id)}
                    title={p.title || "Untitled"}
                  >
                    {startsHere ? (
                      <>
                        <Icon icon={p.icon} /> {p.title || "Untitled"}
                      </>
                    ) : (
                      " "
                    )}
                  </div>
                );
              })}
              {items.length > 4 && <div className="cal-more mono muted">+{items.length - 4} more</div>}
              {dueTasks
                .filter((x) => x.day === day)
                .slice(0, 3)
                .map(({ t }) => (
                  <div
                    key={t.id}
                    className={`cal-task ${t.status === "done" ? "done" : day < today ? "late" : ""}`}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("application/x-providence-task", t.id)}
                    onClick={() => openTask(t.projectId)}
                    title={`${t.title} · ${pages.find((p) => p.id === t.projectId)?.title ?? ""}`}
                  >
                    <span className="cal-task-box">{t.status === "done" && <Check size={9} />}</span>
                    {t.title}
                  </div>
                ))}
              {dueTasks.filter((x) => x.day === day).length > 3 && (
                <div className="cal-more mono muted">+{dueTasks.filter((x) => x.day === day).length - 3} tasks</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
