/**
 * Canvas blocks: positioned on a 12-column grid, stored per parent (a page now,
 * a dashboard later). Shared by the page canvas and the standalone canvas.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, upsertRecord, type RecordRow } from "@/lib/records";

export type BlockType =
  | "text"
  | "page"
  | "progress"
  | "status"
  | "callout"
  | "image"
  | "model"
  | "file"
  | "bookmark"
  | "divider"
  | "latex"
  | "graph"
  | "slider"
  | "lua"
  | "sim"
  | "value"
  | "gauge"
  | "trend"
  | "lamp"
  | "clock"
  | "timer"
  | "tags"
  | "control"
  | "recipe"
  | "section"
  | "tabs"
  | "scroll"
  | "outline"
  | "table"
  | "database";

/** Blocks that hold their own inner canvas of blocks. */
export const CONTAINERS = new Set<BlockType>(["section", "tabs", "scroll"]);

/**
 * Parent ids of a container's inner canvases: the block id itself, or one per tab
 * (`<block id>.<tab id>`).
 */
export function innerParents(b: Block): string[] {
  if (!CONTAINERS.has(b.type)) return [];
  if (b.type === "tabs") return ((b.data.tabs as { id: string }[] | undefined) ?? []).map((t) => `${b.id}.${t.id}`);
  return [b.id];
}

export interface BlockLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Block<D = Record<string, unknown>> {
  id: string;
  parentId: string;
  type: BlockType;
  layout: BlockLayout;
  data: D;
}

/** Marked "don't share": stays out of every export, published PDF and copy. */
export const isPrivate = (b: Block) => b.data.private === true;

export const readingOrder = (blocks: Block[]) => [...blocks].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);

/** The blocks of a canvas that may leave the app, in reading order; loads the canvas if needed. */
export async function sharedBlocks(parentId: string): Promise<Block[]> {
  if (!useCanvas.getState().byParent[parentId]) await useCanvas.getState().load(parentId);
  return readingOrder(useCanvas.getState().byParent[parentId] ?? []).filter((b) => !isPrivate(b));
}

type BlockData = { type: BlockType; layout: BlockLayout; data: Record<string, unknown> };

const toBlock = (r: RecordRow<BlockData>): Block => ({
  id: r.id,
  parentId: r.parentId!,
  type: r.data.type,
  layout: r.data.layout,
  data: r.data.data ?? {},
});

const save = (b: Block) =>
  upsertRecord<BlockData>("blocks", {
    id: b.id,
    parentId: b.parentId,
    data: { type: b.type, layout: b.layout, data: b.data },
    position: b.layout.y * 100 + b.layout.x,
  });

// Text edits arrive per keystroke; write them at most every 400 ms per block.
const pending = new Map<string, ReturnType<typeof setTimeout>>();
function saveDebounced(b: Block) {
  clearTimeout(pending.get(b.id));
  pending.set(
    b.id,
    setTimeout(() => {
      pending.delete(b.id);
      save(b);
    }, 400),
  );
}

// ── Undo / redo ──────────────────────────────────────────────────────────────
// Per canvas (parent id): snapshots of its block list before each change. Changes to
// the same block in quick succession (typing, dragging a slider) make one step.
const HISTORY_MAX = 100;
const COALESCE_MS = 1000;
interface History {
  past: Block[][];
  future: Block[][];
  lastKey: string | null;
  lastAt: number;
}
const histories = new Map<string, History>();
const historyOf = (parentId: string) => {
  let h = histories.get(parentId);
  if (!h) histories.set(parentId, (h = { past: [], future: [], lastKey: null, lastAt: 0 }));
  return h;
};

interface CanvasStore {
  /** Blocks per parent id; absent means not loaded yet. */
  byParent: Record<string, Block[]>;
  /** Bumped on every history change, so undo / redo buttons re-render. */
  historyRev: number;
  canUndo: (parentId: string) => boolean;
  canRedo: (parentId: string) => boolean;
  undo: (parentId: string) => void;
  redo: (parentId: string) => void;
  /** Remove several blocks as one undo step. */
  removeMany: (ids: string[]) => Promise<void>;
  /** Duplicate several blocks below the canvas as one undo step. */
  duplicateMany: (ids: string[]) => Promise<void>;
  /** Paste copies of blocks (from any canvas, containers with their contents) below this canvas. */
  pasteBlocks: (parentId: string, blocks: Block[]) => Promise<void>;
  load: (parentId: string) => Promise<void>;
  add: (parentId: string, type: BlockType, layout: BlockLayout, data?: Record<string, unknown>, id?: string) => Promise<Block>;
  setData: (id: string, data: Record<string, unknown>, debounce?: boolean) => void;
  setLayouts: (parentId: string, layouts: (BlockLayout & { i: string })[]) => void;
  duplicate: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /**
   * Move blocks (with their contents, for containers) onto another canvas, keeping their
   * arrangement with the top-left one at `at`. Clears undo on both canvases: a per-canvas
   * undo can't take a block back from another canvas.
   */
  moveTo: (ids: string[], parentId: string, at: { x: number; y: number }, cols: number) => void;
}

const find = (s: CanvasStore, id: string) => {
  for (const blocks of Object.values(s.byParent)) {
    const b = blocks.find((x) => x.id === id);
    if (b) return b;
  }
};

/** Map a container's inner parent id onto its copy's. */
const copiedParent = (inner: string, from: string, to: string) => to + inner.slice(from.length);

export const useCanvas = create<CanvasStore>((set, get) => {
  /**
   * Copy everything inside container `src` into the copy `dst` (recursively). Inner
   * canvases that aren't loaded yet are read first. Not an undo step of their own:
   * undoing the copy removes the container, and the inner blocks simply aren't shown.
   */
  const copyInner = async (src: Block, dst: Block) => {
    for (const inner of innerParents(src)) {
      if (!get().byParent[inner]) await get().load(inner);
      const to = copiedParent(inner, src.id, dst.id);
      const copies = (get().byParent[inner] ?? []).map((b) => ({ ...b, id: uuidv7(), parentId: to, data: structuredClone(b.data) }));
      set((s) => ({ byParent: { ...s.byParent, [to]: [...(s.byParent[to] ?? []), ...copies] } }));
      await Promise.all(copies.map(save));
      const srcInner = get().byParent[inner] ?? [];
      for (let i = 0; i < copies.length; i++) if (CONTAINERS.has(copies[i].type)) await copyInner(srcInner[i], copies[i]);
    }
  };

  const replace = (b: Block) =>
    set((s) => ({ byParent: { ...s.byParent, [b.parentId]: (s.byParent[b.parentId] ?? []).map((x) => (x.id === b.id ? b : x)) } }));

  /** Snapshot a canvas before a change. `key` merges rapid changes to the same thing. */
  const record = (parentId: string, key: string | null = null) => {
    const cur = get().byParent[parentId];
    if (!cur) return;
    const h = historyOf(parentId);
    const now = Date.now();
    if (key && h.lastKey === key && now - h.lastAt < COALESCE_MS) {
      h.lastAt = now;
      return;
    }
    h.past.push(cur);
    if (h.past.length > HISTORY_MAX) h.past.shift();
    h.future = [];
    h.lastKey = key;
    h.lastAt = now;
    set((s) => ({ historyRev: s.historyRev + 1 }));
  };

  /** Make `target` the canvas's block list, writing only what differs. */
  const apply = (parentId: string, target: Block[]) => {
    const cur = get().byParent[parentId] ?? [];
    set((s) => ({ byParent: { ...s.byParent, [parentId]: target }, historyRev: s.historyRev + 1 }));
    const curById = new Map(cur.map((b) => [b.id, b]));
    const keep = new Set(target.map((b) => b.id));
    for (const b of target) {
      if (curById.get(b.id) === b) continue;
      // A debounced write of the undone state must not land afterwards.
      clearTimeout(pending.get(b.id));
      pending.delete(b.id);
      save(b);
    }
    for (const b of cur)
      if (!keep.has(b.id)) {
        clearTimeout(pending.get(b.id));
        pending.delete(b.id);
        deleteRecord("blocks", b.id);
      }
  };

  return {
    byParent: {},
    historyRev: 0,

    canUndo: (parentId) => (histories.get(parentId)?.past.length ?? 0) > 0,
    canRedo: (parentId) => (histories.get(parentId)?.future.length ?? 0) > 0,

    undo(parentId) {
      const h = histories.get(parentId);
      const prev = h?.past.pop();
      if (!h || !prev) return;
      h.future.push(get().byParent[parentId] ?? []);
      h.lastKey = null;
      apply(parentId, prev);
    },

    redo(parentId) {
      const h = histories.get(parentId);
      const next = h?.future.pop();
      if (!h || !next) return;
      h.past.push(get().byParent[parentId] ?? []);
      h.lastKey = null;
      apply(parentId, next);
    },

    async removeMany(ids) {
      const first = ids.map((id) => find(get(), id)).find(Boolean);
      if (!first) return;
      record(first.parentId);
      const gone = new Set(ids);
      set((s) => ({ byParent: { ...s.byParent, [first.parentId]: (s.byParent[first.parentId] ?? []).filter((x) => !gone.has(x.id)) } }));
      await Promise.all(ids.map((id) => deleteRecord("blocks", id)));
    },

    async duplicateMany(ids) {
      const src = ids.map((id) => find(get(), id)).filter((b): b is Block => !!b);
      if (!src.length) return;
      const parentId = src[0].parentId;
      record(parentId);
      // Keep their arrangement, moved below everything.
      const all = get().byParent[parentId] ?? [];
      const bottom = Math.max(0, ...all.map((x) => x.layout.y + x.layout.h));
      const top = Math.min(...src.map((b) => b.layout.y));
      const copies: Block[] = src.map((b) => ({ ...b, id: uuidv7(), layout: { ...b.layout, y: bottom + b.layout.y - top }, data: structuredClone(b.data) }));
      set((s) => ({ byParent: { ...s.byParent, [parentId]: [...(s.byParent[parentId] ?? []), ...copies] } }));
      await Promise.all(copies.map(save));
      for (let i = 0; i < src.length; i++) if (CONTAINERS.has(src[i].type)) await copyInner(src[i], copies[i]);
    },

    async pasteBlocks(parentId, src) {
      if (!src.length) return;
      record(parentId);
      const all = get().byParent[parentId] ?? [];
      const bottom = Math.max(0, ...all.map((x) => x.layout.y + x.layout.h));
      const top = Math.min(...src.map((b) => b.layout.y));
      const left = Math.min(...src.map((b) => b.layout.x));
      const copies: Block[] = src.map((b) => ({
        ...b,
        id: uuidv7(),
        parentId,
        layout: { ...b.layout, x: b.layout.x - left, y: bottom + b.layout.y - top },
        data: structuredClone(b.data),
      }));
      set((s) => ({ byParent: { ...s.byParent, [parentId]: [...(s.byParent[parentId] ?? []), ...copies] } }));
      await Promise.all(copies.map(save));
      for (let i = 0; i < src.length; i++) if (CONTAINERS.has(src[i].type)) await copyInner(src[i], copies[i]);
    },

    async load(parentId) {
      const rows = await listRecords<BlockData>("blocks", parentId);
      set((s) => ({ byParent: { ...s.byParent, [parentId]: rows.map(toBlock) } }));
    },

    async add(parentId, type, layout, data = {}, id) {
      record(parentId);
      const b: Block = { id: id ?? uuidv7(), parentId, type, layout, data };
      set((s) => ({ byParent: { ...s.byParent, [parentId]: [...(s.byParent[parentId] ?? []), b] } }));
      await save(b);
      return b;
    },

    setData(id, data, debounce = false) {
      const b = find(get(), id);
      if (!b) return;
      // Panning or zooming a simulator is not an edit.
      if (Object.keys(data).some((k) => k !== "view")) record(b.parentId, `data:${id}`);
      const next = { ...b, data: { ...b.data, ...data } };
      replace(next);
      if (debounce) saveDebounced(next);
      else save(next);
    },

    setLayouts(parentId, layouts) {
      const blocks = get().byParent[parentId] ?? [];
      const changed: Block[] = [];
      const next = blocks.map((b) => {
        const l = layouts.find((x) => x.i === b.id);
        if (!l) return b;
        const { x, y, w, h } = l;
        if (x === b.layout.x && y === b.layout.y && w === b.layout.w && h === b.layout.h) return b;
        const nb = { ...b, layout: { x, y, w, h } };
        changed.push(nb);
        return nb;
      });
      if (!changed.length) return;
      record(parentId, "layout");
      set((s) => ({ byParent: { ...s.byParent, [parentId]: next } }));
      changed.forEach(save);
    },

    async duplicate(id) {
      const b = find(get(), id);
      if (!b) return;
      // add() records the step.
      const bottom = Math.max(0, ...(get().byParent[b.parentId] ?? []).map((x) => x.layout.y + x.layout.h));
      const copy = await get().add(b.parentId, b.type, { ...b.layout, y: bottom }, structuredClone(b.data));
      if (CONTAINERS.has(b.type)) await copyInner(b, copy);
    },

    moveTo(ids, parentId, at, cols) {
      const src = ids.map((id) => find(get(), id)).filter((b): b is Block => !!b && b.parentId !== parentId);
      if (!src.length) return;
      const from = src[0].parentId;
      const moving = src.filter((b) => b.parentId === from);
      const gone = new Set(moving.map((b) => b.id));
      const top = Math.min(...moving.map((b) => b.layout.y));
      const left = Math.min(...moving.map((b) => b.layout.x));
      const moved: Block[] = moving.map((b) => {
        const w = Math.min(b.layout.w, cols);
        const x = Math.max(0, Math.min(cols - w, at.x + b.layout.x - left));
        return { ...b, parentId, layout: { ...b.layout, w, x, y: Math.max(0, at.y + b.layout.y - top) } };
      });
      for (const p of [from, parentId]) {
        const h = histories.get(p);
        if (h) (h.past = []), (h.future = []), (h.lastKey = null);
      }
      set((s) => ({
        historyRev: s.historyRev + 1,
        byParent: {
          ...s.byParent,
          [from]: (s.byParent[from] ?? []).filter((x) => !gone.has(x.id)),
          [parentId]: [...(s.byParent[parentId] ?? []), ...moved],
        },
      }));
      for (const b of moved) {
        clearTimeout(pending.get(b.id));
        pending.delete(b.id);
        save(b);
      }
    },

    async remove(id) {
      const b = find(get(), id);
      if (!b) return;
      record(b.parentId);
      set((s) => ({ byParent: { ...s.byParent, [b.parentId]: (s.byParent[b.parentId] ?? []).filter((x) => x.id !== id) } }));
      await deleteRecord("blocks", id);
    },
  };
});
