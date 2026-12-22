/**
 * Signal bus: live numeric variables per canvas (sliders, Lua outputs, later PLC tags).
 *
 * Deliberately separate from the document store: engines publish here at their own
 * rate and blocks subscribe, but nothing here is ever written to the database, so a
 * runaway engine can't overwrite or reset a page. Only a slider persists its own
 * value, through its block data, when the user lets go.
 */
import { create } from "zustand";

type Vars = Record<string, number>;

interface SignalStore {
  /** Bumped when device visibility changes. */
  accessRev: number;
  /** canvasId → variable name → value */
  vars: Record<string, Vars>;
  /** canvasId → variable name → source block id, to warn about duplicates */
  owners: Record<string, Record<string, string>>;
  publish: (canvasId: string, source: string, values: Vars) => void;
  /** Remove a source's variables (values and ownership). */
  retract: (canvasId: string, source: string) => void;
  /** Give up ownership but keep the last values (global variables outlive their dashboard). */
  release: (canvasId: string, source: string) => void;
  /** Remove named variables, whoever owns them. */
  forget: (canvasId: string, names: string[]) => void;
}

/** Namespace for the user's global variables, visible on every dashboard. */
export const GLOBAL_VARS = "@global";
const GLOBALS_KEY = "providence.globals";

function loadGlobals(): Vars {
  try {
    const v = JSON.parse(localStorage.getItem(GLOBALS_KEY) ?? "{}");
    return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "number" && Number.isFinite(x))) as Vars;
  } catch {
    return {};
  }
}

export const useSignals = create<SignalStore>((set) => ({
  vars: { [GLOBAL_VARS]: loadGlobals() },
  owners: {},
  accessRev: 0,
  publish(canvasId, source, values) {
    set((s) => {
      const cur = s.vars[canvasId] ?? {};
      let changed = false;
      for (const [k, v] of Object.entries(values)) if (cur[k] !== v) changed = true;
      const owners = { ...(s.owners[canvasId] ?? {}) };
      for (const k of Object.keys(values)) owners[k] = owners[k] ?? source;
      if (!changed && Object.keys(values).every((k) => s.owners[canvasId]?.[k])) return s;
      return {
        vars: { ...s.vars, [canvasId]: { ...cur, ...values } },
        owners: { ...s.owners, [canvasId]: owners },
      };
    });
  },
  retract(canvasId, source) {
    set((s) => {
      const owners = { ...(s.owners[canvasId] ?? {}) };
      const vars = { ...(s.vars[canvasId] ?? {}) };
      for (const [k, o] of Object.entries(owners))
        if (o === source) {
          delete owners[k];
          delete vars[k];
        }
      return { vars: { ...s.vars, [canvasId]: vars }, owners: { ...s.owners, [canvasId]: owners } };
    });
  },
  release(canvasId, source) {
    set((s) => {
      const owners = Object.fromEntries(Object.entries(s.owners[canvasId] ?? {}).filter(([, o]) => o !== source));
      return { owners: { ...s.owners, [canvasId]: owners } };
    });
  },
  forget(canvasId, names) {
    set((s) => {
      const owners = { ...(s.owners[canvasId] ?? {}) };
      const vars = { ...(s.vars[canvasId] ?? {}) };
      for (const k of names) delete owners[k], delete vars[k];
      return { vars: { ...s.vars, [canvasId]: vars }, owners: { ...s.owners, [canvasId]: owners } };
    });
  },
}));

// Global variables keep their last value across restarts; write at most every 2 s.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useSignals.subscribe((s, prev) => {
  if (s.vars[GLOBAL_VARS] === prev.vars[GLOBAL_VARS] || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    localStorage.setItem(GLOBALS_KEY, JSON.stringify(useSignals.getState().vars[GLOBAL_VARS] ?? {}));
  }, 2000);
});

/** Namespace for device values (PLC tags). Which canvases see them depends on the device's scope. */
export const GLOBAL = "@devices";

/**
 * Device id → dashboards that may see its tags, or null for every canvas (global).
 * Devices missing from the map are global. Kept outside the store: it changes only
 * when a device's settings change, and bumps `accessRev` so selectors recompute.
 */
let deviceAccess: Record<string, string[] | null> = {};
export function setDeviceAccess(access: Record<string, string[] | null>) {
  deviceAccess = access;
  useSignals.setState((s) => ({ accessRev: s.accessRev + 1 }));
}

const EMPTY: Vars = {};
const merged = new WeakMap<Vars, WeakMap<Vars, Vars>>();
/** Two layers of variables; names in `top` win. Memoised so selectors stay stable. */
function merge(base: Vars, top: Vars): Vars {
  if (base === EMPTY) return top;
  if (top === EMPTY) return base;
  let inner = merged.get(base);
  if (!inner) merged.set(base, (inner = new WeakMap()));
  let v = inner.get(top);
  if (!v) inner.set(top, (v = { ...base, ...top }));
  return v;
}
/** Device tags a canvas may see: those of global devices and of local devices linked to it. Memoised per canvas. */
const devCache = new Map<string, { src: Vars; access: Record<string, string[] | null>; out: Vars }>();
function deviceVars(s: { vars: Record<string, Vars>; owners: Record<string, Record<string, string>> }, canvasId: string): Vars {
  const src = s.vars[GLOBAL] ?? EMPTY;
  if (src === EMPTY) return EMPTY;
  const hit = devCache.get(canvasId);
  if (hit && hit.src === src && hit.access === deviceAccess) return hit.out;
  const owners = s.owners[GLOBAL] ?? {};
  let out: Vars = src;
  if (Object.values(deviceAccess).some((a) => a !== null)) {
    out = {};
    for (const [k, v] of Object.entries(src)) {
      const a = deviceAccess[owners[k]];
      if (!a || a.includes(canvasId)) out[k] = v;
    }
    if (!Object.keys(out).length) out = EMPTY;
  }
  devCache.set(canvasId, { src, access: deviceAccess, out });
  return out;
}

/** Every variable a canvas can see: device tags, then global variables, then its own (which win). */
export const visibleVars = (s: { vars: Record<string, Vars>; owners: Record<string, Record<string, string>> }, canvasId: string) =>
  merge(merge(deviceVars(s, canvasId), s.vars[GLOBAL_VARS] ?? EMPTY), s.vars[canvasId] ?? EMPTY);
export const useVars = (canvasId: string) => useSignals((s) => visibleVars(s, canvasId));
