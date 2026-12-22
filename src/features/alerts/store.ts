/**
 * Alert marks (acknowledged, snoozed, notified) and alert settings, stored in the
 * `alerts` table: one row per alert key, plus a `config` row. Every window keeps its
 * own copy; a write tells the other windows to reload through a Tauri event.
 */
import { create } from "zustand";
import { emit, listen } from "@tauri-apps/api/event";
import { isTauri } from "@/lib/backend";
import { deleteRecord, listRecords, upsertRecord } from "@/lib/records";
import { DEFAULT_CONFIG, snoozeUntil, type AlertConfig, type AlertMark } from "./engine";

const CONFIG_ID = "config";
/** The current alert list, written by the leader window for Claude's `list_alerts` tool. */
export const SNAPSHOT_ID = "snapshot";
const EVT = "providence://alerts";

interface AlertsStore {
  loaded: boolean;
  config: AlertConfig;
  marks: Record<string, AlertMark>;
  load: () => Promise<void>;
  setConfig: (patch: Partial<AlertConfig>) => Promise<void>;
  acknowledge: (key: string, fingerprint: string) => Promise<void>;
  snooze: (key: string, days: number) => Promise<void>;
  /** Back to active: clears acknowledge and snooze. */
  restore: (key: string) => Promise<void>;
  markNotified: (items: { key: string; fingerprint: string }[]) => Promise<void>;
  /** Drop marks for alerts that no longer exist, so the table stays small. */
  prune: (liveKeys: Set<string>) => Promise<void>;
}

const broadcast = () => (isTauri ? emit(EVT).catch(() => {}) : Promise.resolve());

export const useAlertStore = create<AlertsStore>((set, get) => {
  const writeMark = async (key: string, mark: AlertMark) => {
    set((s) => ({ marks: { ...s.marks, [key]: mark } }));
    await upsertRecord("alerts", { id: key, parentId: null, data: mark as Record<string, unknown>, position: 0 });
  };

  if (isTauri) {
    listen(EVT, () => {
      if (get().loaded) get().load();
    }).catch(() => {});
  }

  return {
    loaded: false,
    config: DEFAULT_CONFIG,
    marks: {},

    async load() {
      const rows = await listRecords<Record<string, unknown>>("alerts");
      const marks: Record<string, AlertMark> = {};
      let config = DEFAULT_CONFIG;
      for (const r of rows) {
        if (r.id === SNAPSHOT_ID) continue;
        if (r.id === CONFIG_ID) config = { ...DEFAULT_CONFIG, ...(r.data as Partial<AlertConfig>) };
        else marks[r.id] = r.data as AlertMark;
      }
      set({ loaded: true, config, marks });
    },

    async setConfig(patch) {
      const config = { ...get().config, ...patch };
      set({ config });
      await upsertRecord("alerts", { id: CONFIG_ID, parentId: null, data: config as unknown as Record<string, unknown>, position: 0 });
      await broadcast();
    },

    async acknowledge(key, fingerprint) {
      const m = get().marks[key] ?? {};
      await writeMark(key, { ...m, ackFp: fingerprint, ackAt: new Date().toISOString(), snoozeUntil: null });
      await broadcast();
    },

    async snooze(key, days) {
      const m = get().marks[key] ?? {};
      // Notify again when the snooze ends.
      await writeMark(key, { ...m, snoozeUntil: snoozeUntil(days), notifiedFp: null });
      await broadcast();
    },

    async restore(key) {
      const m = get().marks[key] ?? {};
      await writeMark(key, { ...m, ackFp: null, ackAt: null, snoozeUntil: null });
      await broadcast();
    },

    async markNotified(items) {
      if (!items.length) return;
      await Promise.all(items.map((i) => writeMark(i.key, { ...(get().marks[i.key] ?? {}), notifiedFp: i.fingerprint })));
      await broadcast();
    },

    async prune(liveKeys) {
      const now = Date.now();
      const stale = Object.entries(get().marks).filter(
        ([k, m]) => !liveKeys.has(k) && !(m.snoozeUntil && Date.parse(m.snoozeUntil) > now),
      );
      if (!stale.length) return;
      set((s) => {
        const marks = { ...s.marks };
        for (const [k] of stale) delete marks[k];
        return { marks };
      });
      await Promise.all(stale.map(([k]) => deleteRecord("alerts", k)));
    },
  };
});
