/** Production progress of a project page from the tracked orders linked to it. */
import { useEffect, useMemo } from "react";
import { buildTree, projectProduction, type ProductionSummary, type TreeNode } from "./model";
import { useTracking, type Tracked } from "./store";

// Many cells ask at once (a table of projects); build the component tree once per snapshot.
const trees = new WeakMap<Tracked[], TreeNode<Tracked>[]>();

export function productionFor(items: Tracked[], projectId: string): ProductionSummary<Tracked> | null {
  if (!items.some((i) => i.projectId === projectId)) return null;
  let tree = trees.get(items);
  if (!tree) trees.set(items, (tree = buildTree(items)));
  return projectProduction(items, projectId, tree);
}

export function useProduction(projectId: string): ProductionSummary<Tracked> | null {
  const items = useTracking((s) => s.items);
  const loaded = useTracking((s) => s.loaded);
  useEffect(() => {
    if (!loaded) useTracking.getState().load();
  }, [loaded]);
  return useMemo(() => productionFor(items, projectId), [items, projectId]);
}
