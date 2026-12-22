/**
 * Jump to another section from inside a page (e.g. an alert opening Planning →
 * Tracking). Windowed mode switches the shell's section; overlay mode asks Rust to show
 * the panel on that section.
 */
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { overlayNavigate } from "./backend";
import { useApp } from "./store";
import type { SectionId } from "./types";
import { startSection } from "./windows";

/** One-shot view request read by Planning when it mounts. */
export const PLANNING_OPEN_KEY = "providence.planning.open";

/**
 * Back / forward history across sections and their sub-views (e.g. which dashboard is
 * open). Each entry is a snapshot of the section plus every registered sub-view's value;
 * any change pushes the previous snapshot. Mouse back / forward buttons and Alt + ← / →
 * walk it (see `installNavKeys`); an open page lightbox handles them first.
 */
interface Snapshot {
  section: SectionId;
  subs: Record<string, string>;
}

interface NavStore {
  section: SectionId;
  subs: Record<string, string>;
  past: Snapshot[];
  future: Snapshot[];
  setSection: (s: SectionId) => void;
  /** Record a sub-view change (`key` like "canvas.dashboard"). */
  setSub: (key: string, value: string) => void;
  back: () => void;
  forward: () => void;
}

const MAX_HISTORY = 50;
/** Setters of mounted sub-views, so back / forward can restore them. */
const subSetters = new Map<string, (v: string) => void>();
/** Values back / forward asked for while their sub-view wasn't mounted. */
const toRestore = new Map<string, string>();
const snap = (s: { section: SectionId; subs: Record<string, string> }): Snapshot => ({ section: s.section, subs: { ...s.subs } });
const same = (a: Snapshot, b: Snapshot) =>
  a.section === b.section && Object.keys({ ...a.subs, ...b.subs }).every((k) => a.subs[k] === b.subs[k]);

export const useNav = create<NavStore>((set, get) => {
  const restore = (to: Snapshot) => {
    set({ section: to.section, subs: { ...to.subs } });
    for (const [k, v] of Object.entries(to.subs)) {
      const setter = subSetters.get(k);
      if (setter) setter(v);
      // Not mounted yet (back into another section): applied when it mounts.
      else toRestore.set(k, v);
    }
  };
  return {
    section: startSection ?? "home",
    subs: {},
    past: [],
    future: [],
    setSection: (section) => {
      const s = get();
      if (section === s.section) return;
      set({ section, past: [...s.past, snap(s)].slice(-MAX_HISTORY), future: [] });
    },
    setSub: (key, value) => {
      const s = get();
      if (s.subs[key] === value) return;
      // The first value a sub-view reports is where it starts, not a navigation.
      const past = key in s.subs ? [...s.past, snap(s)].slice(-MAX_HISTORY) : s.past;
      set({ subs: { ...s.subs, [key]: value }, past, future: key in s.subs ? [] : s.future });
    },
    back: () => {
      const s = get();
      let past = [...s.past];
      let to = past.pop();
      while (to && same(to, s)) to = past.pop();
      if (!to) return;
      set({ past, future: [snap(s), ...s.future].slice(0, MAX_HISTORY) });
      restore(to);
    },
    forward: () => {
      const s = get();
      const [to, ...future] = s.future;
      if (!to) return;
      set({ past: [...s.past, snap(s)].slice(-MAX_HISTORY), future });
      restore(to);
    },
  };
});

/**
 * Hook for a sub-view that should take part in back / forward. Call it with the current
 * value and the setter that shows another one; returns nothing.
 */
export function useSubView(key: string, value: string, setValue: (v: string) => void) {
  const setter = useRef(setValue);
  setter.current = setValue;
  /** A restored value still on its way into the component's state. */
  const pending = useRef<string | undefined>(undefined);
  useEffect(() => {
    subSetters.set(key, (v) => setter.current(v));
    const want = toRestore.get(key);
    toRestore.delete(key);
    if (want !== undefined && want !== value) {
      pending.current = want;
      setter.current(want);
    }
    return () => void subSetters.delete(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (!value) return; // still loading
    if (pending.current !== undefined) {
      if (value !== pending.current) return;
      pending.current = undefined;
    }
    useNav.getState().setSub(key, value);
  }, [key, value]);
}

/** Back / forward requests from the mouse side buttons and Alt + arrows. */
export type NavDir = "back" | "forward";
type NavHandler = (dir: NavDir) => boolean;
/** Handlers that get first go (topmost first), e.g. an open lightbox. */
const navHandlers: NavHandler[] = [];

/** Let an overlay (a lightbox) take back / forward while it's open. Return true to consume. */
export function useNavHandler(handler: NavHandler) {
  const h = useRef(handler);
  h.current = handler;
  useEffect(() => {
    const fn: NavHandler = (d) => h.current(d);
    navHandlers.unshift(fn);
    return () => void navHandlers.splice(navHandlers.indexOf(fn), 1);
  }, []);
}

export function navigateHistory(dir: NavDir) {
  for (const h of navHandlers) if (h(dir)) return;
  if (dir === "back") useNav.getState().back();
  else useNav.getState().forward();
}

let navKeysInstalled = false;
/** Install once per window: mouse buttons 4 / 5 and Alt + ← / →. */
export function installNavKeys() {
  if (navKeysInstalled) return;
  navKeysInstalled = true;
  // Stop the webview's own back navigation on the side buttons.
  const stop = (e: MouseEvent) => (e.button === 3 || e.button === 4) && e.preventDefault();
  window.addEventListener("mousedown", stop, true);
  window.addEventListener(
    "mouseup",
    (e) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      navigateHistory(e.button === 3 ? "back" : "forward");
    },
    true,
  );
  window.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if ((e.target as HTMLElement).closest?.("input, textarea, [contenteditable='true']")) return;
    e.preventDefault();
    navigateHistory(e.key === "ArrowLeft" ? "back" : "forward");
  });
}

/** Sections shown as a lightbox over the current one (PanelHost), not as a page of their own. */
type PanelSection = "devices" | "profile";
export const usePanel = create<{ open: { section: PanelSection; focus?: string } | null }>(() => ({ open: null }));
export const isPanelSection = (s: SectionId): s is PanelSection => s === "devices" || s === "profile";
/** `focus`: what to show in it, e.g. a device id. */
export const openPanel = (section: PanelSection, focus?: string) => usePanel.setState({ open: { section, focus } });
export const closePanel = () => usePanel.setState({ open: null });

/** Lightboxes can stack (a page → its author's profile → another page): keys go to the last one. */
export function isTopLightbox(el: Element | null | undefined): boolean {
  const all = document.querySelectorAll(".lightbox");
  return !!el && all[all.length - 1] === el;
}

export function goTo(section: SectionId, opts: { planning?: "tracking" } = {}) {
  if (opts.planning) localStorage.setItem(PLANNING_OPEN_KEY, opts.planning);
  if (isPanelSection(section)) return openPanel(section);
  closePanel();
  if (useApp.getState().settings.windowMode === "overlay") overlayNavigate(section);
  else useNav.getState().setSection(section);
}

/** Go to a section and show one of its sub-views (e.g. a dashboard in Dashboards). */
export function openSub(section: SectionId, key: string, value: string) {
  closePanel();
  const setter = subSetters.get(key);
  if (setter && useNav.getState().section === section) return setter(value);
  toRestore.set(key, value);
  goTo(section);
}
