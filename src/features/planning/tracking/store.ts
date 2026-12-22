/**
 * Tracking watchlist: item and production order numbers the user follows. The app only
 * adds, removes and asks for refreshes; Claude desktop fills in the snapshots.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, patchRecord, upsertRecord, type RecordRow } from "@/lib/records";
import type { TrackingData } from "./model";

export interface Tracked extends TrackingData {
  id: string;
  position: number;
  createdAt: string;
}

const toTracked = (r: RecordRow<TrackingData>): Tracked => ({
  ...r.data,
  orders: r.data.orders ?? [],
  kind: r.data.kind ?? "auto",
  state: r.data.state ?? "pending",
  id: r.id,
  position: r.position,
  createdAt: r.createdAt,
});

const save = (t: Tracked) => {
  const { id, position, createdAt: _c, ...data } = t;
  return upsertRecord<TrackingData>("tracking", { id, parentId: null, data, position });
};

/** What to paste into Claude desktop (same text as the MCP prompt refresh_tracking). */
export const REFRESH_REQUEST =
  "Refresh my production tracking in PROVIDENCE: call list_tracking_requests, then fetch every due request from Business Central exactly as its instructions say (read only) and store each with save_tracking_snapshot.";

/** Put freshly written rows (which carry Claude's latest snapshot too) into the store. */
const merge = (set: (fn: (s: TrackingStore) => Partial<TrackingStore>) => void, rows: RecordRow<TrackingData>[]) => {
  const fresh = new Map(rows.map((r) => [r.id, toTracked(r)]));
  set((s) => ({ items: s.items.map((i) => fresh.get(i.id) ?? i) }));
};

interface TrackingStore {
  loaded: boolean;
  items: Tracked[];
  load: () => Promise<void>;
  add: (query: string) => Promise<Tracked>;
  remove: (id: string) => Promise<void>;
  /** Mark entries as wanting a fresh fetch on Claude's next run (all when no id). */
  requestRefresh: (id?: string) => Promise<void>;
  /** Link an entry (and the components threaded under it) to a project page, or unlink with null. */
  setProject: (id: string, projectId: string | null) => Promise<void>;
}

export const useTracking = create<TrackingStore>((set, get) => ({
  loaded: false,
  items: [],

  async load() {
    const rows = await listRecords<TrackingData>("tracking");
    set({ loaded: true, items: rows.map(toTracked) });
  },

  async add(raw) {
    const query = raw.trim().toUpperCase();
    const dup = get().items.find((i) => i.query.toUpperCase() === query);
    if (dup) return dup;
    const item: Tracked = {
      id: uuidv7(),
      position: Math.min(0, ...get().items.map((i) => i.position)) - 1,
      createdAt: new Date().toISOString(),
      query,
      kind: "auto",
      state: "pending",
      requestedAt: new Date().toISOString(),
      orders: [],
    };
    set((s) => ({ items: [item, ...s.items] }));
    await save(item);
    return item;
  },

  async remove(id) {
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
    await deleteRecord("tracking", id);
  },

  async requestRefresh(id) {
    const at = new Date().toISOString();
    const targets = get().items.filter((i) => !id || i.id === id);
    const next = new Map(targets.map((t) => [t.id, { ...t, requestedAt: at }]));
    set((s) => ({ items: s.items.map((i) => next.get(i.id) ?? i) }));
    // Field writes only: a whole-record save could put back an older snapshot than the
    // one Claude just stored.
    const saved = await Promise.all([...next.keys()].map((id) => patchRecord<TrackingData>("tracking", id, { "/requestedAt": at })));
    merge(set, saved);
  },

  async setProject(id, projectId) {
    const cur = get().items.find((i) => i.id === id);
    if (!cur) return;
    const next = { ...cur, projectId };
    set((s) => ({ items: s.items.map((i) => (i.id === id ? next : i)) }));
    merge(set, [await patchRecord<TrackingData>("tracking", id, { "/projectId": projectId })]);
  },
}));
