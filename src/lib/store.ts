import { create } from "zustand";
import * as backend from "./backend";
import { DEFAULT_SETTINGS, type Settings } from "./types";

interface AppStore {
  settings: Settings;
  loaded: boolean;
  init: () => Promise<void>;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => Promise<void>;
}

export const useApp = create<AppStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  async init() {
    if (get().loaded) return;
    let settings = DEFAULT_SETTINGS;
    try {
      settings = await backend.getSettings();
    } catch (err) {
      // Without this the window would stay blank forever; run on defaults instead.
      console.error("loading settings failed", err);
    }
    set({ settings, loaded: true });
    await backend.onSettings((s) => set({ settings: s }));
  },
  async update(key, value) {
    // Optimistic: themes should switch instantly.
    set({ settings: { ...get().settings, [key]: value } });
    try {
      const s =
        key === "windowMode"
          ? await backend.setWindowMode(value as Settings["windowMode"])
          : await backend.setSetting(key, value);
      set({ settings: s });
    } catch (err) {
      console.error("setting failed", key, err);
      set({ settings: await backend.getSettings() });
    }
  },
}));
