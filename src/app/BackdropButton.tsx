import { useRef, useState } from "react";
import { Ban, Check, Globe2, Mountain, Sunrise } from "lucide-react";
import type { SectionId } from "@/lib/types";
import { BACKDROPS, useBackdrops, type Backdrop } from "./backdrop";
import { MenuItem, Popover } from "./Popover";

const ICON: Record<Backdrop, typeof Globe2> = { horizon: Sunrise, globe: Globe2, contours: Mountain };

/** Picks the background of a section: horizon, globe, contours or none. */
export function BackdropButton({ section }: { section: SectionId }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const home = section === "home";
  const current = useBackdrops((s) => (home ? s.home : s.sections[section])) ?? null;
  const { set, setAll } = useBackdrops.getState();
  const Icon = current ? ICON[current] : Mountain;
  const check = <Check size={13} />;
  const pick = (b: Backdrop | null) => {
    set(section, b);
    setOpen(false);
  };
  return (
    <>
      <button ref={btn} className="btn ghost small home-switch" onClick={() => setOpen(true)} title="Change the background" aria-haspopup="menu">
        <Icon size={14} /> {BACKDROPS.find((b) => b.id === current)?.name ?? "Background"}
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={210} align="end">
        {!home && (
          <MenuItem icon={<Ban size={14} />} active={!current} right={!current && check} onClick={() => pick(null)}>
            None
          </MenuItem>
        )}
        {BACKDROPS.map((b) => {
          const I = ICON[b.id];
          return (
            <MenuItem key={b.id} icon={<I size={14} />} active={current === b.id} right={current === b.id && check} onClick={() => pick(b.id)}>
              {b.name}
            </MenuItem>
          );
        })}
        <div className="menu-sep" />
        <MenuItem
          onClick={() => {
            setAll(current);
            setOpen(false);
          }}
        >
          {current ? "Use this one everywhere" : "No background anywhere"}
        </MenuItem>
      </Popover>
    </>
  );
}
