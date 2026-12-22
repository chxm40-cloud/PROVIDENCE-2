/**
 * Look-and-feel choices on top of the theme: accent colour, glass surfaces, density,
 * page font and page width, and motion. Kept on this computer (localStorage) and
 * followed by every open window.
 */
import { useEffect } from "react";
import { create } from "zustand";

export type AccentId = "theme" | "gold" | "amber" | "coral" | "rose" | "violet" | "cobalt" | "sky" | "teal" | "green" | "graphite";
export type Density = "comfortable" | "compact";
export type PageFont = "sans" | "serif" | "mono";
export type PageWidth = "narrow" | "normal" | "wide" | "full";

export interface Appearance {
  accent: AccentId;
  glass: boolean;
  density: Density;
  font: PageFont;
  width: PageWidth;
  /** Animations: page zoom, list reorders, blocks fading in. Off follows "reduce motion". */
  motion: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = { accent: "theme", glass: false, density: "comfortable", font: "sans", width: "normal", motion: true };

/** [dark, light] accent per preset: the light step is darker so text on white stays readable. */
export const ACCENTS: Record<Exclude<AccentId, "theme">, { name: string; dark: string; light: string }> = {
  gold: { name: "Gold", dark: "#d4a72c", light: "#a87a00" },
  amber: { name: "Amber", dark: "#e8913a", light: "#b85f0b" },
  coral: { name: "Coral", dark: "#e7735f", light: "#c0462f" },
  rose: { name: "Rose", dark: "#e06c9f", light: "#b23a72" },
  violet: { name: "Violet", dark: "#a58bf0", light: "#6a4bc9" },
  cobalt: { name: "Cobalt", dark: "#5b8def", light: "#2457c5" },
  sky: { name: "Sky", dark: "#4fb3e8", light: "#1278ad" },
  teal: { name: "Teal", dark: "#3fbfa8", light: "#0f7f6c" },
  green: { name: "Green", dark: "#79bd5f", light: "#3b7d22" },
  graphite: { name: "Graphite", dark: "#b8b8b0", light: "#4a4a46" },
};

const KEY = "providence.appearance";
const read = (): Appearance => {
  try {
    return { ...DEFAULT_APPEARANCE, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULT_APPEARANCE;
  }
};

interface Store extends Appearance {
  set: (patch: Partial<Appearance>) => void;
}

export const useAppearance = create<Store>((set, get) => ({
  ...read(),
  set(patch) {
    set(patch);
    const { set: _s, ...rest } = { ...get(), ...patch };
    localStorage.setItem(KEY, JSON.stringify(rest));
  },
}));

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [hex(a), hex(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
};
const rgba = (h: string, a: number) => `rgba(${hex(h).join(", ")}, ${a})`;
/** Black or near-black text on light accents, white on dark ones. */
const contrast = (h: string) => {
  const [r, g, b] = hex(h).map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#14120d" : "#ffffff";
};

const ACCENT_VARS = ["--accent", "--accent-strong", "--accent-soft", "--accent-contrast", "--focus"];

function apply(a: Appearance) {
  const root = document.documentElement;
  root.dataset.glass = a.glass ? "1" : "0";
  root.dataset.density = a.density;
  root.dataset.font = a.font;
  root.dataset.width = a.width;
  root.dataset.motion = a.motion ? "1" : "0";
  if (a.accent === "theme") {
    for (const v of ACCENT_VARS) root.style.removeProperty(v);
    return;
  }
  const light = (root.dataset.theme ?? "").startsWith("light");
  const c = light ? ACCENTS[a.accent].light : ACCENTS[a.accent].dark;
  root.style.setProperty("--accent", c);
  root.style.setProperty("--accent-strong", light ? mix(c, "#000000", 0.15) : mix(c, "#ffffff", 0.18));
  root.style.setProperty("--accent-soft", rgba(c, light ? 0.12 : 0.15));
  root.style.setProperty("--accent-contrast", contrast(c));
  root.style.setProperty("--focus", rgba(c, 0.55));
}

/** Mounted once per window: applies the choices and follows changes from other windows. */
export function useApplyAppearance(theme: string) {
  const a = useAppearance();
  useEffect(() => apply(a), [a, theme]);
  useEffect(() => {
    const on = (e: StorageEvent) => e.key === KEY && useAppearance.setState(read());
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
}

/** True when animations should run (setting on, and the system doesn't ask for less motion). */
export const motionOn = () => useAppearance.getState().motion && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
