/**
 * Which sidebar sections are hidden. Set with the eye in the sidebar's arrange mode, kept
 * per device. Until the user picks, the edition decides: Finance starts hidden when
 * business features are on, everything shows otherwise.
 */
import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import type { SectionId } from "@/lib/types";

const KEY = "providence.sidebar.hidden";
const EVENT = "providence:sidebar-hidden";

function read(business: boolean): SectionId[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // fall through to the default
  }
  return business ? ["finance"] : [];
}

export function setHiddenSections(ids: SectionId[]) {
  localStorage.setItem(KEY, JSON.stringify(ids));
  window.dispatchEvent(new Event(EVENT));
}

export function useHiddenSections(): Set<SectionId> {
  const business = useApp((s) => s.settings.businessFeatures);
  const [hidden, setHidden] = useState(() => read(business));
  useEffect(() => {
    const on = (e?: Event) => (!(e instanceof StorageEvent) || e.key === KEY) && setHidden(read(business));
    on();
    window.addEventListener(EVENT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener("storage", on);
    };
  }, [business]);
  return new Set(hidden);
}
