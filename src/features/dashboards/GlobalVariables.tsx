/**
 * Global variables: values published with "Global" scope by sliders and simulator
 * blocks (Variable out, Goto). Every dashboard can read them. A global keeps its last
 * value after its dashboard closes, so this card shows them even when nothing runs.
 */
import { useMemo } from "react";
import { ChevronDown, ChevronRight, Globe, X } from "lucide-react";
import { GLOBAL, GLOBAL_VARS, useSignals, visibleVars } from "@/features/canvas/signals";
import type { Block } from "@/features/canvas/store";
import { scopeOf, type SimNode } from "@/features/canvas/sim/engine";
import type { Dashboard } from "./store";

interface Decl {
  name: string;
  dashboard: Dashboard;
  source: string;
}

/** Global variables declared by the blocks of these dashboards. */
export function declaredGlobals(dashboards: Dashboard[], byParent: Record<string, Block[]>): Decl[] {
  const out: Decl[] = [];
  for (const d of dashboards)
    for (const b of byParent[d.id] ?? []) {
      const data = b.data as Record<string, unknown>;
      if (b.type === "slider" && data.scope === "global") out.push({ name: String(data.name ?? "a"), dashboard: d, source: "Slider" });
      if (b.type === "sim")
        for (const n of (data.nodes as SimNode[] | undefined) ?? [])
          if ((n.kind === "output" || n.kind === "goto") && scopeOf(n) === "global")
            out.push({ name: String(n.kind === "goto" ? n.p.tag : n.p.name), dashboard: d, source: n.kind === "goto" ? "Simulator · Goto" : "Simulator" });
    }
  return out;
}

const fmt = (v: number) => {
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(3);
  return String(Math.round(v * 1000) / 1000);
};

export function GlobalVariables({
  dashboards,
  byParent,
  open,
  onToggle,
  onOpen,
}: {
  dashboards: Dashboard[];
  byParent: Record<string, Block[]>;
  open: boolean;
  onToggle: () => void;
  onOpen: (dashboardId: string) => void;
}) {
  const values = useSignals((s) => s.vars[GLOBAL_VARS]);
  const owners = useSignals((s) => s.owners[GLOBAL_VARS]);
  // PLC tags of devices visible everywhere (a canvas id no dashboard has sees only those).
  const tags = useSignals((s) => Object.keys(visibleVars(s, "@none")).filter((k) => k in (s.vars[GLOBAL] ?? {})).length);
  const forget = useSignals((s) => s.forget);
  const decls = useMemo(() => declaredGlobals(dashboards, byParent), [dashboards, byParent]);

  const rows = useMemo(() => {
    const names = [...new Set([...decls.map((d) => d.name), ...Object.keys(values ?? {})])].sort((a, b) => a.localeCompare(b));
    return names.map((name) => ({ name, value: values?.[name], live: !!owners?.[name], from: decls.filter((d) => d.name === name) }));
  }, [decls, values, owners]);

  return (
    <section className="gv-card">
      <button className="gv-head" onClick={onToggle}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Globe size={13} />
        <span>Global variables</span>
        <span className="mono muted">{rows.length}</span>
        {tags > 0 && <span className="mono muted gv-tags">+ {tags} PLC tags</span>}
      </button>
      {open &&
        (rows.length === 0 ? (
          <div className="gv-empty muted">
            None yet. Click the globe on a slider, or set a simulator’s Variable out or Goto block to Global scope, and every dashboard can read it.
          </div>
        ) : (
          <div className="gv-grid">
            {rows.map((r) => (
              <div key={r.name} className={`gv-row ${r.from.length > 1 ? "dup" : ""}`}>
                <span className={`gv-dot ${r.live ? "live" : r.value !== undefined ? "held" : ""}`} title={r.live ? "Live" : r.value !== undefined ? "Last value (source not running)" : "No value yet"} />
                <span className="mono gv-name">{r.name}</span>
                <span className="mono gv-val">{r.value === undefined ? "–" : fmt(r.value)}</span>
                <span className="gv-src muted">
                  {r.from.length === 0 ? (
                    <>
                      <span>no source</span>
                      <button className="icon-btn tiny" title="Forget this variable" onClick={() => forget(GLOBAL_VARS, [r.name])}>
                        <X size={10} />
                      </button>
                    </>
                  ) : (
                    r.from.map((f, i) => (
                      <button key={i} className="link-btn" onClick={() => onOpen(f.dashboard.id)} title={`${f.source} on ${f.dashboard.name}`}>
                        {f.dashboard.name}
                      </button>
                    ))
                  )}
                </span>
              </div>
            ))}
          </div>
        ))}
    </section>
  );
}
