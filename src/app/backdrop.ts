/**
 * The moving backgrounds (horizon, globe, contours) behind glass cards, chosen per section.
 * Kept on this computer (localStorage) and followed by every open window. Home keeps its
 * own choice, used by its ambient view.
 */
import { createContext } from "react";
import { create } from "zustand";
import type { SectionId } from "@/lib/types";

export type Backdrop = "horizon" | "globe" | "contours";
export const BACKDROPS: { id: Backdrop; name: string }[] = [
  { id: "horizon", name: "Horizon" },
  { id: "globe", name: "Globe" },
  { id: "contours", name: "Contours" },
];

/** Sections that can have a background of their own (Home has its ambient view). */
const SECTIONS: SectionId[] = ["projects", "pages", "library", "finance", "planning", "canvas", "devices", "inbox", "profile", "settings"];

const KEY = "providence.backdrops";
const HOME_KEY = "providence.home.backdrop";
type Choices = Partial<Record<SectionId, Backdrop>>;

const known = (v: unknown): v is Backdrop => BACKDROPS.some((b) => b.id === v);
const readSections = (): Choices => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => known(v))) as Choices;
  } catch {
    return {};
  }
};
const readHome = (): Backdrop => {
  const v = localStorage.getItem(HOME_KEY);
  return known(v) ? v : "horizon";
};

interface Store {
  sections: Choices;
  home: Backdrop;
  /** Open pages that draw their own backdrop; the one behind them holds still meanwhile. */
  covered: number;
  set: (section: SectionId, b: Backdrop | null) => void;
  /** The same background (or none) in every section. Home only takes a real one. */
  setAll: (b: Backdrop | null) => void;
}

export const useBackdrops = create<Store>((set, get) => {
  const saveSections = (sections: Choices) => {
    localStorage.setItem(KEY, JSON.stringify(sections));
    set({ sections });
  };
  const saveHome = (home: Backdrop) => {
    localStorage.setItem(HOME_KEY, home);
    set({ home });
  };
  return {
    sections: readSections(),
    home: readHome(),
    covered: 0,
    set(section, b) {
      if (section === "home") {
        if (b) saveHome(b);
        return;
      }
      const next = { ...get().sections };
      if (b) next[section] = b;
      else delete next[section];
      saveSections(next);
    },
    setAll(b) {
      saveSections(b ? Object.fromEntries(SECTIONS.map((s) => [s, b])) : {});
      if (b) saveHome(b);
    },
  };
});

window.addEventListener("storage", (e) => {
  if (e.key === KEY) useBackdrops.setState({ sections: readSections() });
  if (e.key === HOME_KEY) useBackdrops.setState({ home: readHome() });
});

/** The section on screen, for the page header's background button. Null inside a lightbox. */
export const SectionContext = createContext<SectionId | null>(null);
