/**
 * Arming for dashboard controls. Controls that write to a PLC are locked until the user
 * unlocks them for one canvas; they lock again after ARM_MS without a write, when the
 * app restarts, or by hand. It's a guard against stray clicks, not access control.
 * A device set to "Always live" (Devices → Control lock) skips it, except for its guarded
 * tags; see `needsUnlock` in the devices store.
 */
import { useEffect, useState } from "react";
import { create } from "zustand";

export const ARM_MS = 10 * 60_000;

interface ArmStore {
  /** canvas id → time (ms) the controls lock again */
  until: Record<string, number>;
  arm: (canvasId: string) => void;
  disarm: (canvasId: string) => void;
  /** A write happened: keep the canvas unlocked for another ARM_MS. */
  touch: (canvasId: string) => void;
}

export const useArm = create<ArmStore>((set, get) => ({
  until: {},
  arm: (id) => set((s) => ({ until: { ...s.until, [id]: Date.now() + ARM_MS } })),
  disarm: (id) =>
    set((s) => {
      const { [id]: _, ...rest } = s.until;
      return { until: rest };
    }),
  touch: (id) => {
    if ((get().until[id] ?? 0) > Date.now()) get().arm(id);
  },
}));

/** Milliseconds left before this canvas's controls lock (0 = locked). Ticks every second. */
export function useArmLeft(canvasId: string): number {
  const until = useArm((s) => s.until[canvasId] ?? 0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return Math.max(0, until - now);
}

export const fmtLeft = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
