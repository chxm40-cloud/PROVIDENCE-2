/**
 * Extra windows: "Open in new window" starts another full PROVIDENCE window on a
 * section (and optionally a page). Every window reads the same database, and
 * liveSync keeps them in step.
 */
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "./backend";
import type { SectionId } from "./types";

const params = new URLSearchParams(window.location.search);

/** True in a window opened with "Open in new window". */
export const isExtraWindow = isTauri
  ? getCurrentWindow().label.startsWith("extra-")
  : params.has("extra");

/** The section this window was opened on, if any. */
export const startSection = (params.get("section") as SectionId | null) ?? null;

let startPage = params.get("page");

/** The page this window was opened on, handed out once to the database view that has it. */
export function takeStartPage(available: (id: string) => boolean): string | null {
  if (!startPage || !available(startPage)) return null;
  const id = startPage;
  startPage = null;
  return id;
}

/** The section shown in this window right now (set by SectionView). */
export let activeSection: SectionId = startSection ?? "home";
export function setActiveSection(s: SectionId) {
  activeSection = s;
}

export async function openWindow(section: SectionId, page?: string): Promise<void> {
  if (isTauri) {
    await invoke("open_window", { section, page: page ?? null });
    return;
  }
  const q = new URLSearchParams({ extra: "1", section });
  if (page) q.set("page", page);
  window.open(`${window.location.pathname}?${q}`, "_blank", "width=1200,height=800");
}
