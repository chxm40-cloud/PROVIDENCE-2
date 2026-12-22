/**
 * Blocks on a page that drive the page's Progress property. A Progress checklist
 * counts its ticked steps, a Text block its ticked to-dos, and Status bars count each
 * bar as one step filled to its value. All linked blocks are pooled, so a page with a
 * 4-step checklist and 6 to-dos moves 10 % per tick.
 */
import type { Ctx } from "@/features/database/compute";
import type { Property } from "@/features/database/types";
import { useEffect, useMemo } from "react";
import { useDb } from "@/features/database/store";
import { taskSteps, useTasks } from "@/features/tasks/store";
import { useCanvas, type Block, type BlockType } from "./store";

export const LINKABLE = new Set<BlockType>(["progress", "status", "text"]);

export const isLinked = (b: Block) => LINKABLE.has(b.type) && b.data.drivesProgress === true;

const TASK_ITEM = /<li\b[^>]*data-type="taskItem"[^>]*>/g;

/** Steps done and in total for one block; null for blocks that have none. */
export function blockSteps(b: Block): { done: number; total: number } | null {
  switch (b.type) {
    case "progress": {
      const items = (b.data.items as { done?: boolean }[] | undefined) ?? [];
      return { done: items.filter((i) => i.done).length, total: items.length };
    }
    case "status": {
      const bars = (b.data.bars as { value?: number }[] | undefined) ?? [];
      return { done: bars.reduce((s, x) => s + Math.max(0, Math.min(100, Number(x.value) || 0)) / 100, 0), total: bars.length };
    }
    case "text": {
      const tags = String(b.data.html ?? "").match(TASK_ITEM) ?? [];
      return { done: tags.filter((t) => /data-checked="true"/.test(t)).length, total: tags.length };
    }
    default:
      return null;
  }
}

export interface Linked {
  /** 0–100, rounded. */
  pct: number;
  blocks: number;
  /** Tasks from the project's Tasks tab that count, 0 when they don't. */
  tasks: number;
  done: number;
  total: number;
}

/**
 * Pooled progress of the linked blocks and the project's tasks, or null when neither
 * drives it. Tasks count one step each, done or not.
 */
export function linkedProgress(blocks: Block[] | undefined, tasks?: { done: number; total: number } | null): Linked | null {
  const linked = (blocks ?? []).filter(isLinked);
  if (!linked.length && !tasks) return null;
  let done = tasks?.done ?? 0;
  let total = tasks?.total ?? 0;
  for (const b of linked) {
    const s = blockSteps(b);
    if (!s) continue;
    done += s.done;
    total += s.total;
  }
  return { pct: total ? Math.round((done / total) * 100) : 0, blocks: linked.length, tasks: tasks?.total ?? 0, done, total };
}

/**
 * Keeps a page's Progress property in step with its linked blocks and tasks. Used by the
 * page canvas and by the Tasks tab, so ticking either one updates it even while the other
 * is not on screen. Waits until the page's blocks are loaded, so it never writes a value
 * computed from half the picture.
 */
export function usePageProgress(ctx: Ctx, pageId: string): Linked | null {
  const progProp = progressProperty(ctx, pageId);
  const blocks = useCanvas((s) => s.byParent[pageId]);
  const loadBlocks = useCanvas((s) => s.load);
  const tasksLoaded = useTasks((s) => s.loaded);
  const allTasks = useTasks((s) => s.tasks);
  const notDriving = useTasks((s) => s.notDriving);
  useEffect(() => {
    if (!progProp) return;
    if (!blocks) void loadBlocks(pageId);
    if (!tasksLoaded) void useTasks.getState().load();
  }, [progProp, blocks, loadBlocks, pageId, tasksLoaded]);
  const linked = useMemo(
    () => (progProp && blocks && tasksLoaded ? linkedProgress(blocks, taskSteps(allTasks, notDriving, pageId)) : null),
    [progProp, blocks, tasksLoaded, allTasks, notDriving, pageId],
  );
  const current = progProp ? ctx.pages.find((p) => p.id === pageId)?.props[progProp.id] : undefined;
  const setValue = useDb((s) => s.setValue);
  useEffect(() => {
    if (progProp && linked && Number(current) !== linked.pct) setValue(pageId, progProp.id, linked.pct);
  }, [progProp, linked, current, pageId, setValue]);
  return linked;
}

/** The progress-bar Number property of a page's database, if it has one. */
export function progressProperty(ctx: Ctx, pageId: string): Property | undefined {
  const page = ctx.pages.find((p) => p.id === pageId);
  if (!page) return undefined;
  return ctx.properties
    .filter((p) => p.databaseId === page.databaseId && p.type === "number" && p.config.numberFormat === "progress")
    .sort((a, b) => a.position - b.position)[0];
}
