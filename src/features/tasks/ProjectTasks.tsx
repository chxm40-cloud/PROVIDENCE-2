/**
 * The Tasks tab on a project page: a plain list of things to do, with a status, an
 * optional due date and notes. Ticking tasks moves the project's Progress property
 * (pooled with any linked checklists on the Canvas tab) unless switched off.
 */
import { EmptyState } from "@/app/EmptyState";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, ChevronRight, GripVertical, Link2, Mail, NotebookPen, Plus, Trash2 } from "lucide-react";
import { openExternal } from "@/lib/backend";
import { today } from "@/features/finance/store";
import { NEXT, STATUS, useTasks, type Task, type TaskStatus } from "./store";

type Filter = "open" | "all" | "done";
const FILTER_KEY = "providence.tasks.filter";
const ORDER: TaskStatus[] = ["doing", "todo", "done"];

const fmtDue = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function ProjectTasks({ projectId, progressName, onAddProgress }: { projectId: string; progressName?: string; onAddProgress?: () => Promise<void> }) {
  const { loaded, load, tasks, notDriving, add, update, remove, setDrives, reorder } = useTasks();
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const [filter, setFilter] = useState<Filter>(() => (localStorage.getItem(FILTER_KEY) as Filter) || "open");
  const pick = (f: Filter) => {
    localStorage.setItem(FILTER_KEY, f);
    setFilter(f);
  };

  const mine = useMemo(() => tasks.filter((t) => t.projectId === projectId), [tasks, projectId]);
  const done = mine.filter((t) => t.status === "done").length;
  const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
  const now = today();
  const overdue = mine.filter((t) => t.status !== "done" && t.due && t.due < now).length;

  const groups = useMemo(() => {
    const shown = mine.filter((t) => (filter === "all" ? true : filter === "done" ? t.status === "done" : t.status !== "done"));
    // Your own order (drag the handle); "Sort by due date" puts it in date order once.
    const byPos = (a: Task, b: Task) => a.position - b.position;
    const byDone = (a: Task, b: Task) => (b.doneAt ?? "").localeCompare(a.doneAt ?? "");
    return ORDER.map((s) => ({ status: s, items: shown.filter((t) => t.status === s).sort(s === "done" ? byDone : byPos) })).filter((g) => g.items.length);
  }, [mine, filter]);

  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const submit = () => {
    if (!title.trim()) return;
    void add(projectId, title, due);
    setTitle("");
    setDue("");
    input.current?.focus();
  };

  const drives = !notDriving.has(projectId);
  const ordered = () => [...mine].sort((a, b) => a.position - b.position);
  const sortByDue = () =>
    reorder(
      [...mine]
        .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.position - b.position)
        .map((t) => t.id),
    );
  const [dragId, setDragId] = useState<string | null>(null);
  const dropOn = (overId: string) => {
    if (!dragId || dragId === overId) return;
    const ids = ordered().map((t) => t.id).filter((id) => id !== dragId);
    const from = ordered().findIndex((t) => t.id === dragId);
    const to = ordered().findIndex((t) => t.id === overId);
    const at = ids.indexOf(overId);
    ids.splice(from < to ? at + 1 : at, 0, dragId);
    reorder(ids);
  };

  return (
    <section className="tasks">
      <div className="tasks-head">
        <div className="tasks-sum">
          <span className="tasks-count">
            {done} of {mine.length} done
          </span>
          {overdue > 0 && <span className="tasks-overdue mono">{overdue} overdue</span>}
          <div className="tasks-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <span className="mono muted">{pct} %</span>
        </div>
        <div className="seg small">
          {(["open", "all", "done"] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? "on" : ""} onClick={() => pick(f)}>
              {f === "open" ? "Open" : f === "all" ? "All" : "Done"}
            </button>
          ))}
        </div>
        {mine.some((t) => t.due) && (
          <button className="btn ghost small" onClick={sortByDue} title="Put the tasks in due-date order (you can drag them after)">
            <CalendarDays size={12} /> Sort by due date
          </button>
        )}
        {!progressName && onAddProgress && (
          <button className="btn ghost small tasks-drive" onClick={() => void onAddProgress()} title="This database has no Progress property yet: add one that ticking tasks moves">
            <Link2 size={12} /> Track progress
          </button>
        )}
        {progressName && (
          <button
            className={`btn ghost small tasks-drive ${drives ? "on" : ""}`}
            onClick={() => void setDrives(projectId, !drives)}
            title={drives ? `Ticking tasks moves ${progressName}. Click to stop.` : `Let ticking tasks move ${progressName}`}
          >
            <Link2 size={12} /> {drives ? `Drives ${progressName}` : `Doesn't drive ${progressName}`}
          </button>
        )}
      </div>

      <form
        className="tasks-add"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Plus size={14} className="muted" />
        <input ref={input} className="tasks-add-title" placeholder="Add a task and press Enter" value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="tasks-date" title="Due date (optional)">
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <button className="btn small primary" type="submit" disabled={!title.trim()}>
          Add
        </button>
      </form>

      {!mine.length && (
        <EmptyState art="tasks" title="No tasks yet" body="Add the first one above, give it a due date if it has one, and tick it off when it's done. Or start with a few common ones:">
          {["Order parts", "Review drawings", "Send quote"].map((t) => (
            <button key={t} className="btn" onClick={() => add(projectId, t)}>
              <Plus size={13} /> {t}
            </button>
          ))}
        </EmptyState>
      )}
      {mine.length > 0 && !groups.length && <div className="tasks-empty muted">{filter === "done" ? "Nothing done yet." : "All done. Nice."}</div>}

      {groups.map((g) => (
        <div key={g.status} className="tasks-group">
          <div className="section-label">
            {STATUS[g.status]} <span className="muted">{g.items.length}</span>
          </div>
          <div className="tasks-list">
            {g.items.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                now={now}
                onChange={(p) => update(t.id, p)}
                onRemove={() => void remove(t.id)}
                drag={{ active: dragId === t.id, start: () => setDragId(t.id), over: () => dropOn(t.id), end: () => setDragId(null) }}
              />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

interface Drag {
  active: boolean;
  start: () => void;
  over: () => void;
  end: () => void;
}

function TaskRow({ task, now, onChange, onRemove, drag }: { task: Task; now: string; onChange: (p: Partial<Task>) => void; onRemove: () => void; drag: Drag }) {
  const [title, setTitle] = useState(task.title);
  useEffect(() => setTitle(task.title), [task.title]);
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(task.notes ?? "");
  useEffect(() => setNotes(task.notes ?? ""), [task.notes]);
  const done = task.status === "done";
  const late = !done && !!task.due && task.due < now;
  const soon = !done && !!task.due && !late && task.due === now;

  return (
    <div
      className={`task ${done ? "done" : ""} ${drag.active ? "dragging" : ""}`}
      onDragEnter={drag.over}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="task-row">
        <span
          className="task-grip"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", task.id);
            const row = (e.currentTarget as HTMLElement).closest(".task");
            if (row) e.dataTransfer.setDragImage(row, 12, 16);
            drag.start();
          }}
          onDragEnd={drag.end}
          title="Drag to reorder"
        >
          <GripVertical size={13} />
        </span>
        <button className={`task-check ${done ? "on" : ""}`} onClick={() => onChange({ status: done ? "todo" : "done" })} aria-label={done ? "Mark as not done" : "Mark as done"}>
          {done && <Check size={12} />}
        </button>
        <input
          className="task-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== task.title && onChange({ title: title.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        {task.source && (
          <button
            className="task-source mono"
            title={task.source.url ? `Open the source: ${task.source.label}` : task.source.label}
            onClick={() => task.source?.url && void openExternal(task.source.url)}
            disabled={!task.source.url}
          >
            <Mail size={11} /> {task.source.label.split(" · ")[0]}
          </button>
        )}
        <button className={`task-status s-${task.status}`} onClick={() => onChange({ status: NEXT[task.status] })} title="Click to move it along">
          {STATUS[task.status]}
        </button>
        <label className={`task-due mono ${late ? "late" : soon ? "soon" : ""} ${task.due ? "" : "none"}`} title={late ? "Overdue" : "Due date"}>
          {task.due ? (late ? `${fmtDue(task.due)} · late` : soon ? "today" : fmtDue(task.due)) : <CalendarDays size={13} />}
          <input type="date" value={task.due ?? ""} onChange={(e) => onChange({ due: e.target.value || undefined })} />
        </label>
        <button className={`icon-btn task-notes-btn ${task.notes ? "has" : ""}`} onClick={() => setOpen((o) => !o)} title={open ? "Hide notes" : "Notes"}>
          {task.notes ? <NotebookPen size={13} /> : <ChevronRight size={13} className={open ? "open" : ""} />}
        </button>
        <button className="icon-btn task-del" onClick={onRemove} title="Delete task">
          <Trash2 size={13} />
        </button>
      </div>
      {open && (
        <textarea
          className="task-notes"
          placeholder="Notes, links, what's blocking it…"
          value={notes}
          autoFocus
          rows={Math.min(8, Math.max(2, notes.split("\n").length))}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== (task.notes ?? "") && onChange({ notes })}
        />
      )}
    </div>
  );
}
