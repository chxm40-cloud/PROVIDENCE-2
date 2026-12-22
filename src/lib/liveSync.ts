/**
 * Picks up writes made by Claude through the MCP server (a separate process on the
 * same SQLite file): polls `PRAGMA data_version` every 2 s while visible and reloads
 * the stores that are in use. Browser builds have no second writer, so this is a no-op.
 */
import { useEffect } from "react";
import { dataVersion, isTauri } from "./backend";
import { useDb } from "@/features/database/store";
import { useDashboards } from "@/features/dashboards/store";
import { useCanvas } from "@/features/canvas/store";
import { useInbox } from "@/features/inbox/store";
import { useTracking } from "@/features/planning/tracking/store";
import { useBoms } from "@/features/bom/store";
import { useDocuments } from "@/features/documents/store";

export function useLiveSync(intervalMs = 2000) {
  useEffect(() => {
    if (!isTauri) return;
    let last: number | null = null;
    let busy = false;
    const t = setInterval(async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const v = await dataVersion();
        if (last !== null && v !== last) {
          const jobs: Promise<unknown>[] = [useInbox.getState().load()];
          if (useDb.getState().loaded) jobs.push(useDb.getState().load());
          if (useTracking.getState().loaded) jobs.push(useTracking.getState().load());
          if (useBoms.getState().loaded) jobs.push(useBoms.getState().load());
          if (useDocuments.getState().loaded) jobs.push(useDocuments.getState().load());
          if (useDashboards.getState().loaded) jobs.push(useDashboards.getState().load());
          const canvas = useCanvas.getState();
          for (const parentId of Object.keys(canvas.byParent)) jobs.push(canvas.load(parentId));
          await Promise.all(jobs);
        }
        last = v;
      } finally {
        busy = false;
      }
    }, intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
}
