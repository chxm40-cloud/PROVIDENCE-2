/**
 * Runs database automations. Mounted only in the leader window (next to the alert watcher),
 * so two windows never apply the same rule twice.
 */
import { useEffect, useRef } from "react";
import { actionValue, automationsOf, becameTrue, cleanupMatches, sameValue, type Automation } from "./automations";
import { useDb } from "./store";
import type { Page } from "./types";

const CLEANUP_EVERY = 30 * 60_000;
/** A page this new counts as just added (a sync can bring in pages made elsewhere). */
const FRESH_MS = 5 * 60_000;

/** Stamps a rule's last run and adds to its count. */
async function logRun(databaseId: string, ruleId: string, count: number) {
  const { databases, updateDatabase } = useDb.getState();
  const db = databases.find((d) => d.id === databaseId);
  if (!db) return;
  const next = automationsOf(db).map((r): Automation =>
    r.id === ruleId ? { ...r, lastRun: new Date().toISOString(), lastCount: r.kind === "cleanup" ? count : (r.lastCount ?? 0) + count } : r,
  );
  await updateDatabase(databaseId, { automations: next });
}

/** Deletes what every enabled cleanup rule matches now. Returns the number deleted. */
export async function runCleanups(onlyRule?: string): Promise<number> {
  const { databases, pages, deletePage } = useDb.getState();
  let total = 0;
  for (const db of databases) {
    for (const rule of automationsOf(db)) {
      if (rule.kind !== "cleanup" || (onlyRule ? rule.id !== onlyRule : !rule.enabled)) continue;
      const hit = cleanupMatches(rule, pages.filter((p) => p.databaseId === db.id));
      for (const p of hit) await deletePage(p.id);
      total += hit.length;
      await logRun(db.id, rule.id, hit.length);
    }
  }
  return total;
}

export function AutomationRunner() {
  const loaded = useDb((s) => s.loaded);
  const pages = useDb((s) => s.pages);
  const prev = useRef<Map<string, Page> | null>(null);

  // Change and create rules: compare each page with how it was last time.
  useEffect(() => {
    if (!loaded) return;
    const before = prev.current;
    prev.current = new Map(pages.map((p) => [p.id, p]));
    if (!before) return;
    const { databases, properties, setValue } = useDb.getState();
    const fired = new Map<string, { db: string; n: number }>();
    for (const page of pages) {
      const old = before.get(page.id);
      if (old === page) continue;
      const db = databases.find((d) => d.id === page.databaseId);
      const rules = automationsOf(db).filter((r) => r.enabled);
      if (!rules.length) continue;
      for (const rule of rules) {
        let set = null;
        if (rule.kind === "on_create" && !old && Date.now() - Date.parse(page.createdAt) < FRESH_MS) {
          // Only fill a property that is still empty, so a template's own value wins.
          const cur = page.props[rule.set.propId];
          if (cur === undefined || cur === null || cur === "" || (Array.isArray(cur) && !cur.length)) set = rule.set;
        } else if (rule.kind === "on_change" && old && becameTrue(rule, old, page)) {
          set = rule.set;
        }
        if (!set) continue;
        const prop = properties.find((p) => p.id === set.propId);
        const value = actionValue(set, prop);
        if (sameValue(page.props[set.propId], value)) continue;
        void setValue(page.id, set.propId, value);
        const f = fired.get(rule.id) ?? { db: page.databaseId, n: 0 };
        fired.set(rule.id, { ...f, n: f.n + 1 });
      }
    }
    for (const [ruleId, f] of fired) void logRun(f.db, ruleId, f.n);
  }, [loaded, pages]);

  // Cleanup rules: shortly after start, then every half hour.
  useEffect(() => {
    if (!loaded) return;
    const run = () => runCleanups().catch((e) => console.warn("automation cleanup failed", e));
    const first = setTimeout(run, 15_000);
    const t = setInterval(run, CLEANUP_EVERY);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [loaded]);

  return null;
}
