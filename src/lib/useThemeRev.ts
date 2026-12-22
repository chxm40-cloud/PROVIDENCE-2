import { useSyncExternalStore } from "react";

/** Counts changes of the app theme, for canvases that read colours from CSS when they draw. */
let rev = 0;
const listeners = new Set<() => void>();
let obs: MutationObserver | null = null;

function subscribe(fn: () => void) {
  listeners.add(fn);
  if (!obs) {
    obs = new MutationObserver(() => {
      rev++;
      listeners.forEach((l) => l());
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size) obs?.disconnect(), (obs = null);
  };
}

export const useThemeRev = () => useSyncExternalStore(subscribe, () => rev);
