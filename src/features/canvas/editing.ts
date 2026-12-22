/**
 * Which canvas blocks have their settings open. Lives outside the blocks so the
 * block chrome (drag · settings · duplicate · delete) can open a block's settings.
 */
import { useEffect } from "react";
import { create } from "zustand";

interface EditStore {
  open: Record<string, boolean>;
  set: (id: string, on: boolean) => void;
  toggle: (id: string) => void;
}

export const useBlockEdit = create<EditStore>((set) => ({
  open: {},
  set: (id, on) => set((s) => ({ open: { ...s.open, [id]: on } })),
  toggle: (id) => set((s) => ({ open: { ...s.open, [id]: !s.open[id] } })),
}));

/** [open, setOpen] for a block's settings; `initial` opens them on first mount (e.g. a new, empty block). */
export function useEditing(id: string, initial = false): [boolean, (on: boolean) => void] {
  const open = useBlockEdit((s) => s.open[id]);
  const set = useBlockEdit((s) => s.set);
  useEffect(() => {
    if (initial && useBlockEdit.getState().open[id] === undefined) set(id, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return [!!(open ?? initial), (on: boolean) => set(id, on)];
}
