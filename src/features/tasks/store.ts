/**
 * Project tasks: the Tasks tab on a project page. One row per task in the `tasks` table
 * (migration 12), parent_id the project page. A row with kind "settings" (one per
 * project, id `tasks-settings-<project>`) keeps whether ticking tasks moves the
 * project's Progress property.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, upsertRecord, type RecordRow } from "@/lib/records";

export type TaskStatus = "todo" | "doing" | "done";

export interface Task {
  id: string;
  projectId: string;
  title: string;
  status: TaskStatus;
  /** YYYY-MM-DD */
  due?: string;
  notes?: string;
  doneAt?: string;
  /** Where it came from, when Claude filed it (an email, a Teams chat…). */
  source?: TaskSource;
  position: number;
  createdAt: string;
}

export interface TaskSource {
  label: string;
  url?: string;
}

interface TaskData {
  kind: "task";
  title: string;
  status: TaskStatus;
  due?: string;
  notes?: string;
  doneAt?: string;
  source?: TaskSource;
}
interface SettingsData {
  kind: "settings";
  drivesProgress: boolean;
}
type Row = TaskData | SettingsData;

export const STATUS: Record<TaskStatus, string> = { todo: "To do", doing: "In progress", done: "Done" };
export const NEXT: Record<TaskStatus, TaskStatus> = { todo: "doing", doing: "done", done: "todo" };

const settingsId = (projectId: string) => `tasks-settings-${projectId}`;

const toTask = (r: RecordRow<Row>): Task => {
  const d = r.data as TaskData;
  return {
    id: r.id,
    projectId: r.parentId ?? "",
    title: d.title ?? "",
    status: d.status ?? "todo",
    due: d.due,
    notes: d.notes,
    doneAt: d.doneAt,
    source: d.source && typeof d.source.label === "string" ? d.source : undefined,
    position: r.position,
    createdAt: r.createdAt,
  };
};

const toData = (t: Task): TaskData => ({
  kind: "task",
  title: t.title,
  status: t.status,
  due: t.due || undefined,
  notes: t.notes || undefined,
  doneAt: t.doneAt,
  source: t.source,
});

interface Store {
  loaded: boolean;
  tasks: Task[];
  /** Project ids whose tasks feed the Progress property (on unless switched off). */
  notDriving: Set<string>;
  load: () => Promise<void>;
  add: (projectId: string, title: string, due?: string, extra?: { notes?: string; source?: TaskSource }) => Promise<void>;
  update: (id: string, patch: Partial<Pick<Task, "title" | "status" | "due" | "notes">>) => void;
  remove: (id: string) => Promise<void>;
  /** Put `ids` in this order (positions 0, 1, 2, …), saving only the tasks that moved. */
  reorder: (ids: string[]) => void;
  setDrives: (projectId: string, on: boolean) => Promise<void>;
}

let loading: Promise<void> | null = null;

export const useTasks = create<Store>((set, get) => ({
  loaded: false,
  tasks: [],
  notDriving: new Set(),

  load() {
    loading ??= (async () => {
      const rows = await listRecords<Row>("tasks");
      const notDriving = new Set<string>();
      const tasks: Task[] = [];
      for (const r of rows) {
        if (r.data.kind === "settings") {
          if (!r.data.drivesProgress && r.parentId) notDriving.add(r.parentId);
        } else tasks.push(toTask(r));
      }
      set({ loaded: true, tasks, notDriving });
    })().finally(() => (loading = null));
    return loading;
  },

  async add(projectId, title, due, extra) {
    const mine = get().tasks.filter((t) => t.projectId === projectId);
    const position = mine.length ? Math.max(...mine.map((t) => t.position)) + 1 : 0;
    const data: TaskData = { kind: "task", title: title.trim(), status: "todo", due: due || undefined, notes: extra?.notes || undefined, source: extra?.source };
    const row = await upsertRecord<Row>("tasks", { id: uuidv7(), parentId: projectId, data, position });
    set((s) => ({ tasks: [...s.tasks, toTask(row)] }));
  },

  update(id, patch) {
    const cur = get().tasks.find((t) => t.id === id);
    if (!cur) return;
    const next: Task = { ...cur, ...patch };
    if (patch.status && patch.status !== cur.status) next.doneAt = patch.status === "done" ? new Date().toISOString() : undefined;
    set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? next : t)) }));
    void upsertRecord<Row>("tasks", { id, parentId: next.projectId, data: toData(next), position: next.position });
  },

  reorder(ids) {
    const at = new Map(ids.map((id, i) => [id, i]));
    const moved = get().tasks.filter((t) => at.has(t.id) && t.position !== at.get(t.id));
    if (!moved.length) return;
    set((s) => ({ tasks: s.tasks.map((t) => (at.has(t.id) ? { ...t, position: at.get(t.id)! } : t)) }));
    for (const t of moved) void upsertRecord<Row>("tasks", { id: t.id, parentId: t.projectId, data: toData(t), position: at.get(t.id)! });
  },

  async remove(id) {
    set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
    await deleteRecord("tasks", id);
  },

  async setDrives(projectId, on) {
    set((s) => {
      const notDriving = new Set(s.notDriving);
      if (on) notDriving.delete(projectId);
      else notDriving.add(projectId);
      return { notDriving };
    });
    await upsertRecord<Row>("tasks", { id: settingsId(projectId), parentId: projectId, data: { kind: "settings", drivesProgress: on }, position: 0 });
  },
}));

/** Done and total tasks of a project that count toward its Progress, or null when they don't. */
export function taskSteps(tasks: Task[], notDriving: Set<string>, projectId: string): { done: number; total: number } | null {
  if (notDriving.has(projectId)) return null;
  const mine = tasks.filter((t) => t.projectId === projectId);
  if (!mine.length) return null;
  return { done: mine.filter((t) => t.status === "done").length, total: mine.length };
}
