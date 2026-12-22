/** Dashboards: standalone canvases. Their blocks live in `blocks` with the dashboard as parent. */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, upsertRecord, type RecordRow } from "@/lib/records";

export interface Dashboard {
  id: string;
  name: string;
  /** Emoji, "lucide:Name" or "svg:<svg…>"; see app/Icon. */
  icon?: string;
  tags: string[];
  /** Pinned dashboards stay in the tab bar; the rest live in the overview. */
  pinned: boolean;
  description?: string;
  position: number;
  updatedAt: string;
}

/**
 * A named, ordered set of dashboards that take turns on Home or in kiosk mode. Stored in the
 * `dashboards` table with `kind: "group"`, so it syncs through servers that don't know groups.
 */
export interface DashboardGroup {
  id: string;
  name: string;
  /** Dashboard ids, in the order they show. Deleted ones are skipped. */
  items: string[];
  /** How long each dashboard shows. */
  seconds: number;
  position: number;
}
type GroupData = { kind: "group"; name: string; items: string[]; seconds: number };
export type GroupPatch = Partial<Pick<DashboardGroup, "name" | "items" | "seconds">>;

export const ROTATE_SECONDS = [10, 30, 60, 300];
export const secondsLabel = (s: number) => (s < 60 ? `${s} s` : `${s / 60} min`);

const isGroup = (r: RecordRow<Data | GroupData>): r is RecordRow<GroupData> => (r.data as GroupData).kind === "group";
const toGroup = (r: RecordRow<GroupData>): DashboardGroup => ({
  id: r.id,
  name: r.data.name ?? "Group",
  items: Array.isArray(r.data.items) ? r.data.items : [],
  seconds: Number(r.data.seconds) || 30,
  position: r.position,
});
const saveGroup = (g: DashboardGroup) =>
  upsertRecord<GroupData>("dashboards", { id: g.id, parentId: null, data: { kind: "group", name: g.name, items: g.items, seconds: g.seconds }, position: g.position });

/** The dashboards of a group that still exist, in order. */
export const groupItems = (g: DashboardGroup, dashboards: Dashboard[]): Dashboard[] =>
  g.items.flatMap((id) => dashboards.find((d) => d.id === id) ?? []);

type Data = { name: string; icon?: string; tags?: string[]; pinned?: boolean; description?: string };
const toDash = (r: RecordRow<Data>): Dashboard => ({
  id: r.id,
  name: r.data.name ?? "Untitled",
  icon: r.data.icon,
  tags: r.data.tags ?? [],
  // Dashboards from before the overview existed were all tabs; keep them that way.
  pinned: r.data.pinned ?? true,
  description: r.data.description,
  position: r.position,
  updatedAt: r.updatedAt,
});
const toData = (d: Dashboard): Data => ({ name: d.name, icon: d.icon, tags: d.tags, pinned: d.pinned, description: d.description });

export type DashboardPatch = Partial<Pick<Dashboard, "name" | "icon" | "tags" | "pinned" | "description">>;

interface Store {
  loaded: boolean;
  dashboards: Dashboard[];
  groups: DashboardGroup[];
  load: () => Promise<void>;
  create: (name?: string, init?: DashboardPatch) => Promise<Dashboard>;
  update: (id: string, patch: DashboardPatch) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  duplicate: (id: string) => Promise<Dashboard | undefined>;
  remove: (id: string) => Promise<void>;
  createGroup: (items?: string[]) => Promise<DashboardGroup>;
  updateGroup: (id: string, patch: GroupPatch) => Promise<void>;
  removeGroup: (id: string) => Promise<void>;
}

export const useDashboards = create<Store>((set, get) => ({
  loaded: false,
  dashboards: [],
  groups: [],
  async load() {
    const rows = await listRecords<Data | GroupData>("dashboards");
    set({
      loaded: true,
      dashboards: rows.filter((r): r is RecordRow<Data> => !isGroup(r)).map(toDash),
      groups: rows.filter(isGroup).map(toGroup),
    });
  },
  async create(name = "New dashboard", init = {}) {
    const position = Math.max(0, ...get().dashboards.map((d) => d.position)) + 1;
    const d: Dashboard = { id: uuidv7(), name, tags: [], pinned: false, position, updatedAt: new Date().toISOString(), ...init };
    set((s) => ({ dashboards: [...s.dashboards, d] }));
    await upsertRecord<Data>("dashboards", { id: d.id, parentId: null, data: toData(d), position });
    return d;
  },
  async update(id, patch) {
    const d = get().dashboards.find((x) => x.id === id);
    if (!d) return;
    const next = { ...d, ...patch, updatedAt: new Date().toISOString() };
    set((s) => ({ dashboards: s.dashboards.map((x) => (x.id === id ? next : x)) }));
    await upsertRecord<Data>("dashboards", { id, parentId: null, data: toData(next), position: d.position });
  },
  rename(id, name) {
    return get().update(id, { name });
  },
  async duplicate(id) {
    const d = get().dashboards.find((x) => x.id === id);
    if (!d) return;
    // Blocks are copied by the caller (canvas store), which owns them.
    return get().create(`${d.name} (copy)`, { icon: d.icon, tags: [...d.tags], pinned: d.pinned, description: d.description });
  },
  async remove(id) {
    set((s) => ({ dashboards: s.dashboards.filter((x) => x.id !== id) }));
    await deleteRecord("dashboards", id);
  },
  async createGroup(items = []) {
    const position = Math.max(0, ...get().groups.map((g) => g.position)) + 1;
    const g: DashboardGroup = { id: uuidv7(), name: "New group", items, seconds: 30, position };
    set((s) => ({ groups: [...s.groups, g] }));
    await saveGroup(g);
    return g;
  },
  async updateGroup(id, patch) {
    const g = get().groups.find((x) => x.id === id);
    if (!g) return;
    const next = { ...g, ...patch };
    set((s) => ({ groups: s.groups.map((x) => (x.id === id ? next : x)) }));
    await saveGroup(next);
  },
  async removeGroup(id) {
    set((s) => ({ groups: s.groups.filter((x) => x.id !== id) }));
    await deleteRecord("dashboards", id);
  },
}));

/** Every tag in use, most used first. */
export function allTags(dashboards: Dashboard[]): string[] {
  const n = new Map<string, number>();
  for (const d of dashboards) for (const t of d.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

const TAG_COLORS = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown", "gray"] as const;
/** Stable colour per tag name, so a tag looks the same on every card. */
export function tagColor(tag: string) {
  let h = 0;
  for (const c of tag.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
}
